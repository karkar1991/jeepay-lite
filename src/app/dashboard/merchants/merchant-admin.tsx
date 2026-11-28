"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";

export function NewMerchantForm() {
  const router = useRouter();
  const [, startTransition] = useTransition();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [form, setForm] = useState({ name: "", contact: "", email: "", phone: "", feePercent: "2" });
  const [result, setResult] = useState<{ ok: boolean; text: string } | null>(null);
  const [credentials, setCredentials] = useState<{ email: string; password: string } | null>(null);

  function update(field: keyof typeof form, value: string) {
    setForm((prev) => ({ ...prev, [field]: value }));
  }

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    setBusy(true);
    setResult(null);
    setCredentials(null);
    try {
      const res = await fetch("/api/merchants", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ ...form, feePercent: Number(form.feePercent) }),
      });
      const data = (await res.json()) as {
        ok: boolean;
        message?: string;
        ownerEmail?: string;
        tempPassword?: string;
      };
      setResult({ ok: data.ok, text: data.message ?? (data.ok ? "Merchant created" : "Could not create the merchant") });
      if (data.ok && data.ownerEmail && data.tempPassword) {
        setCredentials({ email: data.ownerEmail, password: data.tempPassword });
        setForm({ name: "", contact: "", email: "", phone: "", feePercent: "2" });
        startTransition(() => router.refresh());
      }
    } catch {
      setResult({ ok: false, text: "Network error — try again" });
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="card">
      <div className="card-head">
        <h2>Add a merchant</h2>
        <span className="sub">Creates an API key, a sealed signing secret and one owner login</span>
        <div className="actions">
          <button className="btn small" type="button" onClick={() => setOpen((v) => !v)}>
            {open ? "Close" : "New merchant"}
          </button>
        </div>
      </div>
      {open ? (
        <div className="card-body" style={{ display: "grid", gap: 12 }}>
          <form onSubmit={submit} style={{ display: "grid", gap: 10, gridTemplateColumns: "repeat(auto-fit, minmax(200px, 1fr))" }}>
            <label className="field">
              Business name
              <input required value={form.name} onChange={(e) => update("name", e.target.value)} placeholder="Curment Store" />
            </label>
            <label className="field">
              Contact person
              <input required value={form.contact} onChange={(e) => update("contact", e.target.value)} placeholder="Thiri Aung" />
            </label>
            <label className="field">
              Owner email
              <input
                type="email"
                required
                value={form.email}
                onChange={(e) => update("email", e.target.value)}
                placeholder="owner@example.com"
              />
            </label>
            <label className="field">
              Phone
              <input value={form.phone} onChange={(e) => update("phone", e.target.value)} placeholder="09 771 234 567" />
            </label>
            <label className="field">
              Fee %
              <input
                type="number"
                min="0"
                max="20"
                step="0.1"
                value={form.feePercent}
                onChange={(e) => update("feePercent", e.target.value)}
              />
            </label>
            <div style={{ display: "flex", alignItems: "flex-end" }}>
              <button className="btn primary" type="submit" disabled={busy} style={{ width: "100%" }}>
                {busy ? "Creating…" : "Create merchant"}
              </button>
            </div>
          </form>

          <p className="small muted" style={{ margin: 0 }}>
            New merchants start in review: orders are blocked until an operations user activates them.
          </p>

          {result ? <div className={`notice ${result.ok ? "ok" : "warn"} small`}>{result.text}</div> : null}
          {credentials ? (
            <div className="notice info small">
              <strong>Owner login — shown once</strong>
              <span>
                Email <span className="mono">{credentials.email}</span> · temporary password{" "}
                <span className="mono">{credentials.password}</span>
              </span>
            </div>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

export function MerchantStatus({ id, status }: { id: string; status: string }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);

  async function set(next: string) {
    setBusy(true);
    try {
      await fetch(`/api/merchants/${id}`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ action: "status", status: next }),
      });
      router.refresh();
    } finally {
      setBusy(false);
    }
  }

  if (status === "active") {
    return (
      <button className="btn small" type="button" disabled={busy} onClick={() => set("suspended")}>
        Suspend
      </button>
    );
  }
  return (
    <button className="btn small primary" type="button" disabled={busy} onClick={() => set("active")}>
      Activate
    </button>
  );
}
