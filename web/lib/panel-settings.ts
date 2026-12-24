// Inbound/outbound settings that the web UI can edit and persist.
//
// Precedence: the saved file (<dataDir>/panel-settings.json) wins over the process env, and the process env
// wins over the built-in defaults. Saving writes the file (mode 600) and applies the values to process.env so
// the running gateway/inbound pick them up; a restart of the relay is only needed for the gateway listeners.
import { mkdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from "node:fs"
import path from "node:path"
import { dataDir } from "./config-store"
import {
  SS_CIPHERS,
  DEFAULT_PANEL_SETTINGS,
  type GatewayProtocol,
  type GatewaySettings,
  type InboundProtocol,
  type InboundSettings,
  type PanelSettings,
  type PanelSettingsErrors,
  type SsCipher,
} from "./panel-settings-types"

const GATEWAY_PROTOCOL_SET = new Set<string>(["socks", "http", "ss"])

export type { InboundSettings, PanelSettings, PanelSettingsErrors } from "./panel-settings-types"

const FILE_VERSION = 1
export const filePathForSettings = () => path.join(dataDir(), "panel-settings.json")
const filePath = filePathForSettings

const PORT_RE = /^\d{1,5}$/

function parsePort(value: unknown, fallback: number): number {
  if (typeof value === "number" && Number.isFinite(value)) {
    return value >= 1 && value <= 65535 ? Math.floor(value) : fallback
  }
  if (typeof value === "string" && PORT_RE.test(value.trim())) {
    const n = Number(value)
    return n >= 1 && n <= 65535 ? n : fallback
  }
  return fallback
}

function parseProtocols(value: unknown): InboundProtocol[] {
  if (value === undefined || value === null || value === "") return []
  if (Array.isArray(value)) {
    const list = value.filter((v): v is InboundProtocol => v === "vless" || v === "trojan")
    return Array.from(new Set(list))
  }
  if (typeof value !== "string") return []
  const list = value.split(",").map((v) => v.trim().toLowerCase()).filter((v): v is InboundProtocol => v === "vless" || v === "trojan")
  return Array.from(new Set(list))
}

export function parseGatewayProtocols(value: unknown): GatewayProtocol[] {
  if (value === undefined || value === null) return ["socks", "http", "ss"]
  if (value === "") return ["socks"]
  const raw = Array.isArray(value) ? value : String(value).split(",")
  const list = raw.map((v) => String(v).trim().toLowerCase()).filter((v): v is GatewayProtocol => GATEWAY_PROTOCOL_SET.has(v))
  return Array.from(new Set(list))
}

export function normalizePanelSettings(input: Partial<PanelSettings> | null | undefined): { settings: PanelSettings; errors: PanelSettingsErrors } {
  const src = (input ?? {}) as Partial<PanelSettings>
  const inboundRaw = (src.inbound ?? {}) as Partial<InboundSettings>
  const gatewayRaw = (src.gateway ?? {}) as Partial<GatewaySettings>

  const errors: PanelSettingsErrors = {}
  const inbound: InboundSettings = {
    protocols: parseProtocols(inboundRaw.protocols),
    path: typeof inboundRaw.path === "string" ? inboundRaw.path.trim() : "",
    publicHost: typeof inboundRaw.publicHost === "string" ? inboundRaw.publicHost.trim() : "",
    publicPort: parsePort(inboundRaw.publicPort, DEFAULT_PANEL_SETTINGS.inbound.publicPort),
    tls: inboundRaw.tls === undefined ? DEFAULT_PANEL_SETTINGS.inbound.tls : Boolean(inboundRaw.tls),
  }
  const gateway: GatewaySettings = {
    protocols: parseGatewayProtocols(gatewayRaw.protocols),
    ssCipher: typeof gatewayRaw.ssCipher === "string" && (SS_CIPHERS as readonly string[]).includes(gatewayRaw.ssCipher.trim())
      ? (gatewayRaw.ssCipher.trim() as SsCipher)
      : DEFAULT_PANEL_SETTINGS.gateway.ssCipher,
    directExit: gatewayRaw.directExit === undefined ? DEFAULT_PANEL_SETTINGS.gateway.directExit : Boolean(gatewayRaw.directExit),
  }

  if (inbound.path) {
    if (!/^\/[A-Za-z0-9._~/-]{1,120}$/.test(inbound.path) || inbound.path.startsWith("/api/") || inbound.path.startsWith("/_next")) {
      ;(errors.inbound ??= {}).path = "مسیر باید با / شروع شود و شامل /api یا _next نباشد (حداکثر ۱۲۰ کاراکتر)."
    }
  }
  if (inbound.publicHost) {
    // A hostname or IP; anything that looks like a URL or contains whitespace/slashes is rejected.
    if (!/^[A-Za-z0-9.-]{1,253}$/.test(inbound.publicHost) || inbound.publicHost.startsWith(".") || inbound.publicHost.endsWith(".")) {
      ;(errors.inbound ??= {}).publicHost = "دامنه یا IP معتبر وارد کنید (بدون scheme و بدون اسلش)."
    }
  }
  if (!inbound.publicPort || inbound.publicPort < 1 || inbound.publicPort > 65535) {
    ;(errors.inbound ??= {}).publicPort = "پورت باید بین ۱ و ۶۵۵۳۵ باشد."
  }
  if (gateway.protocols.length === 0) {
    ;(errors.gateway ??= {}).protocols = "حداقل یک پروتکل خروج (socks/http/ss) انتخاب کنید."
  }

  return { settings: { inbound, gateway }, errors }
}

export function panelSettingsToEnv(settings: PanelSettings, env: NodeJS.ProcessEnv = process.env): void {
  const { inbound, gateway } = settings
  env.INBOUND_WS = inbound.protocols.length ? inbound.protocols.join(",") : "off"
  env.INBOUND_WS_PATH = inbound.path || ""
  env.INBOUND_PUBLIC_HOST = inbound.publicHost || ""
  env.INBOUND_PUBLIC_PORT = String(inbound.publicPort)
  env.INBOUND_TLS = inbound.tls ? "1" : "0"
  env.SHARE_PROTOCOLS = gateway.protocols.join(",")
  env.SS_CIPHER = gateway.ssCipher
  env.DIRECT_EXIT = gateway.directExit ? "1" : "0"
  // Keep the two "off" sentinels out of the environment so the parsers fall back to defaults only when unset.
  if (!inbound.path) delete env.INBOUND_WS_PATH
  if (!inbound.publicHost) delete env.INBOUND_PUBLIC_HOST
}

export function panelSettingsFromEnv(env: NodeJS.ProcessEnv = process.env): PanelSettings {
  const inboundWs = env.INBOUND_WS ?? "vless,trojan"
  const inboundProtocols = parseProtocols(inboundWs)
  const tlsRaw = (env.INBOUND_TLS ?? "").trim().toLowerCase()
  const tls = tlsRaw === "" ? true : !["0", "false", "off", "no"].includes(tlsRaw)
  return {
    inbound: {
      protocols: inboundProtocols,
      path: (env.INBOUND_WS_PATH ?? "").trim(),
      publicHost: (env.INBOUND_PUBLIC_HOST ?? "").trim(),
      publicPort: parsePort(env.INBOUND_PUBLIC_PORT, tls ? 443 : 80),
      tls,
    },
    gateway: {
      protocols: parseGatewayProtocols(env.SHARE_PROTOCOLS),
      ssCipher: SS_CIPHERS.includes((env.SS_CIPHER ?? "").trim() as SsCipher) ? (env.SS_CIPHER ?? "").trim() as SsCipher : DEFAULT_PANEL_SETTINGS.gateway.ssCipher,
      directExit: ["1", "true", "on", "yes"].includes((env.DIRECT_EXIT ?? "").trim().toLowerCase()),
    },
  }
}

interface StoredFile {
  version: number
  inbound: InboundSettings
  gateway: GatewaySettings
  updatedAt: number
}

function readFile(): PanelSettings | null {
  try {
    const raw = JSON.parse(readFileSync(filePath(), "utf8")) as Partial<StoredFile>
    if (raw.version !== FILE_VERSION) return null
    const merged = normalizePanelSettings({
      inbound: raw.inbound,
      gateway: raw.gateway,
    })
    if (Object.keys(merged.errors).length > 0) return null
    return merged.settings
  } catch {
    return null
  }
}

/** Effective settings: saved file if present, otherwise the environment. */
export function loadPanelSettings(env: NodeJS.ProcessEnv = process.env): PanelSettings {
  return readFile() ?? panelSettingsFromEnv(env)
}

/** Persists settings (atomic, mode 600) and applies them to the environment. Returns the normalized result. */
export function savePanelSettings(input: Partial<PanelSettings> | null | undefined, env: NodeJS.ProcessEnv = process.env): { settings: PanelSettings; errors: PanelSettingsErrors } {
  const { settings, errors } = normalizePanelSettings(input)
  if (Object.keys(errors).length > 0) return { settings, errors }
  const stored: StoredFile = { version: FILE_VERSION, ...settings, updatedAt: Date.now() }
  try {
    mkdirSync(path.dirname(filePath()), { recursive: true })
    const tmp = `${filePath()}.${process.pid}.tmp`
    writeFileSync(tmp, JSON.stringify(stored, null, 2), { mode: 0o600 })
    renameSync(tmp, filePath())
  } catch {
    // Read-only/ephemeral filesystem: the values still apply for this process via the env.
  }
  panelSettingsToEnv(settings, env)
  return { settings, errors: {} }
}

export function clearPanelSettingsFile(): void {
  try {
    unlinkSync(filePath())
  } catch {
    /* not found */
  }
}
