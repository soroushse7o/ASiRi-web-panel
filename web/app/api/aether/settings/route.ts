import { readFileSync, writeFileSync } from "node:fs"
import { getFullStatus } from "@/lib/status"
import {
  clearPanelSettingsFile,
  loadPanelSettings,
  panelSettingsFromEnv,
  panelSettingsToEnv,
  savePanelSettings,
  filePathForSettings,
  type PanelSettings,
} from "@/lib/panel-settings"
import { restartShare } from "@/lib/share"

export const dynamic = "force-dynamic"

function readPreviousFile(): string | null {
  try {
    return readFileSync(filePathForSettings(), "utf8")
  } catch {
    return null
  }
}

function restore(previousFile: string | null): void {
  try {
    if (previousFile === null) clearPanelSettingsFile()
    else writeFileSync(filePathForSettings(), previousFile, { mode: 0o600 })
  } catch {
    /* best effort */
  }
}

function isPersisted(): boolean {
  try {
    readFileSync(filePathForSettings(), "utf8")
    return true
  } catch {
    return false
  }
}

export async function GET() {
  return Response.json({ settings: loadPanelSettings(), persisted: isPersisted() })
}

export async function PUT(req: Request) {
  const body = await req.json().catch(() => null)
  const previousFile = readPreviousFile()
  const previousSettings: PanelSettings = previousFile
    ? (JSON.parse(previousFile) as { inbound: PanelSettings["inbound"]; gateway: PanelSettings["gateway"] })
    : panelSettingsFromEnv()

  const { settings, errors } = savePanelSettings(body)
  if (Object.keys(errors).length > 0) {
    return Response.json({ error: "تنظیمات معتبر نیست", errors, settings: loadPanelSettings() }, { status: 400 })
  }

  try {
    await restartShare()
  } catch (err) {
    restore(previousFile)
    // Put the environment back so the running process keeps the old behavior, then try once more.
    panelSettingsToEnv(previousSettings)
    await restartShare().catch(() => undefined)
    return Response.json(
      { error: `ذخیره شد اما قابل اعمال نبود: ${(err as Error).message}`, rolledBack: true },
      { status: 502 },
    )
  }

  return Response.json({ ok: true, settings, status: getFullStatus() })
}
