"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { mmk } from "@/lib/format";
import { REFUND_REASON_LABEL, type RefundReasonCode } from "@/lib/types";

type Props = {
  ref_: string;
  status: string;
  amount: number;
  refundable: number;
  refundedAmount: number;
  senderPhone?: string;
  last5?: string;
};

const REASONS = Object.keys(REFUND_REASON_LABEL) as RefundReasonCode[];

export function ReviewPanel({
  ref_,
  status,
  amount,
  refundable,
  refundedAmount,
  senderPhone,
  last5,
}: Props) {
  const router = useRouter();
  const [note, setNote] = useState("");
  const [refundAmount, setRefundAmount] = useState(String(refundable));
  const [reasonCode, setReasonCode] = useState<RefundReasonCode>("customer_cancelled");
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  async function act(action: "approve" | "reject" | "refund") {
    setError(null);
    setDone(null);
    const body: Record<string, unknown> = { action, note };
    if (action === "refund") {
      body.amount = Number(refundAmount);
      body.reasonCode = reasonCode;
    }
    const res = await fetch(`/api/orders/${encodeURIComponent(ref_)}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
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
  const parsed = Number(refundAmount);
  const validAmount = Number.isFinite(parsed) && parsed > 0 && Math.round(parsed) <= refundable;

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
          {refundedAmount > 0 ? (
            <>
              <dt>Refunded</dt>
              <dd>
                {mmk(refundedAmount)} <span className="muted small">of {mmk(amount)}</span>
              </dd>
            </>
          ) : null}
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
        ) : status === "successful" && refundable > 0 ? (
          <>
            <label className="field">
              Refund amount (MMK)
              <input
                type="number"
                min={1}
                max={refundable}
                step={1}
                value={refundAmount}
                onChange={(e) => setRefundAmount(e.target.value)}
              />
              <span className="hint">
                {mmk(refundable)} of this payment is still refundable. Leave the full amount for a complete refund.
              </span>
            </label>
            <label className="field">
              Reason
              <select value={reasonCode} onChange={(e) => setReasonCode(e.target.value as RefundReasonCode)}>
                {REASONS.map((code) => (
                  <option key={code} value={code}>
                    {REFUND_REASON_LABEL[code]}
                  </option>
                ))}
              </select>
            </label>
            <label className="field">
              Note
              <input
                type="text"
                value={note}
                placeholder="Customer cancelled the order"
                onChange={(e) => setNote(e.target.value)}
              />
              <span className="hint">Added to the ledger row, the order timeline and the audit log.</span>
            </label>
            <button className="btn danger" disabled={pending || !validAmount} onClick={() => act("refund")}>
              {validAmount && Math.round(parsed) === refundable
                ? `Refund remaining ${mmk(refundable)}`
                : `Issue partial refund${validAmount ? ` of ${mmk(Math.round(parsed))}` : ""}`}
            </button>
          </>
        ) : (
          <div className="notice info">
            {status === "refunded"
              ? "This payment has been refunded in full — no further action is available."
              : "This order is closed — no review action is available."}
          </div>
        )}

        {error ? <div className="notice warn">{error}</div> : null}
        {done ? <div className="notice ok">{done}</div> : null}
      </div>
    </div>
  );
}
