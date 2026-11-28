import { notFound } from "next/navigation";
import { isDemo } from "@/lib/env";
import { getChannelForProvider, getMerchant, getStore } from "@/lib/store";
import { Checkout } from "./checkout";

export const dynamic = "force-dynamic";

export default async function CheckoutPage({ params }: { params: Promise<{ ref: string }> }) {
  const { ref } = await params;
  const order = getStore().orders.find((o) => o.ref === ref);
  if (!order) notFound();

  const channel = getChannelForProvider(order.provider);
  const merchant = getMerchant(order.merchantId);

  return (
    <Checkout
      order={{
        ref: order.ref,
        amount: order.amount,
        provider: order.provider,
        description: order.description,
        status: order.status,
        createdAt: order.createdAt,
        expiresAt: order.expiresAt,
        attempts: order.payment.attempts,
        lastError: order.payment.lastError,
        senderPhone: order.payment.senderPhone,
        txnId: order.payment.txnId,
        verifiedAt: order.payment.verifiedAt,
        merchantName: merchant?.name ?? "Merchant",
      }}
      accountName={channel?.accountName ?? "Receiver account"}
      accountNo={channel?.accountNo ?? "—"}
      demo={isDemo()}
    />
  );
}
