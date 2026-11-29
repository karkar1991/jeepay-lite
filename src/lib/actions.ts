import { recordAudit } from "./audit";
import { isDemo } from "./env";
import { dayKey, isValidMmPhone, mmk, normalizePhone } from "./format";
import { newRefundId } from "./keys";
import { findOrder, getChannelForProvider, getStore, save, touch } from "./store";
import { recordOrderPaid, recordRefund } from "./ledger";
import {
  PROVIDERS,
  REFUND_REASON_LABEL,
  refundableAmount,
  refundedTotal,
  type Order,
  type Provider,
  type Refund,
  type RefundReasonCode,
} from "./types";

export type ActionResult = {
  ok: boolean;
  message: string;
  /** Suggested HTTP status for API routes wrapping this action. */
  code?: number;
  order?: Order;
  receipt?: { senderPhone: string; txnId: string; amount: number };
};

const MAX_ATTEMPTS = 3;

function randomDigits(length: number): string {
  return Array.from({ length }, () => Math.floor(Math.random() * 10)).join("");
}

function newRef(): string {
  const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ0123456789";
  const chunk = (len: number) =>
    Array.from({ length: len }, () => alphabet[Math.floor(Math.random() * alphabet.length)]).join("");
  return `CUR-${chunk(7)}-${chunk(4)}`;
}

/**
 * Money counting against a channel's daily cap: every checkout opened today that
 * is still open or was paid. Failed, expired and refunded checkouts free their
 * slot again, so a merchant is never blocked by a cancelled attempt.
 */
export function channelDailyUsage(provider: Provider | string, at: Date = new Date()): number {
  const today = dayKey(at);
  return getStore()
    .orders.filter(
      (order) =>
        order.provider === provider &&
        dayKey(order.createdAt) === today &&
        order.status !== "failed" &&
        order.status !== "expired" &&
        order.status !== "refunded",
    )
    .reduce((sum, order) => sum + order.amount, 0);
}

function feeFor(provider: Provider, amount: number): number {
  const channel = getChannelForProvider(provider);
  const percent = channel?.feePercent ?? 1.8;
  return Math.round((amount * percent) / 100);
}

export function createOrder(input: {
  merchantId?: string;
  provider?: Provider;
  amount?: number;
  description?: string;
}): ActionResult {
  const store = getStore();
  const merchant = store.merchants.find((m) => m.id === (input.merchantId ?? "m_curment")) ?? store.merchants[0];
  if (!merchant) return { ok: false, code: 404, message: "Merchant not found" };
  if (merchant.status !== "active") {
    return {
      ok: false,
      code: 403,
      message: `Merchant ${merchant.name} is ${merchant.status} — new checkouts are blocked`,
    };
  }

  const provider = (input.provider ?? "KBZPay") as Provider;
  if (!PROVIDERS.includes(provider)) {
    return { ok: false, code: 400, message: "provider must be KBZPay, Wave or AYA" };
  }

  const channel = getChannelForProvider(provider);
  if (!channel) return { ok: false, code: 409, message: `${provider} is not configured for collection` };
  if (!channel.enabled) {
    return {
      ok: false,
      code: 409,
      message: `${provider} is turned off in Payment setup — no new checkouts can be created for it`,
    };
  }

  const amount = Math.round(Number(input.amount) || 0);
  if (!Number.isFinite(amount) || amount < channel.minAmount || amount > channel.maxAmount) {
    return {
      ok: false,
      code: 400,
      message: `Amount must be between ${mmk(channel.minAmount)} and ${mmk(channel.maxAmount)} for ${provider}`,
    };
  }

  // Daily collection cap per channel: it is a hard stop on new checkout volume,
  // checked against everything opened today (open or paid) before the order is
  // written, so a burst cannot overshoot the cap by racing several checkouts.
  const usedToday = channelDailyUsage(provider);
  const remainingToday = channel.dailyCap - usedToday;
  if (amount > remainingToday) {
    return {
      ok: false,
      code: 409,
      message:
        remainingToday <= 0
          ? `${provider} has reached its daily cap of ${mmk(channel.dailyCap)} — no new checkouts until tomorrow`
          : `${provider} daily cap: ${mmk(usedToday)} of ${mmk(channel.dailyCap)} already used today, ${mmk(
              remainingToday,
            )} left — this ${mmk(amount)} checkout would exceed it`,
    };
  }

  const now = new Date();
  const ref = newRef();

  const order: Order = {
    ref,
    merchantId: merchant.id,
    provider,
    amount,
    fee: feeFor(provider, amount),
    status: "pending",
    createdAt: now.toISOString(),
    updatedAt: now.toISOString(),
    expiresAt: new Date(now.getTime() + 30 * 60000).toISOString(),
    description: input.description?.trim() || "Demo checkout",
    payment: { attempts: 0 },
    timeline: [
      {
        at: now.toISOString(),
        label: "Order created",
        detail: `${provider} · ${getChannelForProvider(provider)?.accountNo ?? "—"}`,
      },
    ],
  };

  store.orders.unshift(order);
  save();
  return { ok: true, message: "Order created", order };
}

