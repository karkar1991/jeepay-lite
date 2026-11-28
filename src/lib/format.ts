const TZ = "Asia/Yangon";

export function mmk(value: number): string {
  return (
    new Intl.NumberFormat("en-US", {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    }).format(value) + " MMK"
  );
}

export function num(value: number): string {
  return new Intl.NumberFormat("en-US", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(value);
}

export function int(value: number): string {
  return new Intl.NumberFormat("en-US").format(value);
}

export function dateTime(iso: string): string {
  return new Intl.DateTimeFormat("en-GB", {
    timeZone: TZ,
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).format(new Date(iso));
}

export function shortDateTime(iso: string): string {
  return new Intl.DateTimeFormat("en-GB", {
    timeZone: TZ,
    day: "2-digit",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).format(new Date(iso));
}

/** YYYY-MM-DD in Yangon time. */
export function dayKey(d: Date | string): string {
  const date = typeof d === "string" ? new Date(d) : d;
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: TZ,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(date);
}

export function monthKey(d: Date | string): string {
  return dayKey(d).slice(0, 7);
}

export function normalizePhone(input: string): string {
  let digits = (input || "").replace(/[^\d]/g, "");
  if (digits.startsWith("959")) digits = "0" + digits.slice(3);
  return digits;
}

export function isValidMmPhone(input: string): boolean {
  const digits = normalizePhone(input);
  return /^09\d{7,9}$/.test(digits);
}

export function maskPhone(phone: string): string {
  if (phone.length < 6) return phone;
  return phone.slice(0, 4) + "xxxx" + phone.slice(-2);
}

export function maskTxn(txn: string): string {
  if (txn.length <= 5) return txn;
  return "•".repeat(txn.length - 5) + txn.slice(-5);
}
