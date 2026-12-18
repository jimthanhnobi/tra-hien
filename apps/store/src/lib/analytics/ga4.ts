import type { PublicSettings } from "@/lib/server-api";

/**
 * Matches backend `SettingsCatalog.Ga4MeasurementIdPattern` (`^G-[A-Z0-9]{4,20}$`).
 * Prevents script URL injection and rejects arbitrary characters/whitespace.
 */
const GA4_MEASUREMENT_ID_PATTERN = /^G-[A-Z0-9]{4,20}$/;
const MAX_TEXT_LENGTH = 160;

export const GA4_ECOMMERCE_EVENTS = [
  "view_item_list",
  "select_item",
  "view_item",
  "add_to_cart",
  "remove_from_cart",
  "begin_checkout",
  "add_shipping_info",
  "add_payment_info",
  "purchase"
] as const;

export type Ga4EcommerceEventName = (typeof GA4_ECOMMERCE_EVENTS)[number];

export type ConsentModeV2Payload = {
  analytics_storage: "granted" | "denied";
  ad_storage: "denied";
  ad_user_data: "denied";
  ad_personalization: "denied";
};

export type Ga4ItemInput = {
  itemId: string;
  itemName: string;
  itemVariant?: string | null;
  price: number;
  quantity?: number;
  index?: number;
  itemListId?: string | null;
  itemListName?: string | null;
};

export type Ga4EcommerceItem = {
  item_id: string;
  item_name: string;
  item_variant?: string;
  price: number;
  quantity: number;
  index?: number;
  item_list_id?: string;
  item_list_name?: string;
};

export type Ga4ViewItemListParams = {
  item_list_id: string;
  item_list_name: string;
  items: Ga4EcommerceItem[];
};

export type Ga4SelectItemParams = {
  item_list_id: string;
  item_list_name: string;
  items: Ga4EcommerceItem[];
};

export type Ga4ValueItemsParams = {
  currency: "VND";
  value: number;
  items: Ga4EcommerceItem[];
};

export type Ga4AddShippingInfoParams = {
  currency: "VND";
  value: number;
  shipping_tier: "free_shipping" | "standard_flat_rate";
  items: Ga4EcommerceItem[];
};

export type Ga4AddPaymentInfoParams = {
  currency: "VND";
  value: number;
  payment_type: "bank_transfer" | "cod";
  items: Ga4EcommerceItem[];
};

export type Ga4PurchaseParams = {
  transaction_id: string;
  value: number;
  currency: "VND";
  items: Ga4EcommerceItem[];
};

export type Ga4EventPayloadMap = {
  view_item_list: Ga4ViewItemListParams;
  select_item: Ga4SelectItemParams;
  view_item: Ga4ValueItemsParams;
  add_to_cart: Ga4ValueItemsParams;
  remove_from_cart: Ga4ValueItemsParams;
  begin_checkout: Ga4ValueItemsParams;
  add_shipping_info: Ga4AddShippingInfoParams;
  add_payment_info: Ga4AddPaymentInfoParams;
  purchase: Ga4PurchaseParams;
};

export function sanitizeGa4MeasurementId(raw: string | null | undefined): string | null {
  if (!raw || typeof raw !== "string") return null;
  const trimmed = raw.trim();
  if (!GA4_MEASUREMENT_ID_PATTERN.test(trimmed)) return null;
  return trimmed;
}

/**
 * Runtime GA4 Measurement ID resolver (never baked via NEXT_PUBLIC_*):
 * 1. Primary: `PublicSettings.seo.ga4MeasurementId` (from `P3-09`).
 * 2. Fallback: runtime `process.env.GA4_MEASUREMENT_ID`.
 */
export function resolveGa4MeasurementId(
  settings: PublicSettings | null | undefined,
  envFallback: string | undefined = process.env.GA4_MEASUREMENT_ID
): string | null {
  const fromSettings = sanitizeGa4MeasurementId(settings?.seo?.ga4MeasurementId);
  if (fromSettings) return fromSettings;
  return sanitizeGa4MeasurementId(envFallback);
}

export function buildConsentModeV2Payload(analyticsGranted: boolean): ConsentModeV2Payload {
  return {
    analytics_storage: analyticsGranted ? "granted" : "denied",
    ad_storage: "denied",
    ad_user_data: "denied",
    ad_personalization: "denied"
  };
}

function sanitizeText(raw: string | null | undefined): string {
  if (!raw || typeof raw !== "string") return "";
  return raw
    .replace(/[\u0000-\u001F\u007F]+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, MAX_TEXT_LENGTH);
}

function sanitizeMoney(raw: number): number {
  if (!Number.isFinite(raw) || raw < 0) return 0;
  return Math.round(raw);
}

function sanitizeQuantity(raw: number | undefined): number {
  if (typeof raw !== "number" || !Number.isFinite(raw) || raw < 1) return 1;
  return Math.floor(raw);
}

