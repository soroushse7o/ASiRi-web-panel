import "server-only"
import { promises as dns } from "node:dns"
import { isIP } from "node:net"
import net from "node:net"
import os from "node:os"
import type { ExitKind } from "./relay"

// Direct exit ("DIRECT_EXIT=1"): outbound TCP dialed straight from the server instead of through
// the local Aether SOCKS5, so the exit IP is the server's own public IP. This module owns
// everything security-relevant about that exit:
//   - which addresses may never be dialed (loopback, private, link-local incl. 169.254.169.254,
//     CGNAT, multicast, unspecified and reserved ranges — IPv4 and IPv6, including v4-mapped v6),
//   - the server's own addresses (local interfaces + DIRECT_PUBLIC_IPS),
//   - DNS: the hostname is resolved ONCE, every resolved address is validated, and the connection
//     goes to the validated IP (no rebinding window),
//   - port 25 is refused outright.
//
// `ExitKind` ("warp" | "direct") lives in relay.ts (pure config) so the link builders can use it
// without importing this server-only module.

export type { ExitKind }

/** Connect timeout of a direct outbound dial. */
export const DIRECT_CONNECT_TIMEOUT_MS = 15_000
/** How long the server's own-address set is cached (re-read from the interfaces). */
const OWN_IP_TTL_MS = 30_000

/** Injectable so tests can drive the direct exit without real DNS or a real interface set. */
export interface DirectPolicy {
  /** Range check for one resolved/literal address. true = must not be dialed. */
  blocked: (ip: string) => boolean
  /** True when the address belongs to this server itself. */
  own: (ip: string) => Promise<boolean>
  /** Hostname -> every address, resolved ONCE before dialing. */
  lookup: (host: string) => Promise<string[]>
}

// ---------------------------------------------------------------------------------------------------------
// Address validation
// ---------------------------------------------------------------------------------------------------------

function v4Blocked(b: number[]): boolean {
  const [a, c1, c2] = b
  if (a === 0) return true // 0.0.0.0/8 unspecified / "this network"
  if (a === 10) return true // private
  if (a === 127) return true // loopback
  if (a === 100 && c1 >= 64 && c1 <= 127) return true // CGNAT 100.64.0.0/10
  if (a === 169 && c1 === 254) return true // link-local (incl. 169.254.169.254)
  if (a === 172 && (c1 & 0xf0) === 16) return true // private 172.16.0.0/12
  if (a === 192 && c1 === 168) return true // private
  if (a === 192 && c1 === 0 && c2 === 0) return true // IANA special 192.0.0.0/24
  if (a === 192 && c1 === 0 && c2 === 2) return true // TEST-NET-1
  if (a === 192 && c1 === 88 && c2 === 177) return true // 6to4 relay anycast (reserved)
  if (a === 198 && (c1 === 18 || c1 === 19)) return true // benchmarking 198.18.0.0/15
  if (a === 198 && c1 === 51 && c2 === 100) return true // TEST-NET-2
  if (a === 203 && c1 === 0 && c2 === 113) return true // TEST-NET-3
  if (a >= 224) return true // multicast (224/4) + reserved (240/4) + 255.255.255.255
  return false
}

/** Parses an IPv6 literal (with optional embedded IPv4 tail and zone) into 16 bytes, or null. */
function parseIp6(ip: string): number[] | null {
  let s = ip.split("%")[0]
  const v4tail = s.match(/(\d+\.\d+\.\d+\.\d+)$/)
  if (v4tail) {
    const p = v4tail[1].split(".").map(Number)
    if (p.length !== 4 || p.some((x) => !Number.isInteger(x) || x < 0 || x > 255)) return null
    s = s.replace(v4tail[1], `${((p[0] << 8) | p[1]).toString(16)}:${((p[2] << 8) | p[3]).toString(16)}`)
  }
  const [head, tail] = s.split("::")
  const h = head ? head.split(":") : []
  const t = tail !== undefined && tail ? tail.split(":") : []
  if (h.some((g) => g === "") || t.some((g) => g === "")) return null
  const fill = tail === undefined ? [] : Array(8 - h.length - t.length).fill("0")
  if (h.length + fill.length + t.length !== 8) return null
  const out: number[] = []
  for (const g of [...h, ...fill, ...t]) {
    if (!/^[0-9a-fA-F]{1,4}$/.test(g)) return null
    const v = parseInt(g, 16)
    out.push(v >> 8, v & 0xff)
  }
  return out
}