export function recordPayment(
  ref: string,
  options: { simulateFailure?: boolean; senderPhone?: string; txnId?: string } = {},
): ActionResult {
  const order = findOrder(ref);
  if (!order) return { ok: false, message: "Order not found" };
  if (order.status === "successful" || order.status === "refunded") {
    return { ok: false, message: "This order is already paid" };
  }
  if (order.status === "failed") return { ok: false, message: "This order is closed" };
  if (order.status === "expired") return { ok: false, message: "This order expired — ask the merchant for a new one" };

  // One transfer report per checkout: re-recording would mint fresh details and
  // reset the match window, letting a payer retry past the 3-attempt lockout.
  if (order.payment.recordedAt || order.payment.txnId) {
    return {
      ok: false,
      message: "A transfer is already recorded for this checkout — only one report is allowed per order",
    };
  }

  const demo = isDemo();

  if (options.simulateFailure) {
    if (!demo) {
      return { ok: false, code: 403, message: "Simulated failures are only available in demo mode" };
    }
    order.status = "failed";
    order.payment.lastError = "Payer reported a failed transfer";
    touch(order, "Payment failed", "Simulated failed transfer at the wallet app");
    save();
    return { ok: false, message: "Payment marked as failed", order };
  }

  let senderPhone: string;
  let txnId: string;
  if (demo) {
    // Demo checkout invents deterministic-enough sample details for the payer.
    senderPhone = `09${Math.random() < 0.5 ? "7" : "9"}${randomDigits(8)}`;
    txnId = `5${randomDigits(11)}`;
  } else {
    // Live mode: the payer must type what is printed on their own receipt.
    senderPhone = normalizePhone(options.senderPhone ?? "");
    txnId = (options.txnId ?? "").replace(/\s+/g, "");
    if (!isValidMmPhone(senderPhone)) {
      return {
        ok: false,
        code: 400,
        message: "Enter the sender wallet number from your transfer receipt (starts with 09)",
      };
    }
    if (!/^\d{6,24}$/.test(txnId)) {
      return {
        ok: false,
        code: 400,
        message: "Enter the transaction ID from your transfer receipt (6–24 digits)",
      };
    }
  }

  // One wallet transaction may only pay one order. Without this, the same real
  // transfer could be recorded against several checkouts before settlement.
  const clash = getStore().orders.find(
    (entry) =>
      entry.ref !== order.ref && entry.provider === order.provider && entry.payment.txnId === txnId,
  );
  if (clash) {
    return {
      ok: false,
      code: 409,
      message: "This transaction ID is already recorded on another order",
    };
  }

  order.payment = {
    ...order.payment,
    senderPhone,
    txnId,
    recordedAt: new Date().toISOString(),
    lastError: undefined,
  };
  if (order.status === "pending") order.status = "awaiting_verification";
  touch(order, "Payer recorded a transfer", `${senderPhone} · txn …${txnId.slice(-5)}`);
  save();

  return {
    ok: true,
    message: demo
      ? "Demo transfer recorded"
      : "Transfer recorded — it will be matched against the wallet statement",
    order,
    receipt: { senderPhone, txnId, amount: order.amount },
  };
}

