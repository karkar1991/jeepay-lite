import { randomBytes } from "node:crypto";

/** Merchant API key. Returned to the seller once, then only its hash is stored. */
export function newApiKey(): string {
  return `mk_live_${randomBytes(16).toString("hex")}`;
}

/** Lookup + display form: first 10 chars and last 4. */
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

export function newMerchantId(): string {
  return `m_${randomBytes(4).toString("hex")}`;
}

export function newUserId(): string {
  return `u_${randomBytes(4).toString("hex")}`;
}

export function newLedgerId(): string {
  return `led_${randomBytes(8).toString("hex")}`;
}

export function newRefundId(): string {
  return `rf_${randomBytes(6).toString("hex")}`;
}

export function newStatementId(): string {
  return `stm_${randomBytes(8).toString("hex")}`;
}

export function newStatementImportId(): string {
  return `sim_${randomBytes(6).toString("hex")}`;
}
