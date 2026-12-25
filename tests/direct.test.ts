// Direct-exit tests: credential-to-exit selection for every protocol, blocked ranges, DNS rebinding,
// direct working with the tunnel down, warp failing closed, and DIRECT_EXIT off = old behavior.
// Everything runs against local sockets; the "direct" dials use a test policy that allows loopback
// (the strict production policy refuses loopback — asserted separately).
import assert from "node:assert/strict"
import { promises as dns } from "node:dns"
import net from "node:net"
import { after, test } from "node:test"
import { connectDirect, directIpBlocked, resetDirectOwnCache, type DirectPolicy } from "../web/lib/direct.ts"
import { createSsCodec, dial, exitForUsername, handleClient, type GatewayContext } from "../web/lib/gateway.ts"
import { deriveInbound, deriveInboundDirect, parseRequestHeader } from "../web/lib/inbound.ts"
import { buildLinks, deriveSsDirectPassword, directExitEnabled, directUsername } from "../web/lib/relay.ts"

const USER = "user1"
const PASS = "pass1234"
const DIRECT_USER = directUsername(USER)
const DIRECT_SS = deriveSsDirectPassword(USER, PASS)
const CIPHER = "chacha20-ietf-poly1305" as const

/** Test policy: range checks permissive (or strict per test), loopback allowed for the direct dial. */
function testPolicy(blocked: (ip: string) => boolean = () => false, lookup?: (host: string) => Promise<string[]>): DirectPolicy {
  return {
    blocked,
    own: async () => false,
    lookup: lookup ?? ((host) => dns.lookup(host, { all: true }).then((all) => all.map((a) => a.address))),
  }
}

function makeCtx(over: Partial<GatewayContext> = {}): GatewayContext {
  return {
    username: USER,
    password: PASS,
    upstreamPort: null,
    protocols: ["socks", "http", "ss"],
    ssCipher: CIPHER,
    directEnabled: false,
    directUsername: null,
    ssDirectPassword: null,
    onAuthFailure: async () => {},
    ...over,
  }
}

/** A gateway listener bound to loopback that runs handleClient with the given context. */
async function startGateway(ctx: GatewayContext) {
  const server = net.createServer()
  server.on("connection", (sock) => {
    sock.on("error", () => sock.destroy())
    handleClient(sock, "test", ctx).catch(() => sock.destroy())
  })
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r))
  return { port: (server.address() as net.AddressInfo).port, close: () => new Promise<void>((r) => { server.close(); server.closeAllConnections?.(); r() }) }
}

/** Fake Aether SOCKS5 that really connects to the requested target; counts connections. */
async function startCountingUpstream() {
  let connections = 0
  const server = net.createServer((sock) => {
    connections += 1
    sock.on("error", () => {})
    let stage = 0
    let buf = Buffer.alloc(0)
    const onData = (d: Buffer) => {
      buf = Buffer.concat([buf, d])
      if (stage === 0 && buf.length >= 3) {
        sock.write(Buffer.from([5, 0]))
        buf = buf.subarray(3)
        stage = 1
      }
      if (stage === 1 && buf.length >= 4) {
        let host = ""
        let off = 0
        if (buf[3] === 1 && buf.length >= 10) {
          host = [...buf.subarray(4, 8)].join(".")
          off = 8
        } else if (buf[3] === 3 && buf.length >= 5 + buf[4] + 2) {
          host = buf.subarray(5, 5 + buf[4]).toString()
          off = 5 + buf[4]
        } else return
        const port = buf.readUInt16BE(off)
        const rest = buf.subarray(off + 2)
        stage = 2
        sock.off("data", onData)
        const target = net.connect(port, host === "127.0.0.1" ? "127.0.0.1" : host)
        target.on("error", () => {
          sock.write(Buffer.from([5, 5, 0, 1, 0, 0, 0, 0, 0, 0]))
          sock.end()
        })
        target.once("connect", () => {
          sock.write(Buffer.from([5, 0, 0, 1, 0, 0, 0, 0, 0, 0]))
          if (rest.length) target.write(rest)
          sock.pipe(target)
          target.pipe(sock)
        })
        sock.on("close", () => target.destroy())
        target.on("close", () => sock.destroy())
      }
    }
    sock.on("data", onData)
    const _onData = onData
  })
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r))
  return { port: (server.address() as net.AddressInfo).port, count: () => connections, close: () => new Promise<void>((r) => server.close(() => r())) }
}

async function startEcho() {
  const server = net.createServer((sock) => {
    sock.on("error", () => {})
    sock.pipe(sock)
  })
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r))
  return { port: (server.address() as net.AddressInfo).port, close: () => new Promise<void>((r) => { server.close(); server.closeAllConnections?.(); r() }) }
}

/** Collects everything the socket sends within `ms`, then destroys it. */
function readAll(sock: net.Socket, ms = 3000): Promise<Buffer> {
  return new Promise((resolve) => {
    const chunks: Buffer[] = []
    const timer = setTimeout(() => {
      sock.destroy()
      resolve(Buffer.concat(chunks))
    }, ms)
    sock.on("data", (d: Buffer) => chunks.push(d))
    sock.on("close", () => {
      clearTimeout(timer)
      resolve(Buffer.concat(chunks))
    })
    sock.on("error", () => {
      clearTimeout(timer)
      resolve(Buffer.concat(chunks))
    })
  })
}

