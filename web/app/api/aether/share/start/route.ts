import { getProxyPort } from "@/lib/aether"
import { directExitEnabled } from "@/lib/relay"
import { getFullStatus } from "@/lib/status"
import { startShare } from "@/lib/share"

export const dynamic = "force-dynamic"

export async function POST() {
  const port = getProxyPort()
  // With DIRECT_EXIT=1 sharing works without the tunnel (the direct exit); otherwise the old rule stands.
  if (!port && !directExitEnabled()) {
    return Response.json({ error: "ابتدا تونل را وصل کنید." }, { status: 409 })
  }
  try {
    await startShare(port)
    return Response.json(getFullStatus())
  } catch (err) {
    return Response.json({ error: (err as Error).message }, { status: 500 })
  }
}
