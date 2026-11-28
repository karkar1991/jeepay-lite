import Link from "next/link";
import { dateTime, int, mmk } from "@/lib/format";
import { getStore } from "@/lib/store";

export const dynamic = "force-dynamic";

export default function MerchantsPage() {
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
                <th>Joined</th>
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
                  </td>
                  <td>{merchant.contact}</td>
                  <td className="mono small">{merchant.phone}</td>
                  <td className="num">{merchant.feePercent.toFixed(1)}%</td>
                  <td>
                    <span className={`badge ${merchant.status === "active" ? "successful" : merchant.status === "review" ? "awaiting_verification" : "failed"}`}>
                      {merchant.status}
                    </span>
                  </td>
                  <td className="num">{int(orders)}</td>
                  <td className="num">{int(successful)}</td>
                  <td className="num">{mmk(collected)}</td>
                  <td className="num">{mmk(fees)}</td>
                  <td className="muted small">{dateTime(merchant.joinedAt)}</td>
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
                    <Link className="btn small" href={`/dashboard/merchants/${merchant.id}`}>
                      API &amp; callbacks
                    </Link>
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
            Each merchant has its own API key. It creates an order over the merchant API and redirects the payer to the
            hosted checkout:
          </p>
          <pre className="snippet">{`curl -X POST "$APP_URL/api/orders" \\
  -H "content-type: application/json" \\
  -H "x-api-key: mk_live_…" \\
  -d '{ "provider": "KBZPay", "amount": 58500, "description": "Cart checkout" }'

→ { "ref": "CUR-XXXXXXX-XXXX", "checkoutUrl": "/pay/CUR-XXXXXXX-XXXX" }`}</pre>
          <p className="small muted" style={{ margin: 0 }}>
            When the order is paid the platform POSTs a signed <span className="mono">order.paid</span> event to the
            merchant&apos;s callback URL. The signature is HMAC-SHA256 of the timestamp and raw body using the
            merchant&apos;s signing secret — open a merchant to see its keys, endpoint and delivery log.
          </p>
          <p className="small muted" style={{ margin: 0 }}>
            No wallet or bank API is called. Collection happens on the receiver account configured in Payment setup, and
            verification is the sender number plus the last 5 digits of the transfer reference.
          </p>
        </div>
      </div>
    </>
  );
}