/**
 * SOCKS5 login + CONNECT. Resolves with the last bytes received (auth status, or the CONNECT reply)
 * and the socket; rejects after 5s when the server never answers (e.g. dropped by handleClient).
 */
function socksConnect(port: number, user: string, pass: string, host: string, targetPort: number): Promise<{ reply: Buffer; sock: net.Socket }> {
  return new Promise((resolve, reject) => {
    const sock = net.connect(port, "127.0.0.1")
    let stage = 0
    let reply = Buffer.alloc(0)
    const timer = setTimeout(() => {
      sock.destroy()
      reject(new Error("socks5: no reply (connection dropped)"))
    }, 5000)
    const finish = (r: Buffer) => {
      clearTimeout(timer)
      resolve({ reply: r, sock })
    }
    sock.on("error", (err) => {
      clearTimeout(timer)
      reject(err)
    })
    sock.on("connect", () => sock.write(Buffer.from([5, 1, 2])))
    sock.on("data", (d: Buffer) => {
      if (stage === 0) {
        if (d[0] !== 5 || d[1] !== 2) return reject(new Error(`bad greeting reply: ${d.subarray(0, 2).toString("hex")}`))
        stage = 1
        sock.write(Buffer.concat([Buffer.from([1, user.length]), Buffer.from(user), Buffer.from([pass.length]), Buffer.from(pass)]))
        return
      }
      if (stage === 1) {
        if (d[1] !== 0) {
          sock.destroy()
          return finish(d)
        }
        stage = 2
        const name = Buffer.from(host)
        const pb = Buffer.alloc(2)
        pb.writeUInt16BE(targetPort)
        sock.write(Buffer.concat([Buffer.from([5, 1, 0, 3, name.length]), name, pb]))
        return
      }
      reply = Buffer.concat([reply, d])
      if (reply.length >= 10) finish(reply)
    })
  })
}

/** Shadowsocks request for host:port + payload, sealed with `password`. */
function ssRequest(password: string, host: string, port: number, payload = "ping"): Buffer {
  const enc = createSsCodec(CIPHER, password).encryptor()
  const name = Buffer.from(host)
  const pb = Buffer.alloc(2)
  pb.writeUInt16BE(port)
  return enc.seal(Buffer.concat([Buffer.from([3, name.length]), name, pb, Buffer.from(payload)]))
}

const cleanup: Array<() => Promise<void>> = []
after(async () => {
  for (const fn of cleanup.reverse()) await fn().catch(() => {})
})

// ---------------------------------------------------------------------------------------------------------
// Flag + blocked ranges + DNS rebinding
// ---------------------------------------------------------------------------------------------------------

test("DIRECT_EXIT flag parsing", () => {
  assert.equal(directExitEnabled({ DIRECT_EXIT: "1" }), true)
  assert.equal(directExitEnabled({ DIRECT_EXIT: "true" }), true)
  assert.equal(directExitEnabled({ DIRECT_EXIT: "ON" }), true)
  assert.equal(directExitEnabled({ DIRECT_EXIT: "0" }), false)
  assert.equal(directExitEnabled({ DIRECT_EXIT: "" }), false)
  assert.equal(directExitEnabled({}), false)
  assert.equal(directUsername(USER), "user1-direct")
})

test("direct: blocked IP ranges (IPv4 + IPv6 + v4-mapped)", () => {
  const blocked = [
    "0.0.0.0", "0.1.2.3",
    "10.0.0.1", "127.0.0.1", "127.255.255.255",
    "169.254.0.1", "169.254.169.254",
    "172.16.0.1", "172.31.255.1",
    "192.168.1.1", "192.0.0.1", "192.0.2.1", "192.88.177.1",
    "198.18.0.1", "198.19.255.1", "198.51.100.1", "203.0.113.1",
    "100.64.0.1", "100.127.255.1",
    "224.0.0.1", "239.9.9.9", "240.0.0.1", "255.255.255.255",
    "::", "::1", "fe80::1", "febf::1", "fc00::1", "fd12:3456::1",
    "ff02::1", "ff00::42",
    "2001:db8::1", "2001:10::1", "2001:20::1", "2001:2::1", "2001::1",
    "64:ff9b::127.0.0.1", "64:ff9b:1::ab", "64:ff9b::a00:1",
    "::ffff:127.0.0.1", "::ffff:10.0.0.1", "::127.0.0.1",
    "2002:0a00:0001::", "100::", "5f00::1", "not-an-ip",
  ]
  for (const ip of blocked) assert.equal(directIpBlocked(ip), true, `expected ${ip} blocked`)
  const allowed = ["1.1.1.1", "8.8.8.8", "93.184.216.34", "172.32.0.1", "100.128.0.1", "198.20.0.1",
    "2606:4700:4700::1111", "2a00:1450:4001::1", "64:ff9b::808:808", "2002:0808:0808::", "::ffff:8.8.8.8"]
  for (const ip of allowed) assert.equal(directIpBlocked(ip), false, `expected ${ip} allowed`)
})

