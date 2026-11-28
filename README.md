# Jeepay Lite — Myanmar payment operations

A small, self-hosted payment-ops console for Myanmar wallet transfers. Merchants create orders over an API, payers
land on a hosted checkout, and the platform verifies the transfer **by hand** — sender wallet number plus the last 5
digits of the transaction — then tells the merchant with a signed webhook.

No wallet or bank API is called, no wallet login is stored, and nothing is scraped.

```
Payer ──► /pay/CUR-XXXX ──► record transfer ──► verify details
                                                  │
Merchant ──► POST /api/orders (x-api-key) ────────┤
                                                  ▼
                        signed POST to the merchant callback (retried with backoff)
```

## Stack

- Next.js 15 (App Router) + React 19 + TypeScript, plain CSS
- JSON file store (`.data/store.json`) — single process, no database server
- AES-256-GCM sealed webhook secrets, SHA-256 hashed API keys, scrypt passwords
- httpOnly cookie sessions with roles: `ops` (platform) and `merchant` (one merchant)

## Run it

```bash
npm ci
npm run dev        # http://localhost:3002
```

Demo accounts (created by the seed, demo mode only):

| Account | Email | Password | Sees |
| --- | --- | --- | --- |
| Operations | `ops@jeepay.local` | `demo1234` | every merchant, orders, payment setup, refunds |
| Merchant | `curment@jeepay.local` | `demo1234` | only `m_curment` |

Delete `.data/` to regenerate the deterministic demo dataset (74 days of orders, one open sample checkout at
`/pay/CUR-MW39GAT6-8F3D`).

## Configuration

Copy `.env.example` to `.env.local`:

| Variable | Default | Meaning |
| --- | --- | --- |
| `APP_SECRET` | generated `.data/app.key` | key that seals webhook signing secrets |
| `DEMO_MODE` | `true` | reveals demo transfer data / simulated failure on the checkout |
| `PAYER_RETENTION_DAYS` | `180` | payer phone + txn cleared from final orders after this |
| `SECRET_GRACE_HOURS` | `24` | how long a rotated webhook secret waits before it signs |

## Merchant API

```bash
curl -X POST "$APP_URL/api/orders" \
  -H "content-type: application/json" \
  -H "x-api-key: mk_live_…" \
  -H "Idempotency-Key: order-88213" \
  -d '{ "provider": "KBZPay", "amount": 58500, "description": "Cart checkout" }'
# → { "ok": true, "ref": "CUR-…", "checkoutUrl": "/pay/CUR-…", "order": { … } }
```

- `GET /api/orders?status=successful&limit=50` lists only that merchant's orders.
- Missing or unknown key → `401`; wrong method/amount/provider → `400`; channel turned off → `409`.
- Orders are refused for merchants that are not `active`.
- `Idempotency-Key` (header or body) makes retries safe: the same key returns the original order.
- Limits: 120 creates/min and 240 reads/min per key.

API keys are shown **once**, when rotated in the merchant console; only the SHA-256 hash is stored.

## Webhooks

Events: `order.paid`, `order.failed`, `order.refunded`, `webhook.test`.

Headers: `cur-pay-event`, `cur-pay-delivery`, `cur-pay-attempt`, `cur-pay-timestamp`, `cur-pay-signature`.

The signature is `v1=` + hex HMAC-SHA256 of `"<timestamp>.<raw body>"`:

```js
const expected = "v1=" + crypto
  .createHmac("sha256", process.env.CUR_PAY_WEBHOOK_SECRET)
  .update(`${timestamp}.${rawBody}`)
  .digest("hex");
```

- Reject timestamps older than five minutes; compare with `timingSafeEqual`.
- Retries: 1m, 5m, 15m, 1h, then `failed`. Retries reuse the same body — dedupe on `cur-pay-delivery`.
- A delivery is recorded once per order + event; re-verifying never double-sends.
- Rotating the signing secret is staged: the new secret is shown once and starts signing after the grace window (or
  immediately with **Activate now**).

## Dashboard

- **Home** — today's collections, verification queue, per-provider totals.
- **Payment orders** — filters, detail page, ops approve/reject/refund.
- **Reconciliation** — daily calendar and monthly rollup in `Asia/Yangon`.
- **Merchant list** — create merchants, activate/suspend (suspended merchants cannot create orders).
- **API & callbacks** — key rotation, callback URL, secret rotation, delivery log with resend.
- **Payment setup** (ops only) — receiver accounts, enable/disable, fee %, min/max.

## Security model

| Concern | Implementation |
| --- | --- |
| Sessions | 12h httpOnly `SameSite=Lax` cookie, server-side session list, scrypt password hashes |
| CSRF | every cookie-authenticated mutation must be same-origin |
| Roles | ops sees everything; merchant users are scoped to one merchant, and are read-only on orders |
| API keys | SHA-256 at rest, prefix lookup + timing-safe compare, shown once |
| Webhook secrets | AES-256-GCM sealed with `APP_SECRET` (or `.data/app.key`, 0600), shown once |
| Demo helpers | the revealed test data and simulated failure disappear with `DEMO_MODE=false` |
| PII | payer phone masked in payload and UI; cleared from final orders after the retention window |
| Abuse | per-IP/per-key fixed-window limits on login, checkout, creates, ops actions |

## Jobs

An in-process scheduler (every 30s) handles order expiry, secret promotion, PII redaction and webhook retries. It runs
while the app is serving traffic — a multi-instance deployment should move these to a cron/queue, and the JSON store to
a real database.

## Tests

```bash
npm run typecheck
npm run build
npm run dev            # in another shell
npm run smoke          # end-to-end: auth, roles, keys, idempotency, gating, signed webhook
```

`npm run smoke` resets nothing: it changes data, so delete `.data/` afterwards if you want the demo seed back.

## Deploy

```bash
docker build -t jeepay-lite .
docker run -p 3002:3002 -v jeepay-data:/app/.data -e APP_SECRET=… jeepay-lite
```

`/api/health` returns counts and job status for load balancers. Mount `.data` — it holds the store and the sealing key.

## Known limits

- Single-process JSON store; no transactions across instances. Use Postgres for real volume.
- Refunds are recorded in the ledger only — nothing is sent back through a wallet.
- Daily cap per channel is displayed but not enforced (mode is manual verification).
- Merchant users cannot change their own password yet; ops create accounts with a one-time password.
