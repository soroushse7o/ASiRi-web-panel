// Shared, runtime-free types for the editable inbound/outbound settings (imported by both the server and the UI).
export type InboundProtocol = "vless" | "trojan"
export type GatewayProtocol = "socks" | "http" | "ss"

export const SS_CIPHERS = ["chacha20-ietf-poly1305", "aes-256-gcm", "aes-128-gcm"] as const
export type SsCipher = (typeof SS_CIPHERS)[number]

export interface InboundSettings {
  /** Empty = the WebSocket inbound is disabled (off). */
  protocols: InboundProtocol[]
  /** Custom WS path; empty = derived from the share credentials. */
  path: string
  /** Public host used in generated links; empty = platform domain. */
  publicHost: string
  publicPort: number
  tls: boolean
}

export interface GatewaySettings {
  protocols: GatewayProtocol[]
  ssCipher: SsCipher
  directExit: boolean
}

export interface PanelSettings {
  inbound: InboundSettings
  gateway: GatewaySettings
}

export interface PanelSettingsErrors {
  inbound?: Record<string, string>
  gateway?: Record<string, string>
}

export const DEFAULT_PANEL_SETTINGS: PanelSettings = {
  inbound: { protocols: ["vless", "trojan"], path: "", publicHost: "", publicPort: 443, tls: true },
  gateway: { protocols: ["socks", "http", "ss"], ssCipher: "chacha20-ietf-poly1305", directExit: false },
}