export function verifyPayment(ref: string, input: { senderPhone: string; last5: string }): ActionResult {
  const order = findOrder(ref);
  if (!order) return { ok: false, message: "Order not found" };

  // Live payments are confirmed by operations against the wallet statement. A payer
  // who knows their own receipt details must never be able to mark an order paid
  // before the money is actually seen in the receiving account.
  if (!isDemo()) {
    return {
      ok: false,
      code: 403,
      message:
        "Transfers are confirmed by the merchant against the wallet statement — the payer cannot verify their own payment",
    };
  }

  if (order.status === "successful" || order.status === "refunded") {
    return { ok: false, message: "This payment is already verified" };
  }
  if (order.status === "failed") return { ok: false, message: "This order is closed after failed verification" };
  if (order.status === "expired") return { ok: false, message: "This order expired" };
  if (order.status === "pending" || !order.payment.txnId) {
    return { ok: false, message: "Record the transfer on step 01 first" };
  }

  if (!isValidMmPhone(input.senderPhone)) {
    return { ok: false, message: "Sender number must start with 09 and have 9–11 digits" };
  }
  const last5 = (input.last5 || "").replace(/\D/g, "");
  if (last5.length !== 5) {
    return { ok: false, message: "Enter exactly the last 5 digits of the transaction ID" };
  }

  const expectedPhone = normalizePhone(order.payment.senderPhone ?? "");
  const expectedLast5 = (order.payment.txnId ?? "").slice(-5);
  const phoneOk = normalizePhone(input.senderPhone) === expectedPhone;
  const digitsOk = last5 === expectedLast5;
  order.payment.attempts += 1;

  if (phoneOk && digitsOk) {
    order.status = "successful";
    order.fee = feeFor(order.provider, order.amount);
    order.payment.verifiedAt = new Date().toISOString();
    order.payment.verifiedBy = "auto";
    order.payment.lastError = undefined;
    touch(order, "Payment verified", "Sender number and last 5 transaction digits matched");
    save();
    recordOrderPaid(order, "auto");
    return { ok: true, message: "Payment verified", order };
  }

  const problems: string[] = [];
  if (!phoneOk) problems.push("sender number does not match");
  if (!digitsOk) problems.push("last 5 transaction digits do not match");
  const remaining = Math.max(0, MAX_ATTEMPTS - order.payment.attempts);
  const detail =
    remaining > 0
      ? `Mismatch (${problems.join(", ")}) · ${order.payment.attempts}/${MAX_ATTEMPTS} attempts used`
      : `Mismatch (${problems.join(", ")}) · attempts exhausted`;

  order.payment.lastError = detail;
  touch(order, "Verification failed", detail);

  if (remaining === 0) {
    order.status = "failed";
    touch(order, "Payment failed", "Verification attempts exhausted — please contact the merchant");
  }

  save();
  return {
    ok: false,
    message:
      remaining > 0
        ? `Details do not match the recorded transfer. ${remaining} attempt${remaining === 1 ? "" : "s"} left.`
        : "Details do not match. This order is now closed.",
    order,
  };
}

export function keepPending(ref: string): ActionResult {
  const order = findOrder(ref);
  if (!order) return { ok: false, message: "Order not found" };
  touch(order, "Payer kept the order pending", "Checkout closed without verification");
  save();
  return { ok: true, message: "Order left pending", order };
}

export function reviewOrder(
  ref: string,
  decision: "approve" | "reject",
  note?: string,
  actor?: string,
): ActionResult {
  const order = findOrder(ref);
  if (!order) return { ok: false, message: "Order not found" };
  if (order.status !== "awaiting_verification" && order.status !== "pending") {
    return { ok: false, message: "Only open orders can be reviewed" };
  }

  if (decision === "approve") {
    order.status = "successful";
    order.fee = feeFor(order.provider, order.amount);
    order.payment.verifiedAt = new Date().toISOString();
    order.payment.verifiedBy = "ops";
    order.payment.lastError = undefined;
    touch(order, "Approved by operations", note?.trim() || "Matched against the wallet statement by hand");
    save();
    recordOrderPaid(order, "ops");
    recordAudit({
      actor: actor ?? "ops console",
      role: "ops",
      action: "order.approve",
      targetType: "order",
      targetId: order.ref,
      summary: `Approved ${mmk(order.amount)} ${order.provider} payment for ${order.merchantId}`,
      detail: note?.trim(),
    });
    return { ok: true, message: "Payment approved", order };
  }

  order.status = "failed";
  order.payment.lastError = note?.trim() || "Rejected by operations — no matching transfer found";
  touch(order, "Rejected by operations", order.payment.lastError);
  save();
  recordAudit({
    actor: actor ?? "ops console",
    role: "ops",
    action: "order.reject",
    targetType: "order",
    targetId: order.ref,
    summary: `Rejected ${mmk(order.amount)} ${order.provider} payment for ${order.merchantId}`,
    detail: order.payment.lastError,
  });
  return { ok: true, message: "Payment rejected", order };
}

