import { cookies } from "next/headers";
import { randomToken, verifyPassword } from "./crypto";
import { getStore, save } from "./store";
import type { Merchant, Order, User } from "./types";

export const SESSION_COOKIE = "jp_session";
export const SESSION_TTL_MS = 12 * 60 * 60 * 1000;

export function createSession(userId: string): { id: string; expiresAt: string } {
  const store = getStore();
  const id = randomToken(32);
  const expiresAt = new Date(Date.now() + SESSION_TTL_MS).toISOString();
  const now = Date.now();
  store.sessions = store.sessions.filter((s) => new Date(s.expiresAt).getTime() > now);
  store.sessions.push({ id, userId, createdAt: new Date(now).toISOString(), expiresAt });
  store.sessions = store.sessions.slice(-200);
  save();
  return { id, expiresAt };
}

export function destroySession(id: string): void {
  const store = getStore();
  const before = store.sessions.length;
  store.sessions = store.sessions.filter((s) => s.id !== id);
  if (store.sessions.length !== before) save();
}

export function checkPassword(user: User, password: string): boolean {
  return verifyPassword(password, user.passwordHash, user.passwordSalt);
}

/** The signed-in user for this request, or null. Server components and routes. */
export async function getSessionUser(): Promise<User | null> {
  const jar = await cookies();
  const id = jar.get(SESSION_COOKIE)?.value;
  if (!id) return null;

  const store = getStore();
  const session = store.sessions.find((s) => s.id === id);
  if (!session) return null;
  if (new Date(session.expiresAt).getTime() <= Date.now()) return null;

  const user = store.users.find((u) => u.id === session.userId);
  if (!user || !user.active) return null;
  return user;
}

export function canSeeMerchant(user: User, merchantId: string): boolean {
  return user.role === "ops" || user.merchantId === merchantId;
}

export function merchantFor(user: User): Merchant | undefined {
  if (user.role === "ops") return undefined;
  return getStore().merchants.find((m) => m.id === user.merchantId);
}

/** Ops see every order; merchant users see only their own merchant's orders. */
export function scopedOrders(user: User): Order[] {
  const orders = getStore().orders;
  if (user.role === "ops") return orders;
  return orders.filter((o) => o.merchantId === user.merchantId);
}

export function scopedMerchants(user: User): Merchant[] {
  const merchants = getStore().merchants;
  if (user.role === "ops") return merchants;
  return merchants.filter((m) => m.id === user.merchantId);
}

/**
 * Cookie-authenticated mutations must come from this origin. Requests without
 * an Origin header (curl, server-to-server) are allowed — they carry no cookie
 * unless the caller sends one deliberately.
 */
export function isSameOrigin(request: Request): boolean {
  const site = request.headers.get("sec-fetch-site");
  if (site && site !== "same-origin" && site !== "none") return false;

  const origin = request.headers.get("origin");
  if (!origin) return true;
  try {
    return new URL(origin).host === new URL(request.url).host;
  } catch {
    return false;
  }
}

export const ROLE_LABEL: Record<User["role"], string> = {
  ops: "Operations",
  merchant: "Merchant",
};
