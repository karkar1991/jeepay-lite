import { randomBytes } from "node:crypto";
import { getStore, save } from "./store";
import type { AuditAction, AuditEvent } from "./types";

const MAX_AUDIT = 5000;

export type AuditInput = {
  actor: string;
  role: AuditEvent["role"];
  action: AuditAction;
  targetType: AuditEvent["targetType"];
  targetId: string;
  summary: string;
  detail?: string;
  ip?: string;
};

function newAuditId(): string {
  return `aud_${randomBytes(8).toString("hex")}`;
}

/**
 * Appends one audit row. The list is capped (oldest dropped) so the JSON store
 * cannot grow without bound; the console shows the newest entries first.
 */
export function recordAudit(input: AuditInput): AuditEvent {
  const store = getStore();
  const event: AuditEvent = {
    id: newAuditId(),
    at: new Date().toISOString(),
    actor: input.actor.trim() || "unknown",
    role: input.role,
    action: input.action,
    targetType: input.targetType,
    targetId: input.targetId,
    summary: input.summary,
    detail: input.detail?.trim() || undefined,
    ip: input.ip,
  };
  store.audit.unshift(event);
  if (store.audit.length > MAX_AUDIT) store.audit.length = MAX_AUDIT;
  save();
  return event;
}

export function recentAudit(options: { limit?: number; action?: string; actor?: string } = {}): AuditEvent[] {
  const limit = Math.min(Math.max(1, options.limit ?? 100), 500);
  const action = options.action?.trim();
  const actor = options.actor?.trim().toLowerCase();
  return getStore()
    .audit.filter(
      (event) =>
        (!action || event.action.startsWith(action)) &&
        (!actor || event.actor.toLowerCase().includes(actor)),
    )
    .slice(0, limit);
}
