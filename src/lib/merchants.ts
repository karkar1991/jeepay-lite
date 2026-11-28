import { hashApiKey, newPasswordHash, randomToken, seal, secretHint } from "./crypto";
import { apiKeyPrefix, newApiKey, newMerchantId, newUserId, newWebhookSecret } from "./keys";
import { getStore, save } from "./store";
import type { Merchant, MerchantStatus, User } from "./types";

const STATUSES: MerchantStatus[] = ["active", "review", "suspended"];

export type CreatedMerchant = {
  merchant: Merchant;
  ownerEmail: string;
  tempPassword: string;
};

/** Creates a merchant with a fresh key, sealed secret and one owner login. */
export function createMerchant(input: {
  name: string;
  contact: string;
  email: string;
  phone?: string;
  feePercent?: number;
}): CreatedMerchant {
  const store = getStore();
  const apiKey = newApiKey();
  const secret = newWebhookSecret();
  const tempPassword = `tmp_${randomToken(6)}`;
  const now = new Date().toISOString();
  const merchantId = newMerchantId();

  const merchant: Merchant = {
    id: merchantId,
    name: input.name,
    contact: input.contact,
    phone: input.phone?.trim() || "—",
    status: "review",
    feePercent: Math.min(20, Math.max(0, input.feePercent ?? 2)),
    joinedAt: now,
    apiKeyHash: hashApiKey(apiKey),
    apiKeyPrefix: apiKeyPrefix(apiKey),
    apiKeyCreatedAt: now,
    webhookSecret: seal(secret),
    webhookSecretHint: secretHint(secret),
    webhookEnabled: false,
  };

  const owner: User = {
    id: newUserId(),
    email: input.email.trim().toLowerCase(),
    name: input.contact,
    role: "merchant",
    merchantId,
    active: true,
    createdAt: now,
    ...newPasswordHash(tempPassword),
  };

  store.merchants.push(merchant);
  store.users.push(owner);
  save();
  return { merchant, ownerEmail: owner.email, tempPassword };
}

export function setMerchantStatus(id: string, status: string): boolean {
  if (!STATUSES.includes(status as MerchantStatus)) return false;
  const merchant = getStore().merchants.find((m) => m.id === id);
  if (!merchant) return false;
  merchant.status = status as MerchantStatus;
  save();
  return true;
}

/** Returns the new plaintext key once; only its hash is stored. */
export function rotateApiKey(id: string): string | null {
  const merchant = getStore().merchants.find((m) => m.id === id);
  if (!merchant) return null;
  const apiKey = newApiKey();
  merchant.apiKeyHash = hashApiKey(apiKey);
  merchant.apiKeyPrefix = apiKeyPrefix(apiKey);
  merchant.apiKeyCreatedAt = new Date().toISOString();
  merchant.apiKeyLastUsedAt = undefined;
  save();
  return apiKey;
}

/**
 * Staged rotation: callbacks keep signing with the current secret until the
 * grace window ends, so the merchant has time to deploy the new one.
 */
export function stageWebhookSecret(
  id: string,
  graceHours: number,
): { secret: string; activateAt: string } | null {
  const merchant = getStore().merchants.find((m) => m.id === id);
  if (!merchant) return null;
  const secret = newWebhookSecret();
  const activateAt = new Date(Date.now() + Math.max(0, graceHours) * 3_600_000).toISOString();
  merchant.webhookSecretPending = seal(secret);
  merchant.webhookSecretPendingHint = secretHint(secret);
  merchant.webhookSecretActivateAt = activateAt;
  save();
  return { secret, activateAt };
}

/** Switches to the new secret immediately and keeps the old one as "previous". */
export function activateWebhookSecret(id: string): { previousHint: string } | null {
  const merchant = getStore().merchants.find((m) => m.id === id);
  if (!merchant || !merchant.webhookSecretPending) return null;
  const previousHint = merchant.webhookSecretHint;
  merchant.webhookSecret = merchant.webhookSecretPending;
  merchant.webhookSecretHint = merchant.webhookSecretPendingHint ?? "…";
  merchant.webhookSecretPending = undefined;
  merchant.webhookSecretPendingHint = undefined;
  merchant.webhookSecretActivateAt = undefined;
  save();
  return { previousHint };
}