test("direct: connectDirect refuses port 25 before any dialing", async () => {
  await assert.rejects(connectDirect("93.184.216.34", 25, { policy: testPolicy() }), /port 25/)
})

test("direct: DNS rebinding — every resolved address validated, dial goes to the validated IP", async () => {
  const echo = await startEcho()
  cleanup.push(echo.close)

  // one public + one private record -> refused, nothing dialed
  await assert.rejects(
    connectDirect("evil.example", echo.port, {
      policy: testPolicy(directIpBlocked, async () => ["93.184.216.34", "127.0.0.1"]),
    }),
    /blocked/,
  )

  // the resolved address is the server itself (own) -> refused
  await assert.rejects(
    connectDirect("me.example", echo.port, {
      policy: { blocked: () => false, own: async (ip) => ip === "127.0.0.1", lookup: async () => ["127.0.0.1"] },
    }),
    /blocked/,
  )

  // clean resolution: connects to the validated address, resolving exactly once
  let lookups = 0
  const sock = await connectDirect("echo.example", echo.port, {
    policy: testPolicy(() => false, async () => {
      lookups += 1
      return ["127.0.0.1"]
    }),
  })
  assert.equal(lookups, 1)
  // the socket is already connected (connectDirect resolves on connect), so write right away
  sock.write("hi")
  const echoed = await readAll(sock, 3000)
  assert.equal(echoed.toString(), "hi")
  sock.destroy()

  // literal IPs skip DNS but are still validated (and loopback is blocked by the strict ranges)
  await assert.rejects(
    connectDirect("127.0.0.1", echo.port, {
      policy: testPolicy(directIpBlocked, async () => {
        throw new Error("must not resolve literal IPs")
      }),
    }),
    /blocked/,
  )
})

// ---------------------------------------------------------------------------------------------------------
// dial() + exitForUsername units
// ---------------------------------------------------------------------------------------------------------

test("dial: warp requires the tunnel (fail closed), direct requires the flag", async () => {
  const opts = { upstreamPort: null, directEnabled: false }
  await assert.rejects(dial("warp", "example.com", 443, opts), /unavailable/)
  await assert.rejects(dial("direct", "127.0.0.1", 80, opts), /disabled/)
  // port 25 is refused for direct even with a permissive policy
  await assert.rejects(dial("direct", "1.2.3.4", 25, { upstreamPort: null, directEnabled: true, directPolicy: testPolicy() }), /port 25/)
})

test("dial: direct blocks loopback/private/link-local destinations under the strict policy", async () => {
  resetDirectOwnCache()
  for (const ip of ["127.0.0.1", "10.0.0.1", "169.254.169.254", "::1", "fe80::1"]) {
    await assert.rejects(dial("direct", ip, 8080, { upstreamPort: null, directEnabled: true }), /blocked/, `${ip} must be blocked`)
  }
})

test("exitForUsername: the username selects the exit", () => {
  const ctx = { username: USER, directEnabled: true, directUsername: DIRECT_USER }
  assert.equal(exitForUsername(USER, ctx), "warp")
  assert.equal(exitForUsername(DIRECT_USER, ctx), "direct")
  assert.equal(exitForUsername("user1-other", ctx), null)
  assert.equal(exitForUsername(DIRECT_USER, { ...ctx, directEnabled: false, directUsername: null }), null)
})

// ---------------------------------------------------------------------------------------------------------
// SOCKS5 + HTTP: credential -> exit, tunnel down, flag off
// ---------------------------------------------------------------------------------------------------------

