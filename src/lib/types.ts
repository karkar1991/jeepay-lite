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
  /** Set when payer details were removed by the retention job. */
  redactedAt?: string;
};

export type TimelineEntry = {
  at: string;
  label: string;
  detail?: string;
};

export type RefundReasonCode =
  | "customer_cancelled"
  | "duplicate_charge"
  | "wrong_amount"
  | "undelivered"
  | "fraud_suspected"
  | "other";

export const REFUND_REASON_LABEL: Record<RefundReasonCode, string> = {
  customer_cancelled: "Customer cancelled the order",
  duplicate_charge: "Duplicate charge",
  wrong_amount: "Wrong amount charged",
  undelivered: "Goods or service not delivered",
  fraud_suspected: "Suspected fraud",
  other: "Other (see note)",
};

/**
 * One refund movement. Partial refunds are recorded individually so the ledger,
 * the fee reversal and the audit trail stay exact when money goes back in more
 * than one piece.
 */
export type Refund = {
  id: string;
  /** Refunded amount in MMK. */
  amount: number;
  /** Platform fee given back with this refund (proportional to the amount). */
  feeReversed: number;
  reasonCode: RefundReasonCode;
  note: string;
  at: string;
  by: string;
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
  /** Every refund issued against this order, oldest first. */
  refunds?: Refund[];
  /** Total refunded so far (MMK). Equals `amount` once fully refunded. */
  refundedAmount?: number;
};

/** Total already refunded, tolerant of stores written before partial refunds. */
export function refundedTotal(order: Order): number {
  if (typeof order.refundedAmount === "number") return order.refundedAmount;
  return (order.refunds ?? []).reduce((sum, refund) => sum + refund.amount, 0);
}

/** How much of this order can still be refunded (MMK). */
export function refundableAmount(order: Order): number {
  return Math.max(0, order.amount - refundedTotal(order));
}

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

export type MerchantStatus = "active" | "review" | "suspended";

export type Merchant = {
  id: string;
  name: string;
  contact: string;
  phone: string;
  status: MerchantStatus;
  feePercent: number;
  joinedAt: string;
  /** SHA-256 of the API key. The plaintext key is only returned once, at rotation. */
  apiKeyHash: string;
  apiKeyPrefix: string;
  apiKeyCreatedAt: string;
  apiKeyLastUsedAt?: string;
  /** Sealed (`enc:v1:…`) signing secret. Never exposed in full after rotation. */
  webhookSecret: string;
  webhookSecretHint: string;
  /** Sealed replacement secret, promoted after the rotation grace window. */
  webhookSecretPending?: string;
  webhookSecretPendingHint?: string;
  webhookSecretActivateAt?: string;
  /** Callback endpoint that receives signed payment events. */
  webhookUrl?: string;
  webhookEnabled: boolean;
};

export type UserRole = "ops" | "merchant";

export type User = {
  id: string;
  email: string;
  name: string;
  role: UserRole;
  /** Set for merchant-role users: the only merchant they can see. */
  merchantId?: string;
  active: boolean;
  passwordHash: string;
  passwordSalt: string;
  createdAt: string;
  lastLoginAt?: string;
};

export type Session = {
  id: string;
  userId: string;
  createdAt: string;
  expiresAt: string;
};

export type IdempotencyRecord = {
  merchantId: string;
  key: string;
  orderRef: string;
  createdAt: string;
};

export type LedgerEntryKind = "order_paid" | "order_refunded" | "adjustment";

/**
 * Double-entry ledger row. Money movements are recorded here (not derived from
 * order status) so balances and the platform revenue can be audited and
 * reconciled independently. `net` is the merchant's credit for the movement
 * (positive = money owed to the merchant, negative = money taken back).
 */
export type LedgerEntry = {
  id: string;
  at: string;
  merchantId: string;
  orderRef: string | null;
  kind: LedgerEntryKind;
  /** Set on refund rows: the refund movement this entry reverses. */
  refundId?: string;
  /** Gross order amount (MMK). */
  gross: number;
  /** Platform fee (MMK). */
  fee: number;
  /** Net to the merchant (gross - fee) for a payment; reversed on refund. */
  net: number;
  note?: string;
  by?: string;
};

