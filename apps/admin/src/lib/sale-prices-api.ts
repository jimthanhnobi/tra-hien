import type { components } from "@teapremium/api-client";
import { AdminApi, ApiError } from "./api";
import { fromVnDateTimeLocal, isUuid, toVnDateTimeLocal } from "./inventory-forms";
import { parseVnd } from "./product-forms";
import { serverNow } from "./server-clock";

type Schemas = components["schemas"];
export type SalePrice = Schemas["SalePriceView"];
export type SalePriceList = Schemas["SalePriceList"];
export type CreateSalePrice = Schemas["CreateSalePriceRequest"];

export const salePricesKey = (variantId: string) => ["sale-prices", variantId] as const;

const assertUuids = (...ids: string[]) => {
  if (!ids.every(isUuid)) throw new ApiError(400, { code: "validation_failed" });
};

/** Every call needs `pricing.write`. */
export class SalePricesApi {
  constructor(private readonly admin: AdminApi) {}

  async list(id: string, signal?: AbortSignal): Promise<SalePriceList> {
    assertUuids(id);
    const { data } = await this.admin.client.GET("/api/v1/admin/variants/{id}/sale-prices", { params: { path: { id } }, signal });
    if (!data) throw new ApiError(502, {});
    return data;
  }

  /** `rowVersion` is the variant's, from the list. The server refuses two sale prices at the same time. */
  async create(id: string, body: CreateSalePrice): Promise<void> {
    assertUuids(id);
    await this.admin.client.POST("/api/v1/admin/variants/{id}/sale-prices", { params: { path: { id } }, body });
  }

  async remove(id: string, salePriceId: string, rowVersion: string): Promise<void> {
    assertUuids(id, salePriceId);
    await this.admin.client.DELETE("/api/v1/admin/variants/{id}/sale-prices/{salePriceId}", {
      params: { path: { id, salePriceId } },
      body: { rowVersion }
    });
  }
}

export type SalePriceState = "active" | "upcoming" | "ended" | "ineffective";

/**
 * Same rule as the shop: the start counts, the end does not. When the list price was lowered afterwards, a sale price
 * that is no longer below it does not apply (BR-PRC-02).
 */
export function salePriceState(
  item: Pick<SalePrice, "startsAt" | "endsAt" | "salePriceVnd">,
  now: number,
  listPrice: number | null
): SalePriceState {
  if (now >= Date.parse(item.endsAt)) return "ended";
  if (listPrice !== null && Number(item.salePriceVnd) >= listPrice) return "ineffective";
  return now >= Date.parse(item.startsAt) ? "active" : "upcoming";
}

/** Whole percent off the list price, for reading only. */
export const percentOff = (listPrice: number, price: number) => Math.round((1 - price / listPrice) * 100);

/** The price for a typed whole percent, rounded to a thousand đồng the way prices are written in the shop. */
export function discountedPrice(listPrice: number, percent: string): string {
  const value = Number(percent);
  if (!/^\d{1,2}$/.test(percent) || value === 0) return "";
  return Math.max(1, Math.round((listPrice * (100 - value)) / 100_000) * 1000).toLocaleString("vi-VN");
}

export interface SalePriceDraft {
  readonly price: string;
  readonly startsAt: string;
  readonly endsAt: string;
  readonly note: string;
}

/** A new sale price starts now by the server clock and runs for 7 days; staff can change both ends. */
export const newSalePricePeriod = (now = serverNow()): Pick<SalePriceDraft, "startsAt" | "endsAt"> => ({
  startsAt: toVnDateTimeLocal(new Date(now).toISOString()),
  endsAt: toVnDateTimeLocal(new Date(now + 7 * 24 * 60 * 60 * 1000).toISOString())
});

export type SalePriceErrors = Partial<Record<"price" | "startsAt" | "endsAt", string>>;

export function buildSalePrice(
  draft: SalePriceDraft,
  listPrice: number,
  rowVersion: string
): { payload: CreateSalePrice; errors: null } | { payload: null; errors: SalePriceErrors } {
  const errors: SalePriceErrors = {};
  let price: number | null = null;
  try {
    price = parseVnd(draft.price);
    if (price === null) errors.price = "Vui lòng nhập giá khuyến mãi.";
    else if (price >= listPrice) errors.price = "Giá khuyến mãi phải thấp hơn giá niêm yết.";
  } catch {
    errors.price = "Nhập số tiền nguyên từ 1 đồng.";
  }
  const time = (value: string) => {
    try {
      return fromVnDateTimeLocal(value);
    } catch {
      return null;
    }
  };
  const startsAt = time(draft.startsAt);
  const endsAt = time(draft.endsAt);
  if (!startsAt) errors.startsAt = "Vui lòng chọn lúc bắt đầu.";
  if (!endsAt) errors.endsAt = "Vui lòng chọn lúc kết thúc.";
  else if (startsAt && Date.parse(endsAt) <= Date.parse(startsAt)) errors.endsAt = "Lúc kết thúc phải sau lúc bắt đầu.";
  if (price === null || !startsAt || !endsAt || Object.keys(errors).length > 0) return { payload: null, errors };
  return { payload: { rowVersion, salePriceVnd: price, startsAt, endsAt, note: draft.note.trim() || null }, errors: null };
}

export const hasSalePrice = (items: readonly SalePrice[], wanted: CreateSalePrice) =>
  items.some(
    item =>
      Number(item.salePriceVnd) === wanted.salePriceVnd &&
      Date.parse(item.startsAt) === Date.parse(wanted.startsAt) &&
      Date.parse(item.endsAt) === Date.parse(wanted.endsAt)
  );
