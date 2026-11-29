import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import { recordAudit } from "@/lib/audit";
import {
  SESSION_COOKIE,
  SESSION_TTL_MS,
  checkPassword,
  createSession,
  destroySession,
  getSessionUser,
  isSameOrigin,
} from "@/lib/auth";
import { clientIp, rateLimit } from "@/lib/rate-limit";
import { getStore, save } from "@/lib/store";

export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  if (!isSameOrigin(request)) {
    return NextResponse.json({ ok: false, message: "Cross-site request blocked" }, { status: 403 });
  }

  let body: { action?: string; email?: string; password?: string } = {};
  try {
    body = (await request.json()) as typeof body;
  } catch {
    body = {};
  }

  const jar = await cookies();

  if (body.action === "logout") {
    const current = await getSessionUser();
    const id = jar.get(SESSION_COOKIE)?.value;
    if (id) destroySession(id);
    if (current) {
      recordAudit({
        actor: current.email,
        role: current.role,
        action: "auth.logout",
        targetType: "session",
        targetId: current.id,
        summary: "Signed out",
      });
    }
    jar.delete(SESSION_COOKIE);
    return NextResponse.json({ ok: true, redirect: "/login" });
  }

  const ip = clientIp(request);
  const email = String(body.email ?? "").trim().toLowerCase();
  const password = String(body.password ?? "");

  const perIp = rateLimit("login-ip", ip, 20, 5 * 60_000);
  const perEmail = rateLimit("login-account", `${ip}:${email}`, 5, 5 * 60_000);
  if (!perIp.ok || !perEmail.ok) {
    const retryAfter = Math.max(perIp.retryAfter, perEmail.retryAfter, 30);
    return NextResponse.json(
      { ok: false, message: `Too many sign-in attempts — try again in ${retryAfter}s` },
      { status: 429, headers: { "retry-after": String(retryAfter) } },
    );
  }

  const user = getStore().users.find((u) => u.email.toLowerCase() === email && u.active);
  if (!user || !checkPassword(user, password)) {
    recordAudit({
      actor: email || "unknown",
      role: "system",
      action: "auth.login_failed",
      targetType: "session",
      targetId: email || "unknown",
      summary: "Failed sign-in",
      ip,
    });
    return NextResponse.json({ ok: false, message: "Email or password is incorrect" }, { status: 401 });
  }

  user.lastLoginAt = new Date().toISOString();
  save();

  const session = createSession(user.id);
  recordAudit({
    actor: user.email,
    role: user.role,
    action: "auth.login",
    targetType: "session",
    targetId: user.id,
    summary: `Signed in as ${user.role}`,
    ip,
  });
  jar.set(SESSION_COOKIE, session.id, {
    httpOnly: true,
    sameSite: "lax",
    path: "/",
    secure: process.env.NODE_ENV === "production",
    maxAge: Math.floor(SESSION_TTL_MS / 1000),
  });

  return NextResponse.json({ ok: true, role: user.role, redirect: "/dashboard" });
}
