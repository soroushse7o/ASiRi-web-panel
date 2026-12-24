// Probe the exit IP by opening a real CONNECT through the local gateway, upgrading it to TLS and asking an
// IP echo service. The gateway selects the exit from the SOCKS/HTTP username, so this exercises the exact
// path a client uses (including the direct policy). Port 443 only: plain HTTP (80) is blocked on the server.
import net from "node:net"
import tls from "node:tls"

export interface ProbeTarget {
  host: string
  port: number
}

export interface ProbeExitOptions {
  gatewayPort: number
  username: string
  password: string
  target: ProbeTarget
  timeoutMs?: number
  /** Test-only: accept an untrusted certificate. Never enable this in production. */
  rejectUnauthorized?: boolean
}

export interface ProbeExitResult {
  ok: boolean
  ip: string | null
  ms: number
  error?: string
}

const IPV4 = /^(?:\d{1,3}\.){3}\d{1,3}$/
const IPV6 = /^[0-9a-fA-F:]{2,45}$/

export function parseEchoIp(body: string): string | null {
  for (const line of body.split(/\r?\n/)) {
    const value = line.trim()
    if (!value || value.length > 45) continue
    if (IPV4.test(value) || IPV6.test(value)) return value
  }
  return null
}

function readUntil(socket: net.Socket | tls.TLSSocket, delimiter: string, timeoutMs: number): Promise<string> {
  return new Promise((resolve, reject) => {
    let data = ""
    const timer = setTimeout(() => {
      cleanup()
      reject(new Error("timeout waiting for the gateway"))
    }, timeoutMs)
    const onData = (chunk: Buffer) => {
      data += chunk.toString("utf8")
      if (delimiter === "" || data.includes(delimiter)) {
        cleanup()
        resolve(data)
      }
    }
    const onEnd = () => {
      cleanup()
      if (delimiter === "") {
        resolve(data)
        return
      }
      reject(new Error("connection closed before a complete response"))
    }
    const onError = (err: Error) => {
      cleanup()
      reject(err)
    }
    const cleanup = () => {
      clearTimeout(timer)
      socket.off("data", onData)
      socket.off("end", onEnd)
      socket.off("error", onError)
    }
    socket.on("data", onData)
    socket.on("end", onEnd)
    socket.on("error", onError)
  })
}

export async function probeExitOverGateway(opts: ProbeExitOptions): Promise<ProbeExitResult> {
  const started = Date.now()
  const timeoutMs = opts.timeoutMs ?? 8000
  let socket: net.Socket | null = null
  let secure: tls.TLSSocket | null = null

  const cleanup = () => {
    secure?.destroy()
    socket?.destroy()
    secure = null
    socket = null
  }
  const fail = (error: string): ProbeExitResult => {
    cleanup()
    return { ok: false, ip: null, ms: Date.now() - started, error: error.slice(0, 200) }
  }

  try {
    socket = net.connect({ host: "127.0.0.1", port: opts.gatewayPort })
    socket.setTimeout(timeoutMs)

    const auth = "Basic " + Buffer.from(`${opts.username}:${opts.password}`).toString("base64")
    socket.write(
      `CONNECT ${opts.target.host}:${opts.target.port} HTTP/1.1\r\n` +
        `Host: ${opts.target.host}:${opts.target.port}\r\n` +
        `Proxy-Authorization: ${auth}\r\n` +
        `Proxy-Connection: keep-alive\r\n\r\n`,
    )

    const head = await readUntil(socket, "\r\n\r\n", timeoutMs)
    const status = /^HTTP\/\d\.\d\s+(\d{3})/.exec(head)
    if (!status) return fail("the gateway returned an unexpected response")
    if (status[1] !== "200") return fail(`the gateway refused the connection (HTTP ${status[1]})`)

    secure = tls.connect({
      socket,
      servername: opts.target.host,
      rejectUnauthorized: opts.rejectUnauthorized ?? true,
    })
    secure.setTimeout(timeoutMs)
    secure.write(
      `GET / HTTP/1.1\r\nHost: ${opts.target.host}\r\nUser-Agent: asiri-panel-exit-probe\r\nConnection: close\r\n\r\n`,
    )

    const body = await readUntil(secure, "", timeoutMs)
    const ip = parseEchoIp(body)
    if (!ip) return fail("the echo service did not return an IP address")
    cleanup()
    return { ok: true, ip, ms: Date.now() - started }
  } catch (err) {
    return fail((err as Error).message)
  }
}
