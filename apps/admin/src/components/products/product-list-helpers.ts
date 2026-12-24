import type { ProductListRow } from "../../lib/products-api";
import type { StatusMeta } from "../ui/status-badge";

const vndInteger = new Intl.NumberFormat("vi-VN");
const shortDate = new Intl.DateTimeFormat("vi-VN", {
  day: "2-digit",
  month: "2-digit",
  year: "numeric"
});

export const STATUS_FILTER_OPTIONS = [
  { value: "", label: "Tất cả trạng thái" },
  { value: "active", label: "Đang bán" },
  { value: "draft", label: "Chưa bán" },
  { value: "archived", label: "Ngừng bán" }
] as const;

/** One plain sentence per status: what the customer sees and what the Owner can do next. */
export const PRODUCT_STATUS_HINT: Readonly<Record<string, string>> = {
  active: "Đang bán: khách thấy trên web và mua được khi còn hàng.",
  draft: "Chưa bán: đang soạn, khách chưa thấy. Đủ thông tin thì bấm Mở bán.",
  archived: "Ngừng bán: đã gỡ khỏi web, dữ liệu và đơn cũ vẫn giữ. Muốn bán lại thì đưa về Chưa bán."
};

export const STOCK_FILTER_OPTIONS = [
  { value: "", label: "Tất cả tồn kho" },
  { value: "in", label: "Còn hàng" },
  { value: "low", label: "Tồn thấp" },
  { value: "out", label: "Hết hàng" }
] as const;

export const PRODUCT_TABLE_COLUMN_LABELS: Readonly<Record<string, string>> = {
  name: "Sản phẩm",
  category: "Danh mục",
  materialArtisan: "Chất liệu - Nghệ nhân",
  listPrice: "Giá gốc",
  price: "Giá bán và % giảm",
  stock: "Tồn kho",
  status: "Trạng thái",
  seo: "Điểm SEO",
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
    return { label: "Chưa bán", tone: "warn" };
  }
  if (row.status === "archived") {
    return {
      label: "Ngừng bán",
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
