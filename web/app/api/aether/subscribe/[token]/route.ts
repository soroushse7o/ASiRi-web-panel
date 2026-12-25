import { NextResponse } from "next/server"
import { getShareStatus } from "@/lib/share"
import { formatSubscription, getSubscriptionToken, selectSubscriptionLinks } from "@/lib/subscription"

export const dynamic = "force-dynamic"

export async function GET(req: Request, { params }: { params: Promise<{ token: string }> }) {
  const { token } = await params
  if (token !== getSubscriptionToken()) return new NextResponse("Not found", { status: 404 })

  const links = selectSubscriptionLinks(getShareStatus())
  if (links.length === 0) {
    return new NextResponse(null, { status: 204, headers: { "Cache-Control": "no-store" } })
  }

  const format = new URL(req.url).searchParams.get("format") === "base64" ? "base64" : "plain"
  return new NextResponse(formatSubscription(links, format), {
    headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" },
  })
}
