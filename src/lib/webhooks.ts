import { createHmac } from "node:crypto";
import { maskPhone } from "./format";
import { newDeliveryId, newEventId } from "./keys";
import { getMerchant, getStore, save } from "./store";
import type { Merchant, Order, OrderStatus, WebhookDelivery, WebhookEvent } from "./types";

export type OrderEvent = "order.paid" | "order.failed" | "order.refunded";

export const EVENT_LABEL: Record<WebhookEvent, string> = {
  "order.paid": "Order paid",
  "order.failed": "Order failed",
  "order.refunded": "Order refunded",
  "webhook.test": "Test event",
};

export function eventForStatus(status: OrderStatus): OrderEvent | null {
  if (status === "successful") return "order.paid";
  if (status === "failed") return "order.failed";
  if (status === "refunded") return "order.refunded";
  return null;
}

/**
 * Signature scheme: HMAC-SHA256 over "<unix timestamp>.<raw body>", hex, prefixed with "v1=".
 * Sent as `cur-pay-signature`, with the same timestamp in `cur-pay-timestamp`.
 */
export function signPayload(secret: string, timestamp: string, body: string): string {
  return `v1=${createHmac("sha256", secret).update(`${timestamp}.${body}`).digest("hex")}`;
}

function orderPayload(order: Order) {
  return {
    ref: order.ref,
    status: order.status,
    provider: order.provider,
    amount: order.amount,
    fee: order.fee,
    net: Math.max(0, order.amount - order.fee),
    description: order.description,
    createdAt: order.createdAt,
    paidAt: order.payment.verifiedAt ?? null,
    refundedAt: order.refund?.at ?? null,
    verifiedBy: order.payment.verifiedBy ?? null,
    payer: {
      phone: order.payment.senderPhone ? maskPhone(order.payment.senderPhone) : null,
      txnLast5: order.payment.txnId?.slice(-5) ?? null,
    },
  };
}

export function buildPayload(merchant: Merchant, event: WebhookEvent, order: Order | null): string {
  return JSON.stringify({
    id: newEventId(),
    event,
    createdAt: new Date().toISOString(),
    merchant: { id: merchant.id, name: merchant.name },
    order: order ? orderPayload(order) : null,
    ...(event === "webhook.test" ? { test: true } : {}),
  });
}

async function post(
  merchant: Merchant,
  event: WebhookEvent,
  orderRef: string | null,
  payload: string,
): Promise<WebhookDelivery> {
  const timestamp = String(Math.floor(Date.now() / 1000));
  const signature = signPayload(merchant.webhookSecret, timestamp, payload);
  const delivery: WebhookDelivery = {
    id: newDeliveryId(),
    merchantId: merchant.id,
    orderRef,
    event,
    url: merchant.webhookUrl ?? "",
    status: "failed",
    attempts: 1,
    signature,
    payload,
    createdAt: new Date().toISOString(),
    finishedAt: new Date().toISOString(),
  };

  if (!merchant.webhookUrl) {
    delivery.error = "No callback URL configured";
    return delivery;
  }

  try {
    const res = await fetch(merchant.webhookUrl, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "user-agent": "CUR-Pay-Webhooks/1.0",
        "cur-pay-event": event,
        "cur-pay-delivery": delivery.id,
        "cur-pay-timestamp": timestamp,
        "cur-pay-signature": signature,
      },
      body: payload,
      signal: AbortSignal.timeout(8000),
      cache: "no-store",
    });
    delivery.httpStatus = res.status;
    const text = await res.text().catch(() => "");
    delivery.responseSnippet = text.replace(/\s+/g, " ").trim().slice(0, 240);
    delivery.status = res.ok ? "delivered" : "failed";
    if (!res.ok) delivery.error = `Endpoint answered HTTP ${res.status}`;
  } catch (error) {
    delivery.error = error instanceof Error ? error.message : "Callback request failed";
  } finally {
    delivery.finishedAt = new Date().toISOString();
  }

  return delivery;
}

function record(delivery: WebhookDelivery): WebhookDelivery {
  const store = getStore();
  store.deliveries.unshift(delivery);
  store.deliveries = store.deliveries.slice(0, 200);
  save();
  return delivery;
}

/**
 * Fires when an order reaches a final state. Deliveries are recorded once per
 * order + event, so repeated verification clicks cannot double-charge the endpoint.
 */
export async function emitOrderEvent(ref: string, event: OrderEvent): Promise<WebhookDelivery | null> {
  const store = getStore();
  const order = store.orders.find((o) => o.ref === ref);
  if (!order) return null;
  const merchant = getMerchant(order.merchantId);
  if (!merchant || !merchant.webhookUrl || !merchant.webhookEnabled) return null;
  if (store.deliveries.some((d) => d.orderRef === ref && d.event === event)) return null;

  const delivery = await post(merchant, event, ref, buildPayload(merchant, event, order));
  return record(delivery);
}

export async function sendTestEvent(merchant: Merchant): Promise<WebhookDelivery> {
  const sample = getStore().orders.find((o) => o.merchantId === merchant.id) ?? null;
  const delivery = await post(
    merchant,
    "webhook.test",
    sample?.ref ?? null,
    buildPayload(merchant, "webhook.test", sample),
  );
  return record(delivery);
}

/** Re-posts a stored event with a fresh timestamp and signature. */
export async function resendDelivery(id: string): Promise<WebhookDelivery | null> {
  const store = getStore();
  const original = store.deliveries.find((d) => d.id === id);
  if (!original) return null;
  const merchant = getMerchant(original.merchantId);
  if (!merchant) return null;
  const delivery = await post(merchant, original.event, original.orderRef, original.payload);
  return record(delivery);
}
