"use client"

import { AlertTriangle, Activity, CheckCircle2, Loader2, Zap } from "lucide-react"
import { useState } from "react"
import type { ExitInfo, TraceResult } from "@/lib/types"

function Stat({ label, value }: { label: string; value: string | number | null | undefined }) {
  return (
    <div className="flex flex-col gap-1 rounded-xl bg-surface-2/80 px-3 py-2">
      <dt className="text-[11px] text-muted">{label}</dt>
      <dd className="truncate font-mono text-sm" dir="ltr">
        {value ?? "—"}
      </dd>
    </div>
  )
}

function Result({ result }: { result: TraceResult | null }) {
  if (!result) {
    return <p className="text-xs leading-relaxed text-muted">پس از تست، اینجا نتیجه و IP خروج نمایش داده می‌شود.</p>
  }
  if (!result.ok) {
    return (
      <div
        role="alert"
        className="animate-result flex items-start gap-2 rounded-xl bg-danger/10 px-3 py-2 text-xs leading-relaxed text-danger"
      >
        <AlertTriangle className="mt-px size-4 shrink-0" aria-hidden />
        <span dir="ltr">{result.error}</span>
      </div>
    )
  }
  return (
    <div className="animate-result flex flex-col gap-2 rounded-xl bg-accent/10 px-3 py-2">
      <div className="flex items-center gap-2 text-accent">
        <CheckCircle2 className="size-4" aria-hidden />
        <span className="text-xs font-medium">خروجی کار می‌کند</span>
      </div>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 font-mono text-xs" dir="ltr">
        <span className="text-sm font-bold">{result.ip}</span>
        <span className="text-muted">{result.loc}</span>
        <span className="text-muted">{result.colo}</span>
        <span className="text-muted">warp={result.warp}</span>
        <span className="text-muted">{result.ms} ms</span>
      </div>
    </div>
  )
}

function ExitRow({
  title,
  hint,
  badge,
  badgeTone,
  accent,
  ip,
  meta,
  tunnelConnected,
  disabled,
  testKind,
  result,
  onTest,
}: {
  title: string
  hint: string
  badge: string
  badgeTone: "on" | "off"
  accent: "accent" | "direct"
  ip: string | null
  meta?: { country?: string; colo?: string; latencyMs?: number; warp?: string | null } | null
  tunnelConnected: boolean
  disabled?: boolean
  testKind: "warp" | "direct"
  result: TraceResult | null
  onTest: () => Promise<void>
}) {
  const [testing, setTesting] = useState(false)

  const tone = accent === "direct" ? "text-direct" : "text-accent"
  const soft = accent === "direct" ? "bg-direct/10 border-direct/30" : "bg-accent/10 border-accent/30"
  const badgeClass = badgeTone === "on" ? "bg-accent/10 text-accent" : "bg-warn/10 text-warn"

  async function run() {
    if (testing || disabled) return
    setTesting(true)
    try {
      await onTest()
    } catch {
      /* the error is shown in the result block */
    } finally {
      setTesting(false)
    }
  }

  return (
    <div className="flex flex-col gap-3 rounded-2xl border border-white/5 bg-surface-2/40 p-3">
      <div className="flex items-start justify-between gap-2">
        <div className="flex min-w-0 flex-col gap-0.5">
          <h3 className={`flex items-center gap-2 text-sm font-medium ${tone}`}>
            <Zap className="size-3.5" aria-hidden />
            {title}
          </h3>
          <p className="text-[11px] leading-relaxed text-muted">{hint}</p>
        </div>
        <span className={`shrink-0 rounded-full px-2.5 py-1 text-xs ${badgeClass}`}>{badge}</span>
      </div>

      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <span className="font-mono text-base font-bold" dir="ltr">
          {ip ?? "—"}
        </span>
        <span className="text-[11px] text-muted">IP خروج</span>
      </div>

      <dl className="grid grid-cols-2 gap-2">
        <Stat
          label="کشور / شهرک"
          value={meta ? `${meta.country ?? ""} · ${meta.colo ?? ""}`.replace(/\s·\s$/, "") || null : null}
        />
        <Stat label="تأخیر" value={meta?.latencyMs != null ? `${meta.latencyMs}ms` : null} />
        <Stat label="WARP" value={meta?.warp ?? null} />
        <Stat label="تونل" value={tunnelConnected ? "متصل" : "قطع"} />
      </dl>

      <button
        type="button"
        onClick={run}
        disabled={testing || disabled}
        className={`flex min-h-11 items-center justify-center gap-2 rounded-xl border px-4 text-sm font-medium transition active:scale-[0.99] disabled:opacity-60 ${soft} ${tone}`}
      >
        {testing ? <Loader2 className="size-4 animate-spin" aria-hidden /> : <Activity className="size-4" aria-hidden />}
        {testing ? "در حال تست…" : `تست IP خروجی ${testKind === "direct" ? "Direct" : "WARP"}`}
      </button>

      <Result result={result} />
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

  const warpMeta = exit
    ? { country: exit.country, colo: exit.colo, latencyMs: exit.latencyMs, warp: exit.warp }
    : warpResult?.ok
      ? { country: warpResult.loc, colo: warpResult.colo, latencyMs: warpResult.ms, warp: warpResult.warp }
      : null
  const warpIp = exit?.ip ?? (warpResult?.ok ? (warpResult.ip ?? null) : null)
  const directMeta = directResult?.ok
    ? { country: directResult.loc, colo: directResult.colo, latencyMs: directResult.ms, warp: directResult.warp }
    : null
  const directIp = directResult?.ok ? (directResult.ip ?? null) : null

  return (
    <section aria-labelledby="exit-title" className="flex flex-col gap-3 rounded-3xl border border-white/5 bg-gradient-to-b from-white/[0.05] to-white/[0.012] p-4 shadow-xl shadow-black/20">
      <div className="flex items-center justify-between gap-2">
        <h2 id="exit-title" className="text-sm font-semibold">
          خروجی تونل
        </h2>
        <span className={`shrink-0 rounded-full px-2.5 py-1 text-xs ${tunnelConnected ? "bg-accent/10 text-accent" : "bg-warn/10 text-warn"}`}>
          {tunnelConnected ? "تونل متصل" : "تونل قطع"}
        </span>
      </div>

      <ExitRow
        title="WARP (Cloudflare)"
        hint="خروج از تونل Cloudflare؛ وقتی تونل پایین است، به Direct برنمی‌گردد."
        badge={tunnelConnected ? "متصل" : "تونل قطع"}
        badgeTone={tunnelConnected ? "on" : "off"}
        accent="accent"
        ip={warpIp}
        meta={warpMeta}
        tunnelConnected={tunnelConnected}
        disabled={!tunnelConnected}
        testKind="warp"
        result={warpResult}
        onTest={test("warp")}
      />

      {directExit && (
        <ExitRow
          title="Direct (IP خود سرور)"
          hint="خروج TCP مستقیم؛ با تونل خاموش هم کار می‌کند."
          badge="فعال"
          badgeTone="on"
          accent="direct"
          ip={directIp}
          meta={directMeta}
          tunnelConnected={false}
          testKind="direct"
          result={directResult}
          onTest={test("direct")}
        />
      )}
    </section>
  )
}
