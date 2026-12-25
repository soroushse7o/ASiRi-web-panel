import assert from "node:assert/strict"
import { test } from "node:test"
import { buildTelegramProxyLink, formatTelegramProxy, isHexSecret } from "../web/lib/telegram-proxy.ts"

test("telegram proxy link format", () => {
  const link = buildTelegramProxyLink("proxy.example.com", 443, "0123456789abcdef0123456789abcdef")
  assert.equal(link, "tg://proxy?server=proxy.example.com&port=443&secret=0123456789abcdef0123456789abcdef")
  assert.equal(formatTelegramProxy("proxy.example.com", 443, "0123456789abcdef0123456789abcdef"), "proxy.example.com:443:0123456789abcdef0123456789abcdef")
})

test("telegram proxy secret validation", () => {
  assert.equal(isHexSecret("0123456789abcdef0123456789abcdef"), true)
  assert.equal(isHexSecret("ee96684ebbb4f2dee675b1607c3a8d0abb7777772e676f6f676c652e636f6d"), true)
  assert.equal(isHexSecret("0123456789abcdef"), false)
  assert.equal(isHexSecret("zzzz"), false)
})
