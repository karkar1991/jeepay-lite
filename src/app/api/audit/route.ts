import { NextResponse } from "next/server";
import { guard } from "@/lib/api";
import { recentAudit } from "@/lib/audit";

export const dynamic = "force-dynamic";

/** Ops-only audit trail. Optional filters: ?action=order.&actor=ops@&limit=100 */
export async function GET(request: Request) {
  const guarded = await guard(request, { role: "ops" });
  if ("response" in guarded) return guarded.response;

  const url = new URL(request.url);
  const events = recentAudit({
    limit: Number(url.searchParams.get("limit") ?? "100") || 100,
    action: url.searchParams.get("action") ?? undefined,
    actor: url.searchParams.get("actor") ?? undefined,
  });

  return NextResponse.json({ ok: true, count: events.length, events });
}
