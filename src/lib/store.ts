import fs from "node:fs";
import path from "node:path";
import { newApiKey, newWebhookSecret, apiKeyPrefix } from "./keys";
import { seedStore } from "./seed";
import type { Channel, Merchant, Order, Store } from "./types";

const DATA_DIR = path.join(process.cwd(), ".data");
const FILE = path.join(DATA_DIR, "store.json");

let cache: Store | null = null;

function sweep(store: Store): boolean {
  const now = Date.now();
  let changed = false;
  for (const order of store.orders) {
    if (order.status === "pending" && new Date(order.expiresAt).getTime() < now) {
      order.status = "expired";
      order.updatedAt = new Date().toISOString();
      order.timeline.push({ at: order.updatedAt, label: "Order expired" });
      changed = true;
    }
  }
  return changed;
}

/** Fills fields added after a store file was first written. */
function migrate(store: Store): boolean {
  let changed = false;
  if (!Array.isArray(store.deliveries)) {
    store.deliveries = [];
    changed = true;
  }
  for (const merchant of store.merchants) {
    if (!merchant.apiKey) {
      const key = newApiKey();
      merchant.apiKey = key;
      merchant.apiKeyPrefix = apiKeyPrefix(key);
      merchant.apiKeyCreatedAt = merchant.joinedAt ?? new Date().toISOString();
      changed = true;
    }
    if (!merchant.webhookSecret) {
      merchant.webhookSecret = newWebhookSecret();
      changed = true;
    }
    if (typeof merchant.webhookEnabled !== "boolean") {
      merchant.webhookEnabled = Boolean(merchant.webhookUrl);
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
    persist(cache);
    return cache;
  }

  const migrated = migrate(cache);
  if (sweep(cache) || migrated) persist(cache);
  return cache;
}

export function persist(store?: Store): void {
  const target = store ?? cache;
  if (!target) return;
  fs.mkdirSync(DATA_DIR, { recursive: true });
  fs.writeFileSync(FILE, JSON.stringify(target, null, 2));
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
