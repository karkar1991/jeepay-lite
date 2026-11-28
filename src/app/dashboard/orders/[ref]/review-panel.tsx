"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { mmk } from "@/lib/format";

type Props = {
  ref_: string;
  status: string;
  amount: number;
  senderPhone?: string;
  last5?: string;
};

export function ReviewPanel({ ref_, status, amount, senderPhone, last5 }: Props) {
  const router = useRouter();
  const [note, setNote] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  async function act(action: "approve" | "reject" | "refund") {
    setError(null);
    setDone(null);
    const res = await fetch(`/api/orders/${encodeURIComponent(ref_)}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ action, note }),
    });
    const data = (await res.json()) as { ok: boolean; message: string };
    if (!data.ok) {
      setError(data.message);
      return;
    }
    setDone(data.message);
    setNote("");
    startTransition(() => router.refresh());
  }

  const reviewable = status === "awaiting_verification" || status === "pending";

  return (
    <div className="card">
      <div className="card-head">
        <h2>Operations review</h2>
        <span className="sub" style={{ marginLeft: "auto" }}>
          Manual fallback
        </span>
      </div>
      <div className="card-body" style={{ display: "grid", gap: 12 }}>
        <dl className="kv">
          <dt>Amount due</dt>
          <dd>
            <strong>{mmk(amount)}</strong>
          </dd>
          <dt>Sender on file</dt>
          <dd className="mono">{senderPhone ?? "—"}</dd>
          <dt>Transaction end</dt>
          <dd className="mono">{last5 ? `…${last5}` : "—"}</dd>
        </dl>

        <p className="small muted" style={{ margin: 0 }}>
          Use this when the automatic match cannot decide — for example the payer typed the number of a family member.
          Check the wallet statement first, then approve or reject.
        </p>

        {reviewable ? (
          <>
            <label className="field">
              Review note
              <textarea
                rows={2}
                value={note}
                placeholder="Matched against the KBZPay statement at 14:32"
                onChange={(e) => setNote(e.target.value)}
              />
              <span className="hint">Stored on the order timeline.</span>
            </label>
            <div className="inline-actions">
              <button className="btn primary" disabled={pending} onClick={() => act("approve")}>
                Approve payment
              </button>
              <button className="btn danger" disabled={pending} onClick={() => act("reject")}>
                Reject
              </button>
            </div>
          </>
        ) : status === "successful" ? (
          <>
            <label className="field">
              Refund reason
              <input
                type="text"
                value={note}
                placeholder="Customer cancelled the order"
                onChange={(e) => setNote(e.target.value)}
              />
            </label>
            <button className="btn danger" disabled={pending} onClick={() => act("refund")}>
              Issue full refund
            </button>
          </>
        ) : (
          <div className="notice info">This order is closed — no review action is available.</div>
        )}

        {error ? <div className="notice warn">{error}</div> : null}
        {done ? <div className="notice ok">{done}</div> : null}
      </div>
    </div>
  );
}
