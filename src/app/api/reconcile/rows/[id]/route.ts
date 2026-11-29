import { NextResponse } from "next/server";
import { badRequest, guard, tooMany } from "@/lib/api";
import { recordAudit } from "@/lib/audit";
import { rateLimit } from "@/lib/rate-limit";
import { ignoreStatementRow, matchStatementRow } from "@/lib/reconcile";
import { emitOrderEvent } from "@/lib/webhooks";

export const dynamic = "force-dynamic";

/** Ops resolve one exception: match the line to an order, or close it. */
export async function POST(request: Request, ctx: { params: Promise<{ id: string }> }) {
  const guarded = await guard(request, { role: "ops" });
  if ("response" in guarded) return guarded.response;

  const limited = rateLimit("statement-resolve", guarded.user.id, 120, 60_000);
  if (!limited.ok) return tooMany(limited.retryAfter);

  const { id } = await ctx.params;
  let body: { action?: string; orderRef?: string; note?: string } = {};
  try {
    body = (await request.json()) as typeof body;
  } catch {
    body = {};
  }

  if (body.action === "match") {
    if (!body.orderRef) return badRequest("Choose the order to match this transfer to");
    const result = matchStatementRow(id, body.orderRef, {
      by: guarded.user.name,
      note: body.note,
    });
    const delivery = result.order ? emitOrderEvent(result.order.ref, "order.paid") : null;
    if (result.ok) {
      recordAudit({
        actor: guarded.user.email,
        role: "ops",
        action: "statement.match",
        targetType: "statement",
        targetId: id,
        summary: `Matched statement line to order ${body.orderRef}`,
        detail: body.note,
      });
    }
    return NextResponse.json(
      { ...result, callback: delivery ? { id: delivery.id, status: delivery.status } : null },
      { status: result.ok ? 200 : 400 },
    );
  }

  if (body.action === "ignore") {
    const result = ignoreStatementRow(id, { by: guarded.user.name, note: body.note });
    if (result.ok) {
      recordAudit({
        actor: guarded.user.email,
        role: "ops",
        action: "statement.ignore",
        targetType: "statement",
        targetId: id,
        summary: "Closed a statement line without a payment",
        detail: body.note,
      });
    }
    return NextResponse.json(result, { status: result.ok ? 200 : 400 });
  }

  return badRequest("Unknown action — use match or ignore");
}
