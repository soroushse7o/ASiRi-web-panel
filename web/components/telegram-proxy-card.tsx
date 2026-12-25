"use client"

import { useEffect, useState } from "react"
import { Check, Copy, Radio, RefreshCw } from "lucide-react"
import {
  buildTelegramProxyLink,
  buildTelegramProxyWebLink,
  buildTelegramProxyWebProxyLink,
  formatTelegramProxy,
  parseTelegramProxyLink,
  secretToHex,
} from "@/lib/telegram-proxy"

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
  const [pasted, setPasted] = useState("")
  const [pasteError, setPasteError] = useState<string | null>(null)
  const [copied, setCopied] = useState<string | null>(null)

  useEffect(() => setServer(window.location.host), [])
  useEffect(() => setSecret(newSecret()), [])

  const valid = server.trim() !== "" && Number.isFinite(port) && port > 0 && secret.trim() !== ""
  const hexSecret = secretToHex(secret)
  const link = valid ? buildTelegramProxyLink(server.trim(), port, secret) : ""
  const webLink = valid ? buildTelegramProxyWebLink(server.trim(), port, secret) : ""
  const webProxyLink = valid ? buildTelegramProxyWebProxyLink(server.trim(), secret) : ""
  const plain = valid ? formatTelegramProxy(server.trim(), port, hexSecret) : ""

  function applyPasted() {
    const parsed = parseTelegramProxyLink(pasted)
    if (!parsed) {
      setPasteError("لینک متوجه نشد؛ لینک tg://، t.me/proxy یا t.me/webproxy را کامل پیست کنید.")
      return
    }
    setServer(parsed.server)
    setPort(parsed.port)
    setSecret(parsed.secret)
    setPasted("")
    setPasteError(null)
  }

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

      <div className="flex flex-col gap-1">
        <span className="text-xs text-muted">لینک/دادهٔ سرور (اختیاری)</span>
        <div className="flex gap-2">
          <input
            value={pasted}
            onChange={(e) => setPasted(e.target.value)}
            placeholder="tg://proxy?... یا t.me/proxy یا t.me/webproxy?..."
            dir="ltr"
            className="min-h-11 flex-1 rounded-xl border border-border bg-surface-2 px-3 font-mono text-xs outline-none focus-visible:border-accent"
          />
          <button
            type="button"
            onClick={applyPasted}
            className="min-h-11 rounded-xl border border-border px-3 text-xs text-muted active:bg-surface-3"
          >
            اعمال
          </button>
        </div>
        {pasteError && <span className="text-xs text-danger">{pasteError}</span>}
      </div>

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
          <span>Secret (hex یا base64؛ برای ورود دستی hex نمایش داده می‌شود)</span>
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
          <CopyField label="لینک tg:// (در تلگرام باز می‌شود)" value={link} copied={copied === "link"} onCopy={() => copy(link, "link")} />
          <CopyField label="لینک t.me (قابل ارسال/باز کردن)" value={webLink} copied={copied === "web"} onCopy={() => copy(webLink, "web")} />
          <CopyField label="لینک Web Proxy (t.me/webproxy)" value={webProxyLink} copied={copied === "webproxy"} onCopy={() => copy(webProxyLink, "webproxy")} />
          <div className="mt-1 flex flex-col gap-1 border-t border-border pt-2">
            <span className="text-xs text-muted">مقادیر برای ورود دستی (هر کدام جدا کپی شود)</span>
            <CopyField label="سرور" value={server.trim()} copied={copied === "server"} onCopy={() => copy(server.trim(), "server")} />
            <CopyField label="پورت" value={String(port)} copied={copied === "port"} onCopy={() => copy(String(port), "port")} />
            <CopyField label="secret (hex برای دستی)" value={hexSecret} copied={copied === "secret2"} onCopy={() => copy(hexSecret, "secret2")} />
          </div>
          <CopyField
            label="اگر اپلیکیشن رشتهٔ واحد می‌خواهد: سرور:پورت:secret"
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
