import { NextResponse } from "next/server";
import { refundOrder, reviewOrder, type ActionResult } from "@/lib/actions";
import { badRequest, guard, tooMany } from "@/lib/api";
import { rateLimit } from "@/lib/rate-limit";
import { emitOrderEvent, eventForStatus } from "@/lib/webhooks";

export const dynamic = "force-dynamic";

export async function POST(request: Request, ctx: { params: Promise<{ ref: string }> }) {
  const guarded = await guard(request, { role: "ops" });
  if ("response" in guarded) return guarded.response;

  const limited = rateLimit("order-ops", guarded.user.id, 120, 60_000);
  if (!limited.ok) return tooMany(limited.retryAfter);

  const { ref } = await ctx.params;
  let body: { action?: string; note?: string; amount?: number; reasonCode?: string } = {};
  try {
    body = (await request.json()) as typeof body;
  } catch {
    body = {};
  }

  const action = body.action;
  const result: ActionResult =
    action === "approve" || action === "reject"
      ? reviewOrder(ref, action, body.note, guarded.user.email)
      : action === "refund"
        ? refundOrder(ref, {
            amount: body.amount,
            reasonCode: body.reasonCode,
            note: body.note,
            by: guarded.user.email,
          })
        : { ok: false, message: "Unknown action" };

  if (!result.order && !result.ok) {
    const unknownAction = !action || !["approve", "reject", "refund"].includes(action);
    if (unknownAction) return badRequest(result.message);
  }

  const event = result.order ? eventForStatus(result.order.status) : null;
  const delivery = event ? emitOrderEvent(result.order!.ref, event) : null;

  return NextResponse.json(
    {
      ...result,
      callback: delivery ? { event: delivery.event, status: delivery.status, id: delivery.id } : null,
    },
    { status: result.ok ? 200 : 400 },
  );
}
