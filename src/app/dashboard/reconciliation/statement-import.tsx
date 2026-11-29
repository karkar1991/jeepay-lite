"use client";

import { useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";

type ImportResponse = {
  ok: boolean;
  message: string;
  accepted: number;
  matched: number;
  unmatched: number;
  duplicates: number;
  problems?: { line: number; message: string }[];
};

const SAMPLE = `date,provider,sender_phone,txn_id,amount
2026-11-29 14:32,KBZPay,09771234567,512345678901,58500
2026-11-29 14:41,Wave,09970004411,529384756102,387500`;

export function StatementImportForm() {
  const router = useRouter();
  const fileRef = useRef<HTMLInputElement>(null);
  const [csv, setCsv] = useState("");
  const [filename, setFilename] = useState("");
  const [result, setResult] = useState<ImportResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [, startTransition] = useTransition();

  async function importNow() {
    setError(null);
    setResult(null);
    if (!csv.trim()) {
      setError("Paste the statement CSV or choose a file first");
      return;
    }
    setBusy(true);
    try {
      const res = await fetch("/api/reconcile/import", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ csv, filename: filename || "pasted-statement.csv" }),
      });
      const data = (await res.json()) as ImportResponse;
      setResult(data);
      if (data.ok) {
        setCsv("");
        setFilename("");
        if (fileRef.current) fileRef.current.value = "";
        startTransition(() => router.refresh());
      }
    } catch {
      setError("Could not reach the server — try again");
    } finally {
      setBusy(false);
    }
  }

  async function pickFile(event: React.ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    if (!file) return;
    setError(null);
    setResult(null);
    try {
      const text = await file.text();
      setCsv(text);
      setFilename(file.name);
    } catch {
      setError("Could not read that file");
    }
  }

  return (
    <div style={{ display: "grid", gap: 12 }}>
      <div className="inline-actions">
        <input
          ref={fileRef}
          type="file"
          accept=".csv,text/csv,text/plain"
          onChange={pickFile}
          className="small"
          aria-label="Statement CSV file"
        />
        {filename ? <span className="small muted mono">{filename}</span> : null}
      </div>
      <label className="field">
        Or paste the CSV
        <textarea
          rows={5}
          value={csv}
          placeholder={SAMPLE}
          onChange={(event) => {
            setCsv(event.target.value);
            setFilename("");
          }}
          spellCheck={false}
          className="mono"
          style={{ fontSize: 11.5, lineHeight: 1.6 }}
        />
        <span className="hint">
          Header row required. Columns: date, provider, sender_phone, txn_id, amount. Re-importing the same file is
          safe — lines are deduplicated by transaction id.
        </span>
      </label>
      <div className="inline-actions">
        <button className="btn primary" type="button" onClick={importNow} disabled={busy}>
          {busy ? "Importing…" : "Import statement"}
        </button>
        {csv ? (
          <button
            className="btn ghost"
            type="button"
            onClick={() => {
              setCsv("");
              setFilename("");
              setResult(null);
              if (fileRef.current) fileRef.current.value = "";
            }}
          >
            Clear
          </button>
        ) : null}
      </div>

      {error ? <div className="notice warn">{error}</div> : null}
      {result ? (
        <div className={`notice ${result.ok ? "ok" : "warn"}`} style={{ display: "block" }}>
          <strong>{result.message}</strong>
          {result.ok ? (
            <div className="small" style={{ marginTop: 4 }}>
              {result.accepted} imported · {result.matched} auto-matched · {result.unmatched} exceptions ·{" "}
              {result.duplicates} duplicate{result.duplicates === 1 ? "" : "s"} skipped
            </div>
          ) : null}
          {result.problems?.length ? (
            <ul className="small" style={{ margin: "6px 0 0", paddingLeft: 18 }}>
              {result.problems.slice(0, 5).map((problem, index) => (
                <li key={`${problem.line}-${index}`}>
                  {problem.line ? `Line ${problem.line}: ` : ""}
                  {problem.message}
                </li>
              ))}
              {result.problems.length > 5 ? <li>…and {result.problems.length - 5} more</li> : null}
            </ul>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
