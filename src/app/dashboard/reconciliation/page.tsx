import Link from "next/link";
import { redirect } from "next/navigation";
import { getSessionUser } from "@/lib/auth";
import { dateTime, maskPhone, maskTxn, mmk, shortDateTime } from "@/lib/format";
import { statementExceptions, statementStats } from "@/lib/reconcile";
import { getMerchant, getStore } from "@/lib/store";
import { ExceptionActions } from "./exception-actions";
import { StatementImportForm } from "./statement-import";

export const dynamic = "force-dynamic";

export default async function ReconciliationPage() {
  const user = await getSessionUser();
  if (!user) redirect("/login");
  if (user.role !== "ops") redirect("/dashboard");

  const store = getStore();
  const stats = statementStats();
  const exceptions = statementExceptions();

  return (
    <>
      <div className="page-head">
        <div>
          <h1>Statement matching</h1>
          <p>
            Import the wallet statement, match each transfer to an open order, and clear every exception before
            settlement.
          </p>
        </div>
        <div className="actions">
          <Link className="btn" href="/dashboard/reports">
            Daily reconciliation
          </Link>
        </div>
      </div>

      <div className="notice info">
        <strong>Statement is the source of truth.</strong>
        <span>
          Nothing is fetched from a wallet. You export the statement from the wallet or bank, import it here, and the
          matcher confirms payments whose transaction ID or sender number matches an open order. Everything else lands
          in the exception queue for a human decision.
        </span>
      </div>

      <div className="grid kpi">
        <div className="kpi">
          <div className="label">Matched today</div>
          <div className="value">{stats.matchedToday}</div>
          <div className="note">{stats.matched} transfers matched in total</div>
        </div>
        <div className="kpi">
          <div className="label">Unmatched transfers</div>
          <div className="value">{stats.unmatched}</div>
          <div className="note">{mmk(stats.unmatchedAmount)} waiting for a decision</div>
        </div>
        <div className="kpi">
          <div className="label">Waiting for a statement</div>
          <div className="value">{stats.awaitingStatement}</div>
          <div className="note">Payer-reported transfers with no line imported</div>
        </div>
        <div className="kpi">
          <div className="label">Statement value matched</div>
          <div className="value">
            {new Intl.NumberFormat("en-US").format(stats.matchedAmount)} <small>MMK</small>
          </div>
          <div className="note">{stats.rows} imported lines on file</div>
        </div>
        <div className="kpi">
          <div className="label">Last import</div>
          <div className="value" style={{ fontSize: 15 }}>
            {stats.lastImport ? stats.lastImport.filename : "—"}
          </div>
          <div className="note">
            {stats.lastImport
              ? `${stats.lastImport.rows} rows · ${dateTime(stats.lastImport.importedAt)}`
              : "No statement imported yet"}
          </div>
        </div>
      </div>

      <div className="grid two">
        <div className="card">
          <div className="card-head">
            <h2>Import a statement</h2>
            <span className="sub">CSV only · duplicates are skipped by transaction ID</span>
          </div>
          <div className="card-body">
            <StatementImportForm />
          </div>
        </div>

        <div className="card">
          <div className="card-head">
            <h2>How a line is matched</h2>
          </div>
          <div className="card-body" style={{ display: "grid", gap: 10 }}>
            <dl className="kv" style={{ gridTemplateColumns: "112px 1fr" }}>
              <dt>Auto-confirm</dt>
              <dd>Exact transaction ID or the sender number, plus the exact amount and wallet</dd>
              <dt>Suggest only</dt>
              <dd>Same amount and an open order in the last 7 days, or only the last 5 transaction digits — a human decides</dd>
              <dt>Ambiguous</dt>
              <dd>Two open orders match equally — the line stays open for operations</dd>
              <dt>Expired order</dt>
              <dd>A late payment can still be matched by hand; it is never auto-confirmed</dd>
            </dl>
            <pre className="snippet">{`date,provider,sender_phone,txn_id,amount
2026-11-29 14:32,KBZPay,09771234567,512345678901,58500
2026-11-29 14:41,Wave,09970004411,529384756102,387500`}</pre>
            <p className="small muted" style={{ margin: 0 }}>
              Dates accept ISO, <span className="code-inline">YYYY-MM-DD HH:mm</span> or{" "}
              <span className="code-inline">DD/MM/YYYY HH:mm</span>. The wallet column is optional when a transaction
              ID is present.
            </p>
          </div>
        </div>
      </div>

      <div className="card">
        <div className="card-head">
          <h2>Exception queue</h2>
          <span className="sub">
            {stats.unmatched} unmatched transfer{stats.unmatched === 1 ? "" : "s"}
          </span>
        </div>
        <div className="card-body tight">
          {exceptions.rows.length === 0 ? (
            <div className="empty-state">No unmatched transfers — every imported line is matched or closed.</div>
          ) : (
            <table>
              <thead>
                <tr>
                  <th>Transferred</th>
                  <th>Wallet</th>
                  <th className="num">Amount</th>
                  <th>Sender</th>
                  <th>Transaction</th>
                  <th>Possible order</th>
                  <th>Resolve</th>
                </tr>
              </thead>
              <tbody>
                {exceptions.rows.map(({ row, candidates }) => (
                  <tr key={row.id}>
                    <td className="small muted">{shortDateTime(row.transferredAt)}</td>
                    <td>
                      <span className="badge provider">{row.provider ?? "Any wallet"}</span>
                    </td>
                    <td className="num">{mmk(row.amount)}</td>
                    <td className="mono small">{row.senderPhone ? maskPhone(row.senderPhone) : "—"}</td>
                    <td className="mono small">{maskTxn(row.txnId)}</td>
                    <td className="small">
                      {candidates.length === 0 ? (
                        <span className="muted">No candidate</span>
                      ) : (
                        <div style={{ display: "grid", gap: 2 }}>
                          {candidates.map((candidate) => (
                            <span key={candidate.ref}>
                              <Link href={`/dashboard/orders/${candidate.ref}`} className="mono">
                                {candidate.ref}
                              </Link>{" "}
                              <span className="muted">
                                · {getMerchant(candidate.merchantId)?.name ?? "Unknown merchant"} · {candidate.reason}
                              </span>
                            </span>
                          ))}
                        </div>
                      )}
                    </td>
                    <td>
                      <ExceptionActions
                        rowId={row.id}
                        candidates={candidates.map((candidate) => ({
                          ref: candidate.ref,
                          label: `${candidate.ref} · ${getMerchant(candidate.merchantId)?.name ?? "Merchant"} · ${candidate.reason}`,
                        }))}
                      />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
        <div className="card-body" style={{ borderTop: "1px solid var(--line)" }}>
          <p className="small muted" style={{ margin: 0 }}>
            Ignoring a row closes it with your note — it stays in the file history and never touches the ledger.
          </p>
        </div>
      </div>

      <div className="card">
        <div className="card-head">
          <h2>Payer transfers waiting for a statement line</h2>
          <span className="sub">Import the statement first; matches confirm these automatically</span>
        </div>
        <div className="card-body tight">
          {exceptions.awaiting.length === 0 ? (
            <div className="empty-state">Nothing waiting — every payer-reported transfer has a matching line.</div>
          ) : (
            <table>
              <thead>
                <tr>
                  <th>Order</th>
                  <th>Merchant</th>
                  <th>Wallet</th>
                  <th className="num">Amount</th>
                  <th>Reported transfer</th>
                  <th>Created</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {exceptions.awaiting.map((order) => (
                  <tr key={order.ref}>
                    <td className="mono">
                      <Link href={`/dashboard/orders/${order.ref}`}>{order.ref}</Link>
                    </td>
                    <td>{getMerchant(order.merchantId)?.name ?? "—"}</td>
                    <td>
                      <span className="badge provider">{order.provider}</span>
                    </td>
                    <td className="num">{mmk(order.amount)}</td>
                    <td className="mono small">
                      {order.payment.senderPhone ?? "—"} · …{(order.payment.txnId ?? "").slice(-5)}
                    </td>
                    <td className="small muted">{shortDateTime(order.createdAt)}</td>
                    <td>
                      <Link className="btn small" href={`/dashboard/orders/${order.ref}`}>
                        Review
                      </Link>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      </div>

      <div className="card">
        <div className="card-head">
          <h2>Import history</h2>
          <span className="sub">Counts are recorded at import time</span>
        </div>
        <div className="card-body tight">
          {store.statementImports.length === 0 ? (
            <div className="empty-state">No statements imported yet.</div>
          ) : (
            <table>
              <thead>
                <tr>
                  <th>Imported</th>
                  <th>File</th>
                  <th>By</th>
                  <th className="num">Rows</th>
                  <th className="num">Matched</th>
                  <th className="num">Exceptions</th>
                  <th className="num">Duplicates</th>
                </tr>
              </thead>
              <tbody>
                {store.statementImports.slice(0, 12).map((record) => (
                  <tr key={record.id}>
                    <td className="small muted">{shortDateTime(record.importedAt)}</td>
                    <td className="mono small">{record.filename}</td>
                    <td>{record.by}</td>
                    <td className="num">{record.rows}</td>
                    <td className="num">{record.matched}</td>
                    <td className="num">{record.unmatched}</td>
                    <td className="num muted">{record.duplicates}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      </div>
    </>
  );
}
