import { RETENTION_DAYS } from "./env";
import { getStore, save, sweepExpired } from "./store";
import type { Store } from "./types";
import { pumpWebhookQueue } from "./webhooks";

const TICK_MS = 30_000;

type JobState = {
  timer: NodeJS.Timeout;
  startedAt: string;
  runs: number;
  lastRunAt?: string;
  lastResult?: Record<string, number>;
};

const jobsGlobal = globalThis as unknown as { __jpJobs?: JobState };

/** Expires stale orders, promotes rotated secrets and applies the PII retention policy. */
export function runMaintenance(store: Store, now = Date.now()): Record<string, number> {
  let expired = 0;
  for (const order of store.orders) {
    if (order.status !== "pending" || new Date(order.expiresAt).getTime() >= now) continue;
    order.status = "expired";
    order.updatedAt = new Date(now).toISOString();
    order.timeline.push({ at: order.updatedAt, label: "Order expired" });
    expired += 1;
  }

  let promoted = 0;
  for (const merchant of store.merchants) {
    if (!merchant.webhookSecretPending || !merchant.webhookSecretActivateAt) continue;
    if (new Date(merchant.webhookSecretActivateAt).getTime() > now) continue;
    merchant.webhookSecret = merchant.webhookSecretPending;
    merchant.webhookSecretHint = merchant.webhookSecretPendingHint ?? "…";
    merchant.webhookSecretPending = undefined;
    merchant.webhookSecretPendingHint = undefined;
    merchant.webhookSecretActivateAt = undefined;
    promoted += 1;
  }

  let redacted = 0;
  const cutoff = now - RETENTION_DAYS * 86_400_000;
  for (const order of store.orders) {
    if (order.status === "pending" || order.status === "awaiting_verification") continue;
    if (order.payment.redactedAt) continue;
    if (new Date(order.createdAt).getTime() > cutoff) continue;
    if (!order.payment.senderPhone && !order.payment.txnId) continue;
    order.payment.senderPhone = undefined;
    order.payment.txnId = undefined;
    order.payment.redactedAt = new Date(now).toISOString();
    order.timeline.push({
      at: order.payment.redactedAt,
      label: "Payer details redacted",
      detail: `Retention policy: cleared after ${RETENTION_DAYS} days`,
    });
    redacted += 1;
  }

  if (expired || promoted || redacted) save();
  return { expired, promoted, redacted };
}

export async function runJobs(): Promise<void> {
  const store = getStore();
  const result = runMaintenance(store);
  if (sweepExpired(store)) save();
  await pumpWebhookQueue();

  if (jobsGlobal.__jpJobs) {
    jobsGlobal.__jpJobs.runs += 1;
    jobsGlobal.__jpJobs.lastRunAt = new Date().toISOString();
    jobsGlobal.__jpJobs.lastResult = result;
  }
}

/**
 * Starts the in-process scheduler once per server. It only runs while the app is
 * serving traffic; a multi-instance deployment should move this to a cron job.
 */
export function ensureJobs(): void {
  if (jobsGlobal.__jpJobs) return;
  const state: JobState = {
    timer: setInterval(() => void runJobs(), TICK_MS),
    startedAt: new Date().toISOString(),
    runs: 0,
  };
  state.timer.unref?.();
  jobsGlobal.__jpJobs = state;
  void runJobs();
}

export function jobsStatus(): JobState | undefined {
  return jobsGlobal.__jpJobs;
}
