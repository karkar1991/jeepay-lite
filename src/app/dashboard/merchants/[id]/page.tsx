import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { canSeeMerchant, getSessionUser } from "@/lib/auth";
import { dateTime, int, mmk } from "@/lib/format";
import { getStore } from "@/lib/store";
import { MERCHANT_STATUS_LABEL } from "@/lib/types";
import { IntegrationForm } from "./integration-form";

export const dynamic = "force-dynamic";

const VERIFY_SNIPPET = [
  'const crypto = require("node:crypto");',
  "",
  "// rawBody is the exact bytes you received, before JSON.parse",
  'const timestamp = req.headers["cur-pay-timestamp"];   // unix seconds',
  'const received = req.headers["cur-pay-signature"];    // v1=<hex>',
  "",
  'const expected = "v1=" + crypto',
  '  .createHmac("sha256", process.env.CUR_PAY_WEBHOOK_SECRET)',
  '  .update(timestamp + "." + rawBody)',
  '  .digest("hex");',
  "",
  "const fresh = Math.abs(Date.now() / 1000 - Number(timestamp)) < 300; // clock skew tolerance",
  "if (!fresh || expected.length !== received.length) return res.sendStatus(400);",
  'if (!crypto.timingSafeEqual(Buffer.from(expected), Buffer.from(received))) return res.sendStatus(400);',
  "",
  "// Retries reuse the same body, so dedupe on x-cur-pay-delivery or the event id.",
  'if (JSON.parse(rawBody).event === "order.paid") markOrderPaid(order.ref);',
  "res.sendStatus(200); // non-2xx is retried: 1m, 5m, 15m, 1h",
].join("\n");

const CREATE_SNIPPET = [
  'curl -X POST "$APP_URL/api/orders" \\',
  '  -H "content-type: application/json" \\',
  '  -H "x-api-key: mk_live_…" \\',
  '  -H "Idempotency-Key: order-88213" \\',
  '  -d \'{ "provider": "KBZPay", "amount": 58500, "description": "Cart checkout" }\'',
].join("\n");

const EXAMPLE_PAYLOAD = `{
  "id": "evt_1f4c…",
  "event": "order.paid",
  "createdAt": "2026-11-28T04:12:07.512Z",
  "merchant": { "id": "m_curment", "name": "Curment Store" },
  "order": {
    "ref": "CUR-MW39GAT6-8F3D",
    "status": "successful",
    "provider": "KBZPay",
    "amount": 58500,
    "fee": 1053,
    "net": 57447,
    "description": "Cart checkout — 2 items",
    "createdAt": "2026-11-28T04:03:11.004Z",
    "paidAt": "2026-11-28T04:12:07.510Z",
    "refundedAt": null,
    "verifiedBy": "auto",
    "payer": { "phone": "0977xxxx89", "txnLast5": "48231" }
  }
}`;

