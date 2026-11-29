import fs from "node:fs";
import path from "node:path";
import { hashApiKey, open, secretHint, seal } from "./crypto";
import { apiKeyPrefix, newApiKey, newLedgerId, newRefundId, newWebhookSecret } from "./keys";
import { seedStore } from "./seed";
import type { Channel, Merchant, Order, Store } from "./types";

const DATA_DIR = path.join(process.cwd(), ".data");
const FILE = path.join(DATA_DIR, "store.json");

let cache: Store | null = null;

export function sweepExpired(store: Store, now = Date.now()): boolean {
  let changed = false;
  for (const order of store.orders) {
    if (order.status === "pending" && new Date(order.expiresAt).getTime() < now) {
      order.status = "expired";
      order.updatedAt = new Date(now).toISOString();
      order.timeline.push({ at: order.updatedAt, label: "Order expired" });
      changed = true;
    }
  }
  return changed;
}

type LegacyMerchant = Merchant & { apiKey?: string };

/** Fills fields added after a store file was first written. */
function migrate(store: Store): boolean {
  let changed = false;

  for (const [field, fallback] of [
    ["deliveries", []],
    ["users", []],
    ["sessions", []],
    ["idempotency", []],
    ["ledger", []],
    ["statements", []],
    ["statementImports", []],
    ["audit", []],
  ] as const) {
    if (!Array.isArray(store[field])) {
      (store as unknown as Record<string, unknown>)[field] = fallback;
      changed = true;
    }
  }
  if (typeof store.revision !== "number") {
    store.revision = 1;
    changed = true;
  }

  for (const merchant of store.merchants as LegacyMerchant[]) {
    // Keys used to be stored in plaintext; hash them and drop the original.
    if (merchant.apiKey) {
      merchant.apiKeyHash = hashApiKey(merchant.apiKey);
      merchant.apiKeyPrefix = apiKeyPrefix(merchant.apiKey);
      delete merchant.apiKey;
      changed = true;
    }
    if (!merchant.apiKeyHash) {
      const key = newApiKey();
      merchant.apiKeyHash = hashApiKey(key);
      merchant.apiKeyPrefix = apiKeyPrefix(key);
      merchant.apiKeyCreatedAt = merchant.joinedAt ?? new Date().toISOString();
      changed = true;
    }
    // Secrets used to be stored in plaintext; seal them at rest.
    if (!merchant.webhookSecret) {
      const secret = newWebhookSecret();
      merchant.webhookSecret = seal(secret);
      merchant.webhookSecretHint = secretHint(secret);
      changed = true;
    } else if (!merchant.webhookSecret.startsWith("enc:v1:")) {
      merchant.webhookSecretHint = secretHint(merchant.webhookSecret);
      merchant.webhookSecret = seal(merchant.webhookSecret);
      changed = true;
    }
    if (!merchant.webhookSecretHint) {
      try {
        merchant.webhookSecretHint = secretHint(open(merchant.webhookSecret));
      } catch {
        merchant.webhookSecretHint = "…";
      }
      changed = true;
    }
    if (typeof merchant.webhookEnabled !== "boolean") {
      merchant.webhookEnabled = Boolean(merchant.webhookUrl);
      changed = true;
    }
  }

  for (const delivery of store.deliveries) {
    if (typeof delivery.maxAttempts !== "number") {
      delivery.maxAttempts = 5;
      changed = true;
    }
  }

  // Refunds used to be a single object on the order. Turn it into a history row
  // so partial refunds can be tracked and reversed one movement at a time.
  type LegacyRefund = { amount: number; at: string; reason: string; by: string };
  for (const order of store.orders as (Order & { refund?: LegacyRefund })[]) {
    if (!Array.isArray(order.refunds)) {
      order.refunds = [];
      changed = true;
    }
    const legacy = order.refund;
    if (legacy) {
      const amount = Math.round(legacy.amount ?? order.amount);
      const feeReversed = order.amount > 0 ? Math.round((order.fee * amount) / order.amount) : 0;
      order.refunds.push({
        id: newRefundId(),
        amount,
        feeReversed,
        reasonCode: "other",
        note: legacy.reason,
        at: legacy.at,
        by: legacy.by,
      });
      delete order.refund;
      changed = true;
    }
    const total = order.refunds.reduce((sum, refund) => sum + refund.amount, 0);
    if (order.refundedAmount !== total) {
      order.refundedAmount = total;
      changed = true;
    }
  }

  // Backfill ledger entries for orders that predate the ledger. Only terminal
  // (successful/refunded) orders produce entries; pending/failed/expired do not.
  if (!Array.isArray(store.ledger)) {
    store.ledger = [];
    changed = true;
  }
  const existing = new Set(store.ledger.map((e) => `${e.orderRef}::${e.kind}`));
  for (const order of store.orders) {
    if (order.status === "successful" || order.status === "refunded") {
      const key = `${order.ref}::order_paid`;
      if (!existing.has(key)) {
        store.ledger.unshift({
          id: newLedgerId(),
          at: order.payment.verifiedAt ?? order.updatedAt,
          merchantId: order.merchantId,
          orderRef: order.ref,
          kind: "order_paid",
          gross: order.amount,
          fee: order.fee,
          net: order.amount - order.fee,
          note: `Backfilled on migration (${order.payment.verifiedBy ?? "auto"})`,
        });
        existing.add(key);
        changed = true;
      }
    }
  }

  // One ledger row per refund movement. Rows written before refund ids existed
  // are adopted instead of re-created, so migrating never double-counts money.
  for (const order of store.orders) {
    const unlinked = store.ledger.filter(
      (e) => e.orderRef === order.ref && e.kind === "order_refunded" && !e.refundId,
    );
    for (const refund of order.refunds ?? []) {
      if (store.ledger.some((e) => e.refundId === refund.id)) continue;
      const adopted = unlinked.shift();
      if (adopted) {
        adopted.refundId = refund.id;
        adopted.gross = -refund.amount;
        adopted.fee = -refund.feeReversed;
        adopted.net = -(refund.amount - refund.feeReversed);
        adopted.note = refund.note;
        adopted.by = refund.by;
      } else {
        store.ledger.unshift({
          id: newLedgerId(),
          at: refund.at,
          merchantId: order.merchantId,
          orderRef: order.ref,
          kind: "order_refunded",
          refundId: refund.id,
          gross: -refund.amount,
          fee: -refund.feeReversed,
          net: -(refund.amount - refund.feeReversed),
          note: refund.note,
          by: refund.by,
        });
      }
      changed = true;
    }
  }

  return changed;
}