test("gateway SOCKS5: username selects warp/direct; warp fails closed when the tunnel is down", async () => {
  const upstream = await startCountingUpstream()
  cleanup.push(upstream.close)
  const echo = await startEcho()
  cleanup.push(echo.close)

  // direct on, tunnel UP
  const up = await startGateway(makeCtx({ upstreamPort: upstream.port, directEnabled: true, directUsername: DIRECT_USER, ssDirectPassword: DIRECT_SS, directPolicy: testPolicy() }))
  cleanup.push(up.close)

  const warp = await socksConnect(up.port, USER, PASS, "127.0.0.1", echo.port)
  assert.equal(warp.reply[1], 0, "warp CONNECT succeeds")
  const warpData = await new Promise<Buffer>((r) => {
    warp.sock.write("ping")
    warp.sock.once("data", (d: Buffer) => r(d))
  })
  assert.equal(warpData.toString(), "ping")
  assert.equal(upstream.count(), 1, "warp went through the Aether upstream")
  warp.sock.destroy()

  const direct = await socksConnect(up.port, DIRECT_USER, PASS, "127.0.0.1", echo.port)
  assert.equal(direct.reply[1], 0, "direct CONNECT succeeds")
  const directData = await new Promise<Buffer>((r) => {
    direct.sock.write("pong")
    direct.sock.once("data", (d: Buffer) => r(d))
  })
  assert.equal(directData.toString(), "pong")
  assert.equal(upstream.count(), 1, "direct did NOT go through the Aether upstream")
  direct.sock.destroy()

  // wrong password -> auth failure
  const bad = await socksConnect(up.port, DIRECT_USER, "wrong-password", "127.0.0.1", echo.port)
  assert.equal(bad.reply[1], 1, "wrong password refused")
  assert.equal(upstream.count(), 1)

  // tunnel DOWN: direct keeps working, warp fails closed (no silent fallback)
  const down = await startGateway(makeCtx({ upstreamPort: null, directEnabled: true, directUsername: DIRECT_USER, ssDirectPassword: DIRECT_SS, directPolicy: testPolicy() }))
  cleanup.push(down.close)
  const d2 = await socksConnect(down.port, DIRECT_USER, PASS, "127.0.0.1", echo.port)
  assert.equal(d2.reply[1], 0, "direct works with the tunnel down")
  const d2data = await new Promise<Buffer>((r) => {
    d2.sock.write("hello")
    d2.sock.once("data", (x: Buffer) => r(x))
  })
  assert.equal(d2data.toString(), "hello")
  d2.sock.destroy()

  const w2 = await socksConnect(down.port, USER, PASS, "127.0.0.1", echo.port)
  assert.equal(w2.reply[1], 1, "warp fails closed when the tunnel is down")
  w2.sock.destroy()

  // flag OFF + tunnel down: handleClient drops the connection immediately (old behavior)
  const off = await startGateway(makeCtx({ upstreamPort: null }))
  cleanup.push(off.close)
  await assert.rejects(socksConnect(off.port, DIRECT_USER, PASS, "127.0.0.1", echo.port), /no reply/)
})

test("gateway HTTP CONNECT: Basic-auth username selects warp/direct; 407 on unknown", async () => {
  const upstream = await startCountingUpstream()
  cleanup.push(upstream.close)
  const echo = await startEcho()
  cleanup.push(echo.close)
  const gw = await startGateway(makeCtx({ upstreamPort: upstream.port, directEnabled: true, directUsername: DIRECT_USER, ssDirectPassword: DIRECT_SS, directPolicy: testPolicy() }))
  cleanup.push(gw.close)

  const httpConnect = (user: string) =>
    new Promise<{ status: string; data: Buffer }>((resolve, reject) => {
      const sock = net.connect(gw.port, "127.0.0.1")
      sock.on("error", reject)
      sock.on("connect", () => {
        const auth = Buffer.from(`${user}:${PASS}`).toString("base64")
        sock.write(`CONNECT 127.0.0.1:${echo.port} HTTP/1.1\r\nHost: 127.0.0.1:${echo.port}\r\nProxy-Authorization: Basic ${auth}\r\n\r\n`)
      })
      let buf = Buffer.alloc(0)
      sock.on("data", (d: Buffer) => {
        buf = Buffer.concat([buf, d])
        const end = buf.indexOf("\r\n\r\n")
        if (end < 0) return
        const status = buf.subarray(0, buf.indexOf("\r\n")).toString("latin1")
        const rest = buf.subarray(end + 4)
        if (/ 200 /.test(status)) {
          sock.write("ping")
          sock.once("data", (r2: Buffer) => {
            resolve({ status, data: rest.length ? rest : r2 })
            sock.destroy()
          })
        } else {
          resolve({ status, data: buf })
          sock.destroy()
        }
      })
    })

  const warp = await httpConnect(USER)
  assert.match(warp.status, /200/)
  assert.equal(warp.data.toString(), "ping")
  assert.equal(upstream.count(), 1)

  const direct = await httpConnect(DIRECT_USER)
  assert.match(direct.status, /200/)
  assert.equal(direct.data.toString(), "ping")
  assert.equal(upstream.count(), 1, "direct did not touch the Aether upstream")

  const bad = await httpConnect("who-else")
  assert.match(bad.status, /407/)
  assert.equal(upstream.count(), 1)
})

/** Fake Aether SOCKS5 that pipes to the requested target. */
async function startPipeUpstream() {
  let connections = 0
  const server = net.createServer((sock) => {
    connections += 1
    sock.on("error", () => {})
    let stage = 0
    let buf = Buffer.alloc(0)
    const onData = (d: Buffer) => {
      buf = Buffer.concat([buf, d])
      if (stage === 0 && buf.length >= 3) {
        sock.write(Buffer.from([5, 0]))
        buf = buf.subarray(3)
        stage = 1
      }
      if (stage === 1 && buf.length >= 4) {
        let host = ""
        let off = 0
        if (buf[3] === 1 && buf.length >= 10) {
          host = [...buf.subarray(4, 8)].join(".")
          off = 8
        } else if (buf[3] === 3 && buf.length >= 5 + buf[4] + 2) {
          host = buf.subarray(5, 5 + buf[4]).toString()
          off = 5 + buf[4]
        } else return
        const port = buf.readUInt16BE(off)
        const rest = buf.subarray(off + 2)
        stage = 2
        sock.off("data", onData)
        const target = net.connect(port, host === "127.0.0.1" ? "127.0.0.1" : host)
        target.on("error", () => {
          sock.write(Buffer.from([5, 5, 0, 1, 0, 0, 0, 0, 0, 0]))
          sock.end()
        })
        target.once("connect", () => {
          sock.write(Buffer.from([5, 0, 0, 1, 0, 0, 0, 0, 0, 0]))
          if (rest.length) target.write(rest)
          sock.pipe(target)
          target.pipe(sock)
        })
        sock.on("close", () => target.destroy())
        target.on("close", () => sock.destroy())
      }
    }
    sock.on("data", onData)
  })
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r))
  return { port: (server.address() as net.AddressInfo).port, count: () => connections, close: () => new Promise<void>((r) => server.close(() => r())) }
}

