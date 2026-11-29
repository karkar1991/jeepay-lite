import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { getSessionUser, scopedOrders } from "@/lib/auth";
import { dateTime, maskPhone, maskTxn, mmk } from "@/lib/format";
import { getChannelForProvider, getMerchant, getStore } from "@/lib/store";
import { REFUND_REASON_LABEL, STATUS_LABEL, refundableAmount, refundedTotal } from "@/lib/types";
import { ReviewPanel } from "./review-panel";

export const dynamic = "force-dynamic";

export default async function OrderDetail({ params }: { params: Promise<{ ref: string }> }) {
  const { ref } = await params;
  const user = await getSessionUser();
  if (!user) redirect("/login");

  const order = scopedOrders(user).find((o) => o.ref === ref);
  if (!order) notFound();

  const merchant = getMerchant(order.merchantId);
  const channel = getChannelForProvider(order.provider);
  const callbacks = getStore().deliveries.filter((d) => d.orderRef === order.ref);
  const refunds = order.refunds ?? [];
  const refundedAmount = refundedTotal(order);

  return (
    <>
      <div className="page-head">
        <div>
          <h1 className="mono" style={{ fontSize: 18 }}>
            {order.ref}
          </h1>
          <p>
            {merchant?.name ?? "Unknown merchant"} · {order.provider} · created {dateTime(order.createdAt)}
          </p>
        </div>
        <div className="actions">
          <Link className="btn small" href="/dashboard/orders">
            Back to orders
          </Link>
          <Link className="btn small primary" href={`/pay/${order.ref}`} target="_blank">
            Open checkout
          </Link>
        </div>
      </div>

      <div className="detail-grid">
        <div style={{ display: "grid", gap: 16 }}>
          <div className="card">
            <div className="card-head">
              <h2>Order</h2>
              <span className={`badge ${order.status}`} style={{ marginLeft: "auto" }}>
                {STATUS_LABEL[order.status]}
              </span>
            </div>
            <div className="card-body">
              <dl className="kv">
                <dt>Amount</dt>
                <dd>
                  <strong>{mmk(order.amount)}</strong>
                </dd>
                <dt>Platform fee</dt>
                <dd>{mmk(order.fee)}</dd>
                <dt>Net to merchant</dt>
                <dd>{mmk(Math.max(0, order.amount - order.fee))}</dd>
                <dt>Description</dt>
                <dd>{order.description}</dd>
                <dt>Payment method</dt>
                <dd>
                  <span className="badge provider">{order.provider}</span>{" "}
                  <span className="muted small">{channel?.label}</span>
                </dd>
                <dt>Receiver account</dt>
                <dd>
                  {channel?.accountName ?? "—"} · <span className="mono">{channel?.accountNo ?? "—"}</span>
                </dd>
                <dt>Merchant</dt>
                <dd>
                  {merchant?.name ?? "—"} <span className="muted small">({merchant?.phone})</span>
                </dd>
                <dt>Created</dt>
                <dd>{dateTime(order.createdAt)}</dd>
                <dt>Expires</dt>
                <dd>{dateTime(order.expiresAt)}</dd>
                {refundedAmount > 0 ? (
                  <>
                    <dt>Refunded</dt>
                    <dd>
                      {mmk(refundedAmount)} of {mmk(order.amount)}{" "}
                      {order.status !== "refunded" ? (
                        <span className="muted small">({mmk(refundableAmount(order))} still refundable)</span>
                      ) : null}
                    </dd>
                  </>
                ) : null}
              </dl>
            </div>
          </div>

          {refunds.length ? (
            <div className="card">
              <div className="card-head">
                <h2>Refund history</h2>
                <span className="sub">Each refund writes its own ledger reversal</span>
              </div>
              <div className="card-body tight">
                <table>
                  <thead>
                    <tr>
                      <th>When</th>
                      <th className="num">Amount</th>
                      <th className="num">Fee returned</th>
                      <th>Reason</th>
                      <th>By</th>
                    </tr>
                  </thead>
                  <tbody>
                    {[...refunds].reverse().map((refund) => (
                      <tr key={refund.id}>
                        <td className="muted small">{dateTime(refund.at)}</td>
                        <td className="num">{mmk(refund.amount)}</td>
                        <td className="num">{mmk(refund.feeReversed)}</td>
                        <td>
                          {REFUND_REASON_LABEL[refund.reasonCode]}
                          {refund.note && refund.note !== REFUND_REASON_LABEL[refund.reasonCode] ? (
                            <div className="muted small">{refund.note}</div>
                          ) : null}
                        </td>
                        <td className="muted small">{refund.by}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          ) : null}

          <div className="card">
            <div className="card-head">
              <h2>Payer verification</h2>
              <span className="sub">Sender number + last 5 transaction digits</span>
            </div>
            <div className="card-body">
              {order.payment.txnId ? (
                <dl className="kv">
                  <dt>Sender number</dt>
                  <dd className="mono">
                    {order.payment.senderPhone ? maskPhone(order.payment.senderPhone) : "—"}
                  </dd>
                  <dt>Transaction ID</dt>
                  <dd className="mono">
                    {maskTxn(order.payment.txnId)}{" "}
                    <span className="muted small">(last 5: {order.payment.txnId.slice(-5)})</span>
                  </dd>
                  <dt>Recorded at</dt>
                  <dd>{order.payment.recordedAt ? dateTime(order.payment.recordedAt) : "—"}</dd>
                  <dt>Attempts</dt>
                  <dd>
                    {order.payment.attempts} / 3
                  </dd>
                  <dt>Verified</dt>
                  <dd>
                    {order.payment.verifiedAt
                      ? `${dateTime(order.payment.verifiedAt)} · ${
                          order.payment.verifiedBy === "ops" ? "by operations" : "auto match"
                        }`
                      : "Not verified"}
                  </dd>
                  {order.payment.lastError ? (
                    <>
                      <dt>Last error</dt>
                      <dd style={{ color: "var(--bad)" }}>{order.payment.lastError}</dd>
                    </>
                  ) : null}
                </dl>
              ) : (
                <div className="empty-state">
                  The payer has not recorded a transfer yet. Sender details appear here after step 01 of the checkout.
                </div>
              )}
            </div>
          </div>

          <div className="card">
            <div className="card-head">
              <h2>Merchant callback</h2>
              <span className="sub">Signed webhook deliveries for this order</span>
              <div className="actions">
                <Link className="btn small" href={`/dashboard/merchants/${order.merchantId}`}>
                  Merchant keys
                </Link>
              </div>
            </div>
            <div className="card-body tight">
              {callbacks.length === 0 ? (
                <div className="empty-state">
                  No callback sent yet. A signed <span className="mono">order.paid</span> event goes out the moment this
                  order is verified.
                </div>
              ) : (
                <table>
                  <thead>
                    <tr>
                      <th>Event</th>
                      <th>Result</th>
                      <th className="num">HTTP</th>
                      <th>Sent</th>
                      <th>Endpoint</th>
                    </tr>
                  </thead>
                  <tbody>
                    {callbacks.map((delivery) => (
                      <tr key={delivery.id}>
                        <td className="mono small">{delivery.event}</td>
                        <td>
                          <span
                            className={`badge ${
                              delivery.status === "delivered"
                                ? "successful"
                                : delivery.status === "queued"
                                  ? "awaiting_verification"
                                  : "failed"
                            }`}
                          >
                            {delivery.status === "queued" ? "retrying" : delivery.status}{" "}
                            <span className="muted small">
                              {delivery.attempts}/{delivery.maxAttempts}
                            </span>
                          </span>
                          {delivery.error ? <div className="muted small">{delivery.error}</div> : null}
                        </td>
                        <td className="num">{delivery.httpStatus ?? "—"}</td>
                        <td className="muted small">{dateTime(delivery.createdAt)}</td>
                        <td className="mono small" style={{ overflowWrap: "anywhere" }}>
                          {delivery.url || "—"}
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
              <h2>Activity</h2>
            </div>
            <div className="card-body">
              <ul className="timeline">
                {[...order.timeline].reverse().map((entry, i) => (
                  <li key={`${entry.at}-${i}`}>
                    <div className="t-label">{entry.label}</div>
                    <div className="t-meta">{dateTime(entry.at)}</div>
                    {entry.detail ? <div className="t-meta">{entry.detail}</div> : null}
                  </li>
                ))}
              </ul>
            </div>
          </div>
        </div>

        {user.role === "ops" ? (
          <ReviewPanel
            ref_={order.ref}
            status={order.status}
            amount={order.amount}
            refundable={refundableAmount(order)}
            refundedAmount={refundedAmount}
            senderPhone={order.payment.senderPhone ? maskPhone(order.payment.senderPhone) : undefined}
            last5={order.payment.txnId?.slice(-5)}
          />
        ) : (
          <div className="card" style={{ alignSelf: "start" }}>
            <div className="card-head">
              <h2>Review</h2>
            </div>
            <div className="card-body">
              <p className="small muted" style={{ margin: 0 }}>
                Merchant accounts can follow their orders here. Approving, rejecting and refunding transfers is done by
                the platform&apos;s operations team, so this panel is read-only for you.
              </p>
            </div>
          </div>
        )}
      </div>
    </>
  );
}
