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
  maxAttempts: number;
  nextAttemptAt?: string;
  error?: string;
  createdLabel: string;
  url: string;
};

type Props = {
  merchantId: string;
  apiKeyPrefix: string;
  webhookUrl: string;
  webhookEnabled: boolean;
  webhookSecretHint: string;
  pendingSecretHint?: string;
  pendingActivateAt?: string;
  deliveries: Delivery[];
};

type Reveal = { label: string; value: string; note: string };

export function IntegrationForm({
  merchantId,
  apiKeyPrefix,
  webhookUrl,
  webhookEnabled,
  webhookSecretHint,
  pendingSecretHint,
  pendingActivateAt,
  deliveries,
}: Props) {
  const router = useRouter();
  const [, startTransition] = useTransition();
  const [url, setUrl] = useState(webhookUrl);
  const [enabled, setEnabled] = useState(webhookEnabled);
  const [busy, setBusy] = useState<string | null>(null);
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);
  const [reveal, setReveal] = useState<Reveal | null>(null);
  const [copied, setCopied] = useState(false);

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
        activateAt?: string;
      };
      setMessage({ ok: data.ok, text: data.message ?? (data.ok ? "Done" : "Request failed") });
      if (data.apiKey) {
        setReveal({
          label: "New API key",
          value: data.apiKey,
          note: "Copied now — this is the only time the full key is shown.",
        });
      } else if (data.webhookSecret) {
        setReveal({
          label: "New signing secret",
          value: data.webhookSecret,
          note: data.activateAt
            ? `Store it now. Callbacks keep signing with the current secret until ${new Date(
                data.activateAt,
              ).toLocaleString("en-GB", { timeZone: "Asia/Yangon" })}.`
            : "Store it now — it is the only time this value is shown.",
        });
      }
      startTransition(() => router.refresh());
      return data;
    } catch {
      setMessage({ ok: false, text: "Network error — try again" });
      return null;
    } finally {
      setBusy(null);
    }
  }

  async function copy(value: string) {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(true);
      setTimeout(() => setCopied(false), 1600);
    } catch {
      setCopied(false);
    }
  }

  return (
    <>
      <div className="card">
        <div className="card-head">
          <h2>Merchant API key</h2>
          <span className="sub">Sent as the x-api-key header · only a hash is stored</span>
          <div className="actions">
            <button className="btn small" type="button" onClick={() => call("rotateKey")} disabled={busy !== null}>
              {busy === "rotateKey" ? "Rotating…" : "Rotate key"}
            </button>
          </div>
        </div>
        <div className="card-body" style={{ display: "grid", gap: 12 }}>
          <div className="key-box">
            <span style={{ flex: 1, minWidth: 220 }} className="mono">
              {apiKeyPrefix}
            </span>
            <span className="badge successful">active</span>
          </div>
          <p className="small muted" style={{ margin: 0 }}>
            Keys are hashed at rest, so the console can never show an existing key again. Rotating issues a new one,
            shown once, and invalidates the old key immediately. Each key can only create and read orders for this
            merchant.
          </p>
        </div>
      </div>

      {reveal ? (
        <div className="card" style={{ borderColor: "var(--warn, #c9a227)" }}>
          <div className="card-head">
            <h2>{reveal.label}</h2>
            <span className="sub">Shown once</span>
            <div className="actions">
              <button className="btn small" type="button" onClick={() => copy(reveal.value)}>
                {copied ? "Copied" : "Copy"}
              </button>
              <button className="btn small ghost" type="button" onClick={() => setReveal(null)}>
                Hide
              </button>
            </div>
          </div>
          <div className="card-body" style={{ display: "grid", gap: 8 }}>
            <pre className="snippet" style={{ margin: 0 }}>
              {reveal.value}
            </pre>
            <p className="small muted" style={{ margin: 0 }}>
              {reveal.note}
            </p>
          </div>
        </div>
      ) : null}

      <div className="card">
        <div className="card-head">
          <h2>Payment callback</h2>
          <span className="sub">Signed POST, retried in the background when the endpoint fails</span>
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

          <div style={{ display: "grid", gap: 8 }}>
            <span className="small muted">Signing secret</span>
            <div className="key-box">
              <span style={{ flex: 1, minWidth: 220 }} className="mono">
                {webhookSecretHint}
              </span>
              <button className="btn small" type="button" onClick={() => call("rotateSecret")} disabled={busy !== null}>
                {busy === "rotateSecret" ? "Rotating…" : "Rotate (24h grace)"}
              </button>
            </div>
            <span className="hint">
              Rotation is staged: the new secret is shown once, and callbacks keep signing with the current one until the
              grace window ends, so an endpoint never goes dark mid-deploy.
            </span>
          </div>

          {pendingSecretHint && pendingActivateAt ? (
            <div className="notice info small">
              <strong>Pending secret {pendingSecretHint}</strong>
              <span>
                Activates {new Date(pendingActivateAt).toLocaleString("en-GB", { timeZone: "Asia/Yangon" })}.{" "}
                <button
                  className="btn small ghost"
                  type="button"
                  onClick={() => call("activateSecret")}
                  disabled={busy !== null}
                >
                  Activate now
                </button>
              </span>
            </div>
          ) : null}

          <div className="inline-actions">
            <button className="btn primary small" type="button" onClick={() => call("saveWebhook", { url, enabled })} disabled={busy !== null}>
              {busy === "saveWebhook" ? "Saving…" : "Save callback"}
            </button>
            {webhookUrl ? (
              <span className="small muted">
                Current endpoint: <span className="mono">{webhookUrl}</span> · {webhookEnabled ? "enabled" : "paused"}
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
          <span className="sub">Automatic retries: 1m · 5m · 15m · 1h, then failed</span>
        </div>
        <div className="card-body tight">
          {deliveries.length === 0 ? (
            <div className="empty-state">
              Nothing sent yet. Take a checkout through verification, or use “Send test event”.
            </div>
          ) : (
            <table>
              <thead>
                <tr>
                  <th>Event</th>
                  <th>Order</th>
                  <th>Result</th>
                  <th className="num">Attempts</th>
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
                      <span
                        className={`badge ${
                          delivery.status === "delivered"
                            ? "successful"
                            : delivery.status === "queued"
                              ? "awaiting_verification"
                              : "failed"
                        }`}
                      >
                        {delivery.status === "queued" ? "retrying" : delivery.status}
                      </span>
                      {delivery.error ? <div className="muted small">{delivery.error}</div> : null}
                      {delivery.status === "queued" && delivery.nextAttemptAt ? (
                        <div className="muted small">retry {new Date(delivery.nextAttemptAt).toLocaleTimeString("en-GB", { timeZone: "Asia/Yangon" })}</div>
                      ) : null}
                    </td>
                    <td className="num small">
                      {delivery.attempts}/{delivery.maxAttempts}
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
                        {busy === "resend" ? "Sending…" : "Resend"}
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
