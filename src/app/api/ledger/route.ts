import { NextResponse } from "next/server";
import { guard } from "@/lib/api";
import { getStore } from "@/lib/store";
import { merchantBalance, platformRevenue, reconcile } from "@/lib/ledger";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const guarded = await guard(request, { role: "ops" });
  if ("response" in guarded) return guarded.response;

  const store = getStore();
  const merchants = store.merchants.map((m) => ({
    id: m.id,
    name: m.name,
    balance: merchantBalance(m.id),
  }));

  const result = reconcile();

  return NextResponse.json({
    ok: true,
    revision: store.revision,
    entryCount: store.ledger.length,
    platformRevenue: platformRevenue(),
    totalMerchantBalance: merchants.reduce((s, m) => s + m.balance, 0),
    merchants,
    reconcile: result,
    entries: store.ledger.slice(0, 200),
  });
}