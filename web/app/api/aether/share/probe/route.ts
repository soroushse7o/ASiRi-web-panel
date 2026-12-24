import { getApiLimiter, rateLimitResponse } from "@/lib/ratelimit"
import { probeOwnExit } from "@/lib/share"

export const dynamic = "force-dynamic"

const limiter = getApiLimiter()

export async function POST(req: Request) {
  const limited = limiter.hit(`exit-probe:${req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ?? "local"}`)
  if (!limited.allowed) return rateLimitResponse(limited)

  const body = await req.json().catch(() => null)
  const exit = body?.exit === "direct" ? "direct" : "warp"
  const result = await probeOwnExit(exit)
  return Response.json(result, { status: result.ok ? 200 : 502 })
}
