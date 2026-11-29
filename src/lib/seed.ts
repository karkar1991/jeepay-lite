import { hashApiKey, newPasswordHash, seal, secretHint } from "./crypto";
import { dayKey, normalizePhone } from "./format";
import { apiKeyPrefix, newApiKey, newWebhookSecret } from "./keys";
import type {
  Channel,
  Merchant,
  Order,
  OrderStatus,
  Provider,
  StatementImport,
  StatementRow,
  Store,
  User,
} from "./types";

/** Deterministic PRNG so the demo dataset is stable between restarts. */
function mulberry32(seed: number) {
  let a = seed;
  return function next() {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

type SeedMerchant = Omit<
  Merchant,
  | "apiKeyHash"
  | "apiKeyPrefix"
  | "apiKeyCreatedAt"
  | "webhookSecret"
  | "webhookSecretHint"
  | "webhookEnabled"
> & { webhookEnabled?: boolean };

const MERCHANT_SEEDS: SeedMerchant[] = [
  {
    id: "m_curment",
    name: "Curment Store",
    contact: "Thiri Aung",
    phone: "09 771 234 567",
    status: "active",
    feePercent: 1.8,
    joinedAt: "2025-06-14T03:00:00.000Z",
    webhookUrl: "https://example.com/webhooks/curpay",
    webhookEnabled: true,
  },
  {
    id: "m_northstar",
    name: "Northstar Coffee",
    contact: "Ko Min Khant",
    phone: "09 250 118 442",
    status: "active",
    feePercent: 2.2,
    joinedAt: "2025-09-02T03:00:00.000Z",
    webhookUrl: "https://merchant.example.com/curpay/webhook",
    webhookEnabled: false,
  },
  {
    id: "m_lantern",
    name: "Lantern Books",
    contact: "Su Myat Noe",
    phone: "09 970 004 118",
    status: "active",
    feePercent: 1.5,
    joinedAt: "2026-01-19T03:00:00.000Z",
  },
  {
    id: "m_phoenix",
    name: "Phoenix Mobile",
    contact: "Zaw Lin Htet",
    phone: "09 421 887 331",
    status: "review",
    feePercent: 2.5,
    joinedAt: "2026-10-27T03:00:00.000Z",
  },
  {
    id: "m_mandalay",
    name: "Mandalay Grocery",
    contact: "Nway Oo",
    phone: "09 664 220 907",
    status: "active",
    feePercent: 1.9,
    joinedAt: "2026-03-08T03:00:00.000Z",
  },
];

const MERCHANTS: Merchant[] = MERCHANT_SEEDS.map((seed) => {
  const apiKey = newApiKey();
  const secret = newWebhookSecret();
  return {
    ...seed,
    apiKeyHash: hashApiKey(apiKey),
    apiKeyPrefix: apiKeyPrefix(apiKey),
    apiKeyCreatedAt: seed.joinedAt,
    webhookSecret: seal(secret),
    webhookSecretHint: secretHint(secret),
    webhookEnabled: seed.webhookEnabled ?? Boolean(seed.webhookUrl),
  };
});

/** Demo password for the seeded accounts (shown on the login page in demo mode). */
export const DEMO_PASSWORD = "demo1234";

const USERS: User[] = [
  {
    id: "u_ops",
    email: "ops@jeepay.local",
    name: "May Thu",
    role: "ops",
    active: true,
    createdAt: "2025-01-05T03:00:00.000Z",
    ...newPasswordHash(DEMO_PASSWORD),
  },
  {
    id: "u_curment",
    email: "curment@jeepay.local",
    name: "Thiri Aung",
    role: "merchant",
    merchantId: "m_curment",
    active: true,
    createdAt: "2025-06-14T03:00:00.000Z",
    ...newPasswordHash(DEMO_PASSWORD),
  },
];

const CHANNELS: Channel[] = [
  {
    id: "ch_kbzpay",
    provider: "KBZPay",
    label: "KBZPay wallet",
    accountName: "Karkar Digital Co., Ltd",
    accountNo: "09 771 234 567",
    enabled: true,
    feePercent: 1.8,
    minAmount: 1000,
    maxAmount: 500000,
    dailyCap: 5000000,
    settlement: "T+1 manual",
    mode: "Manual verification",
  },
  {
    id: "ch_wave",
    provider: "Wave",
    label: "Wave Money",
    accountName: "Karkar Digital Co., Ltd",
    accountNo: "09 250 118 442",
    enabled: true,
    feePercent: 1.2,
    minAmount: 1000,
    maxAmount: 300000,
    dailyCap: 3000000,
    settlement: "T+1 manual",
    mode: "Manual verification",
  },
  {
    id: "ch_aya",
    provider: "AYA",
    label: "AYA Pay",
    accountName: "Karkar Digital Co., Ltd",
    accountNo: "09 970 004 118",
    enabled: true,
    feePercent: 2,
    minAmount: 2000,
    maxAmount: 400000,
    dailyCap: 4000000,
    settlement: "T+2 manual",
    mode: "Manual verification",
  },
];

const PROVIDERS: Provider[] = ["KBZPay", "Wave", "AYA"];
const DESCRIPTIONS = [
  "Cart checkout — 2 items",
  "Invoice INV-2041",
  "Top-up — mobile data",
  "Order #88213 delivery fee",
  "Monthly subscription",
  "POS counter payment",
  "Gift card — 50k",
];

function ref(rand: () => number): string {
  const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ0123456789";
  const chunk = (len: number) =>
    Array.from({ length: len }, () => alphabet[Math.floor(rand() * alphabet.length)]).join("");
  return `CUR-${chunk(7)}-${chunk(4)}`;
}

function phone(rand: () => number): string {
  const tail = Array.from({ length: 8 }, () => Math.floor(rand() * 10)).join("");
  return `09${Math.floor(rand() * 2) === 0 ? "7" : "9"}${tail}`.slice(0, 11);
}

function txnId(rand: () => number): string {
  return (
    "5" +
    Array.from({ length: 11 }, () => Math.floor(rand() * 10)).join("")
  );
}

/** A pending order the user can open on the demo checkout page. */
export const SAMPLE_ORDER_REF = "CUR-MW39GAT6-8F3D";

export function seedStore(now = new Date()): Store {
  const rand = mulberry32(20261128);
  const orders: Order[] = [];
  const usedRefs = new Set<string>();

  for (let dayOffset = 74; dayOffset >= 0; dayOffset--) {
    const base = new Date(now.getTime() - dayOffset * 86400000);
    const weekday = base.getUTCDay();
    const perDay = 6 + Math.floor(rand() * 14) + (weekday === 0 || weekday === 6 ? 0 : 4);

    for (let i = 0; i < perDay; i++) {
      let orderRef = ref(rand);
      while (usedRefs.has(orderRef)) orderRef = ref(rand);
      usedRefs.add(orderRef);

      const provider = PROVIDERS[Math.floor(rand() * PROVIDERS.length)];
      const channel = CHANNELS.find((c) => c.provider === provider)!;
      const amount = (2 + Math.floor(rand() * 40)) * 2500;
      const fee = Math.round(amount * (provider === "Wave" ? 0.012 : provider === "KBZPay" ? 0.018 : 0.02));

      const created = new Date(
        base.getTime() - 12 * 3600000 + Math.floor(rand() * 20 * 3600000),
      );
      const roll = rand();
      let status: OrderStatus = "successful";
      if (roll > 0.62) status = "successful";
      else if (roll > 0.48) status = "pending";
      else if (roll > 0.38) status = "expired";
      else if (roll > 0.3) status = "failed";
      else if (roll > 0.26) status = "awaiting_verification";
      else status = "successful";

      if (rand() > 0.94) status = "refunded";

      const senderPhone = phone(rand);
      const txn = txnId(rand);
      const paid = new Date(created.getTime() + Math.floor(rand() * 9 * 60000));

      const timeline: Order["timeline"] = [
        { at: created.toISOString(), label: "Order created", detail: `${provider} · ${channel.accountNo}` },
        { at: created.toISOString(), label: "Checkout opened" },
      ];

      const payment: Order["payment"] = { attempts: 0 };

      if (status === "awaiting_verification" || status === "successful" || status === "refunded" || status === "failed") {
        if (status !== "failed") {
          payment.senderPhone = senderPhone;
          payment.txnId = txn;
          payment.recordedAt = paid.toISOString();
          payment.attempts = 1;
          timeline.push({
            at: paid.toISOString(),
            label: "Payer recorded a transfer",
            detail: `${senderPhone} · txn …${txn.slice(-5)}`,
          });
        }
      }

      if (status === "successful" || status === "refunded") {
        const verified = new Date(paid.getTime() + Math.floor(rand() * 4 * 60000));
        payment.verifiedAt = verified.toISOString();
        payment.verifiedBy = "auto";
        timeline.push({
          at: verified.toISOString(),
          label: "Payment verified",
          detail: "Sender number and transaction digits matched",
        });
      }

      if (status === "failed") {
        payment.attempts = 3;
        payment.lastError = "Verification attempts exhausted — sender number did not match";
        timeline.push({
          at: new Date(created.getTime() + 12 * 60000).toISOString(),
          label: "Payment failed",
          detail: payment.lastError,
        });
      }

      if (status === "expired") {
        timeline.push({ at: new Date(created.getTime() + 30 * 60000).toISOString(), label: "Order expired" });
      }

      const order: Order = {
        ref: orderRef,
        merchantId: MERCHANTS[Math.floor(rand() * MERCHANTS.length)].id,
        provider,
        amount,
        fee,
        status,
        createdAt: created.toISOString(),
        updatedAt: timeline[timeline.length - 1].at,
        expiresAt: new Date(created.getTime() + 30 * 60000).toISOString(),
        description: DESCRIPTIONS[Math.floor(rand() * DESCRIPTIONS.length)],
        payment,
        timeline,
      };

      if (status === "refunded") {
        const refundAt = new Date(paid.getTime() + 86400000 + Math.floor(rand() * 3600000));
        order.refunds = [
          {
            id: `rf_seed_${orderRef}`,
            amount,
            feeReversed: fee,
            reasonCode: "customer_cancelled",
            note: "Customer cancelled the order",
            at: refundAt.toISOString(),
            by: "Ops · May Thu",
          },
        ];
        order.refundedAmount = amount;
        timeline.push({
          at: refundAt.toISOString(),
          label: "Refund issued",
          detail: "Customer cancelled the order",
        });
        order.updatedAt = refundAt.toISOString();
      }

      orders.push(order);
    }
  }

  // Fresh demo order used by the "Open demo checkout" link on the dashboard.
  const sampleCreated = new Date(now.getTime() - 4 * 60000);
  orders.push({
    ref: SAMPLE_ORDER_REF,
    merchantId: "m_curment",
    provider: "KBZPay",
    amount: 58500,
    fee: 1053,
    status: "pending",
    createdAt: sampleCreated.toISOString(),
    updatedAt: sampleCreated.toISOString(),
    expiresAt: new Date(sampleCreated.getTime() + 30 * 60000).toISOString(),
    description: "Cart checkout — 2 items",
    payment: { attempts: 0 },
    timeline: [
      { at: sampleCreated.toISOString(), label: "Order created", detail: "KBZPay · 09 771 234 567" },
      { at: sampleCreated.toISOString(), label: "Checkout opened" },
    ],
  });

  // A couple of orders sitting in the ops verification queue right now.
  for (let i = 0; i < 3; i++) {
    const created = new Date(now.getTime() - (30 + i * 25) * 60000);
    const provider = PROVIDERS[i % PROVIDERS.length];
    const channel = CHANNELS.find((c) => c.provider === provider)!;
    const amount = (6 + i * 4) * 12500;
    const sender = phone(rand);
    const txn = txnId(rand);
    orders.push({
      ref: `CUR-QUEUE${i + 1}-${String(1000 + i * 37)}`,
      merchantId: MERCHANTS[i % MERCHANTS.length].id,
      provider,
      amount,
      fee: Math.round(amount * (channel.feePercent / 100)),
      status: "awaiting_verification",
      createdAt: created.toISOString(),
      updatedAt: created.toISOString(),
      expiresAt: new Date(created.getTime() + 45 * 60000).toISOString(),
      description: DESCRIPTIONS[(i + 2) % DESCRIPTIONS.length],
      payment: {
        attempts: 1,
        senderPhone: sender,
        txnId: txn,
        recordedAt: created.toISOString(),
      },
      timeline: [
        { at: created.toISOString(), label: "Order created", detail: `${provider} · ${channel.accountNo}` },
        {
          at: created.toISOString(),
          label: "Payer recorded a transfer",
          detail: `${sender} · txn …${txn.slice(-5)}`,
        },
      ],
    });
  }

  orders.sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1));

  // A small imported statement so the statement-matching page has data: one
  // line already matched to a settled order and one genuine exception.
  const seedImportId = "sim_seed0001";
  const importedAt = new Date(now.getTime() - 3 * 3600000).toISOString();
  const donor = orders.find((o) => o.status === "successful" && o.payment.txnId && o.payment.senderPhone);
  const statements: StatementRow[] = [];
  if (donor) {
    statements.push({
      id: "stm_seed0001",
      importId: seedImportId,
      provider: donor.provider,
      amount: donor.amount,
      senderPhone: normalizePhone(donor.payment.senderPhone ?? ""),
      txnId: donor.payment.txnId ?? "",
      transferredAt: donor.payment.recordedAt ?? donor.createdAt,
      importedAt,
      status: "matched",
      matchedOrderRef: donor.ref,
      matchKind: "auto",
      matchedAt: donor.payment.verifiedAt ?? donor.updatedAt,
    });
  }
  statements.push({
    id: "stm_seed0002",
    importId: seedImportId,
    provider: "Wave",
    amount: 387500,
    senderPhone: "09771234567",
    txnId: "529384756102",
    transferredAt: new Date(now.getTime() - 95 * 60000).toISOString(),
    importedAt,
    status: "unmatched",
  });

  const statementImports: StatementImport[] = [
    {
      id: seedImportId,
      filename: "wave-statement-demo.csv",
      rows: statements.length,
      matched: donor ? 1 : 0,
      unmatched: donor ? 1 : 2,
      duplicates: 0,
      importedAt,
      by: "May Thu",
    },
  ];

  return {
    orders,
    channels: CHANNELS,
    merchants: MERCHANTS,
    deliveries: [],
    users: USERS,
    sessions: [],
    idempotency: [],
    ledger: [],
    statements,
    statementImports,
    audit: [],
    revision: 1,
  };
}

export function seedDayKeys(now = new Date()): string[] {
  return Array.from({ length: 7 }, (_, i) => dayKey(new Date(now.getTime() - i * 86400000)));
}
