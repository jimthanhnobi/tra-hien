import type {
  ProductImportError,
  ProductImportGroupResult,
  ProductImportResult,
  ProductImportRow
} from "./products-api";

export const PRODUCT_IMPORT_MAX_BYTES = 5 * 1024 * 1024;
export const PRODUCT_IMPORT_MAX_ROWS = 500;
export const PRODUCT_IMPORT_MAX_COLUMNS = 100;
export const PRODUCT_IMPORT_XLSX_SHEET = "SanPham";

const intFormat = new Intl.NumberFormat("vi-VN");

export function formatImportInt(value: number | string | null | undefined): string {
  if (value === null || value === undefined || value === "") return "0";
  const parsed = Number(value);
  return Number.isFinite(parsed) ? intFormat.format(parsed) : "0";
}

export function formatImportPriceVnd(value: number | string | null | undefined): string {
  if (value === null || value === undefined || value === "") return "Chưa có giá";
  const parsed = Number(value);
  return Number.isFinite(parsed) ? `${intFormat.format(parsed)} ₫` : "Chưa có giá";
}

// --- Labels & Error / Warning Mapping (P1-07 / BR-CAT-13) ---

export const productImportGroupStatusLabels: Readonly<Record<string, string>> = {
  ready: "Sẵn sàng tạo nháp",
  committed: "Đã tạo nháp",
  failed: "Lỗi (bỏ qua nhóm)",
  unknown: "Chưa rõ kết quả",
  notProcessed: "Chưa xử lý"
};

export const productImportOperationLabels: Readonly<Record<string, string>> = {
  createDraft: "Tạo bản nháp",
  skipGroup: "Bỏ qua nhóm"
};

export const productImportWarningLabels: Readonly<Record<string, string>> = {
  reimport_can_create_duplicate:
    "Sản phẩm không có product_slug và không có SKU thủ công: nếu chạy nhập lại tệp lần sau có thể tạo trùng sản phẩm mới."
};

export const productImportErrorLabels: Readonly<Record<string, string>> = {
  duplicate_sku_in_file: "SKU xuất hiện nhiều lần trong cùng tệp.",
  sku_exists: "SKU đã tồn tại trên hệ thống.",
  slug_exists: "Đường dẫn (product_slug) đã tồn tại trên hệ thống.",
  unknown_product_type: "Mã loại sản phẩm không tồn tại hoặc đã ngừng dùng.",
  sku_prefix_missing: "Loại sản phẩm chưa có tiền tố SKU để tự sinh mã.",
  material_sku_code_missing: "Chất liệu chưa có mã SKU để tự sinh mã.",
  unknown_material: "Không tìm thấy chất liệu theo slug đã nhập.",
  unknown_category: "Không tìm thấy danh mục theo slug đã nhập.",
  unknown_artisan: "Không tìm thấy nghệ nhân theo slug đã nhập.",
  conflicting_product_field: "Giá trị trường cấp sản phẩm không đồng nhất giữa các dòng cùng product_slug.",
  group_rejected: "Một dòng khác trong cùng sản phẩm có lỗi nên cả nhóm bị bỏ qua.",
  invalid_price: "Giá bán phải là số nguyên VND từ 1 đến 10.000.000.000.",
  invalid_sku: "SKU phải viết hoa, dài 2 đến 40 ký tự hợp lệ.",
  invalid_attribute: "Thuộc tính hoặc giá trị thuộc tính không hợp lệ cho loại sản phẩm.",
  forbidden: "Không đủ quyền nhập cột này (cần quyền pricing.write cho giá bán hoặc vai trò owner cho SKU thủ công).",
  commit_outcome_unknown: "Không rõ trạng thái ghi dữ liệu — cần đối chiếu tại danh sách sản phẩm trước khi chạy lại.",
  import_stopped: "Chưa xử lý vì nhóm trước đó chưa xác định được kết quả ghi."
};

export function resolveProductImportErrorMessage(error: ProductImportError): string {
  const mapped = productImportErrorLabels[error.code];
  if (mapped) return mapped;
  return error.message || error.code;
}

// --- Client File Validation & State Machine ---

export interface ProductImportState {
  file: File | null;
  fileError: string | null;
  previewed: boolean;
  result: ProductImportResult | null;
  applied: boolean;
  error: unknown;
}

export function productImportInitialState(): ProductImportState {
  return {
    file: null,
    fileError: null,
    previewed: false,
    result: null,
    applied: false,
    error: undefined
  };
}

export function validateProductImportFile(file: File): string | null {
  const lower = file.name.toLowerCase();
  if (!lower.endsWith(".csv") && !lower.endsWith(".xlsx")) {
    return "Chỉ hỗ trợ tệp định dạng .csv (UTF-8) hoặc .xlsx (sheet SanPham).";
  }
  if (file.size <= 0) {
    return "Tệp đang rỗng (0 byte). Vui lòng chọn tệp có dữ liệu sản phẩm.";
  }
  if (file.size > PRODUCT_IMPORT_MAX_BYTES) {
    return "Tệp vượt quá giới hạn 5 MiB. Vui lòng tách nhỏ tệp trước khi tải lên.";
  }
  return null;
}

export function productImportSelectFile(file: File | null): ProductImportState {
  if (!file) return productImportInitialState();
  const fileError = validateProductImportFile(file);
  if (fileError) {
    return {
      file: null,
      fileError,
      previewed: false,
      result: null,
      applied: false,
      error: undefined
    };
  }
  return {
    file,
    fileError: null,
    previewed: false,
    result: null,
    applied: false,
    error: undefined
  };
}

