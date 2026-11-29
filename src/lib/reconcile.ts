import { confirmStatementPayment } from "./actions";
import { dayKey, normalizePhone } from "./format";
import { newStatementId, newStatementImportId } from "./keys";
import { getStore, save } from "./store";
import { PROVIDERS, type Order, type Provider, type StatementImport, type StatementRow } from "./types";

const MAX_STATEMENTS = 5000;
const MAX_IMPORTS = 200;
/** An order must exist no earlier than a week before the transfer, and not after it. */
const MAX_ORDER_AGE_MS = 7 * 86400000;
const CLOCK_SKEW_MS = 30 * 60000;
/**
 * Only an exact transaction ID or a sender-number match auto-confirms a payment.
 * Amount-only lines and 5-digit suffixes are suggestions for a human.
 */
const AUTO_MATCH_SCORE = 60;

export type CsvProblem = { line: number; message: string };

export type ParsedStatementRow = {
  line: number;
  provider: Provider | null;
  amount: number;
  senderPhone: string;
  txnId: string;
  transferredAt: string;
};

export type ParsedStatement = {
  rows: ParsedStatementRow[];
  problems: CsvProblem[];
};

const HEADER_ALIASES: Record<string, string[]> = {
  date: ["date", "datetime", "transferredat", "time", "paidat", "transactiondate", "completedat"],
  amount: ["amount", "credit", "paid", "total", "mmk", "value"],
  phone: ["phone", "senderphone", "sender", "from", "payerphone", "payer", "walletphone"],
  txn: ["txn", "txnid", "transactionid", "transaction", "ref", "reference", "trxref", "txnref", "receipt"],
  provider: ["provider", "channel", "method", "network", "wallet"],
};

const PROVIDER_ALIASES: Record<string, Provider> = {
  kbzpay: "KBZPay",
  kbz: "KBZPay",
  kbzpaywallet: "KBZPay",
  wave: "Wave",
  wavemoney: "Wave",
  wavemoneytransfer: "Wave",
  aya: "AYA",
  ayapay: "AYA",
};

function normalizeHeader(cell: string): string {
  return cell.toLowerCase().replace(/[^a-z0-9]/g, "");
}

/** Minimal RFC-4180 CSV reader: quoted cells, escaped quotes, LF or CRLF. */
export function splitCsv(text: string): string[][] {
  const clean = text.replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n");
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let quoted = false;

  for (let i = 0; i < clean.length; i++) {
    const ch = clean[i];
    if (quoted) {
      if (ch === '"') {
        if (clean[i + 1] === '"') {
          cell += '"';
          i++;
        } else {
          quoted = false;
        }
      } else {
        cell += ch;
      }
      continue;
    }
    if (ch === '"') {
      quoted = true;
      continue;
    }
    if (ch === ",") {
      row.push(cell);
      cell = "";
      continue;
    }
    if (ch === "\n") {
      row.push(cell);
      rows.push(row);
      row = [];
      cell = "";
      continue;
    }
    cell += ch;
  }
  if (cell.length || row.length) {
    row.push(cell);
    rows.push(row);
  }
  return rows.filter((cells) => cells.some((value) => value.trim() !== ""));
}

/** Accepts ISO, `YYYY-MM-DD HH:mm` and `DD/MM/YYYY HH:mm` statement dates. */
function parseStatementDate(raw: string): string | null {
  const value = raw.trim();
  if (!value) return null;

  const dayFirst = value.match(
    /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})(?:[ T](\d{1,2}):(\d{2})(?::(\d{2}))?)?$/,
  );
  if (dayFirst) {
    const [, day, month, year, hour = "0", minute = "0", second = "0"] = dayFirst;
    const iso = `${year}-${month.padStart(2, "0")}-${day.padStart(2, "0")}T${hour.padStart(2, "0")}:${minute}:${second.padStart(2, "0")}+06:30`;
    const at = Date.parse(iso);
    if (!Number.isNaN(at)) return new Date(at).toISOString();
  }

  const at = Date.parse(value.replace(" ", "T"));
  return Number.isNaN(at) ? null : new Date(at).toISOString();
}

function parseAmount(raw: string): number | null {
  const digits = raw.replace(/[^\d.-]/g, "");
  if (!digits) return null;
  const amount = Number(digits);
  if (!Number.isFinite(amount) || amount <= 0) return null;
  return Math.round(amount);
}

/**
 * Reads a wallet/bank statement CSV. Required columns are amount, transaction
 * id and date; sender phone and wallet are optional but improve matching.
 */