/** HTTP proxy (absolute-form) roundtrip through the gateway */
function startHttpEcho() {
  const server = net.createServer((sock) => {
    sock.on("error", () => {})
    let buf = Buffer.alloc(0)
    sock.on("data", (d) => {
      buf = Buffer.concat([buf, d])
      const headEnd = buf.indexOf("\r\n\r\n")
      if (headEnd < 0) return
      const head = buf.subarray(0, headEnd).toString("latin1")
      const cl = Number.parseInt((head.split("\r\n").find((l) => /^content-length:/i.test(l)) ?? "").split(":")[1] ?? "0", 10) || 0
      if (buf.length < headEnd + 4 + cl) return
      const body = buf.subarray(headEnd + 4, headEnd + 4 + cl).toString("latin1")
      const payload = `${head}\r\nbody=${body}`
      sock.write(
        `HTTP/1.1 200 OK\r\nContent-Type: text/plain\r\nContent-Length: ${Buffer.byteLength(payload)}\r\nConnection: close\r\n\r\n${payload}`,
      )
      sock.destroy()
    })
  })
  return new Promise<{ port: number; close: () => Promise<void> }>((resolve) => {
    server.listen(0, "127.0.0.1", () =>
      resolve({ port: (server.address() as net.AddressInfo).port, close: () => new Promise<void>((r) => { server.close(); server.closeAllConnections?.(); r() }) }),
    )
  })
}

function throughProxy(gwPort: number, raw: string, until = "\r\n\r\n", timeoutMs = 5000): Promise<string> {
  return new Promise((resolve, reject) => {
    const sock = net.connect(gwPort, "127.0.0.1")
    let buf = ""
    const timer = setTimeout(() => {
      sock.destroy()
      reject(new Error(`timeout waiting for the proxy (got: ${JSON.stringify(buf.slice(0, 200))})`))
    }, timeoutMs)
    const done = () => {
      clearTimeout(timer)
      resolve(buf)
    }
    sock.on("error", reject)
    sock.on("connect", () => sock.write(raw))
    sock.on("data", (d) => {
      buf += d.toString("latin1")
      if (buf.includes(until)) done()
    })
    sock.on("close", done)
    sock.on("end", done)
  })
}

test("gateway HTTP proxy: absolute-form GET/POST are forwarded; 407 without auth; 405 for https", async () => {
  const upstream = await startPipeUpstream()
  cleanup.push(upstream.close)
  const echo = await startHttpEcho()
  cleanup.push(echo.close)
  const gw = await startGateway(makeCtx({ upstreamPort: upstream.port, directEnabled: false, protocols: ["socks", "http"] }))
  cleanup.push(gw.close)

  const auth = Buffer.from(`${USER}:${PASS}`).toString("base64")

  const get = await throughProxy(
    gw.port,
    `GET http://127.0.0.1:${echo.port}/hello?x=1 HTTP/1.1\r\nHost: 127.0.0.1:${echo.port}\r\nProxy-Authorization: Basic ${auth}\r\n\r\n`,
  )
  assert.match(get, /^HTTP\/1\.1 200/)
  assert.match(get, /GET \/hello\?x=1 HTTP\/1\.1/ )
  assert.equal(upstream.count(), 1)

  const post = await throughProxy(
    gw.port,
    `POST http://127.0.0.1:${echo.port}/submit HTTP/1.1\r\nHost: 127.0.0.1:${echo.port}\r\nContent-Length: 12\r\nProxy-Authorization: Basic ${auth}\r\n\r\nbody-payload`,
  )
  assert.match(post, /^HTTP\/1\.1 200/)
  assert.match(post, /POST \/submit HTTP\/1\.1/ )
  assert.match(post, /body=body-payload/ )
  assert.equal(upstream.count(), 2)

  const noAuth = await throughProxy(gw.port, `GET http://127.0.0.1:${echo.port}/ HTTP/1.1\r\nHost: 127.0.0.1:${echo.port}\r\n\r\n`)
  assert.match(noAuth, /407/)

  const https = await throughProxy(
    gw.port,
    `GET https://example.com/ HTTP/1.1\r\nHost: example.com\r\nProxy-Authorization: Basic ${auth}\r\n\r\n`,
  )
  assert.match(https, /405/)

  assert.equal(upstream.count(), 2, "407 and 405 must not dial")
})

// ---------------------------------------------------------------------------------------------------------
// Shadowsocks: the key authenticating the first AEAD chunk picks the exit; no dial before auth
// ---------------------------------------------------------------------------------------------------------