export function productImportDryRunSuccess(
  state: ProductImportState,
  result: ProductImportResult
): ProductImportState {
  return {
    ...state,
    previewed: true,
    result,
    applied: false,
    error: undefined
  };
}

export function productImportApplyResult(
  state: ProductImportState,
  result: ProductImportResult
): ProductImportState {
  return {
    ...state,
    previewed: false,
    result,
    applied: true,
    error: undefined
  };
}

/**
 * BR-CAT-13 allows partial commit of valid product groups while skipping failed groups.
 * Apply is enabled strictly after dry-run preview on the current file with at least 1 ready group.
 */
export function canApplyProductImport(state: ProductImportState): boolean {
  return Boolean(
    state.file &&
      state.previewed &&
      !state.applied &&
      state.result &&
      Number(state.result.summary.ready) > 0
  );
}

// --- CSV Template Generator ---

// The sample must pass a dry run on a freshly seeded shop: teapot and capacity_ml come from CatalogReferenceDefaults.cs.
// Categories and materials differ per shop, so their columns stay empty.
export const PRODUCT_IMPORT_TEMPLATE_HEADERS = [
  "name",
  "product_type_code",
  "product_slug",
  "variant_name",
  "price_vnd",
  "sku",
  "category_slug",
  "material_slug",
  "artisan_slug",
  "description",
  "weight_g",
  "package_l_cm",
  "package_w_cm",
  "package_h_cm",
  "v.capacity_ml"
] as const;

export function buildProductImportTemplateCsv(): string {
  const header = PRODUCT_IMPORT_TEMPLATE_HEADERS.join(",");
  const row1 = [
    "Ấm tử sa Tây Thi (mẫu)",
    "teapot",
    "am-tu-sa-tay-thi-mau",
    "180 ml",
    "1850000",
    "",
    "",
    "",
    "",
    "Ấm tử sa dáng Tây Thi chế tác thủ công mẫu tham khảo",
    "280",
    "15",
    "12",
    "10",
    "180"
  ].join(",");
  const row2 = [
    "Ấm tử sa Tây Thi (mẫu)",
    "teapot",
    "am-tu-sa-tay-thi-mau",
    "240 ml",
    "2150000",
    "",
    "",
    "",
    "",
    "Ấm tử sa dáng Tây Thi chế tác thủ công mẫu tham khảo",
    "340",
    "16",
    "13",
    "11",
    "240"
  ].join(",");
  return `\uFEFF${header}\r\n${row1}\r\n${row2}\r\n`;
}

// --- Row Flattening & Filtering ---

export type ProductImportRowFilter = "all" | "ready" | "error" | "warnings";

export interface FlattenedProductImportRow {
  readonly rowNumber: number;
  readonly groupIndex: number;
  readonly groupName: string;
  readonly groupSlug: string | null;
  readonly groupStatus: string;
  readonly groupOperation: string;
  readonly productId: string | null;
  readonly warnings: readonly string[];
  readonly variantName: string | null;
  readonly priceVnd: number | null;
  readonly sku: string | null;
  readonly generateOnApply: boolean;
  readonly variantId: string | null;
  readonly errors: readonly ProductImportError[];
  readonly row: ProductImportRow;
  readonly group: ProductImportGroupResult;
}

export function flattenProductImportRows(
  result: ProductImportResult | null
): FlattenedProductImportRow[] {
  if (!result) return [];
  const flattened: FlattenedProductImportRow[] = [];
  result.groups.forEach((group, groupIndex) => {
    for (const row of group.rows) {
      const parsedPrice =
        row.priceVnd === null || row.priceVnd === undefined || row.priceVnd === ""
          ? null
          : Number(row.priceVnd);
      flattened.push({
        rowNumber: Number(row.row),
        groupIndex,
        groupName: group.name,
        groupSlug: group.slug ?? null,
        groupStatus: group.status,
        groupOperation: group.operation,
        productId: group.productId ?? null,
        warnings: group.warnings ?? [],
        variantName: row.variantName ?? null,
        priceVnd: parsedPrice !== null && Number.isFinite(parsedPrice) ? parsedPrice : null,
        sku: row.sku ?? null,
        generateOnApply: Boolean(row.generateOnApply),
        variantId: row.variantId ?? null,
        errors: row.errors ?? [],
        row,
        group
      });
    }
  });
  flattened.sort((a, b) => a.rowNumber - b.rowNumber);
  return flattened;
}

export function isProductImportRowError(item: FlattenedProductImportRow): boolean {
  return (
    item.errors.length > 0 ||
    item.groupStatus === "failed" ||
    item.groupStatus === "unknown" ||
    item.groupStatus === "notProcessed"
  );
}

export function filterProductImportRows(
  rows: readonly FlattenedProductImportRow[],
  filter: ProductImportRowFilter
): FlattenedProductImportRow[] {
  switch (filter) {
    case "ready":
      return rows.filter(
        (item) => item.groupStatus === "ready" || item.groupStatus === "committed"
      );
    case "error":
      return rows.filter(isProductImportRowError);
    case "warnings":
      return rows.filter((item) => item.warnings.length > 0);
    default:
      return [...rows];
  }
}

export function countProductImportWarnings(result: ProductImportResult | null): {
  duplicateRiskGroups: number;
  warningRows: number;
} {
  if (!result) return { duplicateRiskGroups: 0, warningRows: 0 };
  let duplicateRiskGroups = 0;
  let warningRows = 0;
  for (const group of result.groups) {
    if (group.warnings.includes("reimport_can_create_duplicate")) {
      duplicateRiskGroups++;
    }
    if (group.warnings.length > 0) {
      warningRows += group.rows.length;
    }
  }
  return { duplicateRiskGroups, warningRows };
}
