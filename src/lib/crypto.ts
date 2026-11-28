import {
  createCipheriv,
  createDecipheriv,
  createHash,
  randomBytes,
  scryptSync,
  timingSafeEqual,
} from "node:crypto";
import fs from "node:fs";
import path from "node:path";

const KEY_FILE = path.join(process.cwd(), ".data", "app.key");
let appKey: Buffer | null = null;

/**
 * Key for sealing values the server has to use again (webhook signing secrets).
 * Uses APP_SECRET when it is set, otherwise a generated `.data/app.key` (0600).
 */
function key(): Buffer {
  if (appKey) return appKey;

  const fromEnv = process.env.APP_SECRET;
  if (fromEnv && fromEnv.length >= 32) {
    appKey = createHash("sha256").update(fromEnv).digest();
    return appKey;
  }

  try {
    const raw = Buffer.from(fs.readFileSync(KEY_FILE, "utf8").trim(), "base64");
    if (raw.length === 32) {
      appKey = raw;
      return appKey;
    }
  } catch {
    // No key file yet — generate one below.
  }

  const fresh = randomBytes(32);
  fs.mkdirSync(path.dirname(KEY_FILE), { recursive: true });
  fs.writeFileSync(KEY_FILE, fresh.toString("base64"), { mode: 0o600 });
  appKey = fresh;
  return appKey;
}

export function sha256Hex(value: string): string {
  return createHash("sha256").update(value).digest("hex");
}

/** Stored form of a merchant API key: a SHA-256 hash, never the key itself. */
export function hashApiKey(key: string): string {
  return sha256Hex(key);
}

export function safeEqual(left: string, right: string): boolean {
  const a = Buffer.from(left);
  const b = Buffer.from(right);
  return a.length === b.length && timingSafeEqual(a, b);
}

/** AES-256-GCM seal. Format: `enc:v1:<iv>:<tag>:<ciphertext>` (base64url). */
export function seal(plain: string): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key(), iv);
  const ciphertext = Buffer.concat([cipher.update(plain, "utf8"), cipher.final()]);
  return [
    "enc",
    "v1",
    iv.toString("base64url"),
    cipher.getAuthTag().toString("base64url"),
    ciphertext.toString("base64url"),
  ].join(":");
}

/** Opens a sealed value. Values without the `enc:v1:` prefix are legacy plaintext. */
export function open(sealed: string): string {
  if (!sealed.startsWith("enc:v1:")) return sealed;
  const parts = sealed.split(":");
  if (parts.length !== 5) throw new Error("Malformed sealed value");
  const [, , ivPart, tagPart, dataPart] = parts;
  const decipher = createDecipheriv("aes-256-gcm", key(), Buffer.from(ivPart, "base64url"));
  decipher.setAuthTag(Buffer.from(tagPart, "base64url"));
  const plain = Buffer.concat([
    decipher.update(Buffer.from(dataPart, "base64url")),
    decipher.final(),
  ]);
  return plain.toString("utf8");
}

export function newPasswordHash(
  password: string,
  salt = randomBytes(16).toString("hex"),
): { passwordHash: string; passwordSalt: string } {
  return { passwordHash: scryptSync(password, salt, 64).toString("hex"), passwordSalt: salt };
}

export function verifyPassword(password: string, passwordHash: string, passwordSalt: string): boolean {
  if (!passwordHash || !passwordSalt) return false;
  return safeEqual(scryptSync(password, passwordSalt, 64).toString("hex"), passwordHash);
}

export function randomToken(bytes = 32): string {
  return randomBytes(bytes).toString("base64url");
}

/** Printable hint for a secret: first 10 and last 4 characters only. */
export function secretHint(value: string): string {
  if (value.length <= 16) return "…";
  return `${value.slice(0, 10)}…${value.slice(-4)}`;
}
