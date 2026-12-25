import type { ReactNode } from "react"
import type { LucideIcon } from "lucide-react"

 export function Stat({ icon: Icon, label, value, hint, mono = false }: {
  icon: LucideIcon
  label: string
  value: ReactNode
  hint?: ReactNode
  mono?: boolean
}) {
  return (
    <div className="flex items-start gap-3 rounded-2xl border border-white/5 bg-surface-2/60 p-3.5">
      <span className="grid size-9 shrink-0 place-items-center rounded-xl bg-accent/10 text-accent">
        <Icon className="size-4" aria-hidden />
      </span>
      <div className="flex min-w-0 flex-col gap-0.5">
        <span className="text-xs text-muted">{label}</span>
        <span className={`truncate font-bold ${mono ? "font-mono text-sm" : "text-base"}`} dir={mono ? "ltr" : undefined}>
          {value}
        </span>
        {hint && <span className="truncate text-[11px] text-muted">{hint}</span>}
      </div>
    </div>
  )
}