/**
 * Marks an order paid from an imported statement line. Used by both the
 * automatic matcher and the ops manual match, so the ledger/timeline path is
 * identical no matter who decided.
 */
export function confirmStatementPayment(
  order: Order,
  input: {
    amount: number;
    senderPhone?: string;
    txnId?: string;
    transferredAt: string;
    source: "auto" | "manual";
    by?: string;
    note?: string;
  },
): ActionResult {
  if (!["pending", "awaiting_verification", "expired"].includes(order.status)) {
    return { ok: false, message: "Only open or expired orders can be matched to a statement" };
  }
  if (Math.round(input.amount) !== order.amount) {
    return { ok: false, message: "The statement amount does not equal the order amount" };
  }

  const at = new Date().toISOString();
  order.status = "successful";
  order.fee = feeFor(order.provider, order.amount);
  order.payment.verifiedAt = at;
  order.payment.verifiedBy = input.source === "auto" ? "auto" : "ops";
  order.payment.lastError = undefined;
  if (!order.payment.senderPhone && input.senderPhone) order.payment.senderPhone = input.senderPhone;
  if (!order.payment.txnId && input.txnId) order.payment.txnId = input.txnId;
  if (!order.payment.recordedAt) order.payment.recordedAt = input.transferredAt;

  touch(
    order,
    input.source === "auto" ? "Matched to bank statement" : "Matched to bank statement by operations",
    input.note?.trim() ||
      `Statement transfer${input.txnId ? ` …${input.txnId.slice(-5)}` : ""} received ${input.transferredAt.slice(0, 10)}`,
  );
  save();
  recordOrderPaid(order, input.by ?? (input.source === "auto" ? "statement auto-match" : "ops"));
  return { ok: true, message: "Payment matched to the statement", order };
}

const REFUND_REASONS = Object.keys(REFUND_REASON_LABEL) as RefundReasonCode[];

function normalizeReasonCode(input?: string): RefundReasonCode {
  return REFUND_REASONS.includes(input as RefundReasonCode) ? (input as RefundReasonCode) : "other";
}

/**
 * Issues a full or partial refund. Partial refunds are first-class: each one is
 * stored on the order, reverses its proportional share of the platform fee and
 * writes its own ledger row, so several refunds on one payment stay exact.
 * A refund that clears the remaining balance closes the order as refunded.
 */
export function refundOrder(
  ref: string,
  input: { amount?: number; reasonCode?: string; note?: string; by?: string } = {},
): ActionResult {
  const order = findOrder(ref);
  if (!order) return { ok: false, code: 404, message: "Order not found" };
  if (order.status === "refunded") {
    return { ok: false, message: "This payment has already been refunded in full" };
  }
  if (order.status !== "successful") {
    return { ok: false, message: "Only successful payments can be refunded" };
  }

  const remaining = refundableAmount(order);
  if (remaining <= 0) {
    return { ok: false, message: "There is nothing left to refund on this payment" };
  }

  const amount = input.amount === undefined ? remaining : Math.round(Number(input.amount));
  if (!Number.isFinite(amount) || amount <= 0) {
    return { ok: false, code: 400, message: "Refund amount must be more than 0 MMK" };
  }
  if (amount > remaining) {
    return {
      ok: false,
      code: 400,
      message: `Only ${mmk(remaining)} of this ${mmk(order.amount)} payment can still be refunded`,
    };
  }

  const refunds = order.refunds ?? [];
  const reversedSoFar = refunds.reduce((sum, r) => sum + r.feeReversed, 0);
  // The last refund takes the rounding remainder so fee reversals always add up
  // to exactly the fee that was earned on the payment.
  const feeReversed =
    amount === remaining
      ? Math.max(0, order.fee - reversedSoFar)
      : Math.round((order.fee * amount) / order.amount);

  const reasonCode = normalizeReasonCode(input.reasonCode);
  const at = new Date().toISOString();
  const refund: Refund = {
    id: newRefundId(),
    amount,
    feeReversed,
    reasonCode,
    note: input.note?.trim() || REFUND_REASON_LABEL[reasonCode],
    at,
    by: input.by?.trim() || "Ops console",
  };

  const totalRefunded = refundedTotal(order) + amount;
  order.refunds = [...refunds, refund];
  order.refundedAmount = totalRefunded;
  const full = totalRefunded >= order.amount;
  if (full) order.status = "refunded";

  touch(
    order,
    full ? "Full refund issued" : "Partial refund issued",
    `${mmk(amount)} · ${REFUND_REASON_LABEL[reasonCode]}${refund.note !== REFUND_REASON_LABEL[reasonCode] ? ` · ${refund.note}` : ""}`,
  );
  save();
  recordRefund(order, refund, refund.by);
  recordAudit({
    actor: refund.by,
    role: "ops",
    action: "order.refund",
    targetType: "order",
    targetId: order.ref,
    summary: `${full ? "Full" : "Partial"} refund of ${mmk(amount)} on a ${mmk(order.amount)} payment`,
    detail: `${REFUND_REASON_LABEL[reasonCode]}${refund.note !== REFUND_REASON_LABEL[reasonCode] ? ` · ${refund.note}` : ""}`,
  });
  return {
    ok: true,
    message: full
      ? `Full refund of ${mmk(amount)} recorded`
      : `Partial refund of ${mmk(amount)} recorded — ${mmk(order.amount - totalRefunded)} still refundable`,
    order,
  };
}

