import { NextResponse } from "next/server";
import { ensureJobs, jobsStatus } from "@/lib/jobs";
import { getStore } from "@/lib/store";

export const dynamic = "force-dynamic";

export async function GET() {
  ensureJobs();
  const store = getStore();
  const jobs = jobsStatus();

  return NextResponse.json(
    {
      ok: true,
      time: new Date().toISOString(),
      revision: store.revision,
      counts: {
        orders: store.orders.length,
        merchants: store.merchants.length,
        openQueue: store.orders.filter((o) => o.status === "awaiting_verification").length,
        queuedDeliveries: store.deliveries.filter((d) => d.status === "queued").length,
        ledgerEntries: store.ledger.length,
        statementRows: store.statements.length,
        unmatchedStatements: store.statements.filter((row) => row.status === "unmatched").length,
      },
      jobs: jobs ? { startedAt: jobs.startedAt, runs: jobs.runs, lastRunAt: jobs.lastRunAt ?? null } : null,
    },
    { headers: { "cache-control": "no-store" } },
  );
}
