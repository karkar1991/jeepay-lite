import { NextResponse } from "next/server";
import { createOrder, keepPending, recordPayment, verifyPayment, type ActionResult } from "@/lib/actions";
import { findOrder } from "@/lib/store";
import { normalizePhone } from "@/lib/format";
import { emitOrderEvent, eventForStatus } from "@/lib/webhooks";

export const dynamic = "force-dynamic";

type Body = {
  action?: "record" | "fail" | "verify" | "autoverify" | "pending" | "renew";
  senderPhone?: string;
  last5?: string;
};

export async function POST(request: Request, ctx: { params: Promise<{ ref: string }> }) {
  const { ref } = await ctx.params;
  let body: Body = {};
  try {
    body = (await request.json()) as Body;
  } catch {
    body = {};
  }

  // "Start a new demo order" from the checkout page reuses this order's merchant and
  // amount, so channel limits and enable/disable are applied by createOrder.
  if (body.action === "renew") {
    const order = findOrder(ref);
    if (!order) return NextResponse.json({ ok: false, message: "Order not found" }, { status: 404 });
    const created = createOrder({
      merchantId: order.merchantId,
      provider: order.provider,
      amount: order.amount,
      description: order.description,
    });
    if (!created.order) {
      return NextResponse.json({ ok: false, message: created.message }, { status: created.code ?? 400 });
    }
    return NextResponse.json({
      ok: true,
      message: "New demo order created",
      ref: created.order.ref,
      checkoutUrl: `/pay/${created.order.ref}`,
    });
  }

  let result: ActionResult;
  switch (body.action) {
    case "record":
      result = recordPayment(ref);
      break;
    case "fail":
      result = recordPayment(ref, { simulateFailure: true });
      break;
    case "verify":
      result = verifyPayment(ref, {
        senderPhone: body.senderPhone ?? "",
        last5: body.last5 ?? "",
      });
      break;
    case "autoverify": {
      // Demo helper: re-checks the transfer the payer already recorded.
      const order = findOrder(ref);
      if (!order?.payment.senderPhone || !order.payment.txnId) {
        result = { ok: false, message: "No recorded transfer to verify" };
      } else {
        result = verifyPayment(ref, {
          senderPhone: normalizePhone(order.payment.senderPhone),
          last5: order.payment.txnId.slice(-5),
        });
      }
      break;
    }
    case "pending":
      result = keepPending(ref);
      break;
    default:
      result = { ok: false, message: "Unknown action" };
  }

  // Merchant callbacks are signed and recorded before the response, so the
  // delivery shows up on the next render of the order and merchant pages.
  const event = result.order ? eventForStatus(result.order.status) : null;
  const delivery = event ? await emitOrderEvent(result.order!.ref, event) : null;

  return NextResponse.json(
    {
      ok: result.ok,
      message: result.message,
      status: result.order?.status,
      attempts: result.order?.payment.attempts,
      lastError: result.order?.payment.lastError ?? null,
      receipt: result.receipt,
      callback: delivery
        ? { event: delivery.event, status: delivery.status, httpStatus: delivery.httpStatus ?? null }
        : null,
    },
    { status: result.ok ? 200 : 400 },
  );
}
