import { randomBytes } from "node:crypto";

/** Merchant API key. Shown once in full on the integration page, then treated as a password. */
export function newApiKey(): string {
  return `mk_live_${randomBytes(16).toString("hex")}`;
}

/** Short, safe-to-display form: first 10 chars + last 4. */
export function apiKeyPrefix(key: string): string {
  if (key.length <= 14) return key;
  return `${key.slice(0, 10)}…${key.slice(-4)}`;
}

export function newWebhookSecret(): string {
  return `whsec_${randomBytes(24).toString("hex")}`;
}

export function newDeliveryId(): string {
  return `whd_${randomBytes(8).toString("hex")}`;
}

export function newEventId(): string {
  return `evt_${randomBytes(8).toString("hex")}`;
}