export function parseStatementCsv(csv: string): ParsedStatement {
  const table = splitCsv(csv);
  const problems: CsvProblem[] = [];
  const rows: ParsedStatementRow[] = [];
  if (table.length === 0) {
    return { rows, problems: [{ line: 0, message: "The file is empty" }] };
  }

  const header = table[0].map(normalizeHeader);
  const index: Record<string, number> = {};
  for (const [field, aliases] of Object.entries(HEADER_ALIASES)) {
    const found = header.findIndex((cell) => aliases.includes(cell));
    if (found >= 0) index[field] = found;
  }

  if (index.amount === undefined || index.txn === undefined || index.date === undefined) {
    const missing = [
      index.amount === undefined ? "amount" : null,
      index.txn === undefined ? "transaction id" : null,
      index.date === undefined ? "date" : null,
    ].filter(Boolean);
    return {
      rows,
      problems: [
        {
          line: 1,
          message: `Missing required column(s): ${missing.join(", ")}. Expected a header row such as: date,provider,sender_phone,txn_id,amount`,
        },
      ],
    };
  }

  const seen = new Set<string>();
  for (let i = 1; i < table.length; i++) {
    const cells = table[i];
    const line = i + 1;
    const cell = (field: string) => (index[field] === undefined ? "" : (cells[index[field]] ?? "").trim());

    const amount = parseAmount(cell("amount"));
    if (amount === null) {
      problems.push({ line, message: "Amount is missing or not a positive number" });
      continue;
    }

    const txnId = cell("txn").replace(/\s+/g, "");
    if (!txnId) {
      problems.push({ line, message: "Transaction id is missing" });
      continue;
    }
    if (seen.has(txnId.toLowerCase())) {
      problems.push({ line, message: `Transaction ${txnId} appears twice in this file` });
      continue;
    }

    const transferredAt = parseStatementDate(cell("date"));
    if (!transferredAt) {
      problems.push({ line, message: `Unreadable date "${cell("date")}"` });
      continue;
    }

    const phoneRaw = cell("phone");
    const senderPhone = phoneRaw ? normalizePhone(phoneRaw) : "";
    if (senderPhone && !/^09\d{7,9}$/.test(senderPhone)) {
      problems.push({ line, message: `Sender number "${phoneRaw}" is not a Myanmar wallet number` });
      continue;
    }

    const providerRaw = cell("provider");
    let provider: Provider | null = null;
    if (providerRaw) {
      const key = normalizeHeader(providerRaw);
      provider = PROVIDER_ALIASES[key] ?? null;
      const direct = PROVIDERS.find((p) => normalizeHeader(p) === key);
      if (direct) provider = direct;
      if (!provider) {
        problems.push({ line, message: `Unknown wallet "${providerRaw}" (use KBZPay, Wave or AYA)` });
        continue;
      }
    }

    seen.add(txnId.toLowerCase());
    rows.push({ line, provider, amount, senderPhone, txnId, transferredAt });
  }

  return { rows, problems };
}

export type StatementCandidate = { order: Order; score: number; reason: string };

function candidatesFor(row: {
  amount: number;
  provider: Provider | null;
  senderPhone: string;
  txnId: string;
  transferredAt: string;
}): StatementCandidate[] {
  const transferredAt = Date.parse(row.transferredAt);
  const candidates: StatementCandidate[] = [];

  for (const order of getStore().orders) {
    if (order.status !== "pending" && order.status !== "awaiting_verification" && order.status !== "expired") {
      continue;
    }
    if (order.amount !== row.amount) continue;
    if (row.provider && order.provider !== row.provider) continue;

    const createdAt = Date.parse(order.createdAt);
    if (Number.isFinite(transferredAt)) {
      if (createdAt > transferredAt + CLOCK_SKEW_MS) continue;
      if (createdAt < transferredAt - MAX_ORDER_AGE_MS) continue;
    }

    const txn = order.payment.txnId ?? "";
    const phone = order.payment.senderPhone ? normalizePhone(order.payment.senderPhone) : "";
    let score = 0;
    let reason = "same amount — confirm by hand";
    if (txn && row.txnId && txn === row.txnId) {
      score = 100;
      reason = "transaction ID matches";
    } else if (txn && row.txnId && txn.slice(-5) === row.txnId.slice(-5)) {
      // A shared suffix is not proof: with the provider bonus this stays below
      // the auto-match threshold, so a human confirms it.
      score = 50;
      reason = "last 5 transaction digits match — confirm by hand";
    } else if (phone && row.senderPhone && phone === row.senderPhone) {
      score = 65;
      reason = "sender number matches";
    } else if (!txn) {
      score = 30;
    } else {
      // The payer recorded different details: only operations should decide.
      continue;
    }
    if (row.provider && order.provider === row.provider) score += 5;
    candidates.push({ order, score, reason });
  }

  return candidates.sort((a, b) => b.score - a.score);
}

