import assert from "node:assert/strict"
import { test } from "node:test"
import { formatSubscription, selectSubscriptionLinks } from "../web/lib/subscription.ts"
import type { RelayInfo, ShareStatus } from "../web/lib/types.ts"

function status(relays: RelayInfo[]): ShareStatus {
  return {
    phase: "on",
    username: "u",
    password: "p",
    relays,
    subscriptionToken: "t",
    protocols: ["socks", "http", "ss"],
    ssCipher: "chacha20-ietf-poly1305",
    directExit: true,
    activeConnections: 0,
    totalConnections: 0,
    error: null,
    settings: { username: "u", password: "p", auto: false },
  }
}

const link = (protocol: ShareStatus["relays"][number]["links"][number]["protocol"], uri: string) => ({
  protocol,
  label: uri,
  uri,
  extra: null,
  encrypted: true,
})

test("subscription: only importable node links, deduped, live relays only", () => {
  const status_ = status([
    {
      id: "ws",
      label: "WS",
      enabled: true,
      phase: "on",
      host: "h",
      port: 443,
      clientBlock: null,
      warning: null,
      error: null,
      links: [
        link("vless-ws", "vless://a"),
        link("trojan-ws", "trojan://b"),
        link("shadowsocks", "ss://c"),
        link("socks5", "socks://d"),
      ],
    },
    {
      id: "railway",
      label: "Railway",
      enabled: true,
      phase: "off",
      host: "h2",
      port: 1234,
      clientBlock: null,
      warning: null,
      error: null,
      links: [link("vless-ws", "vless://stale")],
    },
  ])
  const out = selectSubscriptionLinks(status_).map((l) => l.uri)
  assert.deepEqual(out, ["vless://a", "trojan://b", "ss://c"])
})

test("subscription: plain and base64 formats", () => {
  const links = [link("vless-ws", "vless://a"), link("trojan-ws", "trojan://b")]
  assert.equal(formatSubscription(links, "plain"), "vless://a\ntrojan://b")
  assert.equal(Buffer.from(formatSubscription(links, "base64"), "base64").toString(), "vless://a\ntrojan://b")
})
