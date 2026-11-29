/**
 * End-to-end smoke test against a running app.
 *
 *   npm run dev            # in one shell
 *   npm run smoke          # in another (BASE_URL to override the target)
 *
 * It exercises auth, role scoping, hashed API keys, idempotency, channel and
 * amount gating, single-transfer recording, a signed webhook delivery against a
 * local receiver, and statement import / auto-match / manual resolution. Data
 * changes; reset .data afterwards if you care.
 */
import http from "node:http";
import crypto from "node:crypto";

const BASE = process.env.BASE_URL ?? "http://127.0.0.1:3002";
const HOOK_PORT = Number(process.env.HOOK_PORT ?? 4987);
const PASSWORD = process.env.DEMO_PASSWORD ?? "demo1234";

const results = [];
let cookies = {};
const received = [];

function check(name, ok, detail = "") {
  results.push({ name, ok });
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? " — " + detail : ""}`);
}

async function request(path, options = {}) {
  const headers = { ...(options.headers ?? {}) };
  const jar = options.cookie ?? cookies;
  const cookie = Object.entries(jar)
    .map(([k, v]) => `${k}=${v}`)
    .join("; ");
  if (cookie && options.auth !== false) headers.cookie = cookie;

  const res = await fetch(BASE + path, {
    method: options.method ?? "GET",
    headers,
    body: options.body === undefined ? undefined : JSON.stringify(options.body),
    redirect: "manual",
  });

  for (const raw of res.headers.getSetCookie?.() ?? []) {
    const [pair] = raw.split(";");
    if (!pair) continue;
    const index = pair.indexOf("=");
    const name = pair.slice(0, index);
    const value = pair.slice(index + 1);
    if (!value) delete jar[name];
    else jar[name] = value;
  }

  const type = res.headers.get("content-type") ?? "";
  const data = type.includes("application/json") ? await res.json().catch(() => null) : await res.text();
  return { status: res.status, data, headers: res.headers };
}

const post = (path, body, options = {}) =>
  request(path, { method: "POST", body, headers: { "content-type": "application/json" }, ...options });

function startReceiver() {
  const server = http.createServer((req, res) => {
    let raw = "";
    req.on("data", (chunk) => (raw += chunk));
    req.on("end", () => {
      const timestamp = req.headers["cur-pay-timestamp"];
      const signature = req.headers["cur-pay-signature"];
      const payload = JSON.parse(raw || "{}");
      received.push({ event: payload.event, signature, timestamp, raw, attempt: req.headers["cur-pay-attempt"] });
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ received: true }));
    });
  });
  return new Promise((resolve) => server.listen(HOOK_PORT, "127.0.0.1", () => resolve(server)));
}

function sign(secret, timestamp, raw) {
  return `v1=${crypto.createHmac("sha256", secret).update(`${timestamp}.${raw}`).digest("hex")}`;
}

async function waitFor(fn, timeoutMs = 12_000, stepMs = 400) {
  const until = Date.now() + timeoutMs;
  while (Date.now() < until) {
    const value = await fn();
    if (value) return value;
    await new Promise((r) => setTimeout(r, stepMs));
  }
  return null;
}

const hookServer = await startReceiver();
const hookUrl = `http://127.0.0.1:${HOOK_PORT}/webhooks/curpay`;

