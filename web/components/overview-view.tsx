"use client"

import { Activity, Globe, Radio, RefreshCw, Rocket } from "lucide-react"
import { Stat } from "./ui"
import { BestCard } from "./best-card"
import { ConnectionCard } from "./connection-card"
import { ExitCard } from "./exit-card"
import { InstallCard } from "./install-card"
import { PHASE_LABEL, formatDuration } from "@/lib/labels"
import type { AetherStatus, StartOptions } from "@/lib/types"

const primary = "inline-flex min-h-11 items-center justify-center gap-2 rounded-xl bg-accent px-4 text-sm font-medium text-accent-foreground transition active:scale-[0.99] disabled:opacity-50"
const secondary = "inline-flex min-h-11 items-center justify-center gap-2 rounded-xl border border-border-strong bg-surface-2 px-4 text-sm font-medium text-foreground transition active:scale-[0.99] disabled:opacity-50"

export function OverviewView({
  status,
  options,
  busy,
  onToggle,
  onStartBest,
  onCancelBest,
  onInstall,
  onStartShare,
  onStopShare,
}: {
  status: AetherStatus
  options: StartOptions
  busy: boolean
  onToggle: () => void
  onStartBest: () => void
  onCancelBest: () => void
  onInstall: () => void
  onStartShare: () => void
  onStopShare: () => void
}) {
  const share = status.share
  const shareActive = share.phase === "on" || share.phase === "starting" || share.phase === "reconnecting"

  return (
    <div className="flex flex-col gap-4">
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat
          icon={Activity}
          label="تونل"
          value={status.running ? PHASE_LABEL[status.phase] : "خاموش"}
          hint={status.running ? `مدت: ${formatDuration(status.uptimeSec)}` : "برای اتصال انتخاب کنید"}
        />
        <Stat
          icon={Globe}
          label="خروجی تونل"
          value={status.exit?.ip ?? "—"}
          hint={status.exit ? `${status.exit.country} · ${status.exit.colo}` : "در انتظار پاسخ"}
          mono
        />
        <Stat icon={Radio} label="اتصال‌های اشتراک" value={share.activeConnections} hint={`${share.totalConnections} در کل`} />
        <Stat
          icon={Rocket}
          label="خروجی‌ها"
          value={share.directExit ? "۲" : "۱"}
          hint={share.directExit ? "WARP + Direct" : "فقط WARP"}
        />
      </div>

      <div className="flex flex-col gap-3 rounded-2xl border border-white/5 bg-surface-2/40 p-4 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex items-center gap-3">
          <span className={`grid size-10 place-items-center rounded-xl ${shareActive ? "bg-accent/10 text-accent" : "bg-surface-3 text-muted"}`}>
            <Radio className="size-5" aria-hidden />
          </span>
          <div className="flex flex-col">
            <span className="text-sm font-medium">اشتراک خارج</span>
            <span className="text-xs text-muted">
              {share.phase === "on"
                ? `فعال · ${share.activeConnections} اتصال`
                : share.phase === "error"
                  ? "خطا"
                  : share.phase === "starting" || share.phase === "reconnecting"
                    ? "در حال اتصال..."
                    : "خاموش"}
            </span>
          </div>
        </div>
        <div className="flex flex-wrap gap-2">
          <button type="button" className={secondary} onClick={onStopShare} disabled={busy || share.phase === "off"}>
            قطع
          </button>
          <button type="button" className={primary} onClick={onStartShare} disabled={busy || shareActive}>
            <RefreshCw className="size-4" aria-hidden />
            شروع
          </button>
        </div>
      </div>

      {!status.binary ? (
        <InstallCard onInstall={onInstall} busy={busy} />
      ) : (
        <>
          <div className="grid gap-4 lg:grid-cols-3">
            <div className="lg:col-span-2">
              <ConnectionCard status={status} options={options} busy={busy} onToggle={onToggle} />
            </div>
            <ExitCard exit={status.exit} directExit={share.directExit} tunnelConnected={status.phase === "connected"} />
          </div>
          <BestCard best={status.bestConfig} lastGood={status.lastGood} busy={busy} onStart={onStartBest} onCancel={onCancelBest} />
        </>
      )}
    </div>
  )
}
