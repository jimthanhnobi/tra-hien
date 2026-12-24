import type { ProductListRow } from "../../lib/products-api";
import type { StatusMeta } from "../ui/status-badge";
import type { ProductInsight } from "../../lib/product-insights";
import type { ProductStockSummary } from "./product-references";

const vndInteger = new Intl.NumberFormat("vi-VN");
const shortDate = new Intl.DateTimeFormat("vi-VN", {
  day: "2-digit",
  month: "2-digit",
  year: "numeric"
});

export const STATUS_FILTER_OPTIONS = [
  { value: "", label: "Tất cả trạng thái" },
  { value: "active", label: "Đang bán" },
  { value: "draft", label: "Nháp" },
  { value: "archived", label: "Lưu trữ" }
] as const;

export const STOCK_FILTER_OPTIONS = [
  { value: "", label: "Tất cả tồn kho" },
  { value: "in", label: "Còn hàng" },
  { value: "low", label: "Tồn thấp" },
  { value: "out", label: "Hết hàng" }
] as const;

export const PRODUCT_TABLE_COLUMN_LABELS: Readonly<Record<string, string>> = {
  name: "Sản phẩm",
  category: "Danh mục",
  materialArtisan: "Chất liệu · Nghệ nhân",
  price: "Giá bán",
  stock: "Tồn kho",
  status: "Trạng thái",
  seo: "SEO",
  updatedAt: "Cập nhật"
};

export function formatVndCompact(value: number): string {
  return `${vndInteger.format(value)} ₫`;
}

export function formatProductPrice(
  row: Pick<ProductListRow, "priceMinVnd" | "priceMaxVnd">
): string {
  if (row.priceMinVnd == null) return "Chưa định giá";
  if (row.priceMaxVnd == null || row.priceMaxVnd === row.priceMinVnd) {
    return formatVndCompact(row.priceMinVnd);
  }
  return `${vndInteger.format(row.priceMinVnd)} – ${formatVndCompact(row.priceMaxVnd)}`;
}

export function formatShortDate(iso?: string | null): string {
  if (!iso) return "—";
  const time = Date.parse(iso);
  return Number.isFinite(time) ? shortDate.format(new Date(time)) : "—";
}

export function resolveProductStatusBadge(
  row: Pick<
    ProductListRow,
    "status" | "soldOutAt" | "isUniquePiece" | "archivedRedirectPath"
  >
): StatusMeta {
  if (row.status === "draft") {
    return { label: "Nháp", tone: "warn" };
  }
  if (row.status === "archived") {
    return {
      label: row.archivedRedirectPath ? "Lưu trữ · 301" : "Lưu trữ",
      tone: "neu"
    };
  }
  if (row.status === "active") {
    if (row.soldOutAt && row.isUniquePiece) {
      return { label: "Đã bán · độc bản", tone: "info" };
    }
    if (row.soldOutAt) {
      return { label: "Hết hàng", tone: "bad" };
    }
    return { label: "Đang bán", tone: "ok" };
  }
  return { label: "Chưa rõ", tone: "neu" };
}

export interface ProductSeoReadiness {
  readonly label: string;
  readonly tone: "ok" | "warn" | "neu";
  readonly tooltip: string;
}

export function resolveProductSeoReadiness(
  row: Pick<
    ProductListRow,
    | "status"
    | "indexable"
    | "robotsNoindex"
    | "thinDescription"
    | "descriptionWordCount"
    | "seoTitle"
    | "seoDescription"
    | "cover"
  >
): ProductSeoReadiness {
  if (row.status === "archived" || row.robotsNoindex) {
    return {
      label: "Noindex",
      tone: "neu",
      tooltip:
        row.status === "archived"
          ? "Sản phẩm đã lưu trữ — không lập chỉ mục (noindex)"
          : "Đang tắt lập chỉ mục thủ công (robots noindex)"
    };
  }

  const issues: string[] = [];
  if (row.thinDescription) {
    const words = row.descriptionWordCount != null ? ` (${row.descriptionWordCount} từ)` : "";
    issues.push(`Mô tả chi tiết ngắn${words}, khuyến nghị ≥ 150 từ`);
  }
  if (!row.seoTitle?.trim()) {
    issues.push("Chưa có tiêu đề SEO");
  }
  if (!row.seoDescription?.trim()) {
    issues.push("Chưa có mô tả SEO (meta description)");
  }
  if (!row.cover?.url || !row.cover?.altText?.trim()) {
    issues.push("Thiếu ảnh bìa hoặc ALT ảnh bìa");
  }

  if (issues.length === 0) {
    return {
      label: row.status === "active" && row.indexable ? "Chuẩn" : "Đủ SEO",
      tone: "ok",
      tooltip:
        row.status === "active"
          ? "Đủ tiêu đề SEO, mô tả, ảnh bìa có ALT và mô tả chi tiết chuẩn"
          : "Các trường SEO cơ bản đã đầy đủ, sẵn sàng công khai"
    };
  }

  return {
    label: "Tối ưu",
    tone: "warn",
    tooltip: `Cần bổ sung: ${issues.join(" · ")}`
  };
}

