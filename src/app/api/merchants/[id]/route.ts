import { NextResponse } from "next/server";
import { apiKeyPrefix, newApiKey, newWebhookSecret } from "@/lib/keys";
import { getStore, save } from "@/lib/store";
import { resendDelivery, sendTestEvent } from "@/lib/webhooks";

export const dynamic = "force-dynamic";

type Body = {
  action?: "rotateKey" | "rotateSecret" | "saveWebhook" | "test" | "resend";
  url?: string;
  enabled?: boolean;
  deliveryId?: string;
};

export async function POST(request: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  const merchant = getStore().merchants.find((m) => m.id === id);
  if (!merchant) return NextResponse.json({ ok: false, message: "Merchant not found" }, { status: 404 });

  let body: Body = {};
  try {
    body = (await request.json()) as Body;
  } catch {
    body = {};
  }

  switch (body.action) {
    case "rotateKey": {
      const apiKey = newApiKey();
      merchant.apiKey = apiKey;
      merchant.apiKeyPrefix = apiKeyPrefix(apiKey);
      merchant.apiKeyCreatedAt = new Date().toISOString();
      merchant.apiKeyLastUsedAt = undefined;
      save();
      return NextResponse.json({
        ok: true,
        message: "New API key created — the previous key stops working immediately",
        apiKey,
      });
    }

    case "rotateSecret": {
      merchant.webhookSecret = newWebhookSecret();
      save();
      return NextResponse.json({
        ok: true,
        message: "New signing secret created — update the endpoint before the next callback",
        webhookSecret: merchant.webhookSecret,
      });
    }

    case "saveWebhook": {
      const url = String(body.url ?? "").trim();
      if (url && !/^https?:\/\/[^\s]+$/i.test(url)) {
        return NextResponse.json(
          { ok: false, message: "Callback URL must start with http:// or https://" },
          { status: 400 },
        );
      }
      merchant.webhookUrl = url || undefined;
      merchant.webhookEnabled = Boolean(url) && body.enabled !== false;
      save();
      const message = !url
        ? "Callback URL cleared — no events will be sent"
        : merchant.webhookEnabled
          ? "Callback saved and enabled"
          : "Callback saved but paused";
      return NextResponse.json({ ok: true, message });
    }

    case "test": {
      if (!merchant.webhookUrl || !merchant.webhookEnabled) {
        return NextResponse.json(
          { ok: false, message: "Add and enable a callback URL before sending a test event" },
          { status: 400 },
        );
      }
      const delivery = await sendTestEvent(merchant);
      return NextResponse.json({
        ok: delivery.status === "delivered",
        message:
          delivery.status === "delivered"
            ? `Test event delivered (HTTP ${delivery.httpStatus ?? 200})`
            : `Test event failed: ${delivery.error ?? "endpoint did not accept the event"}`,
        delivery,
      });
    }

    case "resend": {
      if (!body.deliveryId) {
        return NextResponse.json({ ok: false, message: "deliveryId is required" }, { status: 400 });
      }
      const delivery = await resendDelivery(body.deliveryId);
      if (!delivery) return NextResponse.json({ ok: false, message: "Delivery not found" }, { status: 404 });
      return NextResponse.json({
        ok: delivery.status === "delivered",
        message:
          delivery.status === "delivered"
            ? `Resent — delivered (HTTP ${delivery.httpStatus ?? 200})`
            : `Resent — still failing: ${delivery.error ?? "endpoint did not accept the event"}`,
        delivery,
      });
    }

    default:
      return NextResponse.json({ ok: false, message: "Unknown action" }, { status: 400 });
  }
}