/** Full SS roundtrip: seal with `password`, expect the echo payload sealed back with the same key. */
function ssRoundtrip2(gwPort: number, echoPort: number, password: string, ms = 4000): Promise<string> {
  return new Promise((resolve, reject) => {
    const sock = net.connect(gwPort, "127.0.0.1")
    sock.on("error", reject)
    const dec = createSsCodec(CIPHER, password).decryptor()
    const timer = setTimeout(() => {
      sock.destroy()
      reject(new Error("ss roundtrip timeout"))
    }, ms)
    sock.on("data", (d: Buffer) => {
      try {
        const pieces = dec.feed(d)
        if (pieces.length) {
          clearTimeout(timer)
          resolve(Buffer.concat(pieces).toString())
          sock.destroy()
        }
      } catch (err) {
        clearTimeout(timer)
        sock.destroy()
        reject(err as Error)
      }
    })
    sock.on("connect", () => sock.write(ssRequest(password, "127.0.0.1", echoPort, "ping-echo")))
  })
}

test("gateway Shadowsocks: the key authenticating the first AEAD chunk picks the exit", async () => {
  const upstream = await startCountingUpstream()
  cleanup.push(upstream.close)
  const echo = await startEcho()
  cleanup.push(echo.close)
  const gw = await startGateway(makeCtx({ upstreamPort: upstream.port, directEnabled: true, directUsername: DIRECT_USER, ssDirectPassword: DIRECT_SS, directPolicy: testPolicy() }))
  cleanup.push(gw.close)

  // warp key -> through the Aether upstream
  assert.equal(await ssRoundtrip2(gw.port, echo.port, PASS), "ping-echo")
  assert.equal(upstream.count(), 1, "warp key dialed through the upstream")

  // direct key -> straight from the server, upstream untouched
  assert.equal(await ssRoundtrip2(gw.port, echo.port, DIRECT_SS), "ping-echo")
  assert.equal(upstream.count(), 1, "direct key did NOT use the upstream")

  // wrong key -> silent drop, nothing dialed at all
  const badSock = net.connect(gw.port, "127.0.0.1")
  badSock.write(ssRequest("totally-wrong-password", "127.0.0.1", echo.port, "ping"))
  const badRead = await readAll(badSock, 4000)
  assert.equal(badRead.length, 0, "no reply to a wrong key")
  assert.equal(upstream.count(), 1, "never dialed before authentication succeeded")
})

test("gateway Shadowsocks: tunnel down — direct key works, warp key fails silently", async () => {
  const echo = await startEcho()
  cleanup.push(echo.close)
  const gw = await startGateway(makeCtx({ upstreamPort: null, directEnabled: true, directUsername: DIRECT_USER, ssDirectPassword: DIRECT_SS, directPolicy: testPolicy() }))
  cleanup.push(gw.close)

  assert.equal(await ssRoundtrip2(gw.port, echo.port, DIRECT_SS), "ping-echo", "direct SS works with the tunnel down")

  const wSock = net.connect(gw.port, "127.0.0.1")
  wSock.write(ssRequest(PASS, "127.0.0.1", echo.port, "ping"))
  const wRead = await readAll(wSock, 4000)
  assert.equal(wRead.length, 0, "warp key gets nothing while the tunnel is down (fail closed)")
})

test("gateway Shadowsocks: flag off = only the share password works (old behavior)", async () => {
  const upstream = await startCountingUpstream()
  cleanup.push(upstream.close)
  const echo = await startEcho()
  cleanup.push(echo.close)
  const gw = await startGateway(makeCtx({ upstreamPort: upstream.port }))
  cleanup.push(gw.close)

  assert.equal(await ssRoundtrip2(gw.port, echo.port, PASS), "ping-echo", "warp key works with the flag off")

  const bad = net.connect(gw.port, "127.0.0.1")
  bad.write(ssRequest(DIRECT_SS, "127.0.0.1", echo.port, "ping"))
  const badRead = await readAll(bad, 4000)
  assert.equal(badRead.length, 0, "direct key rejected while the flag is off")
  assert.equal(upstream.count(), 1)
})

// ---------------------------------------------------------------------------------------------------------
// VLESS / Trojan over WebSocket: the UUID / Trojan password selects the exit
// ---------------------------------------------------------------------------------------------------------

function vlessHeader(ident: { uuid: string }, host = "example.com", port = 443): Buffer {
  return Buffer.concat([
    Buffer.from([0]),
    Buffer.from(ident.uuid.replace(/-/g, ""), "hex"),
    Buffer.from([0, 1]), // addons len, cmd = TCP
    Buffer.from([port >> 8, port & 255]), // port (the parser reads port before ATYP)
    Buffer.from([2, host.length]), // ATYP = domain, host length
    Buffer.from(host),
  ])
}

function trojanHeader(ident: { trojanHash: string }, host = "example.com", port = 443): Buffer {
  return Buffer.concat([
    Buffer.from(ident.trojanHash, "latin1"),
    Buffer.from("\r\n"),
    Buffer.from([1, 3]), // CONNECT, ATYP = domain
    Buffer.from([host.length]),
    Buffer.from(host),
    Buffer.from([port >> 8, port & 255]),
    Buffer.from("\r\n"),
  ])
}

