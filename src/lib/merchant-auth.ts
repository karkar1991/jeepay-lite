import { hashApiKey, safeEqual } from "./crypto";
import { apiKeyPrefix } from "./keys";
import { getStore, save } from "./store";
import type { Merchant } from "./types";

function keyFromRequest(request: Request): string | null {
  const direct = request.headers.get("x-api-key");
  if (direct && direct.trim()) return direct.trim();
  const auth = request.headers.get("authorization");
  if (auth && auth.toLowerCase().startsWith("bearer ")) return auth.slice(7).trim();
  return null;
}

/**
 * Resolves the merchant that owns the presented API key. Only a SHA-256 hash is
 * stored, so a leaked store file does not leak usable keys.
 */
export function authenticateMerchant(request: Request): Merchant | null {
  const key = keyFromRequest(request);
  if (!key) return null;

  const store = getStore();
  const candidateHash = hashApiKey(key);
  const prefix = apiKeyPrefix(key);
  const merchant = store.merchants.find(
    (m) => m.apiKeyPrefix === prefix && safeEqual(m.apiKeyHash, candidateHash),
  );
  if (!merchant) return null;

  const last = merchant.apiKeyLastUsedAt ? new Date(merchant.apiKeyLastUsedAt).getTime() : 0;
  if (Date.now() - last > 30_000) {
    merchant.apiKeyLastUsedAt = new Date().toISOString();
    save();
  }
  return merchant;
}

/** Adds hashing to a freshly generated key so callers only touch hashes. */
export function hashKey(key: string): string {
  return hashApiKey(key);
}