function autoMatch(row: StatementRow): { order?: Order; reason?: string } {
  const candidates = candidatesFor(row).filter((c) => c.order.status !== "expired");
  if (candidates.length === 0) {
    return { reason: "No open order matches this transfer's amount, wallet and time window" };
  }
  const top = candidates.filter((c) => c.score === candidates[0].score);
  if (top[0].score < AUTO_MATCH_SCORE) {
    return { reason: "Only the amount matches — confirm by hand" };
  }
  if (top.length > 1) {
    return { reason: `${top.length} orders match equally — confirm by hand` };
  }
  return { order: top[0].order };
}

export type StatementMatch = {
  ref: string;
  amount: number;
  provider: Provider;
  merchantId: string;
};

export type ImportResult = {
  ok: boolean;
  message: string;
  importId?: string;
  accepted: number;
  duplicates: number;
  matched: number;
  unmatched: number;
  problems: CsvProblem[];
  matchedOrders: StatementMatch[];
};

/**
 * Imports statement lines and auto-matches them. Rows are deduplicated by
 * transaction id, so importing the same file twice is safe.
 */
export function importStatement(input: { csv: string; filename?: string; by: string }): ImportResult {
  const parsed = parseStatementCsv(input.csv);
  const result: ImportResult = {
    ok: false,
    message: "",
    accepted: 0,
    duplicates: 0,
    matched: 0,
    unmatched: 0,
    problems: parsed.problems,
    matchedOrders: [],
  };

  if (parsed.rows.length === 0) {
    result.message = parsed.problems[0]?.message ?? "No statement rows found in the file";
    return result;
  }

  const store = getStore();
  const importId = newStatementImportId();
  const importedAt = new Date().toISOString();
  const filename = (input.filename ?? "pasted-statement.csv").slice(0, 120) || "pasted-statement.csv";
  const known = new Map(store.statements.map((row) => [row.txnId.toLowerCase(), row]));

  for (const parsedRow of parsed.rows) {
    const key = parsedRow.txnId.toLowerCase();
    const existing = known.get(key);
    if (existing) {
      if (existing.amount !== parsedRow.amount) {
        result.problems.push({
          line: parsedRow.line,
          message: `Transaction ${parsedRow.txnId} was already imported with a different amount`,
        });
      } else {
        result.duplicates += 1;
      }
      continue;
    }

    const row: StatementRow = {
      id: newStatementId(),
      importId,
      provider: parsedRow.provider,
      amount: parsedRow.amount,
      senderPhone: parsedRow.senderPhone,
      txnId: parsedRow.txnId,
      transferredAt: parsedRow.transferredAt,
      importedAt,
      status: "unmatched",
    };

    const match = autoMatch(row);
    if (match.order) {
      const paid = confirmStatementPayment(match.order, {
        amount: row.amount,
        senderPhone: row.senderPhone,
        txnId: row.txnId,
        transferredAt: row.transferredAt,
        source: "auto",
        by: input.by,
      });
      if (paid.ok && paid.order) {
        row.status = "matched";
        row.matchedOrderRef = paid.order.ref;
        row.matchKind = "auto";
        row.matchedAt = importedAt;
        result.matched += 1;
        result.matchedOrders.push({
          ref: paid.order.ref,
          amount: paid.order.amount,
          provider: paid.order.provider,
          merchantId: paid.order.merchantId,
        });
      } else {
        result.unmatched += 1;
        result.problems.push({ line: parsedRow.line, message: paid.message });
      }
    } else {
      result.unmatched += 1;
    }

    store.statements.unshift(row);
    known.set(key, row);
    result.accepted += 1;
  }

  if (store.statements.length > MAX_STATEMENTS) store.statements.length = MAX_STATEMENTS;

  const record: StatementImport = {
    id: importId,
    filename,
    rows: result.accepted + result.duplicates,
    matched: result.matched,
    unmatched: result.unmatched,
    duplicates: result.duplicates,
    importedAt,
    by: input.by,
  };
  store.statementImports.unshift(record);
  if (store.statementImports.length > MAX_IMPORTS) store.statementImports.length = MAX_IMPORTS;
  save();

  result.importId = importId;
  result.ok = result.accepted > 0 || result.duplicates > 0;
  result.message =
    result.accepted === 0 && result.duplicates > 0
      ? `All ${result.duplicates} rows were already imported`
      : `Imported ${result.accepted} row${result.accepted === 1 ? "" : "s"} · ${result.matched} matched · ${result.unmatched} need review`;
  if (result.accepted === 0 && result.duplicates === 0) {
    result.message = result.problems[0]?.message ?? "No rows could be imported";
  }
  return result;
}

