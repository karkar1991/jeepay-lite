import Link from "next/link";
import { redirect } from "next/navigation";
import { getSessionUser, scopedMerchants, scopedOrders } from "@/lib/auth";
import { isDemo } from "@/lib/env";
import { dayKey, dateTime, int, mmk, shortDateTime } from "@/lib/format";
import { summarize } from "@/lib/reports";
import { getMerchant, getStore } from "@/lib/store";
import { SAMPLE_ORDER_REF } from "@/lib/seed";
import { PROVIDERS, STATUS_LABEL } from "@/lib/types";

export const dynamic = "force-dynamic";

export default async function DashboardHome() {
  const user = await getSessionUser();
  if (!user) redirect("/login");

  const store = getStore();
  const orders = scopedOrders(user);
  const today = dayKey(new Date());
  const todayOrders = orders.filter((o) => dayKey(o.createdAt) === today);
  const todaySummary = summarize(todayOrders);
  const queue = orders
    .filter((o) => o.status === "awaiting_verification")
    .slice(0, 5);
  const recent = orders.slice(0, 8);
  const pending = orders.filter((o) => o.status === "pending").length;
  const successRate = todaySummary.orders
    ? Math.round((todaySummary.successful / todaySummary.orders) * 100)
    : 0;
  const sample = orders.find((o) => o.ref === SAMPLE_ORDER_REF);

  return (
    <>
      <div className="page-head">
        <div>
          <h1>Home</h1>
          <p>
            Collections overview for {new Intl.DateTimeFormat("en-GB", {
              timeZone: "Asia/Yangon",
              day: "2-digit",
              month: "long",
              year: "numeric",
            }).format(new Date())}{" "}
            · {scopedMerchants(user).filter((m) => m.status === "active").length} active merchants
          </p>
        </div>
        <div className="actions">
          <Link className="btn" href="/dashboard/orders?status=awaiting_verification">
            Review queue · {queue.length ? orders.filter((o) => o.status === "awaiting_verification").length : 0}
          </Link>
          <Link className="btn primary" href="/dashboard/reports">
            Open reconciliation
          </Link>
        </div>
      </div>

      {isDemo() ? (
        <div className="notice warn">
          <strong>Demo environment.</strong>
          <span>
            Every transfer on this system is a simulation: payers describe a transfer, the platform matches the sender
            number and the last 5 digits against the statement record. No bank or wallet API keys are used, and no
            wallet credentials are stored or automated.
          </span>
        </div>
      ) : (
        <div className="notice info">
          <strong>Live operations.</strong>
          <span>
            Payers enter the sender number and transaction ID from their own receipt. Operations confirm each transfer
            against the imported wallet statement before settlement. No bank or wallet API keys are used, and no wallet
            credentials are stored or automated.
          </span>
        </div>
      )}

      <div className="grid kpi">
        <div className="kpi">
          <div className="label">Collected today</div>
          <div className="value">
            {int(todaySummary.successfulAmount)} <small>MMK</small>
          </div>
          <div className="note">{todaySummary.successful} successful payments</div>
        </div>
        <div className="kpi">
          <div className="label">Orders today</div>
          <div className="value">{int(todaySummary.orders)}</div>
          <div className="note">{successRate}% success rate</div>
        </div>
        <div className="kpi">
          <div className="label">Awaiting verification</div>
          <div className="value">{int(orders.filter((o) => o.status === "awaiting_verification").length)}</div>
          <div className="note">Payer details waiting for a match</div>
        </div>
        <div className="kpi">
          <div className="label">Platform fee today</div>
          <div className="value">
            {int(todaySummary.fee)} <small>MMK</small>
          </div>
          <div className="note">Net {int(todaySummary.net)} MMK after refunds</div>
        </div>
        <div className="kpi">
          <div className="label">Open checkouts</div>
          <div className="value">{int(pending)}</div>
          <div className="note">Pending, expire after 30 minutes</div>
        </div>
      </div>

      <div className="grid two">
        <div className="card">
          <div className="card-head">
            <h2>Verification queue</h2>
            <span className="sub">Both details must match the recorded transfer</span>
            <div className="actions">
              <Link className="btn small" href="/dashboard/orders?status=awaiting_verification">
                View all
              </Link>
            </div>
          </div>
          <div className="card-body tight">
            {queue.length === 0 ? (
              <div className="empty-state">Nothing waiting for review.</div>
            ) : (
              <table>
                <thead>
                  <tr>
                    <th>Order</th>
                    <th>Merchant</th>
                    <th>Provider</th>
                    <th className="num">Amount</th>
                    <th>Recorded transfer</th>
                    <th />
                  </tr>
                </thead>
                <tbody>
                  {queue.map((order) => (
                    <tr key={order.ref}>
                      <td className="mono">{order.ref}</td>
                      <td>{getMerchant(order.merchantId)?.name ?? "—"}</td>
                      <td>
                        <span className="badge provider">{order.provider}</span>
                      </td>
                      <td className="num">{mmk(order.amount)}</td>
                      <td className="mono small">
                        {order.payment.senderPhone} · …{(order.payment.txnId ?? "").slice(-5)}
                      </td>
                      <td>
                        <Link className="btn small" href={`/dashboard/orders/${order.ref}`}>
                          Review
                        </Link>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        </div>

        <div className="card">
          <div className="card-head">
            <h2>Try the hosted checkout</h2>
          </div>
          <div className="card-body" style={{ display: "grid", gap: 12 }}>
            <p className="small muted" style={{ margin: 0 }}>
              The customer-facing page a merchant redirects to. The payer records the transfer, then confirms the
              sender number and the last 5 digits of the transaction ID.
            </p>
            <div className="code-inline" style={{ padding: "8px 10px" }}>
              /pay/{SAMPLE_ORDER_REF}
            </div>
            <div className="inline-actions">
              <Link className="btn primary" href={`/pay/${SAMPLE_ORDER_REF}`}>
                Open demo checkout
              </Link>
              {sample ? (
                <span className="small muted">{mmk(sample.amount)} · {sample.provider}</span>
              ) : null}
            </div>
            <div className="card-body" style={{ padding: 0 }}>
              <dl className="kv">
                <dt>Payable to</dt>
                <dd>Karkar Digital Co., Ltd</dd>
                <dt>Charge reference</dt>
                <dd className="mono">{SAMPLE_ORDER_REF}</dd>
                <dt>Mode</dt>
                <dd>Manual verification (no wallet API)</dd>
              </dl>
            </div>
          </div>
        </div>
      </div>

      <div className="card">
        <div className="card-head">
          <h2>Recent orders</h2>
          <div className="actions">
            <Link className="btn small" href="/dashboard/orders">
              All payment orders
            </Link>
          </div>
        </div>
        <div className="card-body tight">
          <table>
            <thead>
              <tr>
                <th>Order ref</th>
                <th>Merchant</th>
                <th>Provider</th>
                <th className="num">Amount</th>
                <th className="num">Fee</th>
                <th>Status</th>
                <th>Created</th>
              </tr>
            </thead>
            <tbody>
              {recent.map((order) => (
                <tr key={order.ref}>
                  <td className="mono">
                    <Link href={`/dashboard/orders/${order.ref}`}>{order.ref}</Link>
                  </td>
                  <td>{getMerchant(order.merchantId)?.name ?? "—"}</td>
                  <td>
                    <span className="badge provider">{order.provider}</span>
                  </td>
                  <td className="num">{mmk(order.amount)}</td>
                  <td className="num muted">{mmk(order.fee)}</td>
                  <td>
                    <span className={`badge ${order.status}`}>{STATUS_LABEL[order.status]}</span>
                  </td>
                  <td className="muted small">{shortDateTime(order.createdAt)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      <div className="card">
        <div className="card-head">
          <h2>Today by payment method</h2>
          <span className="sub">Counts include every order state</span>
        </div>
        <div className="card-body tight">
          <table>
            <thead>
              <tr>
                <th>Provider</th>
                <th className="num">Orders</th>
                <th className="num">Successful</th>
                <th className="num">Collected</th>
                <th className="num">Fees</th>
                <th className="num">Refunds</th>
                <th className="num">Net</th>
              </tr>
            </thead>
            <tbody>
              {PROVIDERS.map((provider) => {
                const row = summarize(todayOrders, provider);
                return (
                  <tr key={provider}>
                    <td>
                      <span className="badge provider">{provider}</span>
                    </td>
                    <td className="num">{row.orders}</td>
                    <td className="num">{row.successful}</td>
                    <td className="num">{mmk(row.successfulAmount)}</td>
                    <td className="num">{mmk(row.fee)}</td>
                    <td className="num">{mmk(row.refunds)}</td>
                    <td className="num">{mmk(row.net)}</td>
                  </tr>
                );
              })}
            </tbody>
            <tfoot>
              <tr>
                <td>All methods</td>
                <td className="num">{todaySummary.orders}</td>
                <td className="num">{todaySummary.successful}</td>
                <td className="num">{mmk(todaySummary.successfulAmount)}</td>
                <td className="num">{mmk(todaySummary.fee)}</td>
                <td className="num">{mmk(todaySummary.refunds)}</td>
                <td className="num">{mmk(todaySummary.net)}</td>
              </tr>
            </tfoot>
          </table>
        </div>
        <div className="card-body" style={{ borderTop: "1px solid var(--line)" }}>
          <p className="small muted" style={{ margin: 0 }}>
            Latest activity: {dateTime(orders[0]?.createdAt ?? new Date().toISOString())} · data store{" "}
            <span className="code-inline">.data/store.json</span>
          </p>
        </div>
      </div>
    </>
  );
}
