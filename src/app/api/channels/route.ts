import { NextResponse } from "next/server";
import { channelDailyUsage, setChannelEnabled, updateChannelCap, updateChannelFee } from "@/lib/actions";
import { badRequest, guard, tooMany } from "@/lib/api";
import { rateLimit } from "@/lib/rate-limit";
import { getStore } from "@/lib/store";

export const dynamic = "force-dynamic";

/** Channels with today's usage, so the console and clients can see the cap. */
export async function GET(request: Request) {
  const guarded = await guard(request, { role: "ops" });
  if ("response" in guarded) return guarded.response;

  const channels = getStore().channels.map((channel) => {
    const usedToday = channelDailyUsage(channel.provider);
    return {
      id: channel.id,
      provider: channel.provider,
      enabled: channel.enabled,
      feePercent: channel.feePercent,
      dailyCap: channel.dailyCap,
      usedToday,
      remainingToday: Math.max(0, channel.dailyCap - usedToday),
    };
  });

  return NextResponse.json({ ok: true, channels });
}

export async function POST(request: Request) {
  const guarded = await guard(request, { role: "ops" });
  if ("response" in guarded) return guarded.response;

  const limited = rateLimit("channel-ops", guarded.user.id, 30, 60_000);
  if (!limited.ok) return tooMany(limited.retryAfter);

  let body: { id?: string; enabled?: boolean; feePercent?: number; dailyCap?: number } = {};
  try {
    body = (await request.json()) as typeof body;
  } catch {
    body = {};
  }

  if (!body.id) return badRequest("Channel id is required");

  const result =
    typeof body.dailyCap === "number"
      ? updateChannelCap(body.id, body.dailyCap, guarded.user.email)
      : typeof body.feePercent === "number"
        ? updateChannelFee(body.id, body.feePercent, guarded.user.email)
        : typeof body.enabled === "boolean"
          ? setChannelEnabled(body.id, body.enabled, guarded.user.email)
          : { ok: false, message: "Nothing to update" };

  return NextResponse.json(result, { status: result.ok ? 200 : 400 });
}