test("inbound: parseRequestHeader maps each identity to its exit", () => {
  const warp = deriveInbound(USER, PASS, null)
  const direct = deriveInboundDirect(USER, PASS, null)
  const targets = [
    { ident: warp, exit: "warp" as const },
    { ident: direct, exit: "direct" as const },
  ]
  const allow = { vless: true, trojan: true }

  const w = parseRequestHeader(vlessHeader(warp), targets, allow)
  assert.equal(w?.ok && w.exit, "warp")
  assert.deepEqual(w?.ok && w.target, { host: "example.com", port: 443 })

  const d = parseRequestHeader(vlessHeader(direct), targets, allow)
  assert.equal(d?.ok && d.exit, "direct")
  assert.deepEqual(d?.ok && d.target, { host: "example.com", port: 443 })

  const tw = parseRequestHeader(trojanHeader(warp), targets, allow)
  assert.equal(tw?.ok && tw.exit, "warp")
  const td = parseRequestHeader(trojanHeader(direct), targets, allow)
  assert.equal(td?.ok && td.exit, "direct")

  // unknown UUID / Trojan password -> rejected, never falling back to the other exit
  const stranger = deriveInbound("someone", "else", null)
  assert.equal(parseRequestHeader(vlessHeader(stranger), targets, allow)?.ok, false)
  assert.equal(parseRequestHeader(trojanHeader(stranger), targets, allow)?.ok, false)

  // flag off: only the warp identity is offered, so the direct credentials are simply unknown
  const single = [{ ident: warp, exit: "warp" as const }]
  assert.equal(parseRequestHeader(vlessHeader(direct), single, allow)?.ok, false)
  assert.equal(parseRequestHeader(trojanHeader(direct), single, allow)?.ok, false)
})

test("inbound links: warp links byte-identical to before; direct links carry ASiRi-Direct names", async () => {
  const { buildInboundLinks } = await import("../web/lib/inbound.ts")
  const warp = deriveInbound(USER, PASS, null)
  const direct = deriveInboundDirect(USER, PASS, null)
  const cfg = { enabled: true, vless: true, trojan: true, path: null, publicHost: "p.example", publicPort: 443, tls: true, warnings: [] }

  const before = buildInboundLinks(cfg, [{ ident: warp, exit: "warp" }]) // what the flag-off build produces
  const both = buildInboundLinks(cfg, [
    { ident: warp, exit: "warp" },
    { ident: direct, exit: "direct" },
  ])
  assert.equal(both.length, 4)
  assert.deepEqual(both[0].uri, before[0].uri, "warp vless link unchanged")
  assert.deepEqual(both[1].uri, before[1].uri, "warp trojan link unchanged")
  assert.ok(both[2].uri.startsWith(`vless://${direct.uuid}@`))
  assert.ok(both[2].uri.includes("#ASiRi-Direct-VLESS-WS"))
  assert.ok(both[3].uri.includes("#ASiRi-Direct-Trojan-WS"))
  assert.ok(both[0].label.startsWith("WARP"))
  assert.ok(both[2].label.startsWith("Direct"))
  // same path and host: only the credential differs
  assert.equal(direct.path, warp.path)
})

test("relay links: direct TCP links use the -direct username and the derived SS password", () => {
  const warp = buildLinks({ host: "h", port: 1, username: USER, password: PASS, protocols: ["socks", "ss"], name: "ASiRi-Railway" })
  const direct = buildLinks({ host: "h", port: 1, username: DIRECT_USER, password: PASS, ssPassword: DIRECT_SS, protocols: ["socks", "ss"], name: "ASiRi-Direct-Railway", exit: "direct" })

  // flag-off build unchanged: no exit field, plain labels, old fragment
  assert.equal(warp.links.every((l) => l.exit === undefined), true)
  assert.ok(warp.links[0].label.startsWith("SOCKS5"))
  assert.ok(warp.links[0].uri.endsWith("#ASiRi-Railway"))
  assert.ok(warp.links[1].uri.endsWith("#ASiRi-Railway-SS"))

  // direct build: -direct username, derived SS password, ASiRi-Direct-* fragment
  assert.ok(direct.links[0].uri.includes(encodeURIComponent(Buffer.from(`${DIRECT_USER}:${PASS}`).toString("base64"))))
  assert.ok(direct.links[1].uri.includes(Buffer.from(`${CIPHER}:${DIRECT_SS}`).toString("base64url")))
  assert.ok(direct.links[1].uri.endsWith("#ASiRi-Direct-Railway-SS"))
  assert.equal(direct.links[0].exit, "direct")
  assert.ok(direct.links[0].label.startsWith("Direct"))
  assert.notEqual(DIRECT_SS, PASS)
})

// ---------------------------------------------------------------------------------------------------------
// End-to-end: VLESS over WebSocket through handleUpgrade, both exits
// ---------------------------------------------------------------------------------------------------------

import http from "node:http"
import { randomBytes } from "node:crypto"
import { encodeFrame, handleUpgrade, type IncomingMessage } from "../web/lib/inbound.ts"

