import { NextResponse } from "next/server";
import { setChannelEnabled, updateChannelFee } from "@/lib/actions";

export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  let body: { id?: string; enabled?: boolean; feePercent?: number } = {};
  try {
    body = (await request.json()) as typeof body;
  } catch {
    body = {};
  }

  if (!body.id) return NextResponse.json({ ok: false, message: "Channel id is required" }, { status: 400 });

  const result =
    typeof body.feePercent === "number"
      ? updateChannelFee(body.id, body.feePercent)
      : typeof body.enabled === "boolean"
        ? setChannelEnabled(body.id, body.enabled)
        : { ok: false, message: "Nothing to update" };

  return NextResponse.json(result, { status: result.ok ? 200 : 400 });
}
