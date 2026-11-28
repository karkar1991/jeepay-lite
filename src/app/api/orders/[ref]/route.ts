import { NextResponse } from "next/server";
import { refundOrder, reviewOrder, type ActionResult } from "@/lib/actions";
import { emitOrderEvent, eventForStatus } from "@/lib/webhooks";

export const dynamic = "force-dynamic";

export async function POST(request: Request, ctx: { params: Promise<{ ref: string }> }) {
  const { ref } = await ctx.params;
  let body: { action?: string; note?: string } = {};
  try {
    body = (await request.json()) as typeof body;
  } catch {
    body = {};
  }

  const action = body.action;
  const result: ActionResult =
    action === "approve" || action === "reject"
      ? reviewOrder(ref, action, body.note)
      : action === "refund"
        ? refundOrder(ref, body.note)
        : { ok: false, message: "Unknown action" };

  const event = result.order ? eventForStatus(result.order.status) : null;
  const delivery = event ? await emitOrderEvent(result.order!.ref, event) : null;

  return NextResponse.json(
    {
      ...result,
      callback: delivery
        ? { event: delivery.event, status: delivery.status, httpStatus: delivery.httpStatus ?? null }
        : null,
    },
    { status: result.ok ? 200 : 400 },
  );
}
