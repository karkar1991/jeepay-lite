import { NextResponse } from "next/server";
import { createOrder } from "@/lib/actions";
import { authenticateMerchant } from "@/lib/merchant-auth";
import { getStore } from "@/lib/store";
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

  let body: { provider?: string; amount?: number; description?: string } = {};
  try {
    body = (await request.json()) as typeof body;
  } catch {
    body = {};
  }

  // Channel state (enabled, min/max) is enforced by createOrder itself.
  const result = createOrder({
    merchantId: merchant.id,
    provider: body.provider as Provider | undefined,
    amount: body.amount,
    description: body.description,
  });
  if (!result.order) {
    return NextResponse.json({ ok: false, message: result.message }, { status: result.code ?? 400 });
  }

  return NextResponse.json({
    ok: true,
    ref: result.order.ref,
    checkoutUrl: `/pay/${result.order.ref}`,
    order: result.order,
  });
}
