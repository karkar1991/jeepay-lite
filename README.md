# Jeepay Lite — Myanmar payment operations

A small, self-hosted payment-ops console for Myanmar wallet transfers. Merchants create orders over an API, payers
land on a hosted checkout and report the details from their own transfer receipt, and operations confirm the money
**by hand** against an imported wallet statement — then tell the merchant with a signed webhook.

A payer never confirms their own payment outside demo mode: knowing the sender number and transaction ID is not
proof the transfer reached the receiving account.

No wallet or bank API is called, no wallet login is stored, and nothing is scraped.

```Payer ──► /pay/CUR-XXXX ──► record transfer details ──► awaiting confirmation
                                                              │
Operations ──► statement import or manual review ─────────────┤
                                                              ▼
             verified ──► signed POST to the merchant callback (retried with backoff)```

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

Checkout modes:

- **Demo (`DEMO_MODE=true`, default)** — the server invents sample sender/transaction details, reveals them for the
  autofill button, lets the payer run the phone + last-5 verification step themselves, and allows the
  simulated-failure, auto-verify and new-demo-order helpers.
- **Live (`DEMO_MODE=false`)** — the payer only enters the sender wallet number and transaction ID from their own
  receipt and the order stays `awaiting_verification`; there is no payer-side verification step. Operations confirm
  the money by importing the wallet statement (auto-matched) or approving the order by hand. Auto-verify, payer
  verification, simulated failure and new-demo-order all return `403` from the API, not just from the UI. No wallet
  login or API key is involved in either mode.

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
| `DEMO_MODE` | `true` | demo checkout: sample transfer details, payer self-verification, simulated failure, auto-verify and new-demo-order actions |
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

## Statement matching

Ops export the wallet/bank statement as CSV and import it in **Statement matching**. The matcher confirms open
payments and puts everything else in an exception queue.

```bash
curl -X POST "$APP_URL/api/reconcile/import" \
  -H "content-type: application/json" \
  -H "cookie: jp_session=…" \
  -d '{ "csv": "date,provider,sender_phone,txn_id,amount\n2026-11-29 14:32,KBZPay,09771234567,512345678901,58500", "filename": "kbzpay-2026-11-29.csv" }'
# → { "ok": true, "accepted": 1, "matched": 1, "unmatched": 0, … }
```

- Required columns: `date`, `txn_id`, `amount`. Optional: `provider`, `sender_phone`. Dates accept ISO,
  `YYYY-MM-DD HH:mm` and `DD/MM/YYYY HH:mm`.
- Lines are deduplicated by transaction id, so importing the same file twice is safe.
- A line auto-confirms an order only when the **exact** transaction ID or the sender number, plus the amount and
  wallet, agree. Amount-only lines and a matching 5-digit suffix are suggestions for a human — never auto-confirmed.
- Every match posts `order.paid` to the merchant callback and writes the double-entry ledger like a manual approval.
- Ops close the rest from the exception queue: **match** a line to an open or expired order, or **ignore** it with a
  note. Nothing is ever derived from an order status alone.

## Refunds and limits

Refunds are issued by operations from the order page and can be **partial**:

- Enter any amount up to the remaining balance, pick a reason code (customer cancelled, duplicate charge, wrong amount,
  not delivered, suspected fraud, other) and add a note. The full remaining amount closes the order as `refunded`.
- Each refund is its own record with its proportional share of the platform fee. The last refund absorbs the rounding
  remainder, so fee reversals always add up to exactly the fee that was earned.
- Each refund writes its own double-entry ledger row (`order_refunded` + `refundId`), so `reconcile()` can prove the
  ledger refunds equal the order's refunded total, and the merchant callback payload carries `refundedAmount`.
- Every refund is also written to the **audit log** with the account that issued it.

Each channel carries a **daily cap** that is enforced, not just displayed:

- Creating a checkout sums everything opened today for that method (open or paid) and refuses with `409` anything that
  would cross the cap, naming the remaining headroom.