/** Masked client->server WS frame (clients must mask). */
function clientFrame(opcode: number, payload: Buffer): Buffer {
  const mask = randomBytes(4)
  const masked = Buffer.from(payload.map((b, i) => b ^ mask[i & 3]))
  return Buffer.concat([Buffer.from([0x80 | opcode, 0x80 | payload.length]), mask, masked])
}

/**
 * Production-compatible harness: a real HTTP server whose 'upgrade' event passes (req, socket, head)
 * straight to handleUpgrade, exactly like server.mjs. Returns the listening server.
 */
async function upgradeServer(rt: unknown) {
  const server = http.createServer()
  server.on("upgrade", (req, socket, head) => {
    handleUpgrade(req, socket, head, rt as never)
  })
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r))
  return server
}

test("inbound WebSocket: warp and direct identities reach their exits end-to-end", async () => {
  const { deriveInbound, deriveInboundDirect } = await import("../web/lib/inbound.ts")
  const warp = deriveInbound(USER, PASS, null)
  const direct = deriveInboundDirect(USER, PASS, null)

  const upstream = await startCountingUpstream()
  cleanup.push(upstream.close)
  const echo = await startEcho()
  cleanup.push(echo.close)

  const rt = {
    active: true,
    vless: true,
    trojan: true,
    ident: warp,
    directIdent: direct,
    directPolicy: testPolicy(), // permissive so the local echo is reachable; blocking is covered by the policy tests
    upstreamPort: upstream.port,
    track: () => {},
    onAuthFailure: async () => {},
  }

  const server = await upgradeServer(rt)
  const port = (server.address() as net.AddressInfo).port
  cleanup.push(() => new Promise<void>((r) => server.close(() => r())))

  /** Upgrade, send the VLESS header + payload, return the echoed payload. */
  const run = (ident: { uuid: string; trojanHash: string; path: string }, payload: string, targetPort: number) =>
    new Promise<string>((resolve, reject) => {
      const ws = net.connect(port, "127.0.0.1")
      const timer = setTimeout(() => {
        ws.destroy()
        reject(new Error("ws timeout"))
      }, 3000)
      let upgraded = false
      let buf = Buffer.alloc(0)
      ws.on("data", (d: Buffer) => {
        buf = Buffer.concat([buf, d])
        if (!upgraded && buf.includes("101")) {
          upgraded = true
          // Send the header as a separate packet shortly after the handshake: a pipelining client may
          // present it coalesced (server `head`) or separately. A short delay avoids a Node 26 harness
          // race where the immediate next-tick packet crashes the stream mid-emit.
          setTimeout(() => {
            ws.write(clientFrame(2, vlessHeader(ident as never, "127.0.0.1", targetPort)))
            setTimeout(() => ws.write(clientFrame(2, Buffer.from(payload))), 50)
          }, 400)
        }
        if (upgraded) {
          const start = buf.indexOf(Buffer.from(payload))
          if (start >= 0) {
            clearTimeout(timer)
            ws.destroy()
            resolve(buf.subarray(start, start + payload.length).toString())
          }
        }
      })
      ws.on("error", reject)
      ws.on("connect", () => {
        ws.write("GET " + warp.path + " HTTP/1.1\r\nHost: p.example\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\nSec-WebSocket-Version: 13\r\n\r\n")
      })
    })

  const warpOut = await run(warp, "warp-payload", echo.port)
  assert.equal(warpOut, "warp-payload")
  assert.equal(upstream.count(), 1, "warp identity went through the Aether upstream")

  const directOut = await run(direct, "direct-payload", echo.port)
  assert.equal(directOut, "direct-payload")
  assert.equal(upstream.count(), 1, "direct identity did NOT touch the Aether upstream")
})

test("inbound WebSocket: without a tunnel and without the direct exit the path is dead (404)", async () => {
  const { deriveInbound, handleUpgrade } = await import("../web/lib/inbound.ts")
  const warp = deriveInbound(USER, PASS, null)
  const echo = await startEcho()
  cleanup.push(echo.close)
  const upstream = await startCountingUpstream()
  cleanup.push(upstream.close)

  // flag-off runtime: warp identity only, tunnel down
  const rt = {
    active: true,
    vless: true,
    trojan: true,
    ident: warp,
    directIdent: null,
    upstreamPort: null,
    track: () => {},
    onAuthFailure: async () => {},
  }
  const server = await upgradeServer(rt)
  const port = (server.address() as net.AddressInfo).port
  cleanup.push(() => new Promise<void>((r) => server.close(() => r())))

  const res = await new Promise<string>((resolve, reject) => {
    const ws = net.connect(port, "127.0.0.1")
    ws.on("error", reject)
    ws.on("data", (d: Buffer) => {
      const head = d.subarray(0, d.indexOf("\r\n\r\n")).toString("latin1")
      ws.destroy()
      resolve(head)
    })
    ws.on("connect", () => ws.write("GET " + warp.path + " HTTP/1.1\r\nHost: p.example\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\nSec-WebSocket-Version: 13\r\n\r\n"))
  })
  assert.match(res, /404/)
  assert.equal(upstream.count(), 0)
})
