import type { components } from "@teapremium/api-client";

type Schemas = components["schemas"];
export type FinanceCompletenessView = Schemas["FinanceCompletenessView"];
export type PnlReportView = Schemas["PnlReportView"];
export type ChannelReportRowView = Schemas["ChannelReportRowView"];
export type CashflowReportView = Schemas["CashflowReportView"];
export type ExpenseCategory = Schemas["ExpenseView"]["category"];
export type ExpenseChannel = NonNullable<Schemas["ExpenseView"]["channel"]>;

export const VIETNAM_TIME_ZONE = "Asia/Ho_Chi_Minh";
export const FINANCE_MIN_YEAR = 2000;
export const FINANCE_MAX_YEAR = 2100;
export const FINANCE_MAX_RANGE_DAYS = 1827; // <= 5 calendar years (matching backend FinancePeriodRange)
export const EXPENSE_MAX_DESCRIPTION_LEN = 2000;
export const EXPENSE_MAX_SUBCATEGORY_LEN = 100;
export const BR_FIN_08_ACCOUNTING_NOTE = "Căn cứ ghi nhận do kế toán xác nhận";

export type FinanceTabId = "pnl" | "channels-cashflow" | "products-customers" | "expenses" | "export";

export interface FinancePeriod {
  /** Half-open start date YYYY-MM-DD (inclusive, Vietnam calendar) */
  readonly from: string;
  /** Half-open end date YYYY-MM-DD (exclusive, Vietnam calendar) */
  readonly to: string;
  /** Inclusive end date YYYY-MM-DD for display */
  readonly endInclusive: string;
  /** Human-readable Vietnamese period label */
  readonly label: string;
}

export interface FinancePermissions {
  readonly canReadFinance: boolean;
  readonly canWriteFinance: boolean;
  readonly canSpendMarketing: boolean;
  readonly canWriteMarketingCampaigns: boolean;
  readonly canManageAnyExpense: boolean;
  readonly canReadCosts: boolean;
  /** Requires finance.read + costs.read (P&L, Channels, Products, Slow-stock) */
  readonly canViewCostReports: boolean;
  /** Requires finance.read only (Cashflow, Customers, Revenue Export, Expenses read) */
  readonly canViewReadReports: boolean;
}

export const EXPENSE_CATEGORIES: readonly { value: ExpenseCategory; label: string }[] = [
  { value: "marketing", label: "Marketing (M)" },
  { value: "fixed", label: "Chi phí cố định (X)" },
  { value: "packaging", label: "Đóng gói (F)" },
  { value: "shipping_other", label: "Vận chuyển khác (F)" },
  { value: "payment_fee", label: "Phí thanh toán (F)" },
  { value: "damage_other", label: "Hao hụt / vỡ khác (F)" },
  { value: "other", label: "Chi phí khác (X)" }
] as const;

export const EXPENSE_CHANNELS: readonly { value: ExpenseChannel; label: string }[] = [
  { value: "web", label: "Website" },
  { value: "zalo_personal", label: "Zalo cá nhân" },
  { value: "zalo_oa", label: "Zalo OA" },
  { value: "facebook", label: "Facebook" },
  { value: "google_ads", label: "Google Ads" },
  { value: "sms", label: "SMS" },
  { value: "email", label: "Email" },
  { value: "offline", label: "Trực tiếp / Cửa hàng" },
  { value: "other", label: "Khác" }
] as const;

const EXPENSE_CATEGORY_LABELS: Record<string, string> = Object.fromEntries(
  EXPENSE_CATEGORIES.map(item => [item.value, item.label])
);

const DIMENSION_KEY_LABELS: Record<string, string> = {
  web: "Website",
  zalo_personal: "Zalo cá nhân",
  zalo_oa: "Zalo OA",
  facebook: "Facebook",
  google_ads: "Google Ads",
  google_organic: "Google tự nhiên (SEO)",
  sms: "SMS",
  email: "Email",
  offline: "Trực tiếp / Cửa hàng",
  phone: "Điện thoại",
  referral: "Giới thiệu",
  direct: "Truy cập trực tiếp",
  legacy: "Khách cũ (Legacy)",
  other: "Khác",
  unknown: "Chưa rõ"
};