export interface StockDisplay {
  readonly text: string;
  readonly tone: "bad" | "warn" | "normal" | "muted";
  readonly tooltip: string;
  readonly loading?: boolean;
}

type ListedStock = Pick<ProductStockSummary, "available" | "reserved" | "hasLowStock" | "availability">;

export function toProductStock(stock: ProductInsight["stock"] | undefined): ListedStock | undefined {
  if (!stock) return undefined;
  return {
    available: stock.available == null ? null : Number(stock.available),
    reserved: Number(stock.reserved ?? 0),
    hasLowStock: stock.level === "low",
    availability: stock.level === "out" ? "out_of_stock" : stock.level === "low" ? "low_stock" : "in_stock"
  };
}

export function formatStockDisplay(
  row: Pick<ProductListRow, "soldOutAt" | "isUniquePiece" | "status">,
  stock: ListedStock | undefined,
  options: { canReadInventory: boolean; stockLoading: boolean }
): StockDisplay {
  if (options.canReadInventory && stock) {
    if (stock.available !== null) {
      const reservedNote =
        stock.reserved > 0 ? ` · Đang giữ: ${vndInteger.format(stock.reserved)}` : "";
      const uniqueNote = row.isUniquePiece ? " · Độc bản" : "";
      if (stock.available <= 0) {
        return {
          text: "0",
          tone: "bad",
          tooltip: `Hết tồn khả dụng${reservedNote}${uniqueNote}`
        };
      }
      if (stock.hasLowStock) {
        return {
          text: vndInteger.format(stock.available),
          tone: "warn",
          tooltip: `Tồn khả dụng: ${vndInteger.format(stock.available)} (sắp hết)${reservedNote}${uniqueNote}`
        };
      }
      return {
        text: vndInteger.format(stock.available),
        tone: "normal",
        tooltip: `Tồn khả dụng: ${vndInteger.format(stock.available)}${reservedNote}${uniqueNote}`
      };
    }

    // Read-only inventory.read without inventory.write (exact number masked by backend)
    if (stock.availability === "out_of_stock") {
      return { text: "Hết", tone: "bad", tooltip: "Hết hàng trong kho" };
    }
    if (stock.availability === "low_stock") {
      return { text: "Thấp", tone: "warn", tooltip: "Tồn kho ở mức cảnh báo thấp" };
    }
    return { text: "Còn", tone: "normal", tooltip: "Còn hàng trong kho" };
  }

  if (options.canReadInventory && options.stockLoading) {
    return {
      text: "…",
      tone: "muted",
      tooltip: "Đang tải tồn kho…",
      loading: true
    };
  }

  if (row.soldOutAt) {
    return {
      text: "0",
      tone: "bad",
      tooltip: "Sản phẩm đã ghi nhận hết hàng (soldOutAt)"
    };
  }

  return {
    text: "—",
    tone: "muted",
    tooltip: options.canReadInventory
      ? "Chưa có dữ liệu tồn kho cho sản phẩm này"
      : "Cần quyền xem kho (inventory.read) để xem số tồn"
  };
}

export function formatCategoryName(
  row: Pick<ProductListRow, "primaryCategoryId" | "categoryIds">,
  categoryNames: ReadonlyMap<string, string>
): string {
  if (row.primaryCategoryId) {
    const primary = categoryNames.get(row.primaryCategoryId);
    if (primary) return primary;
  }
  for (const id of row.categoryIds) {
    const found = categoryNames.get(id);
    if (found) return found;
  }
  return "—";
}

export function formatMaterialArtisan(
  row: Pick<ProductListRow, "materialId" | "artisanId">,
  materialNames: ReadonlyMap<string, string>,
  artisanNames: ReadonlyMap<string, string>
): string {
  const parts = [
    row.materialId ? materialNames.get(row.materialId) : undefined,
    row.artisanId ? artisanNames.get(row.artisanId) : undefined
  ].filter(Boolean);
  return parts.length > 0 ? parts.join(" · ") : "—";
}
