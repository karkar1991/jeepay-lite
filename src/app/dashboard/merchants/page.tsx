import Link from "next/link";
import { redirect } from "next/navigation";
import { getSessionUser } from "@/lib/auth";
import { dateTime, int, mmk } from "@/lib/format";
import { getStore } from "@/lib/store";
import { MERCHANT_STATUS_LABEL } from "@/lib/types";
import { MerchantStatus, NewMerchantForm } from "./merchant-admin";

export const dynamic = "force-dynamic";

export default async function MerchantsPage() {
  const user = await getSessionUser();
  if (!user) redirect("/login");
  if (user.role !== "ops") redirect(`/dashboard/merchants/${user.merchantId ?? ""}`);

  const store = getStore();

  const rows = store.merchants.map((merchant) => {
    const orders = store.orders.filter((o) => o.merchantId === merchant.id);
    const paid = orders.filter((o) => o.status === "successful" || o.status === "refunded");
    return {
      merchant,
      orders: orders.length,
      successful: paid.length,
      collected: paid.reduce((sum, o) => sum + o.amount, 0),
      fees: paid.reduce((sum, o) => sum + o.fee, 0),
    };
  });

  return (
    <>
      <div className="page-head">
        <div>
          <h1>Merchant list</h1>
          <p>{rows.length} merchants connected to the platform</p>
        </div>
        <div className="actions">
          <Link className="btn small" href="/dashboard/orders">
            Payment orders
          </Link>
        </div>
      </div>

      <NewMerchantForm />

      <div className="card">
        <div className="card-body tight">
          <table>
            <thead>
              <tr>
                <th>Merchant</th>
                <th>Contact</th>
                <th>Phone</th>
                <th className="num">Fee</th>
                <th>Status</th>
                <th className="num">Orders</th>
                <th className="num">Successful</th>
                <th className="num">Collected</th>
                <th className="num">Platform fee</th>
                <th>Callback</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {rows.map(({ merchant, orders, successful, collected, fees }) => (
                <tr key={merchant.id}>
                  <td>
                    <strong>{merchant.name}</strong>
                    <div className="muted small mono">{merchant.id}</div>
                    <div className="muted small">Joined {dateTime(merchant.joinedAt)}</div>
                  </td>
                  <td>{merchant.contact}</td>
                  <td className="mono small">{merchant.phone}</td>
                  <td className="num">{merchant.feePercent.toFixed(1)}%</td>
                  <td>
                    <span
                      className={`badge ${
                        merchant.status === "active"
                          ? "successful"
                          : merchant.status === "review"
                            ? "awaiting_verification"
                            : "failed"
                      }`}
                    >
                      {MERCHANT_STATUS_LABEL[merchant.status]}
                    </span>
                  </td>
                  <td className="num">{int(orders)}</td>
                  <td className="num">{int(successful)}</td>
                  <td className="num">{mmk(collected)}</td>
                  <td className="num">{mmk(fees)}</td>
                  <td>
                    {merchant.webhookUrl ? (
                      <span className={`badge ${merchant.webhookEnabled ? "successful" : "expired"}`}>
                        {merchant.webhookEnabled ? "Live" : "Paused"}
                      </span>
                    ) : (
                      <span className="badge pending">Not set</span>
                    )}
                  </td>
                  <td>
                    <div className="inline-actions">
                      <MerchantStatus id={merchant.id} status={merchant.status} />
                      <Link className="btn small" href={`/dashboard/merchants/${merchant.id}`}>
                        API &amp; callbacks
                      </Link>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      <div className="card">
        <div className="card-head">
          <h2>How a merchant connects</h2>
        </div>
        <div className="card-body" style={{ display: "grid", gap: 10 }}>
          <p className="small muted" style={{ margin: 0 }}>
            Each merchant has its own API key, shown once when it is rotated. It creates an order over the merchant API
            and redirects the payer to the hosted checkout:
          </p>
          <pre className="snippet">{`curl -X POST "$APP_URL/api/orders" \\
  -H "content-type: application/json" \\
  -H "x-api-key: mk_live_…" \\
  -H "Idempotency-Key: order-88213" \\
  -d '{ "provider": "KBZPay", "amount": 58500, "description": "Cart checkout" }'

→ { "ref": "CUR-XXXXXXX-XXXX", "checkoutUrl": "/pay/CUR-XXXXXXX-XXXX" }`}</pre>
          <p className="small muted" style={{ margin: 0 }}>
            Send an <span className="mono">Idempotency-Key</span> on every create: retrying the same key returns the
            original order instead of charging twice. Keys are limited to 120 creates a minute.
          </p>
          <p className="small muted" style={{ margin: 0 }}>
            When the order is paid the platform POSTs a signed <span className="mono">order.paid</span> event to the
            merchant&apos;s callback URL. The signature is HMAC-SHA256 of the timestamp and raw body using the
            merchant&apos;s signing secret. Failed deliveries are retried automatically with backoff.
          </p>
        </div>
      </div>
    </>
  );
}
