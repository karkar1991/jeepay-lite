/**
 * Demo mode keeps the sample-checkout helpers (revealed test data, autofill and
 * simulated failure) available. Set DEMO_MODE=false for anything real: the payer
 * then has to read the reference off their own transfer receipt.
 */
export function isDemo(): boolean {
  return (process.env.DEMO_MODE ?? "true").trim().toLowerCase() !== "false";
}

export const RETENTION_DAYS = Math.max(1, Number(process.env.PAYER_RETENTION_DAYS ?? "180") || 180);
export const SECRET_GRACE_HOURS = Math.max(0, Number(process.env.SECRET_GRACE_HOURS ?? "24") || 24);
