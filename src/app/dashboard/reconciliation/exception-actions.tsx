"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";

type Candidate = { ref: string; label: string };

export function ExceptionActions({ rowId, candidates }: { rowId: string; candidates: Candidate[] }) {
  const router = useRouter();
  const [orderRef, setOrderRef] = useState("");
  const [note, setNote] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  async function send(action: "match" | "ignore") {
    setError(null);
    const res = await fetch(`/api/reconcile/rows/${encodeURIComponent(rowId)}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ action, orderRef, note }),
    });
    const data = (await res.json()) as { ok: boolean; message: string };
    if (!data.ok) {
      setError(data.message);
      return;
    }
    setNote("");
    setOrderRef("");
    startTransition(() => router.refresh());
  }

  return (
    <div style={{ display: "grid", gap: 6, minWidth: 230 }}>
      {candidates.length ? (
        <select
          value={orderRef}
          onChange={(event) => setOrderRef(event.target.value)}
          aria-label="Order to match"
          className="small"
        >
          <option value="">Choose an order…</option>
          {candidates.map((candidate) => (
            <option key={candidate.ref} value={candidate.ref}>
              {candidate.label}
            </option>
          ))}
        </select>
      ) : (
        <span className="small muted">No open order looks like this transfer.</span>
      )}
      <input
        type="text"
        value={note}
        placeholder="Note (optional)"
        onChange={(event) => setNote(event.target.value)}
        aria-label="Resolution note"
        className="small"
      />
      <div className="inline-actions">
        <button
          className="btn small primary"
          type="button"
          disabled={pending || !orderRef}
          onClick={() => send("match")}
        >
          Match payment
        </button>
        <button className="btn small danger" type="button" disabled={pending} onClick={() => send("ignore")}>
          Ignore
        </button>
      </div>
      {error ? <div className="notice warn small">{error}</div> : null}
    </div>
  );
}
