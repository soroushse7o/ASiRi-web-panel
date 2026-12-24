"use client"

import { Activity, Loader2 } from "lucide-react"
import { useState } from "react"
import type { ExitInfo, TraceResult } from "@/lib/types"

function Stat({ label, value }: { label: string; value: string | number | null | undefined }) {
  return (
    <div className="flex flex-col gap-1 rounded-xl bg-surface-2 px-3 py-2">
      <dt className="text-xs text-muted">{label}</dt>
      <dd className="truncate font-mono text-sm" dir="ltr">
        {value ?? "—"}
      </dd>
    </div>
  )
}

function TestButton({ label, disabled, onClick, result }: { label: string; disabled?: boolean; onClick: () => Promise<void>; result: TraceResult | null }) {
  const [testing, setTesting] = useState(false)

  async function runTest() {
    if (testing || disabled) return
    setTesting(true)
    try {
      await onClick()
    } catch (err) {
      console.error(err)
    } finally {
      setTesting(false)
    }
  }

  return (
    <div className="flex flex-col gap-2">
      <button
        type="button"
        onClick={runTest}
        disabled={testing || disabled}
        className="flex min-h-11 items-center justify-center gap-2 rounded-xl border border-accent/40 bg-accent/10 px-4 text-sm font-medium text-accent active:scale-[0.99] disabled:opacity-60"
      >
        {testing ? <Loader2 className="size-4 animate-spin" aria-hidden /> : <Activity className="size-4" aria-hidden />}
        {label}
      </button>

      {result && (
        <div
          role="status"
          className={`rounded-xl px-3 py-2 font-mono text-xs leading-relaxed ${result.ok ? "bg-accent/10 text-accent" : "bg-danger/10 text-danger"}`}
          dir="ltr"
        >
          {result.ok
            ? `ip=${result.ip}  loc=${result.loc}  colo=${result.colo}  warp=${result.warp}  (${result.ms}ms)`
            : result.error}
        </div>
      )}
    </div>
  )
}

export function ExitCard({ exit, directExit, tunnelConnected }: { exit: ExitInfo | null; directExit: boolean; tunnelConnected: boolean }) {
  const [warpResult, setWarpResult] = useState<TraceResult | null>(null)
  const [directResult, setDirectResult] = useState<TraceResult | null>(null)

  const test = (exitKind: "warp" | "direct") => async () => {
    const res = await fetch("/api/aether/test", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ exit: exitKind }),
    })
    const data = (await res.json()) as TraceResult
    if (exitKind === "warp") setWarpResult(data)
    else setDirectResult(data)
  }

  return (
    <section aria-labelledby="exit-title" className="flex flex-col gap-3 rounded-3xl border border-border bg-surface p-4">
      <h2 id="exit-title" className="text-sm font-semibold">
        خروجی تونل
      </h2>

      <div className="flex flex-col gap-2 rounded-2xl border border-border p-3">
        <div className="flex items-center justify-between gap-2">
          <h3 className="text-sm font-medium">WARP (Cloudflare)</h3>
          <span className={`shrink-0 rounded-full px-2.5 py-1 text-xs ${tunnelConnected ? "bg-accent/10 text-accent" : "bg-warn/10 text-warn"}`}>
            {tunnelConnected ? "متصل" : "تونل قطع است"}
          </span>
        </div>
        <dl className="grid grid-cols-2 gap-2">
          <Stat label="IP" value={exit?.ip} />
          <Stat label="کشور" value={exit ? `${exit.country} · ${exit.colo}` : null} />
          <Stat label="تأخیر تا Cloudflare" value={exit ? `${exit.latencyMs}ms` : null} />
          <Stat label="WARP" value={exit?.warp} />
        </dl>
        <TestButton label="تست IP خروجی WARP" disabled={!tunnelConnected} onClick={test("warp")} result={warpResult} />
      </div>

      {directExit && (
        <div className="flex flex-col gap-2 rounded-2xl border border-border p-3">
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-sm font-medium">Direct (IP خود سرور)</h3>
            <span className="shrink-0 rounded-full bg-accent/10 px-2.5 py-1 text-xs text-accent">فعال</span>
          </div>
          <p className="text-xs leading-relaxed text-muted">
            ترافیک لینک‌های <span dir="ltr">ASiRi-Direct-*</span> بدون تونل مستقیم از خود سرور خارج می‌شود؛ حتی وقتی تونل قطع است کار می‌کند.
          </p>
          <TestButton label="تست IP خروجی Direct" onClick={test("direct")} result={directResult} />
        </div>
      )}
    </section>
  )
}
