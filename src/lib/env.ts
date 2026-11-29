/**
 * Demo mode keeps the sample-checkout helpers (revealed test data, autofill, payer
 * self-verification and simulated failure) available. Set DEMO_MODE=false for
 * anything real: the payer can only record the details from their own transfer
 * receipt, and operations confirm the money against the wallet statement.
 */
export function isDemo(): boolean {
  return (process.env.DEMO_MODE ?? "true").trim().toLowerCase() !== "false";
}

export const RETENTION_DAYS = Math.max(1, Number(process.env.PAYER_RETENTION_DAYS ?? "180") || 180);
export const SECRET_GRACE_HOURS = Math.max(0, Number(process.env.SECRET_GRACE_HOURS ?? "24") || 24);