export function expenseCategoryLabel(category: string): string {
  return EXPENSE_CATEGORY_LABELS[category] ?? category;
}

export function financeChannelLabel(channel: string | null | undefined): string {
  if (!channel) return "Không gắn kênh";
  return DIMENSION_KEY_LABELS[channel] ?? channel;
}

export function resolveFinancePermissions(permissions: readonly string[]): FinancePermissions {
  const canReadFinance = permissions.includes("finance.read");
  const canWriteFinance = permissions.includes("finance.write");
  const canSpendMarketing = permissions.includes("marketing.spend");
  const canWriteMarketingCampaigns = permissions.includes("marketing.write");
  const canReadCosts = permissions.includes("costs.read");
  return {
    canReadFinance,
    canWriteFinance,
    canSpendMarketing,
    canWriteMarketingCampaigns,
    canManageAnyExpense: canWriteFinance || canSpendMarketing,
    canReadCosts,
    canViewCostReports: canReadFinance && canReadCosts,
    canViewReadReports: canReadFinance
  };
}

export function defaultFinanceTab(perms: FinancePermissions): FinanceTabId {
  if (perms.canViewCostReports) return "pnl";
  if (perms.canReadFinance) return "pnl";
  if (perms.canManageAnyExpense) return "expenses";
  return "pnl";
}

const integerFormatter = new Intl.NumberFormat("vi-VN");
const percentFormatter = new Intl.NumberFormat("vi-VN", {
  minimumFractionDigits: 1,
  maximumFractionDigits: 1
});

export function formatCount(value: number): string {
  return integerFormatter.format(value);
}

export function formatVnd(value: number): string {
  const sign = value < 0 ? "-" : "";
  return `${sign}${integerFormatter.format(Math.abs(value))} ₫`;
}

export function formatSignedVnd(value: number): string {
  const sign = value > 0 ? "+" : value < 0 ? "-" : "";
  return `${sign}${integerFormatter.format(Math.abs(value))} ₫`;
}

export function formatCompactVnd(value: number): string {
  const abs = Math.abs(value);
  const sign = value < 0 ? "-" : "";
  if (abs >= 1_000_000_000) {
    return `${sign}${percentFormatter.format(abs / 1_000_000_000)} tỷ`;
  }
  if (abs >= 1_000_000) {
    return `${sign}${percentFormatter.format(abs / 1_000_000)} tr`;
  }
  if (abs >= 1_000) {
    return `${sign}${integerFormatter.format(Math.round(abs / 1_000))}k`;
  }
  return `${sign}${integerFormatter.format(abs)} ₫`;
}

export function formatPercent(value: number): string {
  return `${percentFormatter.format(value)}%`;
}

export function formatVietnamDate(dateIso: string): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateIso);
  if (!match) return dateIso;
  return `${match[3]}/${match[2]}/${match[1]}`;
}

export function formatVietnamMonthLabel(ym: string): string {
  const match = /^(\d{4})-(\d{2})$/.exec(ym);
  if (!match) return ym;
  return `Tháng ${Number(match[2])}/${match[1]}`;
}

export function formatVietnamDateTime(isoUtc: string | null | undefined): string {
  if (!isoUtc) return "—";
  const parsed = new Date(isoUtc);
  if (Number.isNaN(parsed.getTime())) return isoUtc;
  return new Intl.DateTimeFormat("vi-VN", {
    timeZone: VIETNAM_TIME_ZONE,
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit"
  }).format(parsed);
}

/**
 * Extracts today's date components in Asia/Ho_Chi_Minh without UTC day drift.
 */
