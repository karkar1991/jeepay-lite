import { NextResponse } from "next/server";
import { badRequest, forbidden, guard, tooMany } from "@/lib/api";
import { recordAudit } from "@/lib/audit";
import { canSeeMerchant } from "@/lib/auth";
import { SECRET_GRACE_HOURS } from "@/lib/env";
import { activateWebhookSecret, rotateApiKey, setMerchantStatus, stageWebhookSecret } from "@/lib/merchants";
import { rateLimit } from "@/lib/rate-limit";
import { getStore, save } from "@/lib/store";
import { resendDelivery, sendTestEvent } from "@/lib/webhooks";

export const dynamic = "force-dynamic";

type Body = {
  action?: "rotateKey" | "rotateSecret" | "activateSecret" | "saveWebhook" | "test" | "resend" | "status";
  url?: string;
  enabled?: boolean;
  immediate?: boolean;
  deliveryId?: string;
  status?: string;
};

/** Merchant metadata and the last deliveries, scoped to the signed-in account. */
export async function GET(request: Request, ctx: { params: Promise<{ id: string }> }) {
  const guarded = await guard(request);
  if ("response" in guarded) return guarded.response;
  const { user } = guarded;

  const { id } = await ctx.params;
  if (!canSeeMerchant(user, id)) return forbidden("This merchant belongs to another account");

  const store = getStore();
  const merchant = store.merchants.find((m) => m.id === id);
  if (!merchant) return NextResponse.json({ ok: false, message: "Merchant not found" }, { status: 404 });

  return NextResponse.json({
    ok: true,
    merchant: {
      id: merchant.id,
      name: merchant.name,
      status: merchant.status,
      apiKeyPrefix: merchant.apiKeyPrefix,
      apiKeyCreatedAt: merchant.apiKeyCreatedAt,
      apiKeyLastUsedAt: merchant.apiKeyLastUsedAt ?? null,
      webhookUrl: merchant.webhookUrl ?? null,
      webhookEnabled: merchant.webhookEnabled,
      webhookSecretHint: merchant.webhookSecretHint,
      pendingSecretHint: merchant.webhookSecretPendingHint ?? null,
      pendingActivateAt: merchant.webhookSecretActivateAt ?? null,
    },
    deliveries: store.deliveries
      .filter((d) => d.merchantId === merchant.id)
      .slice(0, 20)
      .map((d) => ({
        id: d.id,
        event: d.event,
        orderRef: d.orderRef,
        status: d.status,
        attempts: d.attempts,
        maxAttempts: d.maxAttempts,
        httpStatus: d.httpStatus ?? null,
        error: d.error ?? null,
        nextAttemptAt: d.nextAttemptAt ?? null,
        createdAt: d.createdAt,
      })),
  });
}

