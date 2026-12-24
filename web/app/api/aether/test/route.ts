import { execFile } from "node:child_process"
import { promisify } from "node:util"
import { getStatus } from "@/lib/aether"
import type { TraceResult } from "@/lib/types"

export const dynamic = "force-dynamic"

const run = promisify(execFile)

/**
 * Exit IP test. No body (or exit="warp") = through the tunnel (needs the tunnel connected).
 * {exit:"direct"} = straight from the server, no tunnel required; the reported IP is the server's own.
 */
export async function POST(req: Request) {
  const body = (await req.json().catch(() => null)) as { exit?: string } | null
  const exit = body?.exit === "direct" ? "direct" : "warp"

  const status = getStatus()
  if (exit === "warp" && (status.phase !== "connected" || !status.options)) {
    return Response.json({ ok: false, error: "تونل هنوز متصل نیست" } satisfies TraceResult, { status: 409 })
  }

  const started = Date.now()
  const args = ["-sS", "--max-time", "15"]
  if (exit === "warp") args.push("--socks5-hostname", `127.0.0.1:${status.options!.port}`)
  args.push("https://www.cloudflare.com/cdn-cgi/trace")
  try {
    const { stdout } = await run("curl", args, { timeout: 20000 })
    const fields = Object.fromEntries(
      stdout
        .split("\n")
        .map((line) => line.split("="))
        .filter((pair) => pair.length === 2),
    )
    return Response.json({
      ok: true,
      ip: fields.ip,
      loc: fields.loc,
      colo: fields.colo,
      warp: fields.warp,
      ms: Date.now() - started,
    } satisfies TraceResult)
  } catch (err) {
    const message = (err as { stderr?: string }).stderr?.trim() || (err as Error).message
    return Response.json({ ok: false, error: message } satisfies TraceResult, { status: 502 })
  }
}
