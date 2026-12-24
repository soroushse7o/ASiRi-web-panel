"use client"

import { useEffect, useState } from "react"
import type { PanelSettings, PanelSettingsErrors } from "@/lib/panel-settings-types"

const INBOUND_LABELS: Record<string, string> = { vless: "VLESS", trojan: "Trojan" }
const GATEWAY_LABELS: Record<string, string> = { socks: "SOCKS5", http: "HTTP CONNECT", ss: "Shadowsocks" }
const CIPHER_LABELS: Record<string, string> = {
  "chacha20-ietf-poly1305": "chacha20-ietf-poly1305",
  "aes-256-gcm": "aes-256-gcm",
  "aes-128-gcm": "aes-128-gcm",
}

const inputClass =
  "min-h-11 w-full rounded-xl border border-border bg-surface-2 px-3 font-mono text-sm outline-none focus-visible:border-accent disabled:opacity-50"

function Toggle({ label, hint, checked, onChange, disabled }: {
  label: string
  hint: string
  checked: boolean
  onChange: (v: boolean) => void
  disabled?: boolean
}) {
  return (
    <label className="flex min-h-11 cursor-pointer items-center justify-between gap-3 has-disabled:opacity-50">
      <span className="flex flex-col">
        <span className="text-sm font-medium">{label}</span>
        <span className="text-xs text-muted">{hint}</span>
      </span>
      <input
        type="checkbox"
        role="switch"
        checked={checked}
        disabled={disabled}
        onChange={(e) => onChange(e.target.checked)}
        className="peer sr-only"
      />
      <span
        aria-hidden
        className="relative h-7 w-12 shrink-0 rounded-full bg-surface-2 ring-1 ring-border transition-colors peer-checked:bg-accent peer-focus-visible:ring-2 peer-focus-visible:ring-accent after:absolute after:top-1 after:start-1 after:size-5 after:rounded-full after:bg-foreground after:transition-all peer-checked:after:start-6 peer-checked:after:bg-accent-foreground"
      />
    </label>
  )
}

function MultiSelect<T extends string>({ label, hint, options, value, onChange, disabled }: {
  label: string
  hint?: string
  options: readonly T[]
  value: readonly T[]
  onChange: (next: T[]) => void
  disabled?: boolean
}) {
  const toggle = (opt: T) => {
    const next = value.includes(opt) ? value.filter((v) => v !== opt) : [...value, opt]
    onChange(next)
  }
  return (
    <div className="flex flex-col gap-2">
      <div className="flex items-baseline justify-between gap-2">
        <span className="text-sm font-medium">{label}</span>
        {hint && <span className="text-xs text-muted">{hint}</span>}
      </div>
      <div className="flex flex-wrap gap-2">
        {options.map((opt) => {
          const active = value.includes(opt)
          return (
            <button
              key={opt}
              type="button"
              role="checkbox"
              aria-checked={active}
              disabled={disabled}
              onClick={() => toggle(opt)}
              className={`min-h-11 rounded-xl border px-3.5 text-sm transition-colors disabled:opacity-50 ${
                active ? "border-accent/50 bg-accent/15 text-accent" : "border-border bg-surface-2 text-foreground"
              }`}
            >
              {opt === "vless" || opt === "trojan" ? INBOUND_LABELS[opt] : GATEWAY_LABELS[opt] ?? opt}
            </button>
          )
        })}
      </div>
    </div>
  )
}