function v6Blocked(b: number[]): boolean {
  if (b.every((x) => x === 0)) return true // :: unspecified
  if (b[15] === 1 && b.slice(0, 15).every((x) => x === 0)) return true // ::1 loopback
  // IPv4-mapped ::ffff:0:0/96 — the embedded IPv4 must pass the IPv4 rules too.
  if (b.slice(0, 10).every((x) => x === 0) && b[10] === 0xff && b[11] === 0xff) return v4Blocked(b.slice(12))
  // Legacy IPv4-compatible ::/96.
  if (b.slice(0, 12).every((x) => x === 0)) return true
  // NAT64 64:ff9b::/96 — validate the embedded IPv4; local-use NAT64 64:ff9b:1::/48 is refused entirely.
  if (b[0] === 0x00 && b[1] === 0x64 && b[2] === 0xff && b[3] === 0x9b) {
    if (b[4] === 0x00 && b[5] === 0x01) return true
    if (b.slice(4, 12).every((x) => x === 0)) return v4Blocked(b.slice(12))
  }
  // Discard-only prefix 100::/64.
  if (b[0] === 1 && b.slice(1, 8).every((x) => x === 0)) return true
  if (b[0] === 0x5f) return true // 5f00::/16 historic/reserved
  // Teredo 2001::/32, ORCHID 2001:10::/28, ORCHIDv2 2001:20::/28, benchmarking 2001:2::/48.
  if (b[0] === 0x20 && b[1] === 0x01 && b[2] === 0 && b[3] === 0) return true
  if (b[0] === 0x20 && b[1] === 0x01 && b[2] === 0 && b[3] === 2) return true
  // ORCHID 2001:10::/28, ORCHIDv2 2001:20::/28: the 16-bit group starts with 0x10 or 0x20.
  if (b[0] === 0x20 && b[1] === 0x01 && b[2] === 0 && (b[3] & 0xf0) === 0x10) return true
  if (b[0] === 0x20 && b[1] === 0x01 && b[2] === 0 && (b[3] & 0xf0) === 0x20) return true
  // 6to4 2002::/16 — the embedded IPv4 is bytes 2..5.
  if (b[0] === 0x20 && b[1] === 0x02) return v4Blocked(b.slice(2, 6))
  // Documentation 2001:db8::/32.
  if (b[0] === 0x20 && b[1] === 0x01 && b[2] === 0x0d && b[3] === 0xb8) return true
  // Unique-local fc00::/7, link-local fe80::/10, multicast ff00::/8.
  if ((b[0] & 0xfe) === 0xfc) return true
  if (b[0] === 0xfe && (b[1] & 0xc0) === 0x80) return true
  if (b[0] === 0xff) return true
  return false
}

/** true when the IP literal must never be dialed through the direct exit. */
export function directIpBlocked(ip: string): boolean {
  const s = ip.trim().split("%")[0]
  const kind = isIP(s)
  if (kind === 4) return v4Blocked(s.split(".").map(Number))
  if (kind === 6) {
    const bytes = parseIp6(s)
    return bytes ? v6Blocked(bytes) : true
  }
  return true // not an IP literal: refuse
}

// ---------------------------------------------------------------------------------------------------------
// The server's own addresses
// ---------------------------------------------------------------------------------------------------------

let ownCache: { ips: Set<string>; at: number } | null = null

/** Test hook: drops the cached own-address set. */
export function resetDirectOwnCache() {
  ownCache = null
}

async function ownAddressSet(env: Record<string, string | undefined>): Promise<Set<string>> {
  if (ownCache && Date.now() - ownCache.at < OWN_IP_TTL_MS) return ownCache.ips
  const ips = new Set<string>()
  for (const list of Object.values(os.networkInterfaces())) {
    for (const ni of list ?? []) ips.add(ni.address.split("%")[0])
  }
  // The public/static IP is usually not on any interface (1:1 NAT on cloud VMs): list it explicitly.
  for (const item of (env.DIRECT_PUBLIC_IPS ?? "").split(",")) {
    const t = item.trim()
    if (!t) continue
    if (isIP(t)) ips.add(t)
    else {
      try {
        for (const a of await dns.lookup(t, { all: true })) ips.add(a.address)
      } catch {
        // unresolvable entry: ignored
      }
    }
  }
  ownCache = { ips, at: Date.now() }
  return ips
}

/** The policy every production dial uses: strict ranges + own addresses + real DNS. */
export function strictDirectPolicy(env: Record<string, string | undefined> = process.env): DirectPolicy {
  return {
    blocked: directIpBlocked,
    own: async (ip) => (await ownAddressSet(env)).has(ip.trim().split("%")[0]),
    lookup: async (host) => (await dns.lookup(host, { all: true })).map((a) => a.address),
  }
}

// ---------------------------------------------------------------------------------------------------------
// Dialing
// ---------------------------------------------------------------------------------------------------------

export interface DirectConnectOptions {
  /** Omit for the strict production policy. */
  policy?: DirectPolicy
}

/**
 * Opens a TCP connection straight from the server. The hostname is resolved once; EVERY resolved
 * address must pass validation (a single bad record refuses the dial, which closes the DNS
 * rebinding window); the connection is then made to the validated IP.
 */
export async function connectDirect(host: string, port: number, opts: DirectConnectOptions = {}): Promise<net.Socket> {
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error("invalid port")
  if (port === 25) throw new Error("direct exit: port 25 is blocked")
  const h = host.trim()
  if (!h) throw new Error("empty host")
  const policy = opts.policy ?? strictDirectPolicy()

  let addresses: string[]
  if (isIP(h)) {
    addresses = [h] // literal IP: no DNS involved
  } else {
    addresses = await policy.lookup(h) // resolve ONCE
  }
  if (!addresses.length) throw new Error("no addresses")
  for (const a of addresses) {
    if (policy.blocked(a)) throw new Error("direct exit: blocked destination")
    if (await policy.own(a)) throw new Error("direct exit: blocked destination")
  }
  const target = addresses[0]

  return new Promise<net.Socket>((resolve, reject) => {
    const sock = net.connect({ host: target, port, noDelay: true })
    const timer = setTimeout(() => sock.destroy(new Error("direct connect timeout")), DIRECT_CONNECT_TIMEOUT_MS)
    sock.once("connect", () => {
      clearTimeout(timer)
      resolve(sock)
    })
    sock.once("error", (err) => {
      clearTimeout(timer)
      reject(err)
    })
  })
}