export type StatementRowStatus = "unmatched" | "matched" | "ignored";

/**
 * One transfer line imported from a wallet/bank statement. Imported rows are the
 * independent record of money received; an order is only marked paid when a row
 * is matched to it (automatically or by operations).
 */
export type StatementRow = {
  id: string;
  importId: string;
  /** Null when the source file did not name the wallet; filled in on a match. */
  provider: Provider | null;
  amount: number;
  senderPhone: string;
  txnId: string;
  transferredAt: string;
  importedAt: string;
  status: StatementRowStatus;
  matchedOrderRef?: string;
  matchKind?: "auto" | "manual";
  matchedAt?: string;
  /** Why a row was closed without a payment (ops note). */
  resolution?: string;
  resolvedBy?: string;
};

export type StatementImport = {
  id: string;
  filename: string;
  rows: number;
  matched: number;
  unmatched: number;
  duplicates: number;
  importedAt: string;
  by: string;
};

export type AuditAction =
  | "auth.login"
  | "auth.login_failed"
  | "auth.logout"
  | "order.approve"
  | "order.reject"
  | "order.refund"
  | "channel.enable"
  | "channel.disable"
  | "channel.fee"
  | "channel.cap"
  | "merchant.rotate_key"
  | "merchant.rotate_secret"
  | "merchant.webhook_save"
  | "merchant.status"
  | "merchant.webhook_test"
  | "statement.match"
  | "statement.ignore";

export const AUDIT_ACTION_LABEL: Record<AuditAction, string> = {
  "auth.login": "Signed in",
  "auth.login_failed": "Failed sign-in",
  "auth.logout": "Signed out",
  "order.approve": "Approved a payment",
  "order.reject": "Rejected a payment",
  "order.refund": "Refunded a payment",
  "channel.enable": "Enabled a channel",
  "channel.disable": "Disabled a channel",
  "channel.fee": "Changed a channel fee",
  "channel.cap": "Changed a daily cap",
  "merchant.rotate_key": "Rotated an API key",
  "merchant.rotate_secret": "Rotated a webhook secret",
  "merchant.webhook_save": "Changed a callback URL",
  "merchant.status": "Changed a merchant status",
  "merchant.webhook_test": "Sent a test callback",
  "statement.match": "Matched a statement line",
  "statement.ignore": "Closed a statement line",
};

/**
 * Append-only record of who changed what. Money-moving and configuration
 * actions write one row per change so the console has an independent history
 * that does not depend on an order still existing.
 */
export type AuditEvent = {
  id: string;
  at: string;
  /** User email, or "system" for background jobs. */
  actor: string;
  role: "ops" | "merchant" | "system";
  action: AuditAction;
  targetType: "order" | "channel" | "merchant" | "statement" | "session";
  targetId: string;
  summary: string;
  detail?: string;
  ip?: string;
};

export type WebhookEvent = "order.paid" | "order.failed" | "order.refunded" | "webhook.test";

export type WebhookDelivery = {
  id: string;
  merchantId: string;
  orderRef: string | null;
  event: WebhookEvent;
  url: string;
  /** queued = waiting for the next attempt, delivered/failed = terminal. */
  status: "queued" | "delivered" | "failed";
  attempts: number;
  maxAttempts: number;
  nextAttemptAt?: string;
  lastAttemptAt?: string;
  httpStatus?: number;
  responseSnippet?: string;
  error?: string;
  signature?: string;
  /** Exact JSON body that is signed and posted on every attempt. */
  payload: string;
  createdAt: string;
};

export type Store = {
  orders: Order[];
  channels: Channel[];
  merchants: Merchant[];
  deliveries: WebhookDelivery[];
  users: User[];
  sessions: Session[];
  idempotency: IdempotencyRecord[];
  ledger: LedgerEntry[];
  statements: StatementRow[];
  statementImports: StatementImport[];
  audit: AuditEvent[];
  revision: number;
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

export const MERCHANT_STATUS_LABEL: Record<MerchantStatus, string> = {
  active: "Active",
  review: "In review",
  suspended: "Suspended",
};
