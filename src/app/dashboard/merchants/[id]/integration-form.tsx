"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";

type Delivery = {
  id: string;
  event: string;
  orderRef: string | null;
  status: string;
  httpStatus?: number;
  attempts: number;
  error?: string;
  createdLabel: string;
  url: string;
};

type Props = {
  merchantId: string;
  apiKey: string;
  webhookUrl: string;
  webhookSecret: string;
  webhookEnabled: boolean;
  deliveries: Delivery[];
};

function mask(value: string): string {
  if (value.length <= 14) return value;
  return `${value.slice(0, 10)}••••••••${value.slice(-4)}`;
}

export function IntegrationForm({
  merchantId,
  apiKey,
  webhookUrl,
  webhookSecret,
  webhookEnabled,
  deliveries,
}: Props) {
  const router = useRouter();
  const [, startTransition] = useTransition();
  const [key, setKey] = useState(apiKey);
  const [showKey, setShowKey] = useState(false);
  const [secret, setSecret] = useState(webhookSecret);
  const [showSecret, setShowSecret] = useState(false);
  const [url, setUrl] = useState(webhookUrl);
  const [enabled, setEnabled] = useState(webhookEnabled);
  const [busy, setBusy] = useState<string | null>(null);
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);
  const [copied, setCopied] = useState<string | null>(null);

  async function call(action: string, extra: Record<string, unknown> = {}) {
    setBusy(action);
    setMessage(null);
    try {
      const res = await fetch(`/api/merchants/${merchantId}`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ action, ...extra }),
      });
      const data = (await res.json()) as {
        ok: boolean;
        message?: string;
        apiKey?: string;
        webhookSecret?: string;
      };
      setMessage({ ok: data.ok, text: data.message ?? (data.ok ? "Done" : "Request failed") });
      startTransition(() => router.refresh());
      return data;
    } catch {
      setMessage({ ok: false, text: "Network error — try again" });
      return null;
    } finally {
      setBusy(null);
    }
  }

  async function copy(value: string, tag: string) {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(tag);
      setTimeout(() => setCopied(null), 1600);
    } catch {
      setCopied(null);
    }
  }

  async function rotateKey() {
    const data = await call("rotateKey");
    if (data?.apiKey) {
      setKey(data.apiKey);
      setShowKey(true);
    }
  }

  async function rotateSecret() {
    const data = await call("rotateSecret");
    if (data?.webhookSecret) {
      setSecret(data.webhookSecret);
      setShowSecret(true);
    }
  }

  async function saveWebhook() {
    await call("saveWebhook", { url, enabled });
  }

  return (
    <>
      <div className="card">
        <div className="card-head">
          <h2>Merchant API key</h2>
          <span className="sub">Sent as the x-api-key header on every merchant request</span>
          <div className="actions">
            <button className="btn small" type="button" onClick={rotateKey} disabled={busy !== null}>
              {busy === "rotateKey" ? "Rotating…" : "Rotate key"}
            </button>
          </div>
        </div>
        <div className="card-body" style={{ display: "grid", gap: 12 }}>
          <div className="key-box">
            <span style={{ flex: 1, minWidth: 220 }}>{showKey ? key : mask(key)}</span>
            <button className="btn small" type="button" onClick={() => setShowKey((v) => !v)}>
              {showKey ? "Hide" : "Reveal"}
            </button>
            <button className="btn small" type="button" onClick={() => copy(key, "key")}>
              {copied === "key" ? "Copied" : "Copy"}
            </button>
          </div>
          <p className="small muted" style={{ margin: 0 }}>
            This key belongs to one merchant: it can only create orders for that merchant and only read that
            merchant&apos;s orders. Rotating it immediately invalidates the old key.
          </p>
        </div>
      </div>

      <div className="card">
        <div className="card-head">
          <h2>Payment callback</h2>
          <span className="sub">Signed POST sent when an order is paid, fails or is refunded</span>
          <div className="actions">
            <button
              className="btn small"
              type="button"
              onClick={() => call("test")}
              disabled={busy !== null || !url || !enabled}
            >
              {busy === "test" ? "Sending…" : "Send test event"}
            </button>
          </div>
        </div>
        <div className="card-body" style={{ display: "grid", gap: 12 }}>
          <label className="field">
            Callback URL
            <input
              type="text"
              value={url}
              placeholder="https://merchant.example.com/webhooks/curpay"
              onChange={(e) => setUrl(e.target.value)}
            />
            <span className="hint">Leave empty to stop all callbacks for this merchant.</span>
          </label>

          <label className="switch">
            <input type="checkbox" checked={enabled} onChange={(e) => setEnabled(e.target.checked)} />
            Deliver events for this merchant
          </label>

          <div style={{ display: "grid", gap: 6 }}>
            <span className="small muted">Signing secret</span>
            <div className="key-box">
              <span style={{ flex: 1, minWidth: 220 }}>{showSecret ? secret : mask(secret)}</span>
              <button className="btn small" type="button" onClick={() => setShowSecret((v) => !v)}>
                {showSecret ? "Hide" : "Reveal"}
              </button>
              <button className="btn small" type="button" onClick={() => copy(secret, "secret")}>
                {copied === "secret" ? "Copied" : "Copy"}
              </button>
              <button className="btn small" type="button" onClick={rotateSecret} disabled={busy !== null}>
                {busy === "rotateSecret" ? "Rotating…" : "Rotate"}
              </button>
            </div>
          </div>

          <div className="inline-actions">
            <button className="btn primary small" type="button" onClick={saveWebhook} disabled={busy !== null}>
              {busy === "saveWebhook" ? "Saving…" : "Save callback"}
            </button>
            {webhookUrl ? (
              <span className="small muted">
                Current endpoint: <span className="mono">{webhookUrl}</span> ·{" "}
                {webhookEnabled ? "enabled" : "paused"}
              </span>
            ) : (
              <span className="small muted">No endpoint is set yet.</span>
            )}
          </div>

          {message ? (
            <div className={`notice ${message.ok ? "ok" : "warn"}`}>
              <span>{message.text}</span>
            </div>
          ) : null}
        </div>
      </div>

      <div className="card">
        <div className="card-head">
          <h2>Recent deliveries</h2>
          <span className="sub">Newest first · failed events can be resent with a fresh signature</span>
        </div>
        <div className="card-body tight">
          {deliveries.length === 0 ? (
            <div className="empty-state">
              Nothing sent yet. Take a demo checkout through verification, or use “Send test event”.
            </div>
          ) : (
            <table>
              <thead>
                <tr>
                  <th>Event</th>
                  <th>Order</th>
                  <th>Result</th>
                  <th className="num">HTTP</th>
                  <th>Sent</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {deliveries.map((delivery) => (
                  <tr key={delivery.id}>
                    <td className="mono small">{delivery.event}</td>
                    <td className="mono small">{delivery.orderRef ?? "—"}</td>
                    <td>
                      <span className={`badge ${delivery.status === "delivered" ? "successful" : "failed"}`}>
                        {delivery.status}
                      </span>
                      {delivery.error ? <div className="muted small">{delivery.error}</div> : null}
                    </td>
                    <td className="num">{delivery.httpStatus ?? "—"}</td>
                    <td className="muted small">{delivery.createdLabel}</td>
                    <td>
                      <button
                        className="btn small"
                        type="button"
                        disabled={busy !== null}
                        onClick={() => call("resend", { deliveryId: delivery.id })}
                      >
                        {busy === `resend-${delivery.id}` ? "Sending…" : "Resend"}
                      </button>
                    </td>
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
