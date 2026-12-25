"use client"

import { useEffect, useState } from "react"
import { Check, Copy, Radio, RefreshCw } from "lucide-react"
import { buildTelegramProxyLink, formatTelegramProxy, isHexSecret } from "@/lib/telegram-proxy"

function newSecret() {
  const bytes = new Uint8Array(16)
  crypto.getRandomValues(bytes)
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("")
}

function CopyField({ label, value, copied, onCopy }: { label: string; value: string; copied: boolean; onCopy: () => void }) {
  return (
    <div className="flex items-center gap-2 rounded-xl bg-surface-2 py-1.5 ps-3 pe-1">
      <div className="flex min-w-0 flex-1 flex-col">
        <span className="text-xs text-muted">{label}</span>
        <span className="truncate font-mono text-sm" dir="ltr">
          {value || "—"}
        </span>
      </div>
      <button
        type="button"
        onClick={onCopy}
        aria-label={`کپی ${label}`}
        className="flex size-9 shrink-0 items-center justify-center rounded-lg text-muted active:bg-border/40"
      >
        {copied ? <Check className="size-4 text-accent" /> : <Copy className="size-4" />}
      </button>
    </div>
  )
}

export function TelegramProxyCard() {
  const [server, setServer] = useState("")
  const [port, setPort] = useState(443)
  const [secret, setSecret] = useState("")
  const [copied, setCopied] = useState<string | null>(null)

  useEffect(() => setServer(window.location.host), [])
  useEffect(() => setSecret(newSecret()), [])

  const valid = server.trim() !== "" && isHexSecret(secret)
  const link = valid ? buildTelegramProxyLink(server.trim(), port, secret) : ""
  const plain = valid ? formatTelegramProxy(server.trim(), port, secret) : ""

  async function copy(text: string, key: string) {
    try {
      await navigator.clipboard.writeText(text)
      setCopied(key)
      setTimeout(() => setCopied(null), 1500)
    } catch {
      /* clipboard may be unavailable */
    }
  }

  return (
    <section className="flex flex-col gap-3 rounded-3xl border border-white/5 bg-gradient-to-b from-white/[0.05] to-white/[0.012] p-4">
      <div className="flex items-center gap-2">
        <Radio className="size-4 text-accent" aria-hidden />
        <h2 className="text-sm font-semibold">پراکسی تلگرام (MTProto)</h2>
      </div>
      <p className="text-xs leading-relaxed text-muted">
        لینک MTProto برای تلگرام. برای کار کردن، یک پروکسی MTProto باید روی همین سرور و پورت اجرا باشد؛ پانل
        خودش پروکسی را اجرا نمی‌کند.
      </p>

      <div className="grid gap-2 sm:grid-cols-2">
        <label className="flex flex-col gap-1 text-xs text-muted">
          سرور
          <input
            value={server}
            onChange={(e) => setServer(e.target.value)}
            placeholder="example.com"
            dir="ltr"
            className="min-h-11 rounded-xl border border-border bg-surface-2 px-3 font-mono text-sm outline-none focus-visible:border-accent"
          />
        </label>
        <label className="flex flex-col gap-1 text-xs text-muted">
          پورت
          <input
            type="number"
            min={1}
            max={65535}
            value={port}
            onChange={(e) => setPort(Number(e.target.value) || 443)}
            dir="ltr"
            className="min-h-11 rounded-xl border border-border bg-surface-2 px-3 font-mono text-sm outline-none focus-visible:border-accent"
          />
        </label>
      </div>

      <div className="flex flex-col gap-1 text-xs text-muted">
        <div className="flex items-center justify-between">
          <span>Secret (۳۲ کاراکتر hex)</span>
          <button
            type="button"
            onClick={() => setSecret(newSecret())}
            className="flex items-center gap-1 rounded-lg px-2 py-1 text-muted active:bg-border/40"
          >
            <RefreshCw className="size-3" /> تولید جدید
          </button>
        </div>
        <CopyField label="Secret" value={secret} copied={copied === "secret"} onCopy={() => copy(secret, "secret")} />
      </div>

      {valid ? (
        <div className="flex flex-col gap-2">
          <CopyField label="لینک تلگرام" value={link} copied={copied === "link"} onCopy={() => copy(link, "link")} />
          <CopyField
            label="دادهٔ دستی (سرور:پورت:secret)"
            value={plain}
            copied={copied === "plain"}
            onCopy={() => copy(plain, "plain")}
          />
        </div>
      ) : (
        <p className="text-xs text-amber-300">برای ساخت لینک، سرور و secret معتبر لازم است.</p>
      )}
    </section>
  )
}
