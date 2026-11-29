import { NextResponse } from "next/server";
import { guard } from "@/lib/api";
import { getStore } from "@/lib/store";
import { statementExceptions, statementStats } from "@/lib/reconcile";

export const dynamic = "force-dynamic";

/** Ops view of imported statement lines, matches and open exceptions. */
export async function GET(request: Request) {
  const guarded = await guard(request, { role: "ops" });
  if ("response" in guarded) return guarded.response;

  const store = getStore();
  const stats = statementStats();
  const exceptions = statementExceptions();

  return NextResponse.json({
    ok: true,
    revision: store.revision,
    stats,
    exceptions: {
      unmatchedTotal: exceptions.unmatchedTotal,
      awaitingTotal: exceptions.awaitingTotal,
      rows: exceptions.rows.map((entry) => ({
        id: entry.row.id,
        provider: entry.row.provider,
        amount: entry.row.amount,
        senderPhone: entry.row.senderPhone,
        txnId: entry.row.txnId,
        transferredAt: entry.row.transferredAt,
        candidates: entry.candidates,
      })),
      awaiting: exceptions.awaiting.map((order) => ({
        ref: order.ref,
        merchantId: order.merchantId,
        provider: order.provider,
        amount: order.amount,
        createdAt: order.createdAt,
      })),
    },
    imports: store.statementImports.slice(0, 20),
  });
}
