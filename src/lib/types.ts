export type Provider = "KBZPay" | "Wave" | "AYA";

export type OrderStatus =
  | "pending"
  | "awaiting_verification"
  | "successful"
  | "failed"
  | "expired"
  | "refunded";

export type PaymentDetails = {
  senderPhone?: string;
  txnId?: string;
  recordedAt?: string;
  verifiedAt?: string;
  attempts: number;
  lastError?: string;
  verifiedBy?: "auto" | "ops";
  note?: string;
};

export type TimelineEntry = {
  at: string;
  label: string;
  detail?: string;
};

export type Order = {
  ref: string;
  merchantId: string;
  provider: Provider;
  amount: number;
  fee: number;
  status: OrderStatus;
  createdAt: string;
  updatedAt: string;
  expiresAt: string;
  description: string;
  returnUrl?: string;
  payment: PaymentDetails;
  timeline: TimelineEntry[];
  refund?: { amount: number; at: string; reason: string; by: string };
};

export type Channel = {
  id: string;
  provider: Provider;
  label: string;
  accountName: string;
  accountNo: string;
  enabled: boolean;
  feePercent: number;
  minAmount: number;
  maxAmount: number;
  dailyCap: number;
  settlement: string;
  mode: "Manual verification" | "Sandbox";
};

export type Merchant = {
  id: string;
  name: string;
  contact: string;
  phone: string;
  status: "active" | "review" | "suspended";
  feePercent: number;
  joinedAt: string;
  /** Merchant API key, sent as `x-api-key` when the merchant creates or reads its orders. */
  apiKey: string;
  apiKeyPrefix: string;
  apiKeyCreatedAt: string;
  apiKeyLastUsedAt?: string;
  /** Callback endpoint that receives signed payment events. */
  webhookUrl?: string;
  webhookSecret: string;
  webhookEnabled: boolean;
};

export type WebhookEvent = "order.paid" | "order.failed" | "order.refunded" | "webhook.test";

export type WebhookDelivery = {
  id: string;
  merchantId: string;
  orderRef: string | null;
  event: WebhookEvent;
  url: string;
  status: "delivered" | "failed";
  attempts: number;
  httpStatus?: number;
  responseSnippet?: string;
  error?: string;
  signature: string;
  /** Exact JSON body that was signed and posted. */
  payload: string;
  createdAt: string;
  finishedAt: string;
};

export type Store = {
  orders: Order[];
  channels: Channel[];
  merchants: Merchant[];
  deliveries: WebhookDelivery[];
};

export const STATUS_LABEL: Record<OrderStatus, string> = {
  pending: "Pending payment",
  awaiting_verification: "Awaiting verification",
  successful: "Successful",
  failed: "Failed",
  expired: "Expired",
  refunded: "Refunded",
};

export const PROVIDERS: Provider[] = ["KBZPay", "Wave", "AYA"];
