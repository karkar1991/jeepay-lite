import { newLedgerId } from "./keys";
import { getStore, save } from "./store";
import type { LedgerEntry, LedgerEntryKind, Order } from "./types";

const MAX_LEDGER = 5000;

/** Returns true when an entry of this kind already exists for the order. */
export function hasEntry(orderRef: string, kind: LedgerEntryKind): boolean {
  return getStore().ledger.some((e) => e.orderRef === orderRef && e.kind === kind);
}

function record(entry: Omit<LedgerEntry, "id" | "at"> & { at?: string }): LedgerEntry {
  const store = getStore();
  const full: LedgerEntry = {
    id: newLedgerId(),
    at: entry.at ?? new Date().toISOString(),
    merchantId: entry.merchantId,
    orderRef: entry.orderRef,
    kind: entry.kind,
    gross: entry.gross,
    fee: entry.fee,
    net: entry.net,
    note: entry.note,
    by: entry.by,
  };
  store.ledger.unshift(full);
  if (store.ledger.length > MAX_LEDGER) store.ledger.length = MAX_LEDGER;
  save();
  return full;
}

/** Records a successful payment as a credit to the merchant. Idempotent. */
export function recordOrderPaid(order: Order, by?: string): LedgerEntry | null {
  if (hasEntry(order.ref, "order_paid")) return null;
  return record({
    merchantId: order.merchantId,
    orderRef: order.ref,
    kind: "order_paid",
    gross: order.amount,
    fee: order.fee,
    net: order.amount - order.fee,
    note: `Payment verified (${order.payment.verifiedBy ?? "auto"})`,
    by,
  });
}

/** Records a full refund as a reversal of the original payment. Idempotent. */
export function recordOrderRefunded(order: Order, by?: string): LedgerEntry | null {
  if (hasEntry(order.ref, "order_refunded")) return null;
  const amount = order.refund?.amount ?? order.amount;
  const fee = order.amount > 0 ? Math.round((order.fee * amount) / order.amount) : 0;
  return record({
    merchantId: order.merchantId,
    orderRef: order.ref,
    kind: "order_refunded",
    gross: -amount,
    fee: -fee,
    net: -(amount - fee),
    note: order.refund?.reason ?? "Refund issued",
    by: by ?? order.refund?.by,
  });
}

/** Net balance owed to a merchant (positive = platform owes merchant). */
export function merchantBalance(merchantId: string): number {
  return getStore()
    .ledger.filter((e) => e.merchantId === merchantId)
    .reduce((sum, e) => sum + e.net, 0);
}

/** Total platform revenue (fees) recorded in the ledger. */
export function platformRevenue(): number {
  return getStore().ledger.reduce((sum, e) => sum + e.fee, 0);
}

export type ReconcileResult = { ok: boolean; issues: string[] };

/**
 * Checks structural consistency between orders and the ledger:
 *  - every successful order has a paid entry (and no duplicate)
 *  - every refunded order has a refund entry
 *  - no orphan entries (referencing a missing order)
 *  - per-order entries are unique by kind
 */
export function reconcile(): ReconcileResult {
  const store = getStore();
  const issues: string[] = [];

  // Duplicate (order, kind) pairs.
  const seen = new Set<string>();
  for (const e of store.ledger) {
    if (!e.orderRef) continue;
    const key = `${e.orderRef}::${e.kind}`;
    if (seen.has(key)) issues.push(`duplicate ledger entry for ${key}`);
    seen.add(key);
  }

  // Orphan entries.
  const orderRefs = new Set(store.orders.map((o) => o.ref));
  for (const e of store.ledger) {
    if (e.orderRef && !orderRefs.has(e.orderRef)) {
      issues.push(`orphan ledger entry ${e.id} references missing order ${e.orderRef}`);
    }
  }

  // Missing entries for terminal orders.
  for (const order of store.orders) {
    if (order.status === "successful" || order.status === "refunded") {
      if (!store.ledger.some((e) => e.orderRef === order.ref && e.kind === "order_paid")) {
        issues.push(`successful order ${order.ref} has no paid ledger entry`);
      }
    }
    if (order.status === "refunded") {
      if (!store.ledger.some((e) => e.orderRef === order.ref && e.kind === "order_refunded")) {
        issues.push(`refunded order ${order.ref} has no refund ledger entry`);
      }
    }
  }

  // Entry/order amount agreement.
  for (const e of store.ledger) {
    if (!e.orderRef) continue;
    const order = store.orders.find((o) => o.ref === e.orderRef);
    if (!order) continue;
    if (e.kind === "order_paid" && (e.gross !== order.amount || e.fee !== order.fee)) {
      issues.push(`paid entry ${e.id} disagrees with order ${order.ref} (gross/fee)`);
    }
  }

  return { ok: issues.length === 0, issues };
}