import type { components } from "@teapremium/api-client";

export type StoreOrderCreatedView = components["schemas"]["StoreOrderCreatedView"];
export type StorePaymentInstructionsView = components["schemas"]["StorePaymentInstructionsView"];

export type OrderConfirmationItemSnapshot = {
  sku: string;
  productName: string;
  variantName: string | null;
  unitPriceVnd: number;
  quantity: number;
};

/**
 * Non-PII order confirmation snapshot stored in sessionStorage under
 * `tp_order_confirm:{orderCode}`. Strictly excludes customer name, phone,
 * email, shipping address, and notes. Also structured to support P3-18 GA4
 * purchase deduplication cleanly.
 */
export type OrderConfirmationSnapshot = {
  orderCode: string;
  status: string;
  totalVnd: number;
  paymentMethod: string;
  createdAtIso: string;
  items: OrderConfirmationItemSnapshot[];
  paymentInstructions: StorePaymentInstructionsView | null;
  purchaseEventSent?: boolean;
};

export function orderConfirmationStorageKey(orderCode: string): string {
  return `tp_order_confirm:${orderCode.trim()}`;
}

export function buildOrderConfirmationSnapshot(
  created: StoreOrderCreatedView,
  items: ReadonlyArray<OrderConfirmationItemSnapshot> = [],
  nowIso: string = new Date().toISOString()
): OrderConfirmationSnapshot {
  const safeItems: OrderConfirmationItemSnapshot[] = items.map((item) => ({
    sku: String(item.sku),
    productName: String(item.productName),
    variantName: item.variantName ? String(item.variantName) : null,
    unitPriceVnd: Number(item.unitPriceVnd) || 0,
    quantity: Number(item.quantity) || 0
  }));

  const safePayment: StorePaymentInstructionsView | null = created.paymentInstructions
    ? {
        bankName: String(created.paymentInstructions.bankName),
        accountNumber: String(created.paymentInstructions.accountNumber),
        accountName: String(created.paymentInstructions.accountName),
        amountVnd: Number(created.paymentInstructions.amountVnd) || 0,
        transferContent: String(created.paymentInstructions.transferContent),
        vietQrPayload: String(created.paymentInstructions.vietQrPayload),
        dueAt: String(created.paymentInstructions.dueAt)
      }
    : null;

  return {
    orderCode: String(created.orderCode),
    status: String(created.status),
    totalVnd: Number(created.totalVnd) || 0,
    paymentMethod: String(created.paymentMethod),
    createdAtIso: nowIso,
    items: safeItems,
    paymentInstructions: safePayment,
    purchaseEventSent: false
  };
}

export function saveOrderConfirmationSnapshot(
  snapshot: OrderConfirmationSnapshot,
  storage?: Pick<Storage, "setItem"> | null
): boolean {
  const target = storage ?? (typeof window !== "undefined" ? window.sessionStorage : null);
  if (!target) return false;
  try {
    target.setItem(orderConfirmationStorageKey(snapshot.orderCode), JSON.stringify(snapshot));
    return true;
  } catch {
    return false;
  }
}

export function readOrderConfirmationSnapshot(
  orderCode: string,
  storage?: Pick<Storage, "getItem"> | null
): OrderConfirmationSnapshot | null {
  const target = storage ?? (typeof window !== "undefined" ? window.sessionStorage : null);
  if (!target) return null;
  try {
    const raw = target.getItem(orderConfirmationStorageKey(orderCode));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return null;
    const rec = parsed as Record<string, unknown>;
    if (typeof rec.orderCode !== "string" || typeof rec.status !== "string" || typeof rec.paymentMethod !== "string") {
      return null;
    }
    const items: OrderConfirmationItemSnapshot[] = Array.isArray(rec.items)
      ? rec.items
          .filter((x): x is Record<string, unknown> => Boolean(x && typeof x === "object"))
          .map((item) => ({
            sku: typeof item.sku === "string" ? item.sku : "",
            productName: typeof item.productName === "string" ? item.productName : "",
            variantName: typeof item.variantName === "string" ? item.variantName : null,
            unitPriceVnd: Number(item.unitPriceVnd) || 0,
            quantity: Number(item.quantity) || 0
          }))
      : [];
    const pi =
      rec.paymentInstructions && typeof rec.paymentInstructions === "object"
        ? (rec.paymentInstructions as Record<string, unknown>)
        : null;
    const paymentInstructions: StorePaymentInstructionsView | null =
      pi && typeof pi.vietQrPayload === "string"
        ? {
            bankName: typeof pi.bankName === "string" ? pi.bankName : "",
            accountNumber: typeof pi.accountNumber === "string" ? pi.accountNumber : "",
            accountName: typeof pi.accountName === "string" ? pi.accountName : "",
            amountVnd: Number(pi.amountVnd) || 0,
            transferContent: typeof pi.transferContent === "string" ? pi.transferContent : "",
            vietQrPayload: pi.vietQrPayload,
            dueAt: typeof pi.dueAt === "string" ? pi.dueAt : ""
          }
        : null;
    return {
      orderCode: rec.orderCode,
      status: rec.status,
      totalVnd: Number(rec.totalVnd) || 0,
      paymentMethod: rec.paymentMethod,
      createdAtIso: typeof rec.createdAtIso === "string" ? rec.createdAtIso : "",
      items,
      paymentInstructions,
      purchaseEventSent: rec.purchaseEventSent === true
    };
  } catch {
    return null;
  }
}

/**
 * BR-SEO-94 purchase deduplication: marks `tp_order_confirm:{orderCode}` as already reported
 * so reloading the confirmation page never fires a duplicate `purchase` event.
 */
export function markOrderPurchaseEventSent(
  orderCode: string,
  storage?: Pick<Storage, "getItem" | "setItem"> | null
): boolean {
  const existing = readOrderConfirmationSnapshot(orderCode, storage);
  if (!existing) return false;
  if (existing.purchaseEventSent) return false;
  return saveOrderConfirmationSnapshot({ ...existing, purchaseEventSent: true }, storage);
}
