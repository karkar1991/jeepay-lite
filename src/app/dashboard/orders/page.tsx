import Link from "next/link";
import { redirect } from "next/navigation";
import { getSessionUser, scopedOrders } from "@/lib/auth";
import { mmk, shortDateTime } from "@/lib/format";
import { getMerchant } from "@/lib/store";
import { PROVIDERS, STATUS_LABEL, type Order, type OrderStatus } from "@/lib/types";

export const dynamic = "force-dynamic";

const PAGE_SIZE = 20;
const STATUS_TABS: { key: string; label: string }[] = [
  { key: "all", label: "All orders" },
  { key: "awaiting_verification", label: "Awaiting verification" },
  { key: "pending", label: "Pending" },
  { key: "successful", label: "Successful" },
  { key: "refunded", label: "Refunded" },
  { key: "failed", label: "Failed" },
  { key: "expired", label: "Expired" },
];

type Search = { status?: string; provider?: string; q?: string; page?: string };

export default async function OrdersPage({ searchParams }: { searchParams: Promise<Search> }) {
  const params = await searchParams;
  const user = await getSessionUser();
  if (!user) redirect("/login");
  const status = params.status && params.status !== "all" ? params.status : "";
  const provider = params.provider ?? "";
  const q = (params.q ?? "").trim().toLowerCase();
  const page = Math.max(1, Number(params.page ?? "1") || 1);

  let rows: Order[] = scopedOrders(user).filter((order) => {
    if (status && order.status !== status) return false;
    if (provider && order.provider !== provider) return false;
    if (q) {
      const merchant = getMerchant(order.merchantId)?.name.toLowerCase() ?? "";
      const haystack = [
        order.ref,
        order.description,
        order.provider,
        merchant,
        order.payment.senderPhone ?? "",
        order.payment.txnId ?? "",
      ]
        .join(" ")
        .toLowerCase();
      if (!haystack.includes(q)) return false;
    }
    return true;
  });

  rows = rows.sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1));
  const total = rows.length;
  const pages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const current = Math.min(page, pages);
  const slice = rows.slice((current - 1) * PAGE_SIZE, current * PAGE_SIZE);

  const buildHref = (next: Partial<Search>) => {
    const merged: Search = { status, provider, q: params.q ?? "", page: String(current), ...next };
    const usp = new URLSearchParams();
    if (merged.status && merged.status !== "all") usp.set("status", merged.status);
    if (merged.provider) usp.set("provider", merged.provider);
    if (merged.q) usp.set("q", merged.q);
    if (merged.page && merged.page !== "1") usp.set("page", merged.page);
    const qs = usp.toString();
    return `/dashboard/orders${qs ? `?${qs}` : ""}`;
  };

  return (
    <>
      <div className="page-head">
        <div>
          <h1>Payment orders</h1>
          <p>
            {total} order{total === 1 ? "" : "s"} · status{" "}
            {status ? STATUS_LABEL[status as OrderStatus] ?? status : "every state"}
          </p>
        </div>
      </div>

      <div className="card">
        <div className="filters">
          <div className="tabs">
            {STATUS_TABS.map((tab) => {
              const active = (tab.key === "all" && !status) || tab.key === status;
              return (
                <Link
                  key={tab.key}
                  href={buildHref({ status: tab.key === "all" ? "" : tab.key, page: "1" })}
                  className={`tab${active ? " active" : ""}`}
                >
                  {tab.label}
                </Link>
              );
            })}
          </div>
          <div className="spacer" style={{ flex: 1 }} />
          <form action="/dashboard/orders" method="get" className="inline-actions">
            {status ? <input type="hidden" name="status" value={status} /> : null}
            <select name="provider" defaultValue={provider} aria-label="Provider">
              <option value="">All providers</option>
              {PROVIDERS.map((p) => (
                <option key={p} value={p}>
                  {p}
                </option>
              ))}
            </select>
            <input
              type="search"
              name="q"
              placeholder="Order ref, payer, merchant…"
              defaultValue={params.q ?? ""}
              style={{ minWidth: 220 }}
            />
            <button className="btn small" type="submit">
              Filter
            </button>
          </form>
        </div>

        <div className="card-body tight">
          {slice.length === 0 ? (
            <div className="empty-state">No orders match this filter.</div>
          ) : (
            <table>
              <thead>
                <tr>
                  <th>Order ref</th>
                  <th>Merchant</th>
                  <th>Provider</th>
                  <th className="num">Amount</th>
                  <th className="num">Fee</th>
                  <th>Status</th>
                  <th>Payer verification</th>
                  <th>Created</th>
                </tr>
              </thead>
              <tbody>
                {slice.map((order) => (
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
                    <td className="mono small muted">
                      {order.payment.txnId
                        ? `${order.payment.senderPhone} · …${order.payment.txnId.slice(-5)}`
                        : "—"}
                    </td>
                    <td className="muted small">{shortDateTime(order.createdAt)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>

        <div className="card-body row-between" style={{ borderTop: "1px solid var(--line)" }}>
          <span className="small muted">
            Page {current} of {pages}
          </span>
          <div className="inline-actions">
            <Link
              className="btn small"
              href={buildHref({ page: String(Math.max(1, current - 1)) })}
              aria-disabled={current === 1}
              style={current === 1 ? { pointerEvents: "none", opacity: 0.5 } : undefined}
            >
              Previous
            </Link>
            <Link
              className="btn small"
              href={buildHref({ page: String(Math.min(pages, current + 1)) })}
              aria-disabled={current === pages}
              style={current === pages ? { pointerEvents: "none", opacity: 0.5 } : undefined}
            >
              Next
            </Link>
          </div>
        </div>
      </div>
    </>
  );
}
