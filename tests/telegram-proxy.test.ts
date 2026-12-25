import assert from "node:assert/strict"
import { test } from "node:test"
import {
  buildTelegramProxyLink,
  buildTelegramProxyWebLink,
  buildTelegramProxyWebProxyLink,
  formatTelegramProxy,
  isHexSecret,
  parseTelegramProxyLink,
  secretToHex,
} from "../web/lib/telegram-proxy.ts"

test("telegram proxy link format", () => {
  const link = buildTelegramProxyLink("proxy.example.com", 443, "0123456789abcdef0123456789abcdef")
  assert.equal(link, "tg://proxy?server=proxy.example.com&port=443&secret=0123456789abcdef0123456789abcdef")
  assert.equal(formatTelegramProxy("proxy.example.com", 443, "0123456789abcdef0123456789abcdef"), "proxy.example.com:443:0123456789abcdef0123456789abcdef")
})

test("telegram proxy link parsing and secret conversion", () => {
  const parsed = parseTelegramProxyLink("tg://proxy?server=1.2.3.4&port=8443&secret=7pZoTru08t7mdbFgfDqNCrt3d3cuZ29vZ2xlLmNvbQ")
  assert.ok(parsed)
  assert.equal(parsed!.server, "1.2.3.4")
  assert.equal(parsed!.port, 8443)
  assert.equal(parsed!.secret, "7pZoTru08t7mdbFgfDqNCrt3d3cuZ29vZ2xlLmNvbQ")
  const fromWeb = parseTelegramProxyLink("https://t.me/proxy?server=example.com&port=443&secret=0123456789abcdef0123456789abcdef")
  assert.equal(fromWeb?.server, "example.com")
  assert.equal(secretToHex("7pZoTru08t7mdbFgfDqNCrt3d3cuZ29vZ2xlLmNvbQ"), "ee96684ebbb4f2dee675b1607c3a8d0abb7777772e676f6f676c652e636f6d")
  assert.equal(secretToHex("0123456789abcdef0123456789abcdef"), "0123456789abcdef0123456789abcdef")
  assert.equal(buildTelegramProxyWebLink("example.com", 443, "0123456789abcdef0123456789abcdef"), "https://t.me/proxy?server=example.com&port=443&secret=0123456789abcdef0123456789abcdef")
})

test("telegram webproxy link: build and parse (no port defaults to 443)", () => {
  const link = buildTelegramProxyWebProxyLink("webproxy1.gram.blog", "9e44d13ce2b5296286da74b3dda5b95f")
  assert.equal(link, "https://t.me/webproxy?server=webproxy1.gram.blog&secret=9e44d13ce2b5296286da74b3dda5b95f")
  assert.deepEqual(parseTelegramProxyLink(link), {
    server: "webproxy1.gram.blog",
    port: 443,
    secret: "9e44d13ce2b5296286da74b3dda5b95f",
  })
  assert.deepEqual(parseTelegramProxyLink("https://t.me/webproxy?server=example.com&secret=0123456789abcdef0123456789abcdef&port=8443"), {
    server: "example.com",
    port: 8443,
    secret: "0123456789abcdef0123456789abcdef",
  })
  assert.deepEqual(parseTelegramProxyLink("tg://webproxy?server=example.com&secret=0123456789abcdef0123456789abcdef"), {
    server: "example.com",
    port: 443,
    secret: "0123456789abcdef0123456789abcdef",
  })
  assert.equal(
    buildTelegramProxyWebProxyLink("example.com", "7pZoTru08t7mdbFgfDqNCrt3d3cuZ29vZ2xlLmNvbQ"),
    "https://t.me/webproxy?server=example.com&secret=ee96684ebbb4f2dee675b1607c3a8d0abb7777772e676f6f676c652e636f6d",
  )
})

test("telegram proxy secret validation", () => {
  assert.equal(isHexSecret("0123456789abcdef0123456789abcdef"), true)
  assert.equal(isHexSecret("ee96684ebbb4f2dee675b1607c3a8d0abb7777772e676f6f676c652e636f6d"), true)
  assert.equal(isHexSecret("0123456789abcdef"), false)
  assert.equal(isHexSecret("zzzz"), false)
})