export function RelaySettingsCard() {
  const [settings, setSettings] = useState<PanelSettings | null>(null)
  const [dirty, setDirty] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [errors, setErrors] = useState<PanelSettingsErrors>({})

  const load = async () => {
    try {
      const res = await fetch("/api/aether/settings", { cache: "no-store" })
      const data = (await res.json()) as { settings: PanelSettings }
      setSettings(data.settings)
      setDirty(false)
      setErrors({})
    } catch (err) {
      setError((err as Error).message)
    }
  }

  useEffect(() => {
    void load()
  }, [])

  const patch = (fn: (s: PanelSettings) => PanelSettings) => {
    setSettings((prev) => (prev ? fn(prev) : prev))
    setDirty(true)
  }

  async function save() {
    if (!settings) return
    setBusy(true)
    setError(null)
    setErrors({})
    try {
      const res = await fetch("/api/aether/settings", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(settings),
      })
      const data = (await res.json()) as { error?: string; errors?: PanelSettingsErrors; rolledBack?: boolean }
      if (!res.ok) {
        setError(data.error ?? "ذخیره ناموفق بود")
        setErrors(data.errors ?? {})
        if (data.rolledBack) setDirty(false)
        return
      }
      setDirty(false)
      await load()
    } catch (err) {
      setError((err as Error).message)
    } finally {
      setBusy(false)
    }
  }

  if (!settings) return <section className="rounded-3xl border border-border bg-surface p-4 text-sm text-muted">در حال بارگذاری تنظیمات…</section>

  return (
    <section aria-labelledby="relay-settings-title" className="flex flex-col gap-4 rounded-3xl border border-border bg-surface p-4">
      <div className="flex items-start justify-between gap-3">
        <div className="flex flex-col gap-1">
          <h2 id="relay-settings-title" className="text-sm font-semibold">
            اینباند و اوتباند
          </h2>
          <p className="text-xs leading-relaxed text-muted">
            پیکربندی ورودی (VLESS/Trojan روی WebSocket) و خروجها (SOCKS5/HTTP/Shadowsocks). تغییرات هنگام ذخیره، درگاه را
            یک‌بار از نو باز می‌کند و اتصال‌های فعال چند ثانیه قطع می‌شوند.
          </p>
        </div>
        {dirty && <span className="shrink-0 text-xs text-warn">ذخیره‌نشده</span>}
      </div>

      <div className="grid gap-4 sm:grid-cols-2">
        <MultiSelect
          label="پروتکل اینباند (WebSocket)"
          hint="خروجی انتخاب‌شده با اطلاعات اشتراک مشخص می‌شود"
          options={["vless", "trojan"]}
          value={settings.inbound.protocols}
          onChange={(next) => patch((s) => ({ ...s, inbound: { ...s.inbound, protocols: next as typeof s.inbound.protocols } }))}
          disabled={busy}
        />

        <div className="flex flex-col gap-2">
          <label htmlFor="ws-path" className="text-sm font-medium">
            مسیر WebSocket
          </label>
          <input
            id="ws-path"
            dir="ltr"
            placeholder="/secret-path (خالی = مشتق‌شده)"
            value={settings.inbound.path}
            disabled={busy}
            onChange={(e) => patch((s) => ({ ...s, inbound: { ...s.inbound, path: e.target.value } }))}
            className={inputClass}
          />
          {errors.inbound?.path && <span className="text-xs text-danger">{errors.inbound.path}</span>}
        </div>

        <div className="flex flex-col gap-2">
          <label htmlFor="public-host" className="text-sm font-medium">
            دامنه‌ی عمومی
          </label>
          <input
            id="public-host"
            dir="ltr"
            placeholder="panel.example.com (خالی = دامنه‌ی پلتفرم)"
            value={settings.inbound.publicHost}
            disabled={busy}
            onChange={(e) => patch((s) => ({ ...s, inbound: { ...s.inbound, publicHost: e.target.value } }))}
            className={inputClass}
          />
          {errors.inbound?.publicHost && <span className="text-xs text-danger">{errors.inbound.publicHost}</span>}
        </div>

        <div className="flex flex-col gap-2">
          <label htmlFor="public-port" className="text-sm font-medium">
            پورت عمومی
          </label>
          <input
            id="public-port"
            type="number"
            inputMode="numeric"
            min={1}
            max={65535}
            dir="ltr"
            value={settings.inbound.publicPort}
            disabled={busy}
            onChange={(e) => patch((s) => ({ ...s, inbound: { ...s.inbound, publicPort: Number(e.target.value) } }))}
            className={inputClass}
          />
          {errors.inbound?.publicPort && <span className="text-xs text-danger">{errors.inbound.publicPort}</span>}
        </div>
      </div>

      <Toggle
        label="TLS روی اینباند"
        hint="پیش‌فرض فعال (۴۴۳). خاموش = ws:// ساده"
        checked={settings.inbound.tls}
        onChange={(v) => patch((s) => ({ ...s, inbound: { ...s.inbound, tls: v } }))}
        disabled={busy}
      />

      <div className="border-t border-border pt-4" />

      <MultiSelect
        label="پروتکل‌های اوتباند (گیت‌وей)"
        hint="همه‌ی درگاه‌های محلی"
        options={["socks", "http", "ss"]}
        value={settings.gateway.protocols}
        onChange={(next) => patch((s) => ({ ...s, gateway: { ...s.gateway, protocols: next as typeof s.gateway.protocols } }))}
        disabled={busy}
      />
      {errors.gateway?.protocols && <span className="text-xs text-danger">{errors.gateway.protocols}</span>}

      <div className="flex flex-col gap-2">
        <label htmlFor="ss-cipher" className="text-sm font-medium">
          رمز Shadowsocks
        </label>
        <select
          id="ss-cipher"
          value={settings.gateway.ssCipher}
          disabled={busy}
          onChange={(e) => patch((s) => ({ ...s, gateway: { ...s.gateway, ssCipher: e.target.value as typeof s.gateway.ssCipher } }))}
          className={inputClass}
        >
          {Object.entries(CIPHER_LABELS).map(([value, label]) => (
            <option key={value} value={value}>
              {label}
            </option>
          ))}
        </select>
      </div>

      <Toggle
        label="خروج مستقیم (DIRECT_EXIT)"
        hint="اضافه‌کردن خروج IP عمومی سرور کنار WARP؛ وقتی خاموش است رفتار قبلی است"
        checked={settings.gateway.directExit}
        onChange={(v) => patch((s) => ({ ...s, gateway: { ...s.gateway, directExit: v } }))}
        disabled={busy}
      />

      {error && (
        <p role="alert" className="rounded-xl bg-danger/10 px-3 py-2 text-sm text-danger">
          {error}
        </p>
      )}

      <div className="flex items-center gap-3">
        <button
          type="button"
          disabled={!dirty || busy}
          onClick={() => void save()}
          className="min-h-11 rounded-xl bg-accent px-4 text-sm font-medium text-accent-foreground disabled:opacity-50"
        >
          {busy ? "در حال ذخیره/از نو باز شدن…" : "ذخیره و اعمال"}
        </button>
        <button
          type="button"
          disabled={busy}
          onClick={() => {
            setDirty(false)
            void load()
          }}
          className="min-h-11 rounded-xl border border-border px-4 text-sm text-muted"
        >
          بازگشت
        </button>
      </div>
    </section>
  )
}