- Failed, expired and refunded checkouts free their slot, so a cancelled attempt never blocks a real sale.
- Ops can change the cap in **Payment setup**; `GET /api/channels` returns today's usage and the remaining amount.

## Dashboard

- **Home** — today's collections, verification queue, per-provider totals.
- **Payment orders** — filters, detail page, ops approve/reject and full or partial refunds with a reason code.
- **Statement matching** (ops only) — CSV import, auto-match, exception queue, manual resolution.
- **Reconciliation** — daily calendar and monthly rollup in `Asia/Yangon`.
- **Merchant list** — create merchants, activate/suspend (suspended merchants cannot create orders).
- **API & callbacks** — key rotation, callback URL, secret rotation, delivery log with resend.
- **Payment setup** (ops only) — receiver accounts, enable/disable, fee %, min/max, daily cap with today's usage.
- **Audit log** (ops only) — append-only history of approvals, refunds, cap/fee changes, key and secret rotation,
  callback changes, statement resolutions and sign-ins, filterable by action and actor.

## Security model

| Concern | Implementation |
| --- | --- |
| Sessions | 12h httpOnly `SameSite=Lax` cookie, server-side session list, scrypt password hashes |
| CSRF | every cookie-authenticated mutation must be same-origin |
| Roles | ops sees everything; merchant users are scoped to one merchant, and are read-only on orders |
| API keys | SHA-256 at rest, prefix lookup + timing-safe compare, shown once |
| Webhook secrets | AES-256-GCM sealed with `APP_SECRET` (or `.data/app.key`, 0600), shown once |
| Payer cannot self-confirm | `DEMO_MODE=false` refuses payer verification too: an order becomes `successful` only from an ops approval or a statement match |
| Demo helpers | `DEMO_MODE=false` refuses auto-verify, payer verification, simulated failure and new-demo-order at the API (403), not only in the UI |
| Duplicate transfers | one wallet transaction ID may be recorded against only one order, per provider |
| PII | payer phone masked in payload and UI; cleared from final orders after the retention window |
| Abuse | per-IP/per-key fixed-window limits on login, checkout, creates, ops actions |
| Audit trail | append-only rows for approvals, refunds, cap/fee changes, key and secret rotation, callback changes, statement resolutions and sign-ins |
| Daily cap | per-channel cap enforced when a checkout is created; failed, expired and refunded checkouts free their slot |

## Jobs

An in-process scheduler (every 30s) handles order expiry, secret promotion, PII redaction and webhook retries. It runs
while the app is serving traffic — a multi-instance deployment should move these to a cron/queue, and the JSON store to
a real database.

## Tests

```bash
npm run typecheck
npm run build
npm run dev            # in another shell
npm run smoke          # end-to-end: auth, roles, keys, idempotency, gating, webhook, matching, refunds, caps, audit
npm run preflight      # production readiness; set BASE_URL=https://… on a VPS
```

`npm run smoke` resets nothing: it changes data, so delete `.data/` afterwards if you want the demo seed back.

## Deploy

```bash
docker build -t jeepay-lite .
docker run -p 3002:3002 -v jeepay-data:/app/.data -e APP_SECRET=… jeepay-lite
```

`/api/health` returns counts and job status for load balancers. Mount `.data` — it holds the store and the sealing key.

For a VPS (systemd, nginx/TLS, switching off demo accounts, backups, preflight), follow [DEPLOY.md](DEPLOY.md).

## Known limits

- Single-process JSON store; no transactions across instances. Use Postgres for real volume.
- Refunds are ledger-only: no wallet API is called, so operations still send the money back by hand.
- The daily cap counts checkouts opened today; it is not a limit enforced by the wallet itself.
- The audit log keeps the newest 5,000 events and is not shipped to external storage.
- Refunds are issued by operations one movement at a time; there is no merchant-facing refund request flow.
- Statements must be exported and imported as CSV; there is no wallet API sync.
- The matcher compares amount, wallet, transaction ID and sender number within a 7-day window — it cannot read a
  narrative description or split one transfer across several orders.
- Merchant users cannot change their own password yet; ops create accounts with a one-time password.