export function setChannelEnabled(id: string, enabled: boolean, actor?: string): ActionResult {
  const channel = getStore().channels.find((c) => c.id === id);
  if (!channel) return { ok: false, message: "Channel not found" };
  channel.enabled = enabled;
  save();
  recordAudit({
    actor: actor ?? "ops console",
    role: "ops",
    action: enabled ? "channel.enable" : "channel.disable",
    targetType: "channel",
    targetId: channel.id,
    summary: `${enabled ? "Enabled" : "Disabled"} ${channel.provider} collections`,
  });
  return { ok: true, message: `${channel.provider} ${enabled ? "enabled" : "disabled"}` };
}

export function updateChannelCap(id: string, dailyCap: number, actor?: string): ActionResult {
  const channel = getStore().channels.find((c) => c.id === id);
  if (!channel) return { ok: false, message: "Channel not found" };
  const cap = Math.round(Number(dailyCap));
  if (!Number.isFinite(cap) || cap < 0 || cap > 1_000_000_000) {
    return { ok: false, message: "Daily cap must be between 0 and 1,000,000,000 MMK" };
  }
  const used = channelDailyUsage(channel.provider);
  const previous = channel.dailyCap;
  channel.dailyCap = cap;
  save();
  recordAudit({
    actor: actor ?? "ops console",
    role: "ops",
    action: "channel.cap",
    targetType: "channel",
    targetId: channel.id,
    summary: `${channel.provider} daily cap ${mmk(previous)} → ${mmk(cap)}`,
    detail: `${mmk(used)} already used today`,
  });
  return {
    ok: true,
    message:
      used > cap
        ? `${channel.provider} daily cap set to ${mmk(cap)} — today's ${mmk(used)} already exceeds it, so new checkouts are blocked until tomorrow`
        : `${channel.provider} daily cap set to ${mmk(cap)} (${mmk(Math.max(0, cap - used))} left today)`,
  };
}

export function updateChannelFee(id: string, feePercent: number, actor?: string): ActionResult {
  const channel = getStore().channels.find((c) => c.id === id);
  if (!channel) return { ok: false, message: "Channel not found" };
  if (!Number.isFinite(feePercent) || feePercent < 0 || feePercent > 20) {
    return { ok: false, message: "Fee must be between 0 and 20 percent" };
  }
  const previous = channel.feePercent;
  channel.feePercent = Math.round(feePercent * 100) / 100;
  save();
  recordAudit({
    actor: actor ?? "ops console",
    role: "ops",
    action: "channel.fee",
    targetType: "channel",
    targetId: channel.id,
    summary: `${channel.provider} fee ${previous}% → ${channel.feePercent}%`,
  });
  return { ok: true, message: `${channel.provider} fee set to ${channel.feePercent}%` };
}

export function todayKey(): string {
  return dayKey(new Date());
}