export function getStore(): Store {
  if (cache) return cache;

  try {
    const raw = fs.readFileSync(FILE, "utf8");
    cache = JSON.parse(raw) as Store;
  } catch {
    cache = seedStore();
  }

  const migrated = migrate(cache);
  if (sweepExpired(cache) || migrated) persist(cache);
  return cache;
}

export function persist(store?: Store): void {
  const target = store ?? cache;
  if (!target) return;

  fs.mkdirSync(DATA_DIR, { recursive: true });
  target.revision = (target.revision ?? 0) + 1;
  // Write-then-rename so a crash never leaves a half-written store behind.
  const tmp = `${FILE}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(target, null, 2), { mode: 0o600 });
  fs.renameSync(tmp, FILE);
}

export function save(): void {
  persist();
}

export function findOrder(ref: string): Order | undefined {
  return getStore().orders.find((o) => o.ref === ref);
}

export function getMerchant(merchantId: string): Merchant | undefined {
  return getStore().merchants.find((m) => m.id === merchantId);
}

export function getChannelForProvider(provider: string): Channel | undefined {
  return getStore().channels.find((c) => c.provider === provider);
}

export function touch(order: Order, label: string, detail?: string): void {
  const at = new Date().toISOString();
  order.updatedAt = at;
  order.timeline.push({ at, label, detail });
}
