"use client"

import { useEffect, useState } from "react"
import useSWR from "swr"
import { LayoutDashboard, Radio, RefreshCw, ScrollText, Settings2 } from "lucide-react"
import { InstallCard } from "./install-card"
import { LogsView } from "./logs-view"
import { OverviewView } from "./overview-view"
import { PersistenceBanner } from "./persistence-banner"
import { RelaySettingsCard } from "./relay-settings-card"
import { SettingsCard } from "./settings-card"
import { ShareCard } from "@/components/share-card"
import { TelegramProxyCard } from "@/components/telegram-proxy-card"
import { StatusPill } from "./status-pill"
import { DEFAULT_OPTIONS, type AetherStatus, type ShareSettings, type StartOptions } from "@/lib/types"

const VIEWS = [
  { id: "overview", label: "نمای کلی", icon: LayoutDashboard },
  { id: "share", label: "اشتراک", icon: Radio },
  { id: "settings", label: "تنظیمات", icon: Settings2 },
  { id: "logs", label: "لاگ‌ها", icon: ScrollText },
] as const

type View = (typeof VIEWS)[number]["id"]

const fetcher = (url: string) => fetch(url, { cache: "no-store" }).then((r) => r.json() as Promise<AetherStatus>)

async function postJson<T>(url: string, body?: unknown): Promise<T> {
  const res = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: body ? JSON.stringify(body) : undefined,
  })
  const data = await res.json()
  if (!res.ok) throw new Error(data.error ?? "درخواست ناموفق بود")
  return data as T
}

const tabActive = "border-accent/40 bg-accent/15 text-accent"
const tabIdle = "border-transparent text-muted hover:bg-white/5 hover:text-foreground"

export function Dashboard({ initialStatus }: { initialStatus: AetherStatus }) {
  const { data, mutate } = useSWR("/api/aether/status", fetcher, {
    fallbackData: initialStatus,
    refreshInterval: 5000,
  })
  const status = data ?? initialStatus
  const [view, setView] = useState<View>("overview")
  const [draft, setDraft] = useState<StartOptions>(initialStatus.options ?? initialStatus.savedOptions ?? DEFAULT_OPTIONS)
  const [busy, setBusy] = useState(false)
  const [actionError, setActionError] = useState<string | null>(null)

  // Follow the server's saved options (e.g. after a best-config run) instead of showing a stale draft.
  const savedKey = JSON.stringify(status.savedOptions ?? null)
  useEffect(() => {
    setDraft(status.savedOptions ?? DEFAULT_OPTIONS)
  }, [savedKey, status.savedOptions])

  const options = status.running && status.options ? status.options : draft

  async function act(fn: () => Promise<unknown>) {
    setBusy(true)
    setActionError(null)
    try {
      await fn()
    } catch (err) {
      setActionError((err as Error).message)
    } finally {
      await mutate()
      setBusy(false)
    }
  }

  const toggle = () => act(() => (status.running ? postJson("/api/aether/stop") : postJson("/api/aether/start", draft)))
  const startBest = () => act(() => postJson("/api/aether/best"))
  const cancelBest = () => act(() => postJson("/api/aether/best/cancel"))
  const startShare = () => act(() => postJson("/api/aether/share/start"))
  const stopShare = () => act(() => postJson("/api/aether/share/stop"))
  const saveShare = (settings: ShareSettings) => act(() => postJson("/api/aether/share/settings", settings))
  const install = () => act(() => postJson("/api/aether/install"))

  return (
    <div className="min-h-dvh">
      <header className="sticky top-0 z-30 border-b border-white/5 bg-background/80 backdrop-blur-md">
        <div className="mx-auto flex max-w-6xl items-center gap-3 px-4 pt-3">
          <img src="/icon.png" alt="" width={32} height={32} className="size-8 rounded-xl" />
          <div className="flex flex-col leading-tight">
            <span className="text-sm font-bold">ASiRi</span>
            <span className="text-[11px] text-muted">پنل کنترل تونل</span>
          </div>
          <div className="ms-auto flex items-center gap-2">
            <StatusPill phase={status.phase} />
            <button
              type="button"
              onClick={() => void mutate()}
              aria-label="به‌روزرسانی"
              title="به‌روزرسانی"
              className="grid size-9 place-items-center rounded-xl border border-white/5 bg-surface-2 text-muted transition hover:text-foreground"
            >
              <RefreshCw className="size-4" aria-hidden />
            </button>
          </div>
        </div>
        <nav className="mx-auto mt-3 flex max-w-6xl gap-1 overflow-x-auto px-4 pb-3" aria-label="منوی پنل">
          {VIEWS.map((item) => {
            const Icon = item.icon
            const active = view === item.id
            return (
              <button
                key={item.id}
                type="button"
                aria-current={active ? "page" : undefined}
                onClick={() => setView(item.id)}
                className={`flex shrink-0 items-center gap-2 rounded-xl border px-3 py-2 text-sm transition ${active ? tabActive : tabIdle}`}
              >
                <Icon className="size-4" aria-hidden />
                {item.label}
              </button>
            )
          })}
        </nav>
      </header>

      <main className="mx-auto w-full max-w-6xl px-4 py-5">
        {actionError && (
          <div role="alert" className="mb-4 flex items-start gap-3 rounded-2xl border border-danger/40 bg-danger/10 px-4 py-3 text-danger">
            <span className="text-sm leading-relaxed">{actionError}</span>
          </div>
        )}

        <div key={view} className="animate-view flex flex-col gap-4">
          {view === "overview" && (
            <OverviewView
              status={status}
              options={options}
              busy={busy}
              onToggle={toggle}
              onStartBest={startBest}
              onCancelBest={cancelBest}
              onInstall={install}
              onStartShare={startShare}
              onStopShare={stopShare}
            />
          )}

          {view === "share" && (
            <div className="flex flex-col gap-4">
              {status.binary ? (
                <ShareCard
                  share={status.share}
                  tunnelReady={status.phase === "connected" || status.share.directExit}
                  busy={busy}
                  onStart={startShare}
                  onStop={stopShare}
                  onSave={saveShare}
                />
              ) : (
                <InstallCard onInstall={install} busy={busy} />
              )}
              <TelegramProxyCard />
            </div>
          )}

          {view === "settings" && (
            <div className="grid gap-4 lg:grid-cols-2">
              <SettingsCard
                value={options}
                onChange={setDraft}
                disabled={status.running || status.bestConfig.state === "running"}
              />
              <RelaySettingsCard />
            </div>
          )}

          {view === "logs" && <LogsView status={status} />}
        </div>
      </main>

      <PersistenceBanner persistence={status.persistence} />

      <footer className="mx-auto w-full max-w-6xl px-4 pb-6 text-[11px] leading-relaxed text-muted">
        ASiRi panel — رابط غیررسمی برای مدیریت تونل aether. وضعیت از سرور هم‌زمان به‌روز می‌شود.
        · Storage: <code dir="ltr">{status.storage ?? "fs"}</code>
      </footer>
    </div>
  )
}