export async function POST(request: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  const guarded = await guard(request);
  if ("response" in guarded) return guarded.response;
  const { user } = guarded;

  if (!canSeeMerchant(user, id)) return forbidden("This merchant belongs to another account");

  const limited = rateLimit("merchant-ops", user.id, 60, 60_000);
  if (!limited.ok) return tooMany(limited.retryAfter);

  const merchant = getStore().merchants.find((m) => m.id === id);
  if (!merchant) return NextResponse.json({ ok: false, message: "Merchant not found" }, { status: 404 });

  let body: Body = {};
  try {
    body = (await request.json()) as Body;
  } catch {
    body = {};
  }

  const log = (action: Parameters<typeof recordAudit>[0]["action"], summary: string, detail?: string) =>
    recordAudit({
      actor: user.email,
      role: user.role,
      action,
      targetType: "merchant",
      targetId: merchant.id,
      summary,
      detail,
    });

  switch (body.action) {
    case "rotateKey": {
      const apiKey = rotateApiKey(merchant.id);
      if (!apiKey) return badRequest("Could not rotate the key");
      log("merchant.rotate_key", `Rotated the API key for ${merchant.name}`);
      return NextResponse.json({
        ok: true,
        message: "New API key created — copy it now, it is not shown again. The previous key stops working.",
        apiKey,
      });
    }

    case "rotateSecret": {
      if (body.immediate) {
        const staged = stageWebhookSecret(merchant.id, 0);
        if (!staged) return badRequest("Could not rotate the secret");
        const activated = activateWebhookSecret(merchant.id);
        log("merchant.rotate_secret", `Replaced the webhook secret for ${merchant.name} (immediate)`);
        return NextResponse.json({
          ok: true,
          message: "Signing secret replaced — copy it now and update the endpoint immediately",
          webhookSecret: staged.secret,
          previousHint: activated?.previousHint ?? null,
        });
      }
      const staged = stageWebhookSecret(merchant.id, SECRET_GRACE_HOURS);
      if (!staged) return badRequest("Could not rotate the secret");
      log("merchant.rotate_secret", `Staged a new webhook secret for ${merchant.name}`, `${SECRET_GRACE_HOURS}h grace window`);
      return NextResponse.json({
        ok: true,
        message:
          "New signing secret created. Callbacks keep signing with the current one until the grace window ends, so you can deploy it safely.",
        webhookSecret: staged.secret,
        activateAt: staged.activateAt,
        graceHours: SECRET_GRACE_HOURS,
      });
    }

    case "activateSecret": {
      const activated = activateWebhookSecret(merchant.id);
      if (!activated) return badRequest("There is no pending secret to activate");
      log("merchant.rotate_secret", `Activated the pending webhook secret for ${merchant.name}`);
      return NextResponse.json({
        ok: true,
        message: "The new signing secret is active now",
        previousHint: activated.previousHint,
      });
    }

    case "saveWebhook": {
      const url = String(body.url ?? "").trim();
      if (url && !/^https?:\/\/[^\s]+$/i.test(url)) {
        return badRequest("Callback URL must start with http:// or https://");
      }
      merchant.webhookUrl = url || undefined;
      merchant.webhookEnabled = Boolean(url) && body.enabled !== false;
      save();
      log(
        "merchant.webhook_save",
        url
          ? `Callback ${merchant.webhookEnabled ? "saved and enabled" : "saved but paused"}`
          : "Callback URL cleared",
        url || "no events will be sent",
      );
      const message = !url
        ? "Callback URL cleared — no events will be sent"
        : merchant.webhookEnabled
          ? "Callback saved and enabled"
          : "Callback saved but paused";
      return NextResponse.json({ ok: true, message });
    }

    case "test": {
      if (!merchant.webhookUrl || !merchant.webhookEnabled) {
        return badRequest("Add and enable a callback URL before sending a test event");
      }
      const delivery = await sendTestEvent(merchant);
      log(
        "merchant.webhook_test",
        `Sent a test callback (${delivery.status === "delivered" ? "delivered" : "failed"})`,
        delivery.error,
      );
      return NextResponse.json({
        ok: delivery.status === "delivered",
        message:
          delivery.status === "delivered"
            ? `Test event delivered (HTTP ${delivery.httpStatus ?? 200})`
            : `Test event failed: ${delivery.error ?? "endpoint did not accept the event"}`,
        delivery: publicDelivery(delivery),
      });
    }

    case "resend": {
      if (!body.deliveryId) return badRequest("deliveryId is required");
      const delivery = await resendDelivery(body.deliveryId);
      if (!delivery) return NextResponse.json({ ok: false, message: "Delivery not found" }, { status: 404 });
      return NextResponse.json({
        ok: delivery.status === "delivered",
        message:
          delivery.status === "delivered"
            ? `Resent — delivered (HTTP ${delivery.httpStatus ?? 200})`
            : `Resent — still failing: ${delivery.error ?? "endpoint did not accept the event"}`,
        delivery: publicDelivery(delivery),
      });
    }

    case "status": {
      if (user.role !== "ops") return forbidden("Only operations can change merchant status");
      const status = String(body.status ?? "");
      if (!setMerchantStatus(merchant.id, status)) return badRequest("status must be active, review or suspended");
      log("merchant.status", `Set ${merchant.name} to ${status}`);
      return NextResponse.json({ ok: true, message: `${merchant.name} is now ${status}` });
    }

    default:
      return badRequest("Unknown action");
  }
}

function publicDelivery(delivery: {
  id: string;
  event: string;
  status: string;
  attempts: number;
  maxAttempts: number;
  httpStatus?: number;
  error?: string;
  nextAttemptAt?: string;
}) {
  return {
    id: delivery.id,
    event: delivery.event,
    status: delivery.status,
    attempts: delivery.attempts,
    maxAttempts: delivery.maxAttempts,
    httpStatus: delivery.httpStatus ?? null,
    error: delivery.error ?? null,
    nextAttemptAt: delivery.nextAttemptAt ?? null,
  };
}
