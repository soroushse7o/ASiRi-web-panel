import { test } from "node:test"
import assert from "node:assert/strict"
import { mkdirSync, mkdtempSync, statSync, writeFileSync } from "node:fs"
import os from "node:os"
import path from "node:path"

process.env.TMPDIR = mkdtempSync(path.join(os.tmpdir(), "asiri-settings-"))

import {
  clearPanelSettingsFile,
  filePathForSettings,
  loadPanelSettings,
  normalizePanelSettings,
  savePanelSettings,
} from "../web/lib/panel-settings.ts"

function cleanEnv(): NodeJS.ProcessEnv {
  clearPanelSettingsFile()
  const env: NodeJS.ProcessEnv = {}
  for (const key of Object.keys(process.env)) {
    if (/^(INBOUND_|SHARE_PROTOCOLS|SS_CIPHER|DIRECT_EXIT)/.test(key)) delete process.env[key]
  }
  return env
}

test("defaults match the runtime defaults when nothing is saved", () => {
  cleanEnv()
  const settings = loadPanelSettings({})
  assert.deepEqual(settings.inbound.protocols, ["vless", "trojan"])
  assert.equal(settings.inbound.tls, true)
  assert.equal(settings.inbound.publicPort, 443)
  assert.deepEqual(settings.gateway.protocols, ["socks", "http", "ss"])
  assert.equal(settings.gateway.directExit, false)
})

test("reads the environment when no file exists", () => {
  cleanEnv()
  const settings = loadPanelSettings({
    INBOUND_WS: "trojan",
    INBOUND_TLS: "0",
    INBOUND_PUBLIC_PORT: "8443",
    SHARE_PROTOCOLS: "ss,http",
    SS_CIPHER: "aes-256-gcm",
    DIRECT_EXIT: "1",
  })
  assert.deepEqual(settings.inbound.protocols, ["trojan"])
  assert.equal(settings.inbound.tls, false)
  assert.equal(settings.inbound.publicPort, 8443)
  assert.deepEqual(settings.gateway.protocols, ["ss", "http"])
  assert.equal(settings.gateway.ssCipher, "aes-256-gcm")
  assert.equal(settings.gateway.directExit, true)
})

test("rejects unsafe WS paths and hosts, and normalizes the rest", () => {
  const badPath = normalizePanelSettings({ inbound: { path: "/api/ping" } })
  assert.ok(badPath.errors.inbound?.path)

  const badHost = normalizePanelSettings({ inbound: { publicHost: "https://evil.test" } })
  assert.ok(badHost.errors.inbound?.publicHost)

  const ok = normalizePanelSettings({ inbound: { protocols: ["vless", "trojan", "vless"], path: "  /a/b  " } })
  assert.deepEqual(ok.settings.inbound.protocols, ["vless", "trojan"])
  assert.equal(ok.settings.inbound.path, "/a/b")
  assert.deepEqual(ok.errors, {})
})

test("saves a 600 file and loads it back, and applies it to the environment", () => {
  cleanEnv()
  const { settings, errors } = savePanelSettings({
    inbound: { protocols: ["vless"], path: "/custom", publicHost: "panel.example.com", publicPort: 443, tls: true },
    gateway: { protocols: ["ss"], ssCipher: "aes-128-gcm", directExit: true },
  })
  assert.deepEqual(errors, {})
  assert.deepEqual(loadPanelSettings({}), settings)
  assert.equal(statSync(filePathForSettings()).mode & 0o777, 0o600)

  const env: NodeJS.ProcessEnv = {}
  savePanelSettings(
    { inbound: { protocols: ["trojan"], path: "", publicHost: "", publicPort: 443, tls: true }, gateway: { protocols: ["socks"], ssCipher: "chacha20-ietf-poly1305", directExit: false } },
    env,
  )
  assert.equal(env.INBOUND_WS, "trojan")
  assert.equal(env.DIRECT_EXIT, "0")
  assert.equal(env.INBOUND_WS_PATH, undefined)
  assert.equal(env.INBOUND_PUBLIC_HOST, undefined)
})

test("falls back to the environment when the saved file is corrupt", () => {
  cleanEnv()
  mkdirSync(path.dirname(filePathForSettings()), { recursive: true })
  writeFileSync(filePathForSettings(), "{ not json")
  const settings = loadPanelSettings({ INBOUND_WS: "off" })
  assert.deepEqual(settings.inbound.protocols, [])
})
