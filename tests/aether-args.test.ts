import assert from "node:assert/strict"
import { test } from "node:test"
import { buildArgs } from "../web/lib/aether.ts"
import type { StartOptions } from "../web/lib/types.ts"

const base: StartOptions = {
  protocol: "masque",
  transport: "h2",
  scan: "turbo",
  ip: "dual",
  noize: "default",
  port: 1819,
  quickReconnect: true,
}

test("buildArgs: explicit IPv6 does not quick-reconnect with an IPv4 gateway", () => {
  const args = buildArgs({ ...base, ip: "6", quickReconnect: true })
  assert.ok(args.includes("-6"))
  assert.ok(args.includes("--no-quick-reconnect"))
  assert.ok(!args.includes("--quick-reconnect"))
})

test("buildArgs: explicit IPv4 uses -4 and no quick reconnect", () => {
  const args = buildArgs({ ...base, ip: "4", quickReconnect: true })
  assert.ok(args.includes("-4"))
  assert.ok(args.includes("--no-quick-reconnect"))
})

test("buildArgs: dual keeps quick reconnect and --dual", () => {
  const args = buildArgs({ ...base, ip: "dual", quickReconnect: true })
  assert.ok(args.includes("--dual"))
  assert.ok(args.includes("--quick-reconnect"))
})
