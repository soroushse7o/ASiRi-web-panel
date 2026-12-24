import { test } from "node:test"
import assert from "node:assert/strict"
import { execFileSync } from "node:child_process"
import { mkdtempSync, readFileSync } from "node:fs"
import http from "node:http"
import https from "node:https"
import net from "node:net"
import os from "node:os"
import path from "node:path"
import { probeExitOverGateway, parseEchoIp } from "../web/lib/probe-exit.ts"

const tmp = mkdtempSync(path.join(os.tmpdir(), "asiri-probe-"))
const keyPath = path.join(tmp, "key.pem")
const certPath = path.join(tmp, "cert.pem")
execFileSync("openssl", ["req", "-x509", "-newkey", "rsa:2048", "-nodes", "-keyout", keyPath, "-out", certPath, "-days", "1", "-subj", "/CN=127.0.0.1", "-addext", "subjectAltName=IP:127.0.0.1"])

function startEcho(body: string): Promise<{ port: number; close: () => void }> {
  const server = https.createServer({ key: readFileSync(keyPath), cert: readFileSync(certPath) }, (_req, res) => {
    res.setHeader("Content-Type", "text/plain")
    res.end(body)
  })
  return new Promise((resolve) => {
    server.listen(0, "127.0.0.1", () => resolve({ port: (server.address() as net.AddressInfo).port, close: () => server.close() }))
  })
}

function startProxy(opts: { target: (port: number) => net.Socket; status?: number }): Promise<{ port: number; close: () => void }> {
  const server = http.createServer()
  server.on("connect", (req, socket) => {
    const status = opts.status ?? 200
    if (status !== 200) {
      socket.write(`HTTP/1.1 ${status} Bad Gateway\r\nContent-Length: 0\r\nConnection: close\r\n\r\n`)
      socket.end()
      return
    }
    const port = Number((req.url ?? "").split(":")[1])
    socket.write("HTTP/1.1 200 Connection established\r\n\r\n")
    const upstream = opts.target(port)
    upstream.pipe(socket)
    socket.pipe(upstream)
  })
  return new Promise((resolve) => {
    server.listen(0, "127.0.0.1", () => resolve({ port: (server.address() as net.AddressInfo).port, close: () => server.close() }))
  })
}

test("parseEchoIp accepts only IP literals", () => {
  assert.equal(parseEchoIp("127.0.0.1\n"), "127.0.0.1")
  assert.equal(parseEchoIp("::1\n"), "::1")
  assert.equal(parseEchoIp("hello world\n"), null)
  assert.equal(parseEchoIp("127.0.0.1; rm -rf /\n"), null)
})

test("probeExitOverGateway returns the IP seen through the gateway", async () => {
  const echo = await startEcho("127.0.0.1\n")
  const proxy = await startProxy({ target: (port) => net.connect(port, "127.0.0.1") })
  try {
    const result = await probeExitOverGateway({
      gatewayPort: proxy.port,
      username: "user",
      password: "pass",
      target: { host: "localhost", port: echo.port },
      rejectUnauthorized: false,
      timeoutMs: 5000,
    })
    assert.equal(result.ok, true, result.error)
    assert.equal(result.ip, "127.0.0.1")
    assert.ok(result.ms < 5000)
  } finally {
    proxy.close()
    echo.close()
  }
})

test("probeExitOverGateway reports a refused CONNECT", async () => {
  const proxy = await startProxy({ target: (port) => net.connect(port, "127.0.0.1"), status: 502 })
  try {
    const result = await probeExitOverGateway({
      gatewayPort: proxy.port,
      username: "user",
      password: "pass",
      target: { host: "localhost", port: 8443 },
      timeoutMs: 3000,
    })
    assert.equal(result.ok, false)
    assert.match(result.error ?? "", /502/)
  } finally {
    proxy.close()
  }
})

test("probeExitOverGateway fails when the body is not an IP", async () => {
  const echo = await startEcho("not an ip")
  const proxy = await startProxy({ target: (port) => net.connect(port, "127.0.0.1") })
  try {
    const result = await probeExitOverGateway({
      gatewayPort: proxy.port,
      username: "user",
      password: "pass",
      target: { host: "localhost", port: echo.port },
      rejectUnauthorized: false,
      timeoutMs: 5000,
    })
    assert.equal(result.ok, false)
    assert.match(result.error ?? "", /IP address/)
  } finally {
    proxy.close()
    echo.close()
  }
})
