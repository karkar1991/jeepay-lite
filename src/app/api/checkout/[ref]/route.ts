import { NextResponse } from "next/server";
import { createOrder, keepPending, recordPayment, verifyPayment, type ActionResult } from "@/lib/actions";
import { isDemo } from "@/lib/env";
import { normalizePhone } from "@/lib/format";
import { ensureJobs } from "@/lib/jobs";
import { clientIp, rateLimit } from "@/lib/rate-limit";
import { findOrder } from "@/lib/store";
import { emitOrderEvent, eventForStatus } from "@/lib/webhooks";

export const dynamic = "force-dynamic";

type Body = {
  action?: "record" | "fail" | "verify" | "autoverify" | "pending" | "renew";
  senderPhone?: string;
  txnId?: string;
  last5?: string;
};

export async function POST(request: Request, ctx: { params: Promise<{ ref: string }> }) {
  ensureJobs();

  const ip = clientIp(request);
  const burst = rateLimit("checkout", ip, 60, 60_000);
  if (!burst.ok) {
    return NextResponse.json(
      { ok: false, message: `Too many attempts — try again in ${burst.retryAfter}s` },
      { status: 429, headers: { "retry-after": String(burst.retryAfter) } },
    );
  }

  const { ref } = await ctx.params;
  const perOrder = rateLimit("checkout-order", `${ip}:${ref}`, 15, 60_000);
  if (!perOrder.ok) {
    return NextResponse.json(
      { ok: false, message: `Too many attempts on this checkout — try again in ${perOrder.retryAfter}s` },
      { status: 429, headers: { "retry-after": String(perOrder.retryAfter) } },
    );
  }

  let body: Body = {};
  try {
    body = (await request.json()) as Body;
  } catch {
    body = {};
  }

  // Everything that could make a live order look paid without money arriving is
  // refused server-side, not just hidden in the UI: the payer may record a transfer
  // (record/pending), but only operations or the statement matcher confirm it.
  if (!isDemo() && (body.action === "autoverify" || body.action === "verify" || body.action === "fail" || body.action === "renew")) {
    return NextResponse.json(
      {
        ok: false,
        message:
          body.action === "verify"
            ? "Transfers are confirmed by the merchant against the wallet statement — the payer cannot verify their own payment"
            : "That action is only available in demo mode",
      },
      { status: 403 },
    );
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
      result = recordPayment(ref, { senderPhone: body.senderPhone, txnId: body.txnId });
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

  // Callbacks are queued and retried in the background, so a slow merchant
  // endpoint never delays the payer's response.
  const event = result.order ? eventForStatus(result.order.status) : null;
  const delivery = event ? emitOrderEvent(result.order!.ref, event) : null;

  return NextResponse.json(
    {
      ok: result.ok,
      message: result.message,
      status: result.order?.status,
      attempts: result.order?.payment.attempts,
      lastError: result.order?.payment.lastError ?? null,
      receipt: result.receipt,
      callback: delivery ? { event: delivery.event, status: delivery.status, id: delivery.id } : null,
    },
    { status: result.ok ? 200 : result.code ?? 400 },
  );
}
