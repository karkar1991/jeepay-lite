import { NextResponse } from "next/server";
import { badRequest, guard, tooMany } from "@/lib/api";
import { clientIp, rateLimit } from "@/lib/rate-limit";
import { createMerchant } from "@/lib/merchants";
import { getStore } from "@/lib/store";

export const dynamic = "force-dynamic";

export async function GET() {
  const store = getStore();
  return NextResponse.json({
    ok: true,
    merchants: store.merchants.map((m) => ({
      id: m.id,
      name: m.name,
      status: m.status,
      feePercent: m.feePercent,
      apiKeyPrefix: m.apiKeyPrefix,
      webhookUrl: m.webhookUrl ?? null,
      webhookEnabled: m.webhookEnabled,
    })),
  });
}

export async function POST(request: Request) {
  const guarded = await guard(request, { role: "ops" });
  if ("response" in guarded) return guarded.response;

  const limited = rateLimit("merchant-create", clientIp(request), 10, 60_000);
  if (!limited.ok) return tooMany(limited.retryAfter);

  let body: { name?: string; contact?: string; email?: string; phone?: string; feePercent?: number } = {};
  try {
    body = (await request.json()) as typeof body;
  } catch {
    body = {};
  }

  const name = String(body.name ?? "").trim();
  const contact = String(body.contact ?? "").trim();
  const email = String(body.email ?? "").trim().toLowerCase();
  if (!name) return badRequest("Merchant name is required");
  if (!contact) return badRequest("Contact name is required");
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return badRequest("A valid owner email is required");

  const store = getStore();
  if (store.users.some((u) => u.email.toLowerCase() === email)) {
    return badRequest("That email already has an account");
  }

  const created = createMerchant({ name, contact, email, phone: body.phone, feePercent: body.feePercent });

  return NextResponse.json({
    ok: true,
    message: "Merchant created in review — activate it once its receiver account is confirmed",
    merchant: {
      id: created.merchant.id,
      name: created.merchant.name,
      status: created.merchant.status,
      apiKeyPrefix: created.merchant.apiKeyPrefix,
    },
    ownerEmail: created.ownerEmail,
    // Shown once: the owner changes it at first sign-in.
    tempPassword: created.tempPassword,
  });
}