export function statementStats() {
  const store = getStore();
  const matched = store.statements.filter((row) => row.status === "matched");
  const unmatched = store.statements.filter((row) => row.status === "unmatched");
  const today = dayKey(new Date());
  const matchedToday = matched.filter((row) => row.matchedAt && dayKey(row.matchedAt) === today);
  const awaiting = store.orders.filter(
    (order) =>
      order.status === "awaiting_verification" &&
      !store.statements.some((row) => row.matchedOrderRef === order.ref),
  );

  return {
    rows: store.statements.length,
    matched: matched.length,
    unmatched: unmatched.length,
    ignored: store.statements.filter((row) => row.status === "ignored").length,
    matchedAmount: matched.reduce((sum, row) => sum + row.amount, 0),
    unmatchedAmount: unmatched.reduce((sum, row) => sum + row.amount, 0),
    matchedToday: matchedToday.length,
    imports: store.statementImports.length,
    lastImport: store.statementImports[0] ?? null,
    awaitingStatement: awaiting.length,
    awaitingStatementAmount: awaiting.reduce((sum, order) => sum + order.amount, 0),
  };
}

export type ExceptionCandidate = {
  ref: string;
  merchantId: string;
  provider: Provider;
  status: string;
  createdAt: string;
  reason: string;
};

export type ExceptionRow = { row: StatementRow; candidates: ExceptionCandidate[] };

export function statementExceptions(limit = 25) {
  const store = getStore();
  const unmatched = store.statements.filter((row) => row.status === "unmatched");
  const awaiting = store.orders.filter(
    (order) =>
      order.status === "awaiting_verification" &&
      !store.statements.some((row) => row.matchedOrderRef === order.ref),
  );

  const rows: ExceptionRow[] = unmatched.slice(0, limit).map((row) => ({
    row,
    candidates: candidatesFor(row)
      .filter((candidate) => candidate.order.status !== "expired")
      .slice(0, 3)
      .map((candidate) => ({
        ref: candidate.order.ref,
        merchantId: candidate.order.merchantId,
        provider: candidate.order.provider,
        status: candidate.order.status,
        createdAt: candidate.order.createdAt,
        reason: candidate.reason,
      })),
  }));

  return {
    rows,
    awaiting: awaiting.slice(0, limit),
    unmatchedTotal: unmatched.length,
    awaitingTotal: awaiting.length,
  };
}

export type ResolveResult = { ok: boolean; message: string; order?: Order };

/** Ops decision: attach an unmatched statement line to an order. */
export function matchStatementRow(
  rowId: string,
  orderRef: string,
  options: { by: string; note?: string },
): ResolveResult {
  const store = getStore();
  const row = store.statements.find((entry) => entry.id === rowId);
  if (!row) return { ok: false, message: "Statement row not found" };
  if (row.status !== "unmatched") return { ok: false, message: `This row is already ${row.status}` };

  const order = store.orders.find((entry) => entry.ref === orderRef);
  if (!order) return { ok: false, message: "Order not found" };
  if (row.provider && order.provider !== row.provider) {
    return { ok: false, message: `This is a ${row.provider} transfer but the order is ${order.provider}` };
  }
  if (row.amount !== order.amount) {
    return { ok: false, message: "The statement amount does not equal the order amount" };
  }

  const paid = confirmStatementPayment(order, {
    amount: row.amount,
    senderPhone: row.senderPhone,
    txnId: row.txnId,
    transferredAt: row.transferredAt,
    source: "manual",
    by: options.by,
    note: options.note?.trim() || `Statement ${row.txnId} matched by operations`,
  });
  if (!paid.ok) return { ok: false, message: paid.message };

  row.status = "matched";
  row.provider = row.provider ?? order.provider;
  row.matchedOrderRef = order.ref;
  row.matchKind = "manual";
  row.matchedAt = new Date().toISOString();
  row.resolution = options.note?.trim() || undefined;
  row.resolvedBy = options.by;
  save();
  return { ok: true, message: `Matched ${row.txnId} to ${order.ref}`, order };
}

/** Ops decision: close an unmatched line that does not belong to any order. */
export function ignoreStatementRow(
  rowId: string,
  options: { by: string; note?: string },
): { ok: boolean; message: string } {
  const store = getStore();
  const row = store.statements.find((entry) => entry.id === rowId);
  if (!row) return { ok: false, message: "Statement row not found" };
  if (row.status !== "unmatched") return { ok: false, message: `This row is already ${row.status}` };

  row.status = "ignored";
  row.resolution = options.note?.trim() || "Closed by operations — not a platform payment";
  row.resolvedBy = options.by;
  save();
  return { ok: true, message: `Row ${row.txnId} closed` };
}
