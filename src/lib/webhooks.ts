import { createHmac } from "node:crypto";
import { open } from "./crypto";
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

export const MAX_ATTEMPTS = 5;
/** Retry delays after attempt 1, 2, 3, 4 (attempt 5 is the last). */
const BACKOFF_SECONDS = [60, 300, 900, 3600];
const DELIVERY_TIMEOUT_MS = 8000;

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
  const refundedAmount = order.refundedAmount ?? 0;
  const lastRefund = order.refunds?.[order.refunds.length - 1];
  return {
    ref: order.ref,
    status: order.status,
    provider: order.provider,
    amount: order.amount,
    fee: order.fee,
    net: Math.max(0, order.amount - order.fee - refundedAmount),
    refundedAmount,
    description: order.description,
    createdAt: order.createdAt,
    paidAt: order.payment.verifiedAt ?? null,
    refundedAt: lastRefund?.at ?? null,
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

function newDelivery(
  merchant: Merchant,
  event: WebhookEvent,
  orderRef: string | null,
  payload: string,
): WebhookDelivery {
  return {
    id: newDeliveryId(),
    merchantId: merchant.id,
    orderRef,
    event,
    url: merchant.webhookUrl ?? "",
    status: "queued",
    attempts: 0,
    maxAttempts: MAX_ATTEMPTS,
    nextAttemptAt: new Date().toISOString(),
    payload,
    createdAt: new Date().toISOString(),
  };
}

function record(delivery: WebhookDelivery): WebhookDelivery {
  const store = getStore();
  store.deliveries.unshift(delivery);
  store.deliveries = store.deliveries.slice(0, 200);
  save();
  return delivery;
}

/** One HTTP attempt. Mutates and returns the delivery — caller saves. */
async function attemptDelivery(merchant: Merchant, delivery: WebhookDelivery): Promise<WebhookDelivery> {
  const now = new Date();
  delivery.attempts += 1;
  delivery.lastAttemptAt = now.toISOString();

  if (!merchant.webhookUrl || !merchant.webhookEnabled) {
    delivery.status = "failed";
    delivery.error = "Callback endpoint is disabled";
    delivery.nextAttemptAt = undefined;
    return delivery;
  }

  const timestamp = String(Math.floor(now.getTime() / 1000));
  let secret: string;
  try {
    secret = open(merchant.webhookSecret);
  } catch {
    delivery.status = "failed";
    delivery.error = "Signing secret could not be opened";
    delivery.nextAttemptAt = undefined;
    return delivery;
  }

  const signature = signPayload(secret, timestamp, delivery.payload);
  delivery.signature = signature;
  delivery.url = merchant.webhookUrl;

  try {
    const res = await fetch(merchant.webhookUrl, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "user-agent": "CUR-Pay-Webhooks/1.0",
        "cur-pay-event": delivery.event,
        "cur-pay-delivery": delivery.id,
        "cur-pay-attempt": String(delivery.attempts),
        "cur-pay-timestamp": timestamp,
        "cur-pay-signature": signature,
      },
      body: delivery.payload,
      signal: AbortSignal.timeout(DELIVERY_TIMEOUT_MS),
      cache: "no-store",
    });
    delivery.httpStatus = res.status;
    const text = await res.text().catch(() => "");
    delivery.responseSnippet = text.replace(/\s+/g, " ").trim().slice(0, 240);
    delivery.error = res.ok ? undefined : `Endpoint answered HTTP ${res.status}`;
    if (res.ok) {
      delivery.status = "delivered";
      delivery.nextAttemptAt = undefined;
      return delivery;
    }
  } catch (error) {
    delivery.error = error instanceof Error ? error.message : "Callback request failed";
  }

  if (delivery.attempts >= delivery.maxAttempts) {
    delivery.status = "failed";
    delivery.nextAttemptAt = undefined;
  } else {
    const delay = BACKOFF_SECONDS[Math.min(delivery.attempts - 1, BACKOFF_SECONDS.length - 1)];
    delivery.status = "queued";
    delivery.nextAttemptAt = new Date(Date.now() + delay * 1000).toISOString();
  }
  return delivery;
}

type PumpState = { current: Promise<void> | null };
const pumpState = globalThis as unknown as { __jpPump?: PumpState };
function pump(): PumpState {
  pumpState.__jpPump ??= { current: null };
  return pumpState.__jpPump;
}

/**
 * Delivers everything that is due. Automatic retries use exponential backoff
 * (1m, 5m, 15m, 1h) and stop after MAX_ATTEMPTS; the console can resend by hand.
 */
export async function pumpWebhookQueue(): Promise<void> {
  const state = pump();
  if (state.current) return state.current;

  state.current = (async () => {
    const store = getStore();
    const now = Date.now();
    const due = store.deliveries
      .filter(
        (d) =>
          d.status === "queued" &&
          (!d.nextAttemptAt || new Date(d.nextAttemptAt).getTime() <= now),
      )
      .slice(0, 5);

    for (const delivery of due) {
      const merchant = getMerchant(delivery.merchantId);
      if (!merchant) {
        delivery.status = "failed";
        delivery.error = "Merchant not found";
        delivery.nextAttemptAt = undefined;
      } else {
        await attemptDelivery(merchant, delivery);
      }
      save();
    }
  })()
    .catch(() => undefined)
    .finally(() => {
      state.current = null;
    });

  return state.current;
}

/**
 * Queues a callback when an order reaches a final state. Deliveries are recorded
 * once per order + event, so repeated verification clicks cannot double-send.
 */
export function emitOrderEvent(ref: string, event: OrderEvent): WebhookDelivery | null {
  const store = getStore();
  const order = store.orders.find((o) => o.ref === ref);
  if (!order) return null;

  const merchant = getMerchant(order.merchantId);
  if (!merchant || !merchant.webhookUrl || !merchant.webhookEnabled) return null;
  if (store.deliveries.some((d) => d.orderRef === ref && d.event === event)) return null;

  const delivery = record(newDelivery(merchant, event, ref, buildPayload(merchant, event, order)));
  void pumpWebhookQueue();
  return delivery;
}

/** Sends a sample event and waits for the first attempt so the console can report it. */
export async function sendTestEvent(merchant: Merchant): Promise<WebhookDelivery> {
  const sample = getStore().orders.find((o) => o.merchantId === merchant.id) ?? null;
  const delivery = record(
    newDelivery(merchant, "webhook.test", sample?.ref ?? null, buildPayload(merchant, "webhook.test", sample)),
  );
  await attemptDelivery(merchant, delivery);
  save();
  return delivery;
}

/** Re-posts a stored event as a new delivery with a fresh timestamp and signature. */
export async function resendDelivery(id: string): Promise<WebhookDelivery | null> {
  const store = getStore();
  const original = store.deliveries.find((d) => d.id === id);
  if (!original) return null;

  const merchant = getMerchant(original.merchantId);
  if (!merchant) return null;

  const delivery = record(
    newDelivery(merchant, original.event, original.orderRef, original.payload),
  );
  await attemptDelivery(merchant, delivery);
  save();
  return delivery;
}