export default async function MerchantIntegration({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const user = await getSessionUser();
  if (!user) redirect("/login");

  const { id } = await params;
  if (!canSeeMerchant(user, id)) notFound();

  const store = getStore();
  const merchant = store.merchants.find((m) => m.id === id);
  if (!merchant) notFound();

  const orders = store.orders.filter((o) => o.merchantId === merchant.id);
  const paid = orders.filter((o) => o.status === "successful" || o.status === "refunded");
  const deliveries = store.deliveries
    .filter((d) => d.merchantId === merchant.id)
    .slice(0, 20)
    .map((d) => ({
      id: d.id,
      event: d.event,
      orderRef: d.orderRef,
      status: d.status,
      httpStatus: d.httpStatus,
      attempts: d.attempts,
      maxAttempts: d.maxAttempts,
      nextAttemptAt: d.nextAttemptAt,
      error: d.error,
      createdLabel: dateTime(d.createdAt),
      url: d.url,
    }));

  return (
    <>
      <div className="page-head">
        <div>
          <h1>{merchant.name}</h1>
          <p>
            {int(orders.length)} orders · {int(paid.length)} paid · {mmk(paid.reduce((s, o) => s + o.amount, 0))}{" "}
            collected · joined {dateTime(merchant.joinedAt)}
          </p>
        </div>
        <div className="actions">
          <span
            className={`badge ${
              merchant.status === "active" ? "successful" : merchant.status === "review" ? "awaiting_verification" : "failed"
            }`}
          >
            {MERCHANT_STATUS_LABEL[merchant.status]}
          </span>
          {user.role === "ops" ? (
            <Link className="btn small" href="/dashboard/merchants">
              Back to merchants
            </Link>
          ) : null}
          <Link className="btn small" href={`/dashboard/orders?q=${encodeURIComponent(merchant.name)}`}>
            Its orders
          </Link>
        </div>
      </div>

      <div className="notice info">
        <strong>One key and one callback per merchant.</strong>
        <span>
          The merchant calls <span className="mono">/api/orders</span> with its API key, redirects the payer to the
          hosted checkout, and receives a signed <span className="mono">POST</span> the moment the order reaches a final
          state. No polling is needed on the merchant side.
        </span>
      </div>

      <IntegrationForm
        merchantId={merchant.id}
        apiKeyPrefix={merchant.apiKeyPrefix}
        webhookUrl={merchant.webhookUrl ?? ""}
        webhookSecretHint={merchant.webhookSecretHint}
        pendingSecretHint={merchant.webhookSecretPendingHint}
        pendingActivateAt={merchant.webhookSecretActivateAt}
        webhookEnabled={merchant.webhookEnabled}
        deliveries={deliveries}
      />

      <div className="grid two">
        <div className="card">
          <div className="card-head">
            <h2>Verifying a callback</h2>
            <span className="sub">
              HMAC-SHA256 over <span className="mono">timestamp.body</span>
            </span>
          </div>
          <div className="card-body" style={{ display: "grid", gap: 12 }}>
            <p className="small muted" style={{ margin: 0 }}>
              Every request carries <span className="mono">cur-pay-timestamp</span>,{" "}
              <span className="mono">cur-pay-signature</span>, <span className="mono">cur-pay-delivery</span> and{" "}
              <span className="mono">cur-pay-attempt</span>. Compute the same HMAC with the signing secret and reject
              anything that does not match, or whose timestamp is more than five minutes old. Retries reuse the same
              body — dedupe on the delivery id.
            </p>
            <pre className="snippet">{VERIFY_SNIPPET}</pre>
          </div>
        </div>

        <div className="card">
          <div className="card-head">
            <h2>Create an order with the key</h2>
          </div>
          <div className="card-body" style={{ display: "grid", gap: 12 }}>
            <pre className="snippet">{CREATE_SNIPPET}</pre>
            <p className="small muted" style={{ margin: 0 }}>
              The response returns <span className="mono">ref</span>, <span className="mono">checkoutUrl</span> and the
              order. <span className="mono">GET /api/orders</span> with the same key lists only this merchant&apos;s
              orders. Unknown or missing keys get HTTP 401; creates are limited to 120 a minute.
            </p>
            <dl className="kv" style={{ gridTemplateColumns: "132px 1fr" }}>
              <dt>Key prefix</dt>
              <dd className="mono">{merchant.apiKeyPrefix}</dd>
              <dt>Key created</dt>
              <dd>{dateTime(merchant.apiKeyCreatedAt)}</dd>
              <dt>Last used</dt>
              <dd>{merchant.apiKeyLastUsedAt ? dateTime(merchant.apiKeyLastUsedAt) : "Never"}</dd>
              <dt>Events</dt>
              <dd>
                <span className="mono small">order.paid</span>, <span className="mono small">order.failed</span>,{" "}
                <span className="mono small">order.refunded</span>
              </dd>
            </dl>
          </div>
        </div>
      </div>

      <div className="card">
        <div className="card-head">
          <h2>Payload reference</h2>
          <span className="sub">Same shape for page renders and callbacks · payer details are masked</span>
        </div>
        <div className="card-body">
          <pre className="snippet">{EXAMPLE_PAYLOAD}</pre>
        </div>
      </div>
    </>
  );
}