export function getVietnamToday(now: Date = new Date()): {
  year: number;
  month: number;
  day: number;
  ym: string;
  isoDate: string;
} {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: VIETNAM_TIME_ZONE,
    year: "numeric",
    month: "2-digit",
    day: "2-digit"
  }).formatToParts(now);

  const year = Number(parts.find(p => p.type === "year")?.value ?? "2026");
  const month = Number(parts.find(p => p.type === "month")?.value ?? "01");
  const day = Number(parts.find(p => p.type === "day")?.value ?? "01");
  const mm = String(month).padStart(2, "0");
  const dd = String(day).padStart(2, "0");
  return {
    year,
    month,
    day,
    ym: `${year}-${mm}`,
    isoDate: `${year}-${mm}-${dd}`
  };
}

export function parseIsoDateStrict(iso: string): { year: number; month: number; day: number } | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso);
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (year < FINANCE_MIN_YEAR || year > FINANCE_MAX_YEAR || month < 1 || month > 12 || day < 1 || day > 31) {
    return null;
  }
  const check = new Date(Date.UTC(year, month - 1, day));
  if (check.getUTCFullYear() !== year || check.getUTCMonth() !== month - 1 || check.getUTCDate() !== day) {
    return null;
  }
  return { year, month, day };
}

export function addDaysIso(iso: string, deltaDays: number): string {
  const parsed = parseIsoDateStrict(iso);
  if (!parsed) return iso;
  const utc = new Date(Date.UTC(parsed.year, parsed.month - 1, parsed.day + deltaDays));
  const y = String(utc.getUTCFullYear()).padStart(4, "0");
  const m = String(utc.getUTCMonth() + 1).padStart(2, "0");
  const d = String(utc.getUTCDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

export function previousVietnamMonth(ym: string): string {
  const match = /^(\d{4})-(\d{2})$/.exec(ym);
  if (!match) return ym;
  let year = Number(match[1]);
  let month = Number(match[2]) - 1;
  if (month < 1) {
    month = 12;
    year = Math.max(FINANCE_MIN_YEAR, year - 1);
  }
  return `${String(year).padStart(4, "0")}-${String(month).padStart(2, "0")}`;
}

export function buildMonthPeriod(ym: string): FinancePeriod | null {
  const match = /^(\d{4})-(\d{2})$/.exec(ym);
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  if (year < FINANCE_MIN_YEAR || year > FINANCE_MAX_YEAR || month < 1 || month > 12) return null;

  const from = `${String(year).padStart(4, "0")}-${String(month).padStart(2, "0")}-01`;
  const nextYear = month === 12 ? year + 1 : year;
  const nextMonth = month === 12 ? 1 : month + 1;
  const to = `${String(nextYear).padStart(4, "0")}-${String(nextMonth).padStart(2, "0")}-01`;
  const endInclusive = addDaysIso(to, -1);

  return {
    from,
    to,
    endInclusive,
    label: `Tháng ${month}/${year}`
  };
}

export function buildYearPeriod(year: number): FinancePeriod | null {
  if (!Number.isInteger(year) || year < FINANCE_MIN_YEAR || year > FINANCE_MAX_YEAR) return null;
  const from = `${String(year).padStart(4, "0")}-01-01`;
  const to = `${String(year + 1).padStart(4, "0")}-01-01`;
  return {
    from,
    to,
    endInclusive: `${String(year).padStart(4, "0")}-12-31`,
    label: `Năm ${year}`
  };
}

/**
 * Converts inclusive UI dates [startDate, endDate] into half-open Vietnam calendar [from, to).
 */
export function buildCustomPeriod(
  startInclusive: string,
  endInclusive: string
): { period: FinancePeriod } | { error: string } {
  const start = parseIsoDateStrict(startInclusive);
  const end = parseIsoDateStrict(endInclusive);
  if (!start || !end) {
    return { error: "Ngày bắt đầu và ngày kết thúc phải hợp lệ theo định dạng YYYY-MM-DD (năm 2000–2100)." };
  }
  const startMs = Date.UTC(start.year, start.month - 1, start.day);
  const endMs = Date.UTC(end.year, end.month - 1, end.day);
  if (endMs < startMs) {
    return { error: "Ngày kết thúc phải lớn hơn hoặc bằng ngày bắt đầu." };
  }
  const spanDays = Math.round((endMs - startMs) / 86_400_000) + 1;
  if (spanDays > FINANCE_MAX_RANGE_DAYS) {
    return { error: "Khoảng thời gian báo cáo tối đa là 5 năm." };
  }
  const to = addDaysIso(endInclusive, 1);
  return {
    period: {
      from: startInclusive,
      to,
      endInclusive,
      label: `${formatVietnamDate(startInclusive)} – ${formatVietnamDate(endInclusive)}`
    }
  };
}

export interface CompletenessDetailItem {
  readonly key: string;
  readonly label: string;
  readonly count: number;
}

export interface CompletenessSummary {
  readonly isIncomplete: boolean;
  readonly coreItems: readonly CompletenessDetailItem[];
  readonly unreturnedFailedShipmentsCount: number;
  readonly warningMessage: string;
}

export function evaluateCompleteness(completeness: FinanceCompletenessView): CompletenessSummary {
  const coreItems: CompletenessDetailItem[] = [];
  if (completeness.missingOrderLineCostCount > 0) {
    coreItems.push({
      key: "missingOrderLineCostCount",
      label: "Dòng đơn hàng thiếu giá vốn (unit_cost_vnd)",
      count: completeness.missingOrderLineCostCount
    });
  }
  if (completeness.missingMovementCostCount > 0) {
    coreItems.push({
      key: "missingMovementCostCount",
      label: "Biến động kho thiếu giá vốn",
      count: completeness.missingMovementCostCount
    });
  }
  if (completeness.missingShippingCostCount > 0) {
    coreItems.push({
      key: "missingShippingCostCount",
      label: "Vận đơn chưa nhập chi phí vận chuyển (shipping_cost_vnd)",
      count: completeness.missingShippingCostCount
    });
  }
  if (completeness.unsettledCodOrdersCount > 0) {
    coreItems.push({
      key: "unsettledCodOrdersCount",
      label: "Đơn COD đã giao nhưng chưa đối soát",
      count: completeness.unsettledCodOrdersCount
    });
  }
  if (completeness.staleShippingOrdersCount > 0) {
    coreItems.push({
      key: "staleShippingOrdersCount",
      label: "Đơn đang giao quá 10 ngày chưa chốt trạng thái",
      count: completeness.staleShippingOrdersCount
    });
  }

  const isIncomplete = !completeness.isComplete || coreItems.length > 0;
  return {
    isIncomplete,
    coreItems,
    unreturnedFailedShipmentsCount: completeness.unreturnedFailedShipmentsCount,
    warningMessage: completeness.warningMessage || "Lãi chưa chính xác"
  };
}

export interface WaterfallBar {
  readonly code: string;
  readonly label: string;
  readonly value: number;
  readonly tone: "revenue" | "positive" | "negative" | "cost";
  readonly heightRatio: number; // 0..1 relative to maxAbs
}

export function buildPnlWaterfallBars(pnl: PnlReportView): WaterfallBar[] {
  const raw: Array<{ code: string; label: string; value: number; kind: "revenue" | "cost" | "margin" }> = [
    { code: "NR", label: "DT thuần", value: pnl.netRevenueVnd, kind: "revenue" },
    { code: "COGS", label: "Giá vốn", value: -pnl.cogsVnd, kind: "cost" },
    { code: "GP", label: "Lãi gộp", value: pnl.grossProfitVnd, kind: "margin" },
    { code: "F", label: "Vận hành", value: -pnl.operatingCostVnd, kind: "cost" },
    { code: "CM1", label: "CM1", value: pnl.contributionMargin1Vnd, kind: "margin" },
    { code: "M", label: "Marketing", value: -pnl.marketingExpenseVnd, kind: "cost" },
    { code: "CM2", label: "CM2", value: pnl.contributionMargin2Vnd, kind: "margin" },
    { code: "X", label: "Cố định & khác", value: -pnl.fixedAndOtherExpenseVnd, kind: "cost" },
    { code: "NP", label: "Lãi ròng", value: pnl.netProfitVnd, kind: "margin" }
  ];

  const maxAbs = raw.reduce((max, item) => Math.max(max, Math.abs(item.value)), 0);
  return raw.map(item => ({
    code: item.code,
    label: item.label,
    value: item.value,
    tone: item.kind === "revenue"
      ? (item.value < 0 ? "negative" : "revenue")
      : item.kind === "cost"
        ? "cost"
        : item.value < 0
          ? "negative"
          : "positive",
    heightRatio: maxAbs > 0 ? Math.abs(item.value) / maxAbs : 0
  }));
}

/**
 * Pixel heights on one scale: a loss of ten million is as tall as a gain of ten million, so columns can be compared
 * across the zero line. `room` keeps space for the figure above or below the tallest column.
 */
export function waterfallLayout(bars: readonly Pick<WaterfallBar, "value" | "heightRatio">[], chartHeight: number, room = 18) {
  const tallest = (negative: boolean) =>
    bars.reduce((max, bar) => (bar.value < 0 === negative ? Math.max(max, bar.heightRatio) : max), 0);
  const above = tallest(false);
  const below = tallest(true);
  const space = chartHeight - room - (below > 0 ? room : 0);
  const scale = above + below > 0 ? space / (above + below) : 0;
  return {
    baseline: below > 0 ? room + above * scale : chartHeight,
    heights: bars.map(bar => (bar.value === 0 ? 2 : Math.max(2, bar.heightRatio * scale)))
  };
}

export interface ComparisonBarItem {
  readonly key: string;
  readonly label: string;
  readonly primaryValue: number;
  readonly secondaryValue?: number;
  readonly primaryRatio: number;
  readonly secondaryRatio?: number;
}

export function buildChannelChartBars(items: readonly ChannelReportRowView[]): ComparisonBarItem[] {
  const maxAbs = items.reduce(
    (max, row) => Math.max(max, Math.abs(row.netRevenueVnd), Math.abs(row.profitAfterMarketingVnd)),
    0
  );
  return items.map(row => ({
    key: row.key,
    label: financeChannelLabel(row.key),
    primaryValue: row.netRevenueVnd,
    secondaryValue: row.profitAfterMarketingVnd,
    primaryRatio: maxAbs > 0 ? Math.abs(row.netRevenueVnd) / maxAbs : 0,
    secondaryRatio: maxAbs > 0 ? Math.abs(row.profitAfterMarketingVnd) / maxAbs : 0
  }));
}

export function buildCashflowChartBars(cashflow: CashflowReportView): ComparisonBarItem[] {
  const entries = [
    { key: "inflow", label: "Tiền vào", value: cashflow.totalCashInflowVnd },
    { key: "outflow", label: "Tiền ra (hoàn tiền)", value: -cashflow.totalCashOutflowVnd },
    { key: "net", label: "Dòng tiền ròng", value: cashflow.netCashflowVnd },
    { key: "cod", label: "COD đang treo", value: cashflow.pendingCodAmountVnd }
  ];
  const maxAbs = entries.reduce((max, item) => Math.max(max, Math.abs(item.value)), 0);
  return entries.map(item => ({
    key: item.key,
    label: item.label,
    primaryValue: item.value,
    primaryRatio: maxAbs > 0 ? Math.abs(item.value) / maxAbs : 0
  }));
}

export function buildRevenueExportFallbackFilename(year: number, month?: number | null): string {
  const yyyy = String(year).padStart(4, "0");
  if (month != null && Number.isInteger(month) && month >= 1 && month <= 12) {
    return `doanh-thu-${yyyy}-${String(month).padStart(2, "0")}.xlsx`;
  }
  return `doanh-thu-${yyyy}.xlsx`;
}

/**
 * Safely extracts an ASCII filename from Content-Disposition header,
 * stripping path separators and unsafe characters with a deterministic fallback.
 */
export function parseContentDispositionFilename(
  header: string | null | undefined,
  fallbackYear: number,
  fallbackMonth?: number | null
): string {
  const fallback = buildRevenueExportFallbackFilename(fallbackYear, fallbackMonth);
  if (!header) return fallback;

  const quoted = /filename="([^"]+)"/i.exec(header);
  const unquoted = !quoted ? /filename=([^;\s]+)/i.exec(header) : null;
  const candidate = (quoted?.[1] ?? unquoted?.[1] ?? "").trim();
  if (!candidate) return fallback;

  // Reject path separators, traversal, or non-ASCII / control characters.
  if (candidate.includes("/") || candidate.includes("\\") || candidate.includes("..")) {
    return fallback;
  }
  if (!/^[A-Za-z0-9._-]+\.xlsx$/i.test(candidate)) {
    return fallback;
  }
  return candidate;
}

