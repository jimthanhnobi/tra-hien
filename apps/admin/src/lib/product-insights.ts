import type { components } from "@teapremium/api-client";
import { ApiError, type AdminApi } from "./api";

type Schemas = components["schemas"];
export type ProductInsight = Schemas["ProductInsight"];
export type ProductInsightPage = Schemas["ProductInsightPage"];
export type ProductSeoInsight = NonNullable<ProductInsight["seo"]>;
export type ProductSeoTotals = Schemas["ProductSeoTotals"];

export const productInsightsKey = ["catalog", "products", "insights"] as const;
export const productTableSettingKey = "admin.product_table";
export const productTableQueryKey = ["settings", "admin"] as const;

/* ---------- Table layout chosen by the shop owner, stored on the server ---------- */
export type TableDensity = "compact" | "normal" | "roomy";
export type TableImage = "none" | "small" | "medium" | "large";
export interface TableColumnChoice { readonly id: string; readonly visible: boolean }
export interface ProductTableLayout {
  readonly density: TableDensity;
  readonly image: TableImage;
  readonly columns: readonly TableColumnChoice[];
}

export const IMAGE_PIXELS: Readonly<Record<TableImage, number>> = { none: 0, small: 32, medium: 40, large: 56 };

export const DEFAULT_TABLE_LAYOUT: ProductTableLayout = {
  density: "compact",
  image: "medium",
  columns: [
    { id: "listPrice", visible: true },
    { id: "price", visible: true },
    { id: "stock", visible: true },
    { id: "seo", visible: true },
    { id: "status", visible: true },
    { id: "category", visible: true },
    { id: "materialArtisan", visible: true },
    { id: "updatedAt", visible: false }
  ]
};

/** Reads whatever the server holds; unknown columns are dropped and new ones appended. */
export function readTableLayout(value: unknown): ProductTableLayout {
  const raw = (value ?? {}) as Partial<Record<keyof ProductTableLayout, unknown>>;
  const known = new Map(DEFAULT_TABLE_LAYOUT.columns.map((column) => [column.id, column]));
  const chosen: TableColumnChoice[] = [];
  for (const item of Array.isArray(raw.columns) ? raw.columns : []) {
    const { id, visible } = (item ?? {}) as { id?: unknown; visible?: unknown };
    if (typeof id !== "string" || !known.delete(id)) continue;
    chosen.push({ id, visible: visible !== false });
  }
  return {
    density: raw.density === "normal" || raw.density === "roomy" || raw.density === "compact" ? raw.density : DEFAULT_TABLE_LAYOUT.density,
    image: typeof raw.image === "string" && raw.image in IMAGE_PIXELS ? (raw.image as TableImage) : DEFAULT_TABLE_LAYOUT.image,
    columns: [...chosen, ...known.values()]
  };
}

export function moveColumn(columns: readonly TableColumnChoice[], id: string, step: -1 | 1): TableColumnChoice[] {
  const next = [...columns];
  const from = next.findIndex((column) => column.id === id);
  const to = from + step;
  if (from < 0 || to < 0 || to >= next.length) return next;
  [next[from], next[to]] = [next[to]!, next[from]!];
  return next;
}

/* ---------- SEO score bands: the same limits the server grades with ---------- */
export type SeoBand = "good" | "needs_improvement" | "poor";
export const SEO_BANDS: readonly { id: SeoBand; range: string; label: string; tone: "ok" | "warn" | "bad" }[] = [
  { id: "good", range: "85–100", label: "Tốt", tone: "ok" },
  { id: "needs_improvement", range: "60–84", label: "Cần cải thiện", tone: "warn" },
  { id: "poor", range: "0–59", label: "Cần xử lý gấp", tone: "bad" }
];
export const seoBand = (grade: string) => SEO_BANDS.find((band) => band.id === grade) ?? SEO_BANDS[1]!;
export const seoIssuePoints = (level: string) => (level === "error" ? 20 : 8);

export class ProductInsightsApi {
  constructor(private readonly admin: AdminApi) {}

  async read(ids: readonly string[], signal?: AbortSignal): Promise<ProductInsightPage> {
    const { data } = await this.admin.client.GET("/api/v1/admin/products/insights", {
      params: { query: { ids: [...ids] } },
      signal
    });
    if (!data) throw new ApiError(502, {});
    return data;
  }

  async rescore() {
    await this.admin.client.POST("/api/v1/admin/seo/audit/run", {});
  }

  async tableLayout(signal?: AbortSignal) {
    const { data } = await this.admin.client.GET("/api/v1/admin/settings/{group}", {
      params: { path: { group: "admin" } },
      signal
    });
    if (!data) throw new ApiError(502, {});
    const values = (data.values ?? {}) as Record<string, unknown>;
    return { version: data.version, layout: readTableLayout(values[productTableSettingKey]) };
  }

  async saveTableLayout(version: string, layout: ProductTableLayout) {
    const { data } = await this.admin.client.PUT("/api/v1/admin/settings/{group}", {
      params: { path: { group: "admin" } },
      body: { version, values: { [productTableSettingKey]: { ...layout, columns: layout.columns.map((column) => ({ ...column })) } } }
    });
    if (!data) throw new ApiError(502, {});
    return { version: data.version, layout };
  }
}
