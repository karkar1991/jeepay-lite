import { dayKey } from "./format";
import type { Order, Provider } from "./types";

export type ProviderSummary = {
  provider: Provider | "All";
  orders: number;
  successful: number;
  successfulAmount: number;
  fee: number;
  refunds: number;
  net: number;
};

export type DayBucket = {
  orders: number;
  successful: number;
  amount: number;
  byProvider: Record<string, { count: number; amount: number }>;
};

const EMPTY = (): ProviderSummary => ({
  provider: "All",
  orders: 0,
  successful: 0,
  successfulAmount: 0,
  fee: 0,
  refunds: 0,
  net: 0,
});

export function summarize(orders: Order[], provider: Provider | "All" = "All"): ProviderSummary {
  const summary = EMPTY();
  summary.provider = provider;

  for (const order of orders) {
    if (provider !== "All" && order.provider !== provider) continue;
    summary.orders += 1;
    if (order.status === "successful" || order.status === "refunded") {
      summary.successful += 1;
      summary.successfulAmount += order.amount;
      summary.fee += order.fee;
      summary.net += order.amount - order.fee;
    }
    if (order.status === "refunded" && order.refund) {
      summary.refunds += order.refund.amount;
      summary.net -= order.refund.amount;
    }
  }

  return summary;
}

export function summarizeAll(orders: Order[]): ProviderSummary[] {
  const providers = Array.from(new Set(orders.map((o) => o.provider))) as Provider[];
  const rows = providers.map((p) => summarize(orders, p));
  return [summarize(orders, "All"), ...rows];
}

export function bucketByDay(orders: Order[]): Map<string, DayBucket> {
  const map = new Map<string, DayBucket>();
  for (const order of orders) {
    const key = dayKey(order.createdAt);
    let bucket = map.get(key);
    if (!bucket) {
      bucket = { orders: 0, successful: 0, amount: 0, byProvider: {} };
      map.set(key, bucket);
    }
    bucket.orders += 1;
    const providerBucket = (bucket.byProvider[order.provider] ??= { count: 0, amount: 0 });
    if (order.status === "successful" || order.status === "refunded") {
      bucket.successful += 1;
      bucket.amount += order.amount;
      providerBucket.count += 1;
      providerBucket.amount += order.amount;
    }
  }
  return map;
}

export function bucketByMonth(orders: Order[]): Map<string, DayBucket> {
  const map = new Map<string, DayBucket>();
  for (const order of orders) {
    const key = dayKey(order.createdAt).slice(0, 7);
    let bucket = map.get(key);
    if (!bucket) {
      bucket = { orders: 0, successful: 0, amount: 0, byProvider: {} };
      map.set(key, bucket);
    }
    bucket.orders += 1;
    const providerBucket = (bucket.byProvider[order.provider] ??= { count: 0, amount: 0 });
    if (order.status === "successful" || order.status === "refunded") {
      bucket.successful += 1;
      bucket.amount += order.amount;
      providerBucket.count += 1;
      providerBucket.amount += order.amount;
    }
  }
  return map;
}

export function orderMonthDays(monthKey: string): { key: string; day: number }[] {
  const [year, month] = monthKey.split("-").map(Number);
  const days = new Date(Date.UTC(year, month, 0)).getUTCDate();
  return Array.from({ length: days }, (_, i) => {
    const day = i + 1;
    return { key: `${monthKey}-${String(day).padStart(2, "0")}`, day };
  });
}

/** Weekday (0 = Monday) of the first day of the month. */
export function firstWeekdayOffset(monthKey: string): number {
  const [year, month] = monthKey.split("-").map(Number);
  return (new Date(Date.UTC(year, month - 1, 1)).getUTCDay() + 6) % 7;
}

export function availableMonths(orders: Order[]): string[] {
  const keys = new Set(orders.map((o) => dayKey(o.createdAt).slice(0, 7)));
  return Array.from(keys).sort().reverse();
}

export type ReportSnapshot = {
  summaryAll: ProviderSummary[];
  breakdown: { status: string; count: number }[];
  months: string[];
  byDay: Map<string, DayBucket>;
  byMonth: Map<string, DayBucket>;
};

const snapshots = new Map<string, ReportSnapshot>();

/**
 * Aggregates are recomputed only when the store revision or the scope changes,
 * so the reports page does not re-walk every order on each request.
 */
export function reportSnapshot(orders: Order[], revision: number, scopeKey: string): ReportSnapshot {
  const key = `${scopeKey}:${revision}`;
  const hit = snapshots.get(key);
  if (hit) return hit;

  if (snapshots.size > 12) snapshots.clear();
  const snapshot: ReportSnapshot = {
    summaryAll: summarizeAll(orders),
    breakdown: statusBreakdown(orders),
    months: availableMonths(orders),
    byDay: bucketByDay(orders),
    byMonth: bucketByMonth(orders),
  };
  snapshots.set(key, snapshot);
  return snapshot;
}

export function statusBreakdown(orders: Order[]): { status: string; count: number }[] {
  const map = new Map<string, number>();
  for (const order of orders) map.set(order.status, (map.get(order.status) ?? 0) + 1);
  return Array.from(map.entries())
    .map(([status, count]) => ({ status, count }))
    .sort((a, b) => b.count - a.count);
}
