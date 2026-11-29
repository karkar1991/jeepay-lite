"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";

export function ChannelControls({
  id,
  provider,
  enabled,
  feePercent,
  dailyCap,
}: {
  id: string;
  provider: string;
  enabled: boolean;
  feePercent: number;
  dailyCap: number;
}) {
  const router = useRouter();
  const [fee, setFee] = useState(String(feePercent));
  const [cap, setCap] = useState(String(dailyCap));
  const [message, setMessage] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  async function send(body: Record<string, unknown>) {
    setMessage(null);
    const res = await fetch("/api/channels", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ id, ...body }),
    });
    const data = (await res.json()) as { ok: boolean; message: string };
    setMessage(data.message);
    if (data.ok) startTransition(() => router.refresh());
  }

  return (
    <div style={{ display: "grid", gap: 10, borderTop: "1px solid var(--line)", paddingTop: 14 }}>
      <div className="row-between">
        <div>
          <div style={{ fontWeight: 600, fontSize: 13 }}>Accept new payments</div>
          <div className="muted small">Disable to stop creating {provider} checkouts</div>
        </div>
        <button
          className={`btn small ${enabled ? "" : "primary"}`}
          disabled={pending}
          onClick={() => send({ enabled: !enabled })}
          type="button"
        >
          {enabled ? "Disable" : "Enable"}
        </button>
      </div>

      <div className="row-between" style={{ alignItems: "flex-end" }}>
        <label className="field" style={{ maxWidth: 150 }}>
          Fee %
          <input
            type="number"
            step="0.1"
            min="0"
            max="20"
            value={fee}
            onChange={(e) => setFee(e.target.value)}
          />
        </label>
        <button className="btn small" disabled={pending} onClick={() => send({ feePercent: Number(fee) })} type="button">
          Save fee
        </button>
      </div>

      <div className="row-between" style={{ alignItems: "flex-end" }}>
        <label className="field" style={{ maxWidth: 200 }}>
          Daily cap (MMK)
          <input
            type="number"
            step="1000"
            min="0"
            value={cap}
            onChange={(e) => setCap(e.target.value)}
          />
          <span className="hint">Hard stop on new checkouts once reached.</span>
        </label>
        <button className="btn small" disabled={pending} onClick={() => send({ dailyCap: Number(cap) })} type="button">
          Save cap
        </button>
      </div>

      {message ? <div className="notice info small">{message}</div> : null}
    </div>
  );
}
