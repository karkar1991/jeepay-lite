import { NextResponse } from "next/server";
import { getSessionUser, isSameOrigin } from "./auth";
import type { User } from "./types";

export function unauthorized(message = "Sign in to continue"): NextResponse {
  return NextResponse.json({ ok: false, message }, { status: 401 });
}

export function forbidden(message = "You do not have access to this action"): NextResponse {
  return NextResponse.json({ ok: false, message }, { status: 403 });
}

export function tooMany(retryAfter: number): NextResponse {
  return NextResponse.json(
    { ok: false, message: `Too many requests — try again in ${retryAfter}s` },
    { status: 429, headers: { "retry-after": String(retryAfter) } },
  );
}

export function badRequest(message: string): NextResponse {
  return NextResponse.json({ ok: false, message }, { status: 400 });
}

export type Guarded = { user: User } | { response: NextResponse };

/** Same-origin + signed-in (+ optionally ops only) for dashboard mutations. */
export async function guard(
  request: Request,
  options: { role?: "ops" } = {},
): Promise<Guarded> {
  if (!isSameOrigin(request)) return { response: forbidden("Cross-site request blocked") };

  const user = await getSessionUser();
  if (!user) return { response: unauthorized() };
  if (options.role === "ops" && user.role !== "ops") {
    return { response: forbidden("Only operations can do this") };
  }
  return { user };
}
