/**
 * Production readiness check for a VPS deployment.
 *
 *   BASE_URL=https://pay.example.com npm run preflight
 *
 * It verifies the running server, the environment and the data directory before
 * real money is taken: demo mode off, demo logins refused, HTTPS for the Secure
 * session cookie, a writable store, the sealing key, the health endpoint and the
 * anonymous redirect. Exits 1 when any check fails.
 *
 * Reads .env / .env.local when present (existing process env wins), so it works
 * both with systemd EnvironmentFile and with a local checkout.
 */
import fs from "node:fs";
import path from "node:path";

const results = [];
function record(level, name, detail = "") {
  results.push({ level, name, detail });
  const tag = level === "PASS" ? "PASS" : level === "WARN" ? "WARN" : "FAIL";
  console.log(`${tag}  ${name}${detail ? " — " + detail : ""}`);
}
const pass = (name, detail) => record("PASS", name, detail);
const warn = (name, detail) => record("WARN", name, detail);
const fail = (name, detail) => record("FAIL", name, detail);

function loadEnv(files) {
  for (const file of files) {
    if (!fs.existsSync(file)) continue;
    for (const line of fs.readFileSync(file, "utf8").split(/\r?\n/)) {
      const match = /^\s*([A-Za-z0-9_]+)\s*=\s*(.*)\s*$/.exec(line);
      if (!match || line.trim().startsWith("#")) continue;
      const value = match[2].trim().replace(/^["']|["']$/g, "");
      if (process.env[match[1]] === undefined) process.env[match[1]] = value;
    }
  }
}

loadEnv([".env", ".env.local"]);

const BASE = (process.env.BASE_URL ?? "http://127.0.0.1:3002").replace(/\/+$/, "");
const HEALTH_PATH = "/api/health";

async function main() {
  // --- runtime ---
  const major = Number(process.versions.node.split(".")[0]);
  if (major >= 20) pass("Node.js 20 or newer", `v${process.versions.node}`);
  else fail("Node.js 20 or newer", `running v${process.versions.node}`);

  // --- environment ---
  const demo = (process.env.DEMO_MODE ?? "true").trim().toLowerCase();
  if (demo === "false") pass("DEMO_MODE is off", "real confirmations only");
  else fail("DEMO_MODE is off", `DEMO_MODE=${process.env.DEMO_MODE ?? "(unset, defaults to true)"}`);

  if (process.env.NODE_ENV === "production") pass("NODE_ENV is production");
  else warn("NODE_ENV is production", `NODE_ENV=${process.env.NODE_ENV ?? "(unset)"}`);

  const secret = process.env.APP_SECRET ?? "";
  if (secret.length >= 32) pass("APP_SECRET is set", `${secret.length} characters`);
  else if (fs.existsSync(".data/app.key")) {
    warn(
      "APP_SECRET is set",
      "using the generated .data/app.key — back it up with the store, or set APP_SECRET for an explicit key",
    );
  } else fail("APP_SECRET is set", "no APP_SECRET and no .data/app.key");

  // --- data directory ---
  const dataDir = path.join(process.cwd(), ".data");
  try {
    fs.mkdirSync(dataDir, { recursive: true });
    const probe = path.join(dataDir, `.preflight-${process.pid}`);
    fs.writeFileSync(probe, "ok", { mode: 0o600 });
    fs.unlinkSync(probe);
    pass(".data is writable", dataDir);
  } catch (error) {
    fail(".data is writable", error instanceof Error ? error.message : String(error));
  }

  const storeFile = path.join(dataDir, "store.json");
  try {
    const store = JSON.parse(fs.readFileSync(storeFile, "utf8"));
    pass("store.json is readable", `${store.orders?.length ?? 0} orders · revision ${store.revision ?? "?"}`);
    const demoUsers = (store.users ?? []).filter((user) => /@jeepay\.local$/i.test(user.email) && user.active);
    if (demoUsers.length) {
      warn(
        "no seeded demo accounts remain",
        `${demoUsers.length} account(s) still use @jeepay.local — rotate or disable them with scripts/admin.mjs`,
      );
    } else pass("no seeded demo accounts remain");
  } catch {
    warn("store.json is readable", "not created yet — the first start will seed it (delete it afterwards)");
  }

  // --- transport ---
  if (BASE.startsWith("https://")) {
    pass("served over HTTPS", BASE);
  } else if (process.env.PREFLIGHT_ALLOW_HTTP === "1") {
    warn("served over HTTPS", `${BASE} — allowed by PREFLIGHT_ALLOW_HTTP=1, production cookies need TLS`);
  } else {
    fail(
      "served over HTTPS",
      `${BASE} — the session cookie is Secure in production, so sign-in silently fails over plain HTTP`,
    );
  }

  // --- running server ---
  let health = null;
  try {
    const res = await fetch(BASE + HEALTH_PATH, { signal: AbortSignal.timeout(8000) });
    health = await res.json();
    if (res.ok && health?.ok === true) {
      pass("/api/health answers", `revision ${health.revision} · ${health.counts?.orders ?? 0} orders`);
    } else fail("/api/health answers", `HTTP ${res.status}`);
  } catch (error) {
    fail("/api/health answers", error instanceof Error ? error.message : String(error));
  }

  if (health) {
    if (health.jobs) pass("background jobs are running", `last run ${health.jobs.lastRunAt ?? "pending"}`);
    else warn("background jobs are running", "scheduler not started yet — open the console once");
    const unmatched = health.counts?.unmatchedStatements ?? 0;
    if (unmatched > 0) warn("statement queue is clear", `${unmatched} unmatched statement line(s) waiting`);
    else pass("statement queue is clear");
    const queued = health.counts?.queuedDeliveries ?? 0;
    if (queued > 0) warn("no queued callbacks", `${queued} delivery attempt(s) waiting`);
    else pass("no queued callbacks");
  }

  // --- access control ---
  try {
    const res = await fetch(BASE + "/dashboard", { redirect: "manual", signal: AbortSignal.timeout(8000) });
    const location = res.headers.get("location") ?? "";
    if (res.status >= 300 && res.status < 400 && location.includes("/login")) {
      pass("console redirects anonymous visitors", `HTTP ${res.status} → ${location}`);
    } else fail("console redirects anonymous visitors", `HTTP ${res.status} ${location}`);
  } catch (error) {
    fail("console redirects anonymous visitors", error instanceof Error ? error.message : String(error));
  }

  // --- demo credentials must be dead ---
  const demoEmail = process.env.PREFLIGHT_DEMO_EMAIL ?? "ops@jeepay.local";
  const demoPassword = process.env.PREFLIGHT_DEMO_PASSWORD ?? "demo1234";
  try {
    const res = await fetch(BASE + "/api/auth", {
      method: "POST",
      headers: { "content-type": "application/json", "sec-fetch-site": "same-origin" },
      body: JSON.stringify({ email: demoEmail, password: demoPassword }),
      signal: AbortSignal.timeout(8000),
    });
    if (res.status === 200) {
      fail("demo login is refused", `${demoEmail} / ${demoPassword} still signs in — rotate it now`);
    } else if (res.status === 401 || res.status === 429) {
      pass("demo login is refused", `HTTP ${res.status}`);
    } else {
      warn("demo login is refused", `HTTP ${res.status}`);
    }
  } catch (error) {
    warn("demo login is refused", error instanceof Error ? error.message : String(error));
  }

  // --- summary ---
  const failed = results.filter((r) => r.level === "FAIL");
  const warned = results.filter((r) => r.level === "WARN");
  console.log(
    `\n${results.length - failed.length - warned.length} passed · ${warned.length} warning(s) · ${failed.length} failed`,
  );
  if (failed.length) {
    console.log("\nFix before taking real money:");
    for (const item of failed) console.log(` - ${item.name}${item.detail ? `: ${item.detail}` : ""}`);
    process.exitCode = 1;
  }
}

await main();
