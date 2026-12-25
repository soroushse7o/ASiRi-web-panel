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