/**
 * Strictly allowlists item fields per BR-SEO-94 — zero PII fields can ever pass through.
 */
export function buildGa4Item(input: Ga4ItemInput): Ga4EcommerceItem {
  const item: Ga4EcommerceItem = {
    item_id: sanitizeText(input.itemId) || "unknown",
    item_name: sanitizeText(input.itemName) || "Sản phẩm Trà Tâm Giao",
    price: sanitizeMoney(input.price),
    quantity: sanitizeQuantity(input.quantity)
  };
  const variant = sanitizeText(input.itemVariant);
  if (variant) item.item_variant = variant;
  if (typeof input.index === "number" && Number.isFinite(input.index) && input.index >= 0) {
    item.index = Math.floor(input.index);
  }
  const listId = sanitizeText(input.itemListId);
  if (listId) item.item_list_id = listId;
  const listName = sanitizeText(input.itemListName);
  if (listName) item.item_list_name = listName;
  return item;
}

function sumItemsValue(items: ReadonlyArray<Ga4EcommerceItem>): number {
  return items.reduce((sum, item) => sum + item.price * item.quantity, 0);
}

export function buildViewItemListParams(input: {
  listId: string;
  listName: string;
  items: ReadonlyArray<Ga4ItemInput>;
}): Ga4ViewItemListParams {
  const listId = sanitizeText(input.listId) || "catalog";
  const listName = sanitizeText(input.listName) || "Danh sách sản phẩm";
  return {
    item_list_id: listId,
    item_list_name: listName,
    items: input.items.map((item, idx) =>
      buildGa4Item({
        ...item,
        index: item.index ?? idx,
        itemListId: item.itemListId ?? listId,
        itemListName: item.itemListName ?? listName
      })
    )
  };
}

export function buildSelectItemParams(input: {
  listId: string;
  listName: string;
  item: Ga4ItemInput;
}): Ga4SelectItemParams {
  const listId = sanitizeText(input.listId) || "catalog";
  const listName = sanitizeText(input.listName) || "Danh sách sản phẩm";
  return {
    item_list_id: listId,
    item_list_name: listName,
    items: [
      buildGa4Item({
        ...input.item,
        itemListId: input.item.itemListId ?? listId,
        itemListName: input.item.itemListName ?? listName
      })
    ]
  };
}

export function buildViewItemParams(item: Ga4ItemInput): Ga4ValueItemsParams {
  const built = buildGa4Item({ ...item, quantity: 1 });
  return {
    currency: "VND",
    value: built.price,
    items: [built]
  };
}

export function buildAddToCartParams(items: ReadonlyArray<Ga4ItemInput>): Ga4ValueItemsParams {
  const built = items.map(buildGa4Item);
  return {
    currency: "VND",
    value: sumItemsValue(built),
    items: built
  };
}

export function buildRemoveFromCartParams(items: ReadonlyArray<Ga4ItemInput>): Ga4ValueItemsParams {
  const built = items.map(buildGa4Item);
  return {
    currency: "VND",
    value: sumItemsValue(built),
    items: built
  };
}

export function buildBeginCheckoutParams(input: {
  valueVnd: number;
  items: ReadonlyArray<Ga4ItemInput>;
}): Ga4ValueItemsParams {
  const built = input.items.map(buildGa4Item);
  return {
    currency: "VND",
    value: sanitizeMoney(input.valueVnd),
    items: built
  };
}

export function buildAddShippingInfoParams(input: {
  valueVnd: number;
  shippingFeeVnd: number;
  items: ReadonlyArray<Ga4ItemInput>;
}): Ga4AddShippingInfoParams {
  const built = input.items.map(buildGa4Item);
  return {
    currency: "VND",
    value: sanitizeMoney(input.valueVnd),
    shipping_tier: input.shippingFeeVnd === 0 ? "free_shipping" : "standard_flat_rate",
    items: built
  };
}

export function buildAddPaymentInfoParams(input: {
  valueVnd: number;
  paymentMethod: "bank_transfer" | "cod";
  items: ReadonlyArray<Ga4ItemInput>;
}): Ga4AddPaymentInfoParams {
  const built = input.items.map(buildGa4Item);
  return {
    currency: "VND",
    value: sanitizeMoney(input.valueVnd),
    payment_type: input.paymentMethod,
    items: built
  };
}

export function buildPurchaseParams(input: {
  orderCode: string;
  valueVnd: number;
  items: ReadonlyArray<Ga4ItemInput>;
}): Ga4PurchaseParams {
  const built = input.items.map(buildGa4Item);
  return {
    transaction_id: sanitizeText(input.orderCode),
    value: sanitizeMoney(input.valueVnd),
    currency: "VND",
    items: built
  };
}

export function buildGtagScriptUrl(measurementId: string): string | null {
  const safeId = sanitizeGa4MeasurementId(measurementId);
  if (!safeId) return null;
  return `https://www.googletagmanager.com/gtag/js?id=${safeId}`;
}
