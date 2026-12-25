import { HealthCard } from "./health-card"
import { LogsPanel } from "./logs-panel"
import type { AetherStatus } from "@/lib/types"

export function LogsView({ status }: { status: AetherStatus }) {
  return (
    <div className="grid gap-4 lg:grid-cols-3">
      <div className="lg:col-span-2">
        <LogsPanel logs={status.logs} />
      </div>
      <HealthCard status={status} />
    </div>
  )
}
