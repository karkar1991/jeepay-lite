import { NextResponse } from "next/server";
import { createOrder } from "@/lib/actions";
import { authenticateMerchant } from "@/lib/merchant-auth";
import { clientIp, rateLimit } from "@/lib/rate-limit";
import { findOrder, getStore, save } from "@/lib/store";
import type { Provider } from "@/lib/types";

export const dynamic = "force-dynamic";

const NO_KEY = {
  ok: false,
  message: "Missing or invalid API key. Send it as the x-api-key header (or Authorization: Bearer <key>).",
  docs: "/dashboard/merchants",
};

/** Merchant order list — scoped to the key that signs the request. */
export async function GET(request: Request) {
  const merchant = authenticateMerchant(request);
  if (!merchant) return NextResponse.json(NO_KEY, { status: 401 });

  const limited = rateLimit("orders-read", merchant.id, 240, 60_000);
  if (!limited.ok) {
    return NextResponse.json(
      { ok: false, message: "Too many requests" },
      { status: 429, headers: { "retry-after": String(limited.retryAfter) } },
    );
  }

  const url = new URL(request.url);
  const status = url.searchParams.get("status");
  const limit = Math.min(200, Number(url.searchParams.get("limit") ?? "50") || 50);
  const orders = getStore()
    .orders.filter((o) => o.merchantId === merchant.id)
    .filter((o) => (status ? o.status === status : true))
    .slice(0, limit);

  return NextResponse.json({ ok: true, merchantId: merchant.id, count: orders.length, orders });
}

export async function POST(request: Request) {
  const merchant = authenticateMerchant(request);
  if (!merchant) return NextResponse.json(NO_KEY, { status: 401 });

  const limited = rateLimit("orders-create", merchant.id, 120, 60_000);
  if (!limited.ok) {
    return NextResponse.json(
      { ok: false, message: "Too many order requests" },
      { status: 429, headers: { "retry-after": String(limited.retryAfter) } },
    );
  }
  rateLimit("orders-create-ip", clientIp(request), 600, 60_000);

  let body: { provider?: string; amount?: number; description?: string; idempotencyKey?: string } = {};
  try {
    body = (await request.json()) as typeof body;
  } catch {
    body = {};
  }

  // A retried create (timeout, network blip) must not produce a second order.
  const idempotencyKey = (request.headers.get("idempotency-key") ?? body.idempotencyKey ?? "").trim();
  const store = getStore();

  if (idempotencyKey) {
    if (idempotencyKey.length > 200) {
      return NextResponse.json({ ok: false, message: "Idempotency-Key is too long" }, { status: 400 });
    }
    const seen = store.idempotency.find((r) => r.merchantId === merchant.id && r.key === idempotencyKey);
    const previous = seen ? findOrder(seen.orderRef) : undefined;
    if (previous) {
      return NextResponse.json({
        ok: true,
        idempotent: true,
        ref: previous.ref,
        checkoutUrl: `/pay/${previous.ref}`,
        order: previous,
      });
    }
  }

  // Channel state (enabled, min/max) and merchant status are enforced by createOrder.
  const result = createOrder({
    merchantId: merchant.id,
    provider: body.provider as Provider | undefined,
    amount: body.amount,
    description: body.description,
  });
  if (!result.order) {
    return NextResponse.json({ ok: false, message: result.message }, { status: result.code ?? 400 });
  }

  if (idempotencyKey) {
    store.idempotency.unshift({
      merchantId: merchant.id,
      key: idempotencyKey,
      orderRef: result.order.ref,
      createdAt: new Date().toISOString(),
    });
    store.idempotency = store.idempotency.slice(0, 500);
    save();
  }

  return NextResponse.json({
    ok: true,
    ref: result.order.ref,
    checkoutUrl: `/pay/${result.order.ref}`,
    order: result.order,
  });
}
