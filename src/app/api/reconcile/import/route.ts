import { NextResponse } from "next/server";
import { badRequest, guard, tooMany } from "@/lib/api";
import { importStatement } from "@/lib/reconcile";
import { rateLimit } from "@/lib/rate-limit";
import { emitOrderEvent } from "@/lib/webhooks";

export const dynamic = "force-dynamic";

const MAX_CSV_BYTES = 512_000;

export async function POST(request: Request) {
  const guarded = await guard(request, { role: "ops" });
  if ("response" in guarded) return guarded.response;

  const limited = rateLimit("statement-import", guarded.user.id, 12, 60_000);
  if (!limited.ok) return tooMany(limited.retryAfter);

  let body: { csv?: string; filename?: string } = {};
  try {
    body = (await request.json()) as typeof body;
  } catch {
    return badRequest("Send the statement as JSON: { csv, filename }");
  }

  if (typeof body.csv !== "string" || !body.csv.trim()) {
    return badRequest("Paste the statement CSV or upload a file first");
  }
  if (Buffer.byteLength(body.csv, "utf8") > MAX_CSV_BYTES) {
    return NextResponse.json(
      { ok: false, message: "That statement is larger than 500 KB — split it into smaller files" },
      { status: 413 },
    );
  }

  const result = importStatement({
    csv: body.csv,
    filename: body.filename,
    by: guarded.user.name,
  });

  // Matched payments notify the merchant exactly like a manual approval.
  const callbacks = result.matchedOrders.map((match) => {
    const delivery = emitOrderEvent(match.ref, "order.paid");
    return delivery ? { ref: match.ref, id: delivery.id, status: delivery.status } : null;
  });

  return NextResponse.json({ ...result, callbacks }, { status: result.ok ? 200 : 400 });
}
