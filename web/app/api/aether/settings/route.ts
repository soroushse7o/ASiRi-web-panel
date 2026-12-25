import { storageClearText, storageFlush, storageReadText, storageWriteText } from "@/lib/storage"
import { getFullStatus } from "@/lib/status"
import {
  loadPanelSettings,
  panelSettingsFromEnv,
  panelSettingsToEnv,
  savePanelSettings,
  type PanelSettings,
} from "@/lib/panel-settings"
import { restartShare } from "@/lib/share"

export const dynamic = "force-dynamic"

function readPreviousFile(): string | null {
  return storageReadText("panel-settings.json")
}

function restore(previousFile: string | null): void {
  if (previousFile === null) storageClearText("panel-settings.json")
  else storageWriteText("panel-settings.json", previousFile)
}

function isPersisted(): boolean {
  return storageReadText("panel-settings.json") !== null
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
    await storageFlush()
  } catch (err) {
    restore(previousFile)
    await storageFlush().catch(() => undefined)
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
