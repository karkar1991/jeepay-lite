import { newLedgerId } from "./keys";
import { getStore, save } from "./store";
import { refundedTotal, type LedgerEntry, type LedgerEntryKind, type Order, type Refund } from "./types";

const MAX_LEDGER = 5000;

/** Returns true when an entry of this kind already exists for the order. */
export function hasEntry(orderRef: string, kind: LedgerEntryKind): boolean {
  return getStore().ledger.some((e) => e.orderRef === orderRef && e.kind === kind);
}

/** Refund movements already written to the ledger for an order. */
export function refundEntries(orderRef: string): LedgerEntry[] {
  return getStore().ledger.filter((e) => e.orderRef === orderRef && e.kind === "order_refunded");
}

function record(entry: Omit<LedgerEntry, "id" | "at"> & { at?: string }): LedgerEntry {
  const store = getStore();
  const full: LedgerEntry = {
    id: newLedgerId(),
    at: entry.at ?? new Date().toISOString(),
    merchantId: entry.merchantId,
    orderRef: entry.orderRef,
    kind: entry.kind,
    refundId: entry.refundId,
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

/**
 * Records one refund movement as a reversal of the payment. Idempotent per
 * refund id, so several partial refunds on one order each get their own row.
 */
export function recordRefund(order: Order, refund: Refund, by?: string): LedgerEntry | null {
  const store = getStore();
  if (store.ledger.some((e) => e.refundId === refund.id)) return null;
  return record({
    merchantId: order.merchantId,
    orderRef: order.ref,
    kind: "order_refunded",
    refundId: refund.id,
    gross: -refund.amount,
    fee: -refund.feeReversed,
    net: -(refund.amount - refund.feeReversed),
    note: refund.note,
    by: by ?? refund.by,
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

  // A payment is credited once; a refund is recorded once per refund movement.
  const seen = new Set<string>();
  for (const e of store.ledger) {
    if (!e.orderRef) continue;
    const key = e.kind === "order_refunded" ? `${e.orderRef}::refund::${e.refundId ?? "unlinked"}` : `${e.orderRef}::${e.kind}`;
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
  }

  // Refund movements: every refund has one ledger row, the rows add up to the
  // order's refunded total, and a refunded order is refunded in full.
  for (const order of store.orders) {
    const refunds = order.refunds ?? [];
    const total = refundedTotal(order);
    const ledgerRows = refundEntries(order.ref);
    const ledgerTotal = -ledgerRows.reduce((sum, e) => sum + e.gross, 0);

    if (total > order.amount) issues.push(`order ${order.ref} refunded more than it was paid (${total} > ${order.amount})`);
    if (refunds.reduce((sum, r) => sum + r.amount, 0) !== total) {
      issues.push(`order ${order.ref} refundedAmount disagrees with its refund history`);
    }
    if (ledgerTotal !== total) {
      issues.push(`order ${order.ref} ledger refunds ${ledgerTotal} disagree with refunded total ${total}`);
    }
    for (const refund of refunds) {
      if (!ledgerRows.some((e) => e.refundId === refund.id)) {
        issues.push(`refund ${refund.id} on ${order.ref} has no ledger entry`);
      }
    }
    for (const row of ledgerRows) {
      if (row.refundId && !refunds.some((r) => r.id === row.refundId)) {
        issues.push(`ledger refund ${row.id} references unknown refund ${row.refundId}`);
      }
    }
    if (order.status === "refunded" && total !== order.amount) {
      issues.push(`order ${order.ref} is marked refunded but only ${total} of ${order.amount} was returned`);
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