// Subscription link for V2Ray clients (v2box etc.): returns the active share nodes.
import { randomBytes } from "node:crypto"
import { mkdirSync, readFileSync, writeFileSync } from "node:fs"
import path from "node:path"
import { dataDir } from "./config-store"
import type { RelayLinkInfo, ShareStatus } from "./types"

const FILE = () => path.join(dataDir(), "subscription.json")
const g = globalThis as unknown as { __aetherSubToken?: string }

export function getSubscriptionToken(): string {
  if (g.__aetherSubToken) return g.__aetherSubToken
  try {
    const raw = JSON.parse(readFileSync(FILE(), "utf8")) as { token?: string }
    if (raw.token) {
      g.__aetherSubToken = raw.token
      return raw.token
    }
  } catch {
    /* first run or unreadable */
  }
  const token = randomBytes(32).toString("hex")
  try {
    mkdirSync(path.dirname(FILE()), { recursive: true })
    writeFileSync(FILE(), JSON.stringify({ token, updatedAt: Date.now() }), { mode: 0o600 })
  } catch {
    /* ephemeral or read-only: still valid for this process */
  }
  g.__aetherSubToken = token
  return token
}

/** Node links that V2Ray-style clients can import; SOCKS/HTTP are not subscription nodes. */
export function selectSubscriptionLinks(status: ShareStatus): RelayLinkInfo[] {
  const wanted = new Set(["vless-ws", "trojan-ws", "shadowsocks"])
  const seen = new Set<string>()
  const out: RelayLinkInfo[] = []
  for (const relay of status.relays) {
    if (relay.phase !== "on" && relay.phase !== "pending") continue
    for (const link of relay.links) {
      if (!wanted.has(link.protocol)) continue
      if (seen.has(link.uri)) continue
      seen.add(link.uri)
      out.push(link)
    }
  }
  return out
}

export function formatSubscription(links: RelayLinkInfo[], format: "plain" | "base64"): string {
  const body = links.map((l) => l.uri).join("\n")
  return format === "base64" ? Buffer.from(body).toString("base64") : body
}
