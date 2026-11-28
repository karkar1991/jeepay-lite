import { NextResponse } from "next/server";
import { setChannelEnabled, updateChannelFee } from "@/lib/actions";
import { badRequest, guard, tooMany } from "@/lib/api";
import { rateLimit } from "@/lib/rate-limit";

export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  const guarded = await guard(request, { role: "ops" });
  if ("response" in guarded) return guarded.response;

  const limited = rateLimit("channel-ops", guarded.user.id, 30, 60_000);
  if (!limited.ok) return tooMany(limited.retryAfter);

  let body: { id?: string; enabled?: boolean; feePercent?: number } = {};
  try {
    body = (await request.json()) as typeof body;
  } catch {
    body = {};
  }

  if (!body.id) return badRequest("Channel id is required");

  const result =
    typeof body.feePercent === "number"
      ? updateChannelFee(body.id, body.feePercent)
      : typeof body.enabled === "boolean"
        ? setChannelEnabled(body.id, body.enabled)
        : { ok: false, message: "Nothing to update" };

  return NextResponse.json(result, { status: result.ok ? 200 : 400 });
}
