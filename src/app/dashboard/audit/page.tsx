import Link from "next/link";
import { redirect } from "next/navigation";
import { recentAudit } from "@/lib/audit";
import { getSessionUser } from "@/lib/auth";
import { dateTime } from "@/lib/format";
import { AUDIT_ACTION_LABEL, type AuditAction } from "@/lib/types";

export const dynamic = "force-dynamic";

const GROUPS: { value: string; label: string }[] = [
  { value: "", label: "All actions" },
  { value: "order.", label: "Payments and refunds" },
  { value: "channel.", label: "Payment setup" },
  { value: "merchant.", label: "Merchants and callbacks" },
  { value: "statement.", label: "Statement matching" },
  { value: "auth.", label: "Sign-ins" },
];

export default async function AuditPage({
  searchParams,
}: {
  searchParams: Promise<{ action?: string; actor?: string }>;
}) {
  const user = await getSessionUser();
  if (!user) redirect("/login");
  if (user.role !== "ops") redirect("/dashboard");

  const params = await searchParams;
  const action = params.action ?? "";
  const actor = params.actor ?? "";
  const events = recentAudit({ limit: 200, action: action || undefined, actor: actor || undefined });
  const filtered = Boolean(action || actor);

  return (
    <>
      <div className="page-head">
        <div>
          <h1>Audit log</h1>
          <p>Append-only record of money movements and configuration changes — newest first</p>
        </div>
        <div className="actions">
          {filtered ? (
            <Link className="btn small" href="/dashboard/audit">
              Clear filters
            </Link>
          ) : null}
        </div>
      </div>

      <div className="notice info">
        <strong>Independent history.</strong>
        <span>
          Every approve, reject, refund, cap, fee, key and callback change is written here with the signed-in account
          that made it. Rows are never edited or deleted by the console; the oldest entries roll off after 5,000 events.
        </span>
      </div>

      <form className="card" method="get" style={{ padding: 14 }}>
        <div className="inline-actions" style={{ alignItems: "flex-end", flexWrap: "wrap" }}>
          <label className="field" style={{ maxWidth: 240 }}>
            Action
            <select name="action" defaultValue={action}>
              {GROUPS.map((group) => (
                <option key={group.value} value={group.value}>
                  {group.label}
                </option>
              ))}
            </select>
          </label>
          <label className="field" style={{ maxWidth: 240 }}>
            Actor
            <input type="text" name="actor" defaultValue={actor} placeholder="ops@jeepay.local" />
          </label>
          <button className="btn small primary" type="submit">
            Filter
          </button>
          <span className="muted small" style={{ marginLeft: "auto" }}>
            {events.length} event{events.length === 1 ? "" : "s"}
          </span>
        </div>
      </form>

      <div className="card">
        <div className="card-body tight">
          {events.length === 0 ? (
            <div className="empty-state">
              No audit events yet. Approving a payment, issuing a refund or changing payment setup writes the first one.
            </div>
          ) : (
            <table>
              <thead>
                <tr>
                  <th>When</th>
                  <th>Actor</th>
                  <th>Action</th>
                  <th>Target</th>
                  <th>Detail</th>
                  <th>IP</th>
                </tr>
              </thead>
              <tbody>
                {events.map((event) => (
                  <tr key={event.id}>
                    <td className="muted small" style={{ whiteSpace: "nowrap" }}>
                      {dateTime(event.at)}
                    </td>
                    <td>
                      <span className="mono small">{event.actor}</span>
                      <div className="muted small">{event.role}</div>
                    </td>
                    <td>
                      {AUDIT_ACTION_LABEL[event.action as AuditAction] ?? event.action}
                      <div className="muted small mono">{event.action}</div>
                    </td>
                    <td className="mono small">{event.targetId}</td>
                    <td>
                      {event.summary}
                      {event.detail ? <div className="muted small">{event.detail}</div> : null}
                    </td>
                    <td className="muted small mono">{event.ip ?? "—"}</td>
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
