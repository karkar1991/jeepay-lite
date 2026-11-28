import { timingSafeEqual } from "node:crypto";
import { getStore, save } from "./store";
import type { Merchant } from "./types";

function keyFromRequest(request: Request): string | null {
  const direct = request.headers.get("x-api-key");
  if (direct && direct.trim()) return direct.trim();
  const auth = request.headers.get("authorization");
  if (auth && auth.toLowerCase().startsWith("bearer ")) return auth.slice(7).trim();
  return null;
}

function sameSecret(left: string, right: string): boolean {
  const a = Buffer.from(left);
  const b = Buffer.from(right);
  return a.length === b.length && timingSafeEqual(a, b);
}

/** Resolves the merchant that owns the presented API key, or null. */
export function authenticateMerchant(request: Request): Merchant | null {
  const key = keyFromRequest(request);
  if (!key) return null;

  const store = getStore();
  const merchant = store.merchants.find((m) => m.apiKey && sameSecret(m.apiKey, key));
  if (!merchant) return null;

  const last = merchant.apiKeyLastUsedAt ? new Date(merchant.apiKeyLastUsedAt).getTime() : 0;
  if (Date.now() - last > 30_000) {
    merchant.apiKeyLastUsedAt = new Date().toISOString();
    save();
  }
  return merchant;
}