try {
  // --- health & auth ---
  const health = await request("/api/health");
  check("health endpoint answers", health.status === 200 && health.data?.ok === true);

  const dashboardAnon = await request("/dashboard");
  check(
    "dashboard redirects anonymous visitors",
    dashboardAnon.status === 307 && String(dashboardAnon.headers.get("location")).includes("/login"),
    `HTTP ${dashboardAnon.status}`,
  );

  const badLogin = await post("/api/auth", { email: "ops@jeepay.local", password: "wrong" });
  check("wrong password rejected", badLogin.status === 401);

  const opsLogin = await post("/api/auth", { email: "ops@jeepay.local", password: PASSWORD });
  check("ops signs in", opsLogin.status === 200 && opsLogin.data?.role === "ops", opsLogin.data?.message ?? "");
  const opsCookie = { ...cookies };
  check("session cookie is httpOnly", /HttpOnly/i.test(opsLogin.headers.getSetCookie?.()?.join(";") ?? ""));

  const dashboard = await request("/dashboard", { cookie: opsCookie });
  check("dashboard renders for ops", dashboard.status === 200);
  const channelsPage = await request("/dashboard/channels", { cookie: opsCookie });
  check("payment setup renders for ops", channelsPage.status === 200);

  // --- merchant API key lifecycle ---
  const noKey = await post("/api/orders", { provider: "KBZPay", amount: 58500 }, { auth: false });
  check("merchant API rejects a missing key", noKey.status === 401);

  const keyOne = await post("/api/merchants/m_curment", { action: "rotateKey" }, { cookie: opsCookie });
  const keyTwo = await post("/api/merchants/m_curment", { action: "rotateKey" }, { cookie: opsCookie });
  check("key rotation returns the key once", keyOne.data?.apiKey?.startsWith("mk_live_") === true);
  const oldKey = await post("/api/orders", { provider: "KBZPay", amount: 58500 }, {
    auth: false,
    headers: { "content-type": "application/json", "x-api-key": keyOne.data.apiKey },
  });
  check("previous key stops working", oldKey.status === 401);

  const apiKey = keyTwo.data.apiKey;
  const withKey = (extra = {}) => ({
    auth: false,
    headers: { "content-type": "application/json", "x-api-key": apiKey, ...extra },
  });

  const idemKey = `smoke-${Date.now()}`;
  const first = await post("/api/orders", { provider: "KBZPay", amount: 58500 }, withKey({ "idempotency-key": idemKey }));
  const retry = await post("/api/orders", { provider: "KBZPay", amount: 58500 }, withKey({ "idempotency-key": idemKey }));
  check("order created with a key", first.status === 200 && Boolean(first.data?.ref), first.data?.ref ?? "");
  check("retry with the same key returns the same order", retry.data?.ref === first.data.ref && retry.data?.idempotent === true);

  const overLimit = await post("/api/orders", { provider: "KBZPay", amount: 999999 }, withKey());
  check("amount above the channel max rejected", overLimit.status === 400);

  const disabled = await post("/api/channels", { id: "ch_kbzpay", enabled: false }, { cookie: opsCookie });
  const blocked = await post("/api/orders", { provider: "KBZPay", amount: 58500 }, withKey());
  await post("/api/channels", { id: "ch_kbzpay", enabled: true }, { cookie: opsCookie });
  check("disabled channel blocks order creation", disabled.status === 200 && blocked.status === 409);

  // --- daily cap per channel ---
  const caps = await request("/api/channels", { cookie: opsCookie });
  const kbz = caps.data?.channels?.find((c) => c.id === "ch_kbzpay");
  check(
    "channel usage is reported",
    caps.status === 200 && typeof kbz?.usedToday === "number" && typeof kbz?.remainingToday === "number",
    kbz ? `${kbz.usedToday} used today` : "no channel data",
  );

  const tightCap = (kbz?.usedToday ?? 0) + 60000;
  await post("/api/channels", { id: "ch_kbzpay", dailyCap: tightCap }, { cookie: opsCookie });
  const withinCap = await post("/api/orders", { provider: "KBZPay", amount: 58500 }, withKey());
  const aboveCap = await post("/api/orders", { provider: "KBZPay", amount: 58500 }, withKey());
  check("checkout within the daily cap is created", withinCap.status === 200, withinCap.data?.message ?? "");
  check("checkout above the daily cap is refused", aboveCap.status === 409, aboveCap.data?.message ?? "");
  await post("/api/channels", { id: "ch_kbzpay", dailyCap: 5000000 }, { cookie: opsCookie });

  // --- cross-site and role guards ---
  const crossSite = await post("/api/channels", { id: "ch_kbzpay", enabled: false }, {
    cookie: opsCookie,
    headers: { "content-type": "application/json", origin: "https://evil.example" },
  });
  check("cross-site mutation blocked", crossSite.status === 403);

  const merchantLogin = await post("/api/auth", {
    email: "curment@jeepay.local",
    password: PASSWORD,
  });
  check("merchant signs in", merchantLogin.status === 200 && merchantLogin.data?.role === "merchant");
  const merchantCookie = { ...cookies };

  cookies = { ...merchantCookie };
  const foreignMerchant = await request("/api/merchants/m_northstar", { cookie: merchantCookie });
  const foreignRotate = await post("/api/merchants/m_northstar", { action: "rotateKey" }, { cookie: merchantCookie });
  const merchantChannels = await request("/dashboard/channels", { cookie: merchantCookie });
  check("merchant cannot read another merchant", foreignMerchant.status === 403, `HTTP ${foreignMerchant.status}`);
  check("merchant cannot rotate another key", foreignRotate.status === 403);
  check(
    "merchant cannot open payment setup",
    merchantChannels.status === 307 && String(merchantChannels.headers.get("location")).includes("/dashboard"),
  );

  // --- webhook: immediate secret rotation, endpoint, verified delivery ---
  cookies = { ...opsCookie };
  const rotated = await post("/api/merchants/m_curment", { action: "rotateSecret", immediate: true }, { cookie: opsCookie });
  const secret = rotated.data?.webhookSecret;
  check("secret rotation returns a new secret once", typeof secret === "string" && secret.startsWith("whsec_"));

  const saved = await post("/api/merchants/m_curment", { action: "saveWebhook", url: hookUrl, enabled: true }, { cookie: opsCookie });
  check("callback endpoint saved", saved.status === 200);

  const ref = first.data.ref;
  const record = await post(`/api/checkout/${ref}`, { action: "record" }, { auth: false });
  const recordAgain = await post(`/api/checkout/${ref}`, { action: "record" }, { auth: false });
  check("transfer recorded once", record.status === 200 && recordAgain.status === 400, recordAgain.data?.message ?? "");

  const verified = await post(`/api/checkout/${ref}`, { action: "autoverify" }, { auth: false });
  check("payment verified", verified.status === 200 && verified.data?.status === "successful", verified.data?.message ?? "");
  check("callback queued on verification", verified.data?.callback?.event === "order.paid", String(verified.data?.callback?.status));

  const delivery = await waitFor(async () => {
    const list = await request("/api/merchants/m_curment", { cookie: opsCookie });
    return list.data?.deliveries?.find((d) => d.orderRef === ref && d.status === "delivered") ?? null;
  });
  check("callback delivered to the endpoint", Boolean(delivery), delivery ? `HTTP ${delivery.httpStatus}` : "timed out");

  const hit = received.find((r) => r.event === "order.paid");
  check(
    "callback signature verifies",
    Boolean(hit && secret && sign(secret, hit.timestamp, hit.raw) === hit.signature),
    hit ? "HMAC-SHA256 matched" : "no request received",
  );

  // --- duplicate event protection ---
  const secondVerify = await post(`/api/checkout/${ref}`, { action: "autoverify" }, { auth: false });
  check("re-verifying does not resend the event", secondVerify.status === 400);

  // --- statement import, auto-match, declaration of exceptions ---
  const statementOrder = await post("/api/orders", { provider: "KBZPay", amount: 61753 }, withKey());
  const statementRef = statementOrder.data?.ref;
  // The real path: the payer records the transfer, then the statement confirms it.
  const recorded = await post(`/api/checkout/${statementRef}`, { action: "record" }, { auth: false });
  const transfer = recorded.data?.receipt;
  const run = String(Date.now()).slice(-8);
  const transferredAt = new Date(Date.now() - 2 * 60000).toISOString();
  const statementCsv = [
    "date,provider,sender_phone,txn_id,amount",
    `${transferredAt},KBZPay,${transfer?.senderPhone ?? "09770001122"},${transfer?.txnId ?? `51${run}00`},61753`,
    `${transferredAt},Wave,09770001123,51${run}11,43217`,
    `${transferredAt},AYA,09770001124,51${run}22,11111`,
  ].join("\n");
  const imported = await post(
    "/api/reconcile/import",
    { csv: statementCsv, filename: "smoke-statement.csv" },
    { cookie: opsCookie },
  );
  check(
    "statement import auto-matches a transfer",
    imported.status === 200 && imported.data?.matched === 1 && imported.data?.unmatched === 2,
    `HTTP ${imported.status} · ${imported.data?.message ?? ""}`,
  );
  check(
    "auto-match confirms the order and queues its callback",
    imported.data?.matchedOrders?.[0]?.ref === statementRef && imported.data?.callbacks?.length === 1,
  );

  const duplicateImport = await post(
    "/api/reconcile/import",
    { csv: statementCsv, filename: "smoke-statement.csv" },
    { cookie: opsCookie },
  );
  check(
    "re-importing the same statement skips duplicates",
    duplicateImport.data?.duplicates === 3 && duplicateImport.data?.accepted === 0,
  );

  const merchantOrders = await request("/api/orders?limit=50", { auth: false, headers: { "x-api-key": apiKey } });
  const settled = merchantOrders.data?.orders?.find((row) => row.ref === statementRef);
  check("auto-matched order is successful", settled?.status === "successful", settled?.status ?? "not listed");

  const ledger = await request("/api/ledger", { cookie: opsCookie });
  check("ledger reconciles after statement matches", ledger.data?.reconcile?.ok === true);

  const waveOrder = await post("/api/orders", { provider: "Wave", amount: 43217 }, withKey());
  const queue = await request("/api/reconcile", { cookie: opsCookie });
  const waveRow = queue.data?.exceptions?.rows?.find((row) => row.amount === 43217);
  const matchedByHand = await post(
    `/api/reconcile/rows/${waveRow?.id ?? "missing"}`,
    { action: "match", orderRef: waveOrder.data?.ref, note: "Smoke: matched against the Wave statement" },
    { cookie: opsCookie },
  );
  check(
    "ops can match an unmatched line by hand",
    matchedByHand.status === 200 && matchedByHand.data?.order?.status === "successful",
    matchedByHand.data?.message ?? "",
  );

  const strayRow = queue.data?.exceptions?.rows?.find((row) => row.amount === 11111);
  const ignored = await post(
    `/api/reconcile/rows/${strayRow?.id ?? "missing"}`,
    { action: "ignore", note: "Smoke: not a platform payment" },
    { cookie: opsCookie },
  );
  check("ops can close a stray statement line", ignored.status === 200 && ignored.data?.ok === true);

  // --- a shared 5-digit suffix must not auto-confirm a different transfer ---
  const lastFiveOrder = await post("/api/orders", { provider: "KBZPay", amount: 52341 }, withKey());
  const lastFiveRecord = await post(`/api/checkout/${lastFiveOrder.data?.ref}`, { action: "record" }, { auth: false });
  const originalTxn = lastFiveRecord.data?.receipt?.txnId ?? "512345678901";
  const lookalikeTxn = `9${originalTxn.slice(1)}`;
  const lastFiveCsv = [
    "date,provider,sender_phone,txn_id,amount",
    `${new Date(Date.now() - 60000).toISOString()},KBZPay,09999999999,${lookalikeTxn},52341`,
  ].join("\n");
  const lastFiveImport = await post(
    "/api/reconcile/import",
    { csv: lastFiveCsv, filename: "smoke-last5.csv" },
    { cookie: opsCookie },
  );
  check(
    "last 5 digits alone do not auto-confirm",
    lastFiveImport.data?.matched === 0 && lastFiveImport.data?.unmatched === 1,
    lastFiveImport.data?.message ?? "",
  );

  const finalLedger = await request("/api/ledger", { cookie: opsCookie });
  check(
    "manual matches keep the ledger consistent",
    finalLedger.data?.reconcile?.ok === true,
    `${finalLedger.data?.reconcile?.issues?.length ?? 0} issue(s)`,
  );

  // --- partial refunds ---
  const overRefund = await post(`/api/orders/${ref}`, { action: "refund", amount: 999999 }, { cookie: opsCookie });
  check("refund above the paid amount is rejected", overRefund.status === 400, overRefund.data?.message ?? "");

  const partial = await post(
    `/api/orders/${ref}`,
    { action: "refund", amount: 10000, reasonCode: "customer_cancelled", note: "Smoke: partial refund" },
    { cookie: opsCookie },
  );
  check(
    "partial refund leaves the order open",
    partial.status === 200 && partial.data?.order?.status === "successful" && partial.data?.order?.refundedAmount === 10000,
    partial.data?.message ?? "",
  );

  const refundLedger = await request("/api/ledger", { cookie: opsCookie });
  const partialRow = refundLedger.data?.entries?.find((e) => e.orderRef === ref && e.kind === "order_refunded");
  check(
    "partial refund writes its own ledger row",
    partialRow?.gross === -10000 && refundLedger.data?.reconcile?.ok === true,
    `${partialRow?.gross ?? "no row"} · ${refundLedger.data?.reconcile?.issues?.length ?? 0} issue(s)`,
  );

  const remainder = await post(
    `/api/orders/${ref}`,
    { action: "refund", amount: 48500, reasonCode: "duplicate_charge" },
    { cookie: opsCookie },
  );
  check(
    "refunding the remainder closes the order",
    remainder.status === 200 && remainder.data?.order?.status === "refunded" && remainder.data?.order?.refundedAmount === 58500,
    remainder.data?.message ?? "",
  );

  const afterFull = await post(`/api/orders/${ref}`, { action: "refund", amount: 1 }, { cookie: opsCookie });
  check("a fully refunded order cannot be refunded again", afterFull.status === 400);

  const refundedLedger = await request("/api/ledger", { cookie: opsCookie });
  check(
    "ledger reconciles after partial and full refunds",
    refundedLedger.data?.reconcile?.ok === true,
    `${refundedLedger.data?.reconcile?.issues?.length ?? 0} issue(s)`,
  );

  // --- audit log ---
  const audit = await request("/api/audit?limit=200", { cookie: opsCookie });
  const refundEvent = audit.data?.events?.find((e) => e.action === "order.refund" && e.targetId === ref);
  const capEvent = audit.data?.events?.find((e) => e.action === "channel.cap");
  const keyEvent = audit.data?.events?.find((e) => e.action === "merchant.rotate_key");
  check(
    "audit log records money and config actions",
    audit.status === 200 && Boolean(refundEvent) && Boolean(capEvent) && Boolean(keyEvent),
    `${audit.data?.count ?? 0} event(s)`,
  );
  check(
    "audit rows name the signed-in account",
    refundEvent?.actor === "ops@jeepay.local" && refundEvent?.role === "ops",
    refundEvent?.actor ?? "no actor",
  );

  const auditPage = await request("/dashboard/audit", { cookie: opsCookie });
  check("audit page renders for ops", auditPage.status === 200, `HTTP ${auditPage.status}`);

  const auditForMerchant = await request("/api/audit", { cookie: merchantCookie });
  check("merchants cannot read the audit log", auditForMerchant.status === 403);
  const auditAnon = await request("/api/audit", { auth: false });
  check("anonymous visitors cannot read the audit log", auditAnon.status === 401);

  const logout = await post("/api/auth", { action: "logout" }, { cookie: opsCookie });
  const afterLogout = await request("/dashboard", { cookie: opsCookie });
  check(
    "logout ends the session",
    logout.status === 200 && afterLogout.status === 307,
    `HTTP ${afterLogout.status}`,
  );
} finally {
  hookServer.close();
  const failed = results.filter((r) => !r.ok);
  console.log(`\n${results.length - failed.length}/${results.length} checks passed`);
  if (failed.length) {
    console.log("Failed:");
    for (const f of failed) console.log(` - ${f.name}`);
    process.exitCode = 1;
  }
}
