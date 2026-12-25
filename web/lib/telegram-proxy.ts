export function isHexSecret(secret: string): boolean {
  // 32 hex chars for a plain 16-byte secret; mtg FakeTLS secrets are longer (ee + hex domain).
  return /^[0-9a-f]{32,}$/i.test(secret)
}

export function buildTelegramProxyLink(server: string, port: number, secret: string): string {
  return `tg://proxy?server=${encodeURIComponent(server)}&port=${port}&secret=${encodeURIComponent(secret)}`
}

export function formatTelegramProxy(server: string, port: number, secret: string): string {
  return `${server}:${port}:${secret}`
}

export function buildTelegramProxyWebLink(server: string, port: number, secret: string): string {
  return `https://t.me/proxy?server=${encodeURIComponent(server)}&port=${port}&secret=${encodeURIComponent(secret)}`
}

/** Telegram Web proxy link (no port: defaults to 443). */
export function buildTelegramProxyWebProxyLink(server: string, secret: string): string {
  // WEB links carry the plain hex secret (no port; always 443).
  return `https://t.me/webproxy?server=${encodeURIComponent(server)}&secret=${encodeURIComponent(secretToHex(secret))}`
}

/** Converts a base64/base64url MTProto secret to hex (or returns hex unchanged). */
export function secretToHex(secret: string): string {
  const s = secret.trim()
  if (/^[0-9a-f]+$/i.test(s) && s.length % 2 === 0) return s.toLowerCase()
  try {
    const b64 = s.replace(/-/g, "+").replace(/_/g, "/")
    const bin = atob(b64)
    let hex = ""
    for (let i = 0; i < bin.length; i += 1) hex += bin.charCodeAt(i).toString(16).padStart(2, "0")
    return hex
  } catch {
    return s
  }
}

/** Parses a tg://proxy?... or https://t.me/proxy?... link into its parts. */
export function parseTelegramProxyLink(input: string): { server: string; port: number; secret: string } | null {
  const match = input.trim().match(/^(?:tg:\/\/(?:proxy|webproxy)\?|https?:\/\/t\.me\/(?:proxy|webproxy)\?)(.*)$/i)
  if (!match) return null
  const params = new URLSearchParams(match[1])
  const server = params.get("server") ?? ""
  const port = Number(params.get("port") ?? "443")
  const secret = params.get("secret") ?? ""
  if (!server || !secret || !Number.isFinite(port) || port <= 0) return null
  return { server, port, secret }
}
