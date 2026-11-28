import Link from "next/link";
import { redirect } from "next/navigation";
import { getSessionUser, scopedOrders } from "@/lib/auth";
import { dayKey, int, mmk, num } from "@/lib/format";
import { firstWeekdayOffset, orderMonthDays, reportSnapshot, summarize, summarizeAll } from "@/lib/reports";
import { getStore } from "@/lib/store";
import { PROVIDERS, type Order } from "@/lib/types";

export const dynamic = "force-dynamic";

const WEEKDAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

type Search = { view?: string; month?: string };

export default async function ReportsPage({ searchParams }: { searchParams: Promise<Search> }) {
  const params = await searchParams;
  const user = await getSessionUser();
  if (!user) redirect("/login");

  const store = getStore();
  const orders = scopedOrders(user);
  const view = params.view === "monthly" ? "monthly" : "daily";
  const snapshot = reportSnapshot(
    orders,
    store.revision,
    user.role === "ops" ? "all" : `merchant:${user.merchantId ?? "none"}`,
  );

  const months = snapshot.months.length ? snapshot.months : [dayKey(new Date()).slice(0, 7)];
  const month = params.month && /^\d{4}-\d{2}$/.test(params.month) ? params.month : months[0];
  const monthLabel = new Intl.DateTimeFormat("en-GB", { month: "long", year: "numeric" }).format(
    new Date(`${month}-01T00:00:00Z`),
  );

  const monthOrders = orders.filter((o) => dayKey(o.createdAt).slice(0, 7) === month);
  const monthSummary = summarizeAll(monthOrders);
  const dayBuckets = snapshot.byDay;
  const monthBuckets = snapshot.byMonth;
  const days = orderMonthDays(month);
  const offset = firstWeekdayOffset(month);

  const dailyTotals: { period: string; provider: string; order: Order[] }[] = [];
  for (let i = 0; i < 7; i++) {
    const key = dayKey(new Date(Date.now() - i * 86400000));
    for (const provider of PROVIDERS) {
      const rows = orders.filter((o) => dayKey(o.createdAt) === key && o.provider === provider);
      if (rows.length) dailyTotals.push({ period: key, provider, order: rows });
    }
  }

  const maxDay = Math.max(1, ...Array.from(dayBuckets.values()).map((b) => b.amount));

  return (
    <>
      <div className="page-head">
        <div>
          <h1>Reconciliation</h1>
          <p>
            Orders grouped by creation date (Asia/Yangon). Paid = successful or refunded orders. Net = paid − fee −
            refunds.
          </p>
        </div>
        <div className="actions">
          <span className="pill">
            <span className="led" />
            Store data · {orders.length} orders
          </span>
        </div>
      </div>

      <div className="notice warn">
        <strong>Provider cost is not configured.</strong>
        <span>
          Fee and profit columns show the platform fee collected from merchants only. Enter provider cost rates in
          Payment setup to see true profit.
        </span>
      </div>

      <div className="card">
        <div className="card-head">
          <h2>{monthLabel} summary by payment method</h2>
          <div className="actions">
            <form action="/dashboard/reports" method="get" className="inline-actions">
              <input type="hidden" name="view" value={view} />
              <select name="month" defaultValue={month} aria-label="Month">
                {months.map((m) => (
                  <option key={m} value={m}>
                    {new Intl.DateTimeFormat("en-GB", { month: "long", year: "numeric" }).format(
                      new Date(`${m}-01T00:00:00Z`),
                    )}
                  </option>
                ))}
              </select>
              <button className="btn small" type="submit">
                Apply
              </button>
            </form>
          </div>
        </div>
        <div className="card-body tight">
          <table>
            <thead>
              <tr>
                <th>Payment method</th>
                <th className="num">Orders</th>
                <th className="num">Successful</th>
                <th className="num">Successful amount</th>
                <th className="num">Fee</th>
                <th className="num">Refunds</th>
                <th className="num">Net</th>
                <th className="num">Provider cost</th>
                <th className="num">Profit</th>
              </tr>
            </thead>
            <tbody>
              {monthSummary
                .filter((row) => row.provider !== "All")
                .map((row) => (
                  <tr key={row.provider}>
                    <td>
                      <span className="badge provider">{row.provider}</span>
                    </td>
                    <td className="num">{int(row.orders)}</td>
                    <td className="num">{int(row.successful)}</td>
                    <td className="num">{num(row.successfulAmount)} MMK</td>
                    <td className="num">{num(row.fee)} MMK</td>
                    <td className="num">{num(row.refunds)} MMK</td>
                    <td className="num">{num(row.net)} MMK</td>
                    <td className="num muted small">Not configured</td>
                    <td className="num muted small">Not configured</td>
                  </tr>
                ))}
            </tbody>
            <tfoot>
              <tr>
                <td>All methods</td>
                <td className="num">{int(monthSummary[0].orders)}</td>
                <td className="num">{int(monthSummary[0].successful)}</td>
                <td className="num">{num(monthSummary[0].successfulAmount)} MMK</td>
                <td className="num">{num(monthSummary[0].fee)} MMK</td>
                <td className="num">{num(monthSummary[0].refunds)} MMK</td>
                <td className="num">{num(monthSummary[0].net)} MMK</td>
                <td className="num muted small">Not configured</td>
                <td className="num muted small">Not configured</td>
              </tr>
            </tfoot>
          </table>
        </div>
      </div>

      <div className="card">
        <div className="card-head">
          <h2>Orders by period</h2>
          <div className="actions">
            <div className="tabs" style={{ display: "flex", gap: 4 }}>
              <Link
                href={`/dashboard/reports?view=daily&month=${month}`}
                className={`tab${view === "daily" ? " active" : ""}`}
              >
                Daily (calendar)
              </Link>
              <Link href="/dashboard/reports?view=monthly" className={`tab${view === "monthly" ? " active" : ""}`}>
                Monthly
              </Link>
            </div>
          </div>
        </div>

        {view === "daily" ? (
          <div className="card-body tight">
            <div className="cal">
              {WEEKDAYS.map((day) => (
                <div key={day} className="head">
                  {day}
                </div>
              ))}
              {Array.from({ length: offset }).map((_, i) => (
                <div key={`pad-${i}`} className="cell empty" />
              ))}
              {days.map(({ key, day }) => {
                const bucket = dayBuckets.get(key);
                const intensity = bucket ? bucket.amount / maxDay : 0;
                return (
                  <div
                    key={key}
                    className={`cell${bucket ? " has" : ""}${intensity > 0.6 ? " heavy" : ""}`}
                  >
                    <div className="daynum">{day}</div>
                    {bucket ? (
                      <>
                        <div className="total">{num(bucket.amount)}</div>
                        <div className="line">
                          <span className="muted">orders</span>
                          <span>{bucket.orders}</span>
                        </div>
                        {Object.entries(bucket.byProvider)
                          .filter(([, value]) => value.count > 0)
                          .map(([provider, value]) => (
                            <div className="line" key={provider}>
                              <span>{provider}</span>
                              <span>
                                {int(value.amount)} ({value.count})
                              </span>
                            </div>
                          ))}
                      </>
                    ) : (
                      <div className="muted">no orders</div>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        ) : (
          <div className="card-body tight">
            <table>
              <thead>
                <tr>
                  <th>Month</th>
                  <th className="num">Orders</th>
                  <th className="num">Successful</th>
                  <th className="num">Collected</th>
                  <th className="num">Successful amount</th>
                </tr>
              </thead>
              <tbody>
                {Array.from(monthBuckets.entries())
                  .sort((a, b) => (a[0] < b[0] ? 1 : -1))
                  .map(([key, bucket]) => (
                    <tr key={key}>
                      <td>
                        <Link href={`/dashboard/reports?view=daily&month=${key}`}>
                          {new Intl.DateTimeFormat("en-GB", { month: "long", year: "numeric" }).format(
                            new Date(`${key}-01T00:00:00Z`),
                          )}
                        </Link>
                      </td>
                      <td className="num">{int(bucket.orders)}</td>
                      <td className="num">{int(bucket.successful)}</td>
                      <td className="num">
                        {int(Object.values(bucket.byProvider).reduce((sum, p) => sum + p.count, 0))}
                      </td>
                      <td className="num">{num(bucket.amount)} MMK</td>
                    </tr>
                  ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      <div className="card">
        <div className="card-head">
          <h2>Daily totals by provider</h2>
          <span className="sub">Last 7 days</span>
        </div>
        <div className="card-body tight">
          <table>
            <thead>
              <tr>
                <th>Period</th>
                <th>Payment method</th>
                <th className="num">Orders</th>
                <th className="num">Successful</th>
                <th className="num">Successful amount</th>
                <th className="num">Fee</th>
                <th className="num">Refunds</th>
                <th className="num">Net</th>
              </tr>
            </thead>
            <tbody>
              {dailyTotals.map((row) => {
                const summary = summarize(row.order, row.provider as "KBZPay");
                return (
                  <tr key={`${row.period}-${row.provider}`}>
                    <td className="small">{row.period}</td>
                    <td>
                      <span className="badge provider">{row.provider}</span>
                    </td>
                    <td className="num">{summary.orders}</td>
                    <td className="num">{summary.successful}</td>
                    <td className="num">{num(summary.successfulAmount)} MMK</td>
                    <td className="num">{num(summary.fee)} MMK</td>
                    <td className="num">{num(summary.refunds)} MMK</td>
                    <td className="num">{num(summary.net)} MMK</td>
                  </tr>
                );
              })}
            </tbody>
            <tfoot>
              <tr>
                <td colSpan={2}>Last 7 days · all providers</td>
                <td className="num" colSpan={6}>
                  {mmk(
                    dailyTotals.reduce(
                      (sum, row) => sum + summarize(row.order, row.provider as "KBZPay").successfulAmount,
                      0,
                    ),
                  )}
                </td>
              </tr>
            </tfoot>
          </table>
        </div>
      </div>
    </>
  );
}