export interface ExpenseFormValues {
  category: ExpenseCategory;
  subcategory: string;
  amountVnd: string;
  incurredOn: string;
  channel: string;
  campaignId?: string;
  description: string;
}

export interface ValidatedExpensePayload {
  category: ExpenseCategory;
  subcategory: string | null;
  amountVnd: number;
  incurredOn: string;
  channel: ExpenseChannel | null;
  campaignId: string | null;
  description: string;
}

const EXPENSE_CHANNEL_SET = new Set<string>(EXPENSE_CHANNELS.map(item => item.value));

export function validateExpenseForm(
  values: ExpenseFormValues
): { payload: ValidatedExpensePayload } | { errors: Partial<Record<keyof ExpenseFormValues, string>> } {
  const errors: Partial<Record<keyof ExpenseFormValues, string>> = {};

  const trimmedAmount = values.amountVnd.trim();
  const parsedAmount = /^\d+$/.test(trimmedAmount) ? Number(trimmedAmount) : Number.NaN;
  if (!Number.isSafeInteger(parsedAmount) || parsedAmount <= 0) {
    errors.amountVnd = "Số tiền phải là số nguyên dương (VND), không nhập dấu thập phân hoặc ký tự đặc biệt.";
  }

  const parsedDate = parseIsoDateStrict(values.incurredOn);
  if (!parsedDate) {
    errors.incurredOn = "Ngày phát sinh không hợp lệ (YYYY-MM-DD, năm 2000–2100).";
  } else if (values.category === "fixed" && parsedDate.day !== 1) {
    errors.incurredOn = "Chi phí cố định phải có ngày phát sinh là ngày mùng 01 của tháng (YYYY-MM-01).";
  }

  const trimmedChannel = values.channel.trim();
  if (values.category === "marketing") {
    if (!trimmedChannel || !EXPENSE_CHANNEL_SET.has(trimmedChannel)) {
      errors.channel = "Chi phí marketing bắt buộc chọn kênh hợp lệ.";
    }
  } else if (trimmedChannel && !EXPENSE_CHANNEL_SET.has(trimmedChannel)) {
    errors.channel = "Kênh chi phí không hợp lệ.";
  }

  const trimmedSubcategory = values.subcategory.trim();
  if (trimmedSubcategory.length > EXPENSE_MAX_SUBCATEGORY_LEN) {
    errors.subcategory = `Phân loại phụ tối đa ${EXPENSE_MAX_SUBCATEGORY_LEN} ký tự.`;
  }

  const trimmedDesc = values.description.trim();
  if (!trimmedDesc) {
    errors.description = "Mô tả chi phí không được để trống.";
  } else if (trimmedDesc.length > EXPENSE_MAX_DESCRIPTION_LEN) {
    errors.description = `Mô tả tối đa ${EXPENSE_MAX_DESCRIPTION_LEN} ký tự.`;
  }

  const trimmedCampaignId = (values.campaignId ?? "").trim();
  if (trimmedCampaignId && values.category !== "marketing") {
    errors.campaignId = "Chỉ chi phí nhóm Marketing mới được gắn chiến dịch.";
  }

  if (Object.keys(errors).length > 0) {
    return { errors };
  }

  return {
    payload: {
      category: values.category,
      subcategory: trimmedSubcategory ? trimmedSubcategory : null,
      amountVnd: parsedAmount,
      incurredOn: values.incurredOn,
      channel: trimmedChannel ? (trimmedChannel as ExpenseChannel) : null,
      campaignId: values.category === "marketing" && trimmedCampaignId ? trimmedCampaignId : null,
      description: trimmedDesc
    }
  };
}
