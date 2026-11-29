/**
 * Offline account maintenance for the JSON store.
 *
 * Stop the service first — the running server keeps the store in memory and
 * would overwrite your change on its next save.
 *
 *   node scripts/admin.mjs list
 *   node scripts/admin.mjs password <email> <new-password>
 *   node scripts/admin.mjs create <email> <name> <ops|merchant> <password> [merchantId]
 *   node scripts/admin.mjs disable <email>
 *   node scripts/admin.mjs enable <email>
 *
 * Production switch: set DEMO_MODE=false, then rotate or disable the seeded
 * @jeepay.local accounts with `password` / `disable` and confirm with
 * `npm run preflight`. Passwords are hashed exactly like the app (scrypt, 64
 * bytes, per-user salt).
 */
import fs from "node:fs";
import path from "node:path";
import { randomBytes, scryptSync } from "node:crypto";

const FILE = path.join(process.cwd(), ".data", "store.json");
const MIN_PASSWORD = 12;

function usage() {
  console.log(`Jeepay Lite account admin

  node scripts/admin.mjs list
  node scripts/admin.mjs password <email> <new-password>
  node scripts/admin.mjs create <email> <name> <ops|merchant> <password> [merchantId]
  node scripts/admin.mjs disable <email>
  node scripts/admin.mjs enable <email>

Stop the app before running this: it writes .data/store.json directly.`);
}

function loadStore() {
  if (!fs.existsSync(FILE)) {
    console.error(`No store at ${FILE}. Start the app once so it seeds (and delete it before going live).`);
    process.exit(2);
  }
  return JSON.parse(fs.readFileSync(FILE, "utf8"));
}

function saveStore(store) {
  store.revision = (store.revision ?? 0) + 1;
  const tmp = `${FILE}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(store, null, 2), { mode: 0o600 });
  fs.renameSync(tmp, FILE);
}

function hashPassword(password) {
  const salt = randomBytes(16).toString("hex");
  return { passwordHash: scryptSync(password, salt, 64).toString("hex"), passwordSalt: salt };
}

function findUser(store, email) {
  const wanted = String(email ?? "").trim().toLowerCase();
  return store.users.find((user) => user.email.toLowerCase() === wanted);
}

function assertPassword(password) {
  if (!password || password.length < MIN_PASSWORD) {
    console.error(`Password must be at least ${MIN_PASSWORD} characters.`);
    process.exit(2);
  }
}

const [command, ...args] = process.argv.slice(2);
const store = loadStore();

switch (command) {
  case "list": {
    const rows = store.users.map((user) => ({
      email: user.email,
      name: user.name,
      role: user.role,
      merchant: user.merchantId ?? "—",
      active: user.active ? "yes" : "no",
      lastLogin: user.lastLoginAt ?? "—",
    }));
    console.table(rows);
    break;
  }

  case "password": {
    const [, newPassword] = args;
    const user = findUser(store, args[0]);
    if (!user) {
      console.error(`No account for ${args[0] ?? "(missing email)"}.`);
      process.exit(2);
    }
    assertPassword(newPassword);
    Object.assign(user, hashPassword(newPassword));
    saveStore(store);
    console.log(`Password updated for ${user.email}. Restart the app so it reloads the store.`);
    break;
  }

  case "create": {
    const [email, name, role, password, merchantId] = args;
    if (!email || !name || !role || !password) {
      usage();
      process.exit(2);
    }
    if (role !== "ops" && role !== "merchant") {
      console.error("Role must be ops or merchant.");
      process.exit(2);
    }
    if (findUser(store, email)) {
      console.error(`${email} already exists — use password to rotate it.`);
      process.exit(2);
    }
    if (role === "merchant" && !store.merchants.some((merchant) => merchant.id === merchantId)) {
      console.error("A merchant account needs an existing merchant id (see list-merchants below).");
      console.table(store.merchants.map((merchant) => ({ id: merchant.id, name: merchant.name, status: merchant.status })));
      process.exit(2);
    }
    assertPassword(password);
    store.users.push({
      id: `u_${randomBytes(4).toString("hex")}`,
      email: String(email).trim().toLowerCase(),
      name: String(name).trim(),
      role,
      merchantId: role === "merchant" ? merchantId : undefined,
      active: true,
      createdAt: new Date().toISOString(),
      ...hashPassword(password),
    });
    saveStore(store);
    console.log(`Created ${role} account ${email}. Restart the app so it reloads the store.`);
    break;
  }

  case "disable":
  case "enable": {
    const user = findUser(store, args[0]);
    if (!user) {
      console.error(`No account for ${args[0] ?? "(missing email)"}.`);
      process.exit(2);
    }
    user.active = command === "enable";
    saveStore(store);
    console.log(`${user.email} is now ${user.active ? "active" : "disabled"}. Restart the app.`);
    break;
  }

  default:
    usage();
    process.exit(command ? 2 : 0);
}
