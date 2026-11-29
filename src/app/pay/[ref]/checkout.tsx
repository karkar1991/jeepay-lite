"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { num, shortDateTime } from "@/lib/format";

export type CheckoutOrder = {
  ref: string;
  amount: number;
  provider: string;
  description: string;
  status: string;
  createdAt: string;
  expiresAt: string;
  attempts: number;
  lastError?: string;
  senderPhone?: string;
  txnId?: string;
  verifiedAt?: string;
  merchantName: string;
};

type Action = "record" | "fail" | "verify" | "pending";

export function Checkout({
  order,
  accountName,
  accountNo,
  demo,
}: {
  order: CheckoutOrder;
  accountName: string;
  accountNo: string;
  /** Demo mode reveals sample test data and the simulated failure button. */
  demo: boolean;
}) {
  const router = useRouter();
  const [phone, setPhone] = useState("");
  const [txn, setTxn] = useState("");
  const [last5, setLast5] = useState("");
  const [busy, setBusy] = useState<Action | "new" | null>(null);
  const [feedback, setFeedback] = useState<{ ok: boolean; text: string } | null>(null);

  const paid = order.status === "successful" || order.status === "refunded";
  const closed = order.status === "failed" || order.status === "expired";
  const recorded = Boolean(order.txnId) && !paid && !closed;

  async function call(action: Action, extra: Record<string, unknown> = {}) {
    setBusy(action);
    setFeedback(null);
    try {
      const res = await fetch(`/api/checkout/${encodeURIComponent(order.ref)}`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ action, ...extra }),
      });
      const data = (await res.json()) as { ok: boolean; message: string };
      setFeedback({ ok: data.ok, text: data.message });
      if (data.ok) {
        setPhone("");
        setTxn("");
        setLast5("");
        router.refresh();
      }
    } catch {
      setFeedback({ ok: false, text: "Network error — try again" });
    } finally {
      setBusy(null);
    }
  }

  async function startNewOrder() {
    setBusy("new");
    setFeedback(null);
    try {
      const res = await fetch(`/api/checkout/${encodeURIComponent(order.ref)}`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ action: "renew" }),
      });
      const data = (await res.json()) as { ok: boolean; message: string; ref?: string };
      if (data.ref) {
        router.push(`/pay/${data.ref}`);
        router.refresh();
        return;
      }
      setFeedback({ ok: false, text: data.message || "Could not create a new order" });
    } catch {
      setFeedback({ ok: false, text: "Network error — try again" });
    } finally {
      setBusy(null);
    }
  }

  return (
    <div className="checkout-page">
      <aside className="store-preview">
        <div className="sp-brand">
          <span className="sp-logo">C</span>
          {order.merchantName}
        </div>
        <h3>A little more everyday comfort.</h3>
        <div className="sp-line" style={{ width: "70%" }} />
        <div className="sp-line" style={{ width: "46%" }} />
        <div className="sp-grid">
          <div className="sp-card" />
          <div className="sp-card" />
          <div className="sp-card" />
          <div className="sp-card" />
        </div>
        <div className="sp-summary">
          <span>Order total</span>
          <strong>{num(order.amount)} MMK</strong>
        </div>
      </aside>

      <div className="checkout-card">
        <div className="checkout-brand">K</div>
        <div className="checkout-kicker">{demo ? "Demo checkout — no real charge" : "Secure checkout"}</div>
        <div className="checkout-title">Pay with {order.provider}.</div>

        <div className="checkout-amount">
          {num(order.amount)}
          <small>MMK</small>
        </div>
        <div className="checkout-ref">
          Order {order.ref} · {order.description}
        </div>

        <div className="stepper">
          <span className={recorded || paid ? "" : "on"}>01 · Payment</span>
          <span className={paid || (demo && recorded) ? "on" : ""}>
            02 · {demo ? "Verification" : "Merchant check"}
          </span>
        </div>

        {paid ? (
          <div className="checkout-success">
            <div className="tick">✓</div>
            <h4 style={{ fontSize: 16, color: "#23302a" }}>Payment verified</h4>
            <p className="muted small" style={{ margin: "6px 0 14px" }}>
              {order.verifiedAt ? `Confirmed ${shortDateTime(order.verifiedAt)}` : "Confirmed"} · last 5 digits{" "}
              <span className="mono">{order.txnId?.slice(-5) ?? "—"}</span>
            </p>
            <div className="receipt" style={{ textAlign: "left" }}>
              <div className="row">
                <span>Amount</span>
                <b>{num(order.amount)} MMK</b>
              </div>
              <div className="row">
                <span>Sent to</span>
                <b>{accountNo}</b>
              </div>
              <div className="row">
                <span>Reference</span>
                <b>{order.ref}</b>
              </div>
            </div>
            <a className="checkout-btn" style={{ marginTop: 16, display: "block", textAlign: "center" }} href="/dashboard">
              Back to merchant dashboard
            </a>
          </div>
        ) : closed ? (
          <div>
            <div className="notice warn" style={{ marginBottom: 14 }}>
              {order.status === "expired"
                ? "This checkout expired before a transfer was recorded."
                : order.lastError || "This payment could not be verified."}
            </div>
            <p className="small muted" style={{ marginTop: 0 }}>
              {demo ? "Ask the merchant for a new checkout link, or start a new demo order below." : "Ask the merchant for a new checkout link."}
            </p>
            {demo ? (
              <button className="checkout-btn" disabled={busy === "new"} onClick={startNewOrder} type="button">
                {busy === "new" ? "Creating…" : "Start a new demo order"}
              </button>
            ) : null}
          </div>
        ) : (
          <>
            <p className="checkout-desc">
              Send {num(order.amount)} MMK from your {order.provider} wallet to <strong>{accountNo}</strong> (
              {accountName}), then record the transfer below.
            </p>

            <div className="step-head">
              <span className="step-marker">01</span>
              <div>
                <h4>Payment</h4>
                <p>
                  {recorded
                    ? demo
                      ? "Transfer recorded — continue to verification."
                      : "Transfer recorded — the merchant confirms it against the wallet statement."
                    : demo
                      ? "Record a sample payment, then verify the receipt details."
                      : "Enter the sender number and transaction ID from your transfer receipt."}
                </p>
              </div>
            </div>

            {recorded ? (
              <div className="receipt">
                <div className="row">
                  <span>Sender number</span>
                  <b>{order.senderPhone}</b>
                </div>
                <div className="row">
                  <span>Transaction ID</span>
                  <b>…{order.txnId?.slice(-5)}</b>
                </div>
              </div>
            ) : demo ? (
              <div style={{ display: "grid", gap: 8 }}>
                <button
                  className="checkout-btn"
                  disabled={busy !== null}
                  onClick={() => call("record")}
                  type="button"
                >
                  {busy === "record" ? "Recording…" : "Record demo payment →"}
                </button>
                <button
                  className="checkout-btn secondary"
                  disabled={busy !== null}
                  onClick={() => call("fail")}
                  type="button"
                >
                  {busy === "fail" ? "Closing…" : "Simulate failed payment"}
                </button>
              </div>
            ) : (
              <div style={{ display: "grid", gap: 10 }}>
                <label className="field" style={{ color: "#3d4a41" }}>
                  Sender wallet number
                  <input
                    type="text"
                    inputMode="numeric"
                    placeholder="09XXXXXXXXX"
                    value={phone}
                    disabled={busy !== null}
                    onChange={(e) => setPhone(e.target.value)}
                    style={{ borderRadius: 8, borderColor: "#dfe3d8", padding: "11px 12px" }}
                  />
                  <span className="hint">The number the transfer was sent from</span>
                </label>
                <label className="field" style={{ color: "#3d4a41" }}>
                  Transaction ID
                  <input
                    type="text"
                    inputMode="numeric"
                    placeholder="e.g. 512345678901"
                    value={txn}
                    disabled={busy !== null}
                    onChange={(e) => setTxn(e.target.value.replace(/\s/g, ""))}
                    style={{ borderRadius: 8, borderColor: "#dfe3d8", padding: "11px 12px" }}
                  />
                  <span className="hint">Printed on your {order.provider} receipt</span>
                </label>
                <button
                  className="checkout-btn"
                  disabled={busy !== null}
                  onClick={() => call("record", { senderPhone: phone, txnId: txn })}
                  type="button"
                >
                  {busy === "record" ? "Recording…" : "I have sent the transfer →"}
                </button>
              </div>
            )}

            {demo ? (
              <>
            <div className="checkout-divider" />

            <div className="step-head">
              <span className="step-marker">02</span>
              <div>
                <h4>Verify your payment</h4>
                <p>Both details must match the transaction.</p>
              </div>
            </div>

            <form
              onSubmit={(e) => {
                e.preventDefault();
                call("verify", { senderPhone: phone, last5 });
              }}
              style={{ display: "grid", gap: 12 }}
            >
              <label className="field" style={{ color: "#3d4a41" }}>
                Sender phone number
                <input
                  type="text"
                  inputMode="numeric"
                  placeholder="09XXXXXXXXX"
                  value={phone}
                  disabled={!recorded || busy !== null}
                  onChange={(e) => setPhone(e.target.value)}
                  style={{ borderRadius: 8, borderColor: "#dfe3d8", padding: "11px 12px" }}
                />
                <span className="hint">Start with 09 · 9–11 digits</span>
              </label>

              <label className="field" style={{ color: "#3d4a41" }}>
                Last 5 transaction digits
                <input
                  type="text"
                  inputMode="numeric"
                  maxLength={5}
                  placeholder="e.g. 01234"
                  value={last5}
                  disabled={!recorded || busy !== null}
                  onChange={(e) => setLast5(e.target.value.replace(/\D/g, ""))}
                  style={{ borderRadius: 8, borderColor: "#dfe3d8", padding: "11px 12px" }}
                />
                <span className="hint">Keep any leading zeros</span>
              </label>

              {recorded ? (
                demo ? (
                  <div className="demo-hint">
                    <strong>Demo test data.</strong> Sender <span className="mono">{order.senderPhone}</span> · transaction
                    end <span className="mono">{order.txnId?.slice(-5)}</span>.{" "}
                    <button
                      type="button"
                      className="btn ghost small"
                      style={{ padding: 0 }}
                      onClick={() => {
                        setPhone(order.senderPhone ?? "");
                        setLast5(order.txnId?.slice(-5) ?? "");
                      }}
                    >
                      Fill the fields
                    </button>
                    <br />
                    Attempts used: {order.attempts}/3
                  </div>
                ) : (
                  <div className="demo-hint">
                    Enter the sender number and the last 5 digits from your transfer receipt. Attempts used:{" "}
                    {order.attempts}/3
                  </div>
                )
              ) : (
                <div className="demo-hint">Record the transfer on step 01 to enable verification.</div>
              )}

              <button className="checkout-btn" disabled={!recorded || busy !== null} type="submit">
                {busy === "verify" ? "Checking…" : "Verify payment →"}
              </button>
            </form>
              </>
            ) : recorded ? (
              <>
                <div className="checkout-divider" />
                <div className="notice info">
                  <strong>Transfer recorded.</strong> The merchant confirms it against the wallet statement, and this
                  checkout shows paid as soon as your transfer is matched. Keep order{" "}
                  <span className="mono">{order.ref}</span> if you need to contact the merchant.
                </div>
                <p className="small muted" style={{ margin: "10px 0 0" }}>
                  Nothing else is needed from you. There is no wallet login and no card details on this page.
                </p>
              </>
            ) : null}

            {feedback ? (
              <div className={`notice ${feedback.ok ? "ok" : "warn"}`} style={{ marginTop: 12 }}>
                {feedback.text}
              </div>
            ) : null}

            <button
              className="btn ghost block"
              style={{ marginTop: 8, color: "#5c665e" }}
              disabled={busy !== null}
              onClick={() => call("pending")}
              type="button"
            >
              Keep pending and close →
            </button>

            <div style={{ display: "flex", justifyContent: "space-between", marginTop: 10 }}>
              <span className="small muted">Expires {shortDateTime(order.expiresAt)}</span>
              <span className="small muted">{demo ? "Max 3 attempts" : "One transfer report per order"}</span>
            </div>
          </>
        )}

        <div className="checkout-foot">
          {demo ? "Simulation only — no real wallet connection" : "Manual verification — no wallet login is stored"}
        </div>
      </div>
    </div>
  );
}
