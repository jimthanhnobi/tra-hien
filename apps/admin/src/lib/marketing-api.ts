import type { components } from "@teapremium/api-client";
import { AdminApi, ApiError } from "./api";
import type { WaterfallBar } from "./finance-utils";
import { fromVnDateTimeLocal } from "./inventory-forms";
import { resolveStorePublicBaseUrl } from "./store-url";

export { resolveStorePublicBaseUrl };

/** Milliseconds of a date-time field typed as Vietnam time; NaN when it is not a valid date-time. */
export function vnLocalMs(value: string): number {
  try {
    const iso = fromVnDateTimeLocal(value);
    return iso ? Date.parse(iso) : Number.NaN;
  } catch {
    return Number.NaN;
  }
}

/** UTC instant for a date-time field typed as Vietnam time; null when the field is empty. */
export function vnLocalToUtcIso(value: string): string | null {
  return value.trim() ? new Date(vnLocalMs(value)).toISOString() : null;
}

type Schemas = components["schemas"];
export type TrackingLinkView = Schemas["TrackingLinkView"];
export type TrackingLinkPage = Schemas["TrackingLinkPage"];
export type CreateTrackingLinkRequest = Schemas["CreateTrackingLinkRequest"];
export type UpdateTrackingLinkRequest = Schemas["UpdateTrackingLinkRequest"];

export type CampaignSummaryView = Schemas["CampaignSummaryView"];
export type CampaignDetailView = Schemas["CampaignDetailView"];
export type CampaignPage = Schemas["CampaignPage"];
export type CampaignProductView = Schemas["CampaignProductView"];
export type CreateCampaignRequest = Schemas["CreateCampaignRequest"];
export type PatchCampaignRequest = Schemas["PatchCampaignRequest"];
export type PutCampaignProductsRequest = Schemas["PutCampaignProductsRequest"];
export type CampaignRecipientFilterRequest = Schemas["CampaignRecipientFilterRequest"];
export type CampaignRecipientPreviewView = Schemas["CampaignRecipientPreviewView"];
export type GenerateCampaignRecipientsResult = Schemas["GenerateCampaignRecipientsResult"];
export type CampaignRecipientItemView = Schemas["CampaignRecipientItemView"];
export type CampaignRecipientPage = Schemas["CampaignRecipientPage"];
export type SkipCampaignRecipientRequest = Schemas["SkipCampaignRecipientRequest"];
export type CampaignMetricsView = Schemas["CampaignMetricsView"];

export type AdminReferralItemView = Schemas["AdminReferralItemView"];
export type AdminReferralPage = Schemas["AdminReferralPage"];
export type CustomerReferralCodeView = Schemas["CustomerReferralCodeView"];

export type VoucherView = Schemas["VoucherView"];
export type VoucherPage = Schemas["VoucherPage"];
export type CreateVoucherRequest = Schemas["CreateVoucherRequest"];
export type PatchVoucherRequest = Schemas["PatchVoucherRequest"];

export const TRACKING_CHANNELS = [
  { value: "zalo_personal", label: "Zalo cá nhân" },
  { value: "zalo_oa", label: "Zalo OA" },
  { value: "facebook", label: "Facebook" },
  { value: "google_ads", label: "Google Ads" },
  { value: "sms", label: "SMS" },
  { value: "email", label: "Email" },
  { value: "offline", label: "Tại cửa hàng / QR in" },
  { value: "other", label: "Khác" }
] as const;

export type TrackingChannel = (typeof TRACKING_CHANNELS)[number]["value"];

export const CAMPAIGN_KINDS = [
  { value: "new_arrival", label: "Hàng mới về" },
  { value: "promotion", label: "Khuyến mãi" },
  { value: "care", label: "Chăm sóc / xin đồng ý" },
  { value: "reactivation", label: "Kích hoạt lại khách cũ" },
  { value: "content", label: "Nội dung / trà đạo" },
  { value: "other", label: "Khác" }
] as const;

export type CampaignKind = (typeof CAMPAIGN_KINDS)[number]["value"];

export const CAMPAIGN_STATUSES = [
  { value: "draft", label: "Nháp" },
  { value: "active", label: "Đang chạy" },
  { value: "completed", label: "Hoàn tất" },
  { value: "cancelled", label: "Đã hủy" }
] as const;

export type CampaignStatus = (typeof CAMPAIGN_STATUSES)[number]["value"];

export const REFERRAL_STATUSES = [
  { value: "pending", label: "Đang chờ đủ điều kiện" },
  { value: "qualified", label: "Đạt điều kiện (chưa cấp mã)" },
  { value: "rewarded", label: "Đã phát hành thưởng" },
  { value: "rejected", label: "Bị từ chối" }
] as const;

export type ReferralStatus = (typeof REFERRAL_STATUSES)[number]["value"];

export const REFERRAL_REJECT_REASON_LABELS: Record<string, string> = {
  order_cancelled: "Đơn hàng đã bị hủy",
  order_delivery_failed: "Giao hàng thất bại",
  order_below_minimum: "Đơn bị sửa xuống dưới mức tối thiểu của mã giới thiệu",
  commercial_refund: "Phát sinh hoàn tiền thương mại (trả hàng / điều chỉnh)",
  referrer_erased: "Hồ sơ người giới thiệu đã xóa dữ liệu",
  referral_self_not_allowed: "Người giới thiệu và người được giới thiệu là cùng một người",
  return_request_open: "Có yêu cầu trả hàng chưa đóng",
  yearly_reward_cap_reached: "Người giới thiệu đã đạt trần 20 lượt thưởng/năm"
};

export const VOUCHER_STATUSES = [
  { value: "active", label: "Đang hoạt động" },
  { value: "disabled", label: "Đã tạm tắt" }
] as const;

export type VoucherStatus = (typeof VOUCHER_STATUSES)[number]["value"];

export const VOUCHER_KINDS = [
  { value: "manual", label: "Thủ công (Admin)" },
  { value: "referral_reward", label: "Thưởng giới thiệu" }
] as const;

export type VoucherKind = (typeof VOUCHER_KINDS)[number]["value"];

export const VOUCHER_DISCOUNT_TYPES = [
  { value: "fixed", label: "Giảm cố định (VND)" },
  { value: "percent", label: "Giảm theo % (tối đa 50%)" }
] as const;

export type VoucherDiscountType = (typeof VOUCHER_DISCOUNT_TYPES)[number]["value"];

export const RECIPIENT_STATUS_LABELS: Record<string, string> = {
  selected: "Chờ gửi",
  sent: "Đã gửi",
  skipped: "Đã bỏ qua"
};

export const EXCLUSION_REASON_LABELS: Record<string, string> = {
  no_consent: "Thiếu hoặc đã rút đồng ý nhận tin",
  care_cooldown_180d: "Đã nhận chiến dịch chăm sóc trong 180 ngày",
  recent_campaign_message: "Đã nhận tin chiến dịch khác trong thời gian giãn cách",
  do_not_contact: "Khách yêu cầu không liên hệ",
  erased: "Hồ sơ đã xóa dữ liệu",
  merged: "Hồ sơ đã gộp sang khách khác",
  missing_contact_channel: "Thiếu thông tin liên hệ phù hợp với kênh chiến dịch",
  already_in_campaign: "Đã có sẵn trong danh sách người nhận chiến dịch này"
};

export const MANUAL_SEND_SKIP_PRESETS = [
  "Khách đã rút đồng ý nhận tin",
  "Không tìm thấy tài khoản Zalo",
  "Khách vừa đặt hàng gần đây",
  "Tạm hoãn gửi theo ghi chú chăm sóc"
] as const;

export const MAX_SKIP_REASON_LENGTH = 500;

export function isSafeZaloUrl(url: string | null | undefined): url is string {
  return typeof url === "string" && /^https:\/\/zalo\.me\/0[35789]\d{8}$/.test(url);
}

export function validateSkipReason(
  raw: string
): { ok: true; reason: string } | { ok: false; error: string } {
  if (raw.includes("\u0000")) {
    return { ok: false, error: "Lý do bỏ qua chứa ký tự không hợp lệ." };
  }
  const trimmed = raw.trim();
  const runeCount = Array.from(trimmed).length;
  if (runeCount === 0) {
    return { ok: false, error: "Vui lòng nhập lý do bỏ qua người nhận." };
  }
  if (runeCount > MAX_SKIP_REASON_LENGTH) {
    return { ok: false, error: `Lý do bỏ qua tối đa ${MAX_SKIP_REASON_LENGTH} ký tự.` };
  }
  return { ok: true, reason: trimmed };
}

export interface ManualSendProgress {
  total: number;
  selected: number;
  sent: number;
  skipped: number;
  processed: number;
  percent: number;
}

export function computeManualSendProgress(stats: {
  total: number;
  selected: number;
  sent: number;
  skipped: number;
}): ManualSendProgress {
  const total = Math.max(0, Number(stats.total) || 0);
  const selected = Math.max(0, Number(stats.selected) || 0);
  const sent = Math.max(0, Number(stats.sent) || 0);
  const skipped = Math.max(0, Number(stats.skipped) || 0);
  const processed = Math.min(total, sent + skipped);
  const percent = total > 0 ? Math.min(100, Math.round((processed / total) * 100)) : 0;
  return { total, selected, sent, skipped, processed, percent };
}

const CHANNEL_LABELS: Record<string, string> = Object.fromEntries(
  TRACKING_CHANNELS.map(item => [item.value, item.label])
);

const KIND_LABELS: Record<string, string> = Object.fromEntries(
  CAMPAIGN_KINDS.map(item => [item.value, item.label])
);

const STATUS_LABELS: Record<string, string> = Object.fromEntries(
  CAMPAIGN_STATUSES.map(item => [item.value, item.label])
);

export function trackingChannelLabel(channel: string | null | undefined): string {
  if (!channel) return "Chưa gắn kênh";
  return CHANNEL_LABELS[channel] ?? channel;
}

export function campaignKindLabel(kind: string | null | undefined): string {
  if (!kind) return "—";
  return KIND_LABELS[kind] ?? kind;
}

export function campaignStatusLabel(status: string | null | undefined): string {
  if (!status) return "—";
  return STATUS_LABELS[status] ?? status;
}

export function recipientStatusLabel(status: string | null | undefined): string {
  if (!status) return "—";
  return RECIPIENT_STATUS_LABELS[status] ?? status;
}

export function exclusionReasonLabel(reason: string): string {
  return EXCLUSION_REASON_LABELS[reason] ?? reason;
}

const REFERRAL_STATUS_LABELS: Record<string, string> = Object.fromEntries(
  REFERRAL_STATUSES.map(item => [item.value, item.label])
);

const VOUCHER_STATUS_LABELS: Record<string, string> = Object.fromEntries(
  VOUCHER_STATUSES.map(item => [item.value, item.label])
);

const VOUCHER_KIND_LABELS: Record<string, string> = Object.fromEntries(
  VOUCHER_KINDS.map(item => [item.value, item.label])
);

export function referralStatusLabel(status: string | null | undefined): string {
  if (!status) return "—";
  return REFERRAL_STATUS_LABELS[status] ?? status;
}

export function referralRejectReasonLabel(reason: string | null | undefined): string {
  if (!reason) return "—";
  return REFERRAL_REJECT_REASON_LABELS[reason] ?? reason;
}

export function voucherStatusLabel(status: string | null | undefined): string {
  if (!status) return "—";
  return VOUCHER_STATUS_LABELS[status] ?? status;
}

export function voucherKindLabel(kind: string | null | undefined): string {
  if (!kind) return "—";
  return VOUCHER_KIND_LABELS[kind] ?? kind;
}

export function formatVoucherDiscount(voucher: Pick<VoucherView, "discountType" | "discountValue" | "maxDiscountVnd">): string {
  if (voucher.discountType === "percent") {
    const base = `${voucher.discountValue}%`;
    return voucher.maxDiscountVnd != null
      ? `${base} (tối đa ${Number(voucher.maxDiscountVnd).toLocaleString("vi-VN")} ₫)`
      : base;
  }
  return `${Number(voucher.discountValue).toLocaleString("vi-VN")} ₫`;
}

export function isValidVoucherCode(code: string): boolean {
  return /^[A-Z0-9]{4,20}$/.test(code);
}

export interface VoucherFormValues {
  code: string;
  discountType: VoucherDiscountType;
  discountValue: string;
  maxDiscountVnd: string;
  minOrderVnd: string;
  usageLimit: string;
  perCustomerLimit: string;
  boundCustomerId: string;
  startsAt: string;
  endsAt: string;
  status: VoucherStatus;
}

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function validateVoucherForm(
  values: VoucherFormValues,
  mode: "create" | "edit"
): { ok: true } | { ok: false; errors: Partial<Record<keyof VoucherFormValues, string>> } {
  const errors: Partial<Record<keyof VoucherFormValues, string>> = {};

  if (mode === "create") {
    const normalizedCode = values.code.trim().toUpperCase();
    if (!isValidVoucherCode(normalizedCode)) {
      errors.code = "Mã voucher phải gồm 4–20 ký tự chữ in hoa hoặc số (A-Z, 0-9).";
    }
  }

  if (values.discountType !== "fixed" && values.discountType !== "percent") {
    errors.discountType = "Loại giảm giá không hợp lệ.";
  }

  const rawDiscount = values.discountValue.trim();
  const discountVal = /^\d+$/.test(rawDiscount) ? Number(rawDiscount) : Number.NaN;
  if (!Number.isSafeInteger(discountVal) || discountVal <= 0) {
    errors.discountValue = "Giá trị giảm phải là số nguyên dương.";
  } else if (values.discountType === "percent" && (discountVal < 1 || discountVal > 50)) {
    errors.discountValue = "Voucher giảm theo phần trăm chỉ cho phép từ 1% đến 50%.";
  }

  const rawMax = values.maxDiscountVnd.trim();
  if (values.discountType === "percent") {
    if (rawMax) {
      const maxVal = /^\d+$/.test(rawMax) ? Number(rawMax) : Number.NaN;
      if (!Number.isSafeInteger(maxVal) || maxVal <= 0) {
        errors.maxDiscountVnd = "Mức giảm tối đa phải là số nguyên dương (VND).";
      }
    }
  } else if (rawMax) {
    errors.maxDiscountVnd = "Mức giảm tối đa chỉ áp dụng cho voucher giảm theo phần trăm.";
  }

  const rawMin = values.minOrderVnd.trim();
  const minVal = rawMin === "" ? 0 : (/^\d+$/.test(rawMin) ? Number(rawMin) : Number.NaN);
  if (!Number.isSafeInteger(minVal) || minVal < 0) {
    errors.minOrderVnd = "Đơn tối thiểu phải là số nguyên không âm (VND).";
  }

  const rawUsage = values.usageLimit.trim();
  if (rawUsage) {
    const usageVal = /^\d+$/.test(rawUsage) ? Number(rawUsage) : Number.NaN;
    if (!Number.isSafeInteger(usageVal) || usageVal <= 0) {
      errors.usageLimit = "Giới hạn tổng lượt dùng phải là số nguyên dương hoặc để trống.";
    }
  }

  const rawPerCustomer = values.perCustomerLimit.trim();
  const perCustVal = /^\d+$/.test(rawPerCustomer) ? Number(rawPerCustomer) : Number.NaN;
  if (!Number.isSafeInteger(perCustVal) || perCustVal <= 0) {
    errors.perCustomerLimit = "Số lượt dùng mỗi khách phải là số nguyên dương.";
  }

  const rawBound = values.boundCustomerId.trim();
  if (rawBound && !UUID_REGEX.test(rawBound)) {
    errors.boundCustomerId = "Mã định danh khách chưa đúng. Hãy chép lại từ địa chỉ trang hồ sơ khách, hoặc để trống.";
  }

  const startsTrimmed = values.startsAt.trim();
  const endsTrimmed = values.endsAt.trim();
  const startsMs = startsTrimmed ? vnLocalMs(startsTrimmed) : Number.NaN;
  const endsMs = endsTrimmed ? vnLocalMs(endsTrimmed) : Number.NaN;
  if (!startsTrimmed || Number.isNaN(startsMs)) {
    errors.startsAt = "Vui lòng chọn thời điểm bắt đầu hợp lệ.";
  }
  if (!endsTrimmed || Number.isNaN(endsMs)) {
    errors.endsAt = "Vui lòng chọn thời điểm kết thúc hợp lệ.";
  }
  if (!Number.isNaN(startsMs) && !Number.isNaN(endsMs) && endsMs <= startsMs) {
    errors.endsAt = "Thời điểm kết thúc phải lớn hơn thời điểm bắt đầu.";
  }

  if (values.status !== "active" && values.status !== "disabled") {
    errors.status = "Trạng thái voucher không hợp lệ.";
  }

  return Object.keys(errors).length === 0 ? { ok: true } : { ok: false, errors };
}

export function setVoucherDiscountType(
  values: VoucherFormValues,
  discountType: VoucherDiscountType
): VoucherFormValues {
  return {
    ...values,
    discountType,
    maxDiscountVnd: discountType === "percent" ? values.maxDiscountVnd : ""
  };
}

export function buildCreateVoucherPayload(values: VoucherFormValues): CreateVoucherRequest {
  return {
    code: values.code.trim().toUpperCase(),
    discountType: values.discountType,
    discountValue: Number(values.discountValue.trim()),
    maxDiscountVnd:
      values.discountType === "percent" && values.maxDiscountVnd.trim()
        ? Number(values.maxDiscountVnd.trim())
        : null,
    minOrderVnd: values.minOrderVnd.trim() ? Number(values.minOrderVnd.trim()) : 0,
    usageLimit: values.usageLimit.trim() ? Number(values.usageLimit.trim()) : null,
    perCustomerLimit: Number(values.perCustomerLimit.trim()),
    boundCustomerId: values.boundCustomerId.trim() || null,
    startsAt: new Date(vnLocalMs(values.startsAt)).toISOString(),
    endsAt: new Date(vnLocalMs(values.endsAt)).toISOString(),
    status: values.status
  };
}

export function buildPatchVoucherPayload(
  rowVersion: string,
  values: VoucherFormValues
): PatchVoucherRequest {
  return {
    rowVersion,
    discountType: values.discountType,
    discountValue: Number(values.discountValue.trim()),
    maxDiscountVnd:
      values.discountType === "percent" && values.maxDiscountVnd.trim()
        ? Number(values.maxDiscountVnd.trim())
        : null,
    minOrderVnd: values.minOrderVnd.trim() ? Number(values.minOrderVnd.trim()) : 0,
    usageLimit: values.usageLimit.trim() ? Number(values.usageLimit.trim()) : null,
    perCustomerLimit: Number(values.perCustomerLimit.trim()),
    boundCustomerId: values.boundCustomerId.trim() || null,
    startsAt: new Date(vnLocalMs(values.startsAt)).toISOString(),
    endsAt: new Date(vnLocalMs(values.endsAt)).toISOString(),
    status: values.status
  };
}

export function allowedNextCampaignStatuses(current: CampaignStatus): readonly CampaignStatus[] {
  if (current === "draft") return ["active", "cancelled"];
  if (current === "active") return ["completed", "cancelled"];
  return [];
}

export function isTerminalCampaignStatus(status: string): boolean {
  return status === "completed" || status === "cancelled";
}

export function isValidCampaignCode(code: string): boolean {
  return /^[a-z0-9-]{3,40}$/.test(code);
}

export function isValidTrackingCodeFormat(code: string): boolean {
  return /^[A-Za-z0-9]{6,12}$/.test(code);
}

export function isValidInternalTargetPath(targetPath: string): boolean {
  const trimmed = targetPath.trim();
  if (!trimmed || trimmed.length > 500 || !trimmed.startsWith("/") || trimmed.startsWith("//")) {
    return false;
  }
  if (trimmed.includes("\\") || /[\u0000-\u001F\u007F\s]/.test(trimmed)) {
    return false;
  }
  const pathOnly = trimmed.split(/[?#]/, 1)[0] ?? "";
  for (const segment of pathOnly.split("/").filter(Boolean)) {
    if (segment === "." || segment === "..") return false;
  }
  return true;
}

export interface TrackingLinkFormValues {
  targetPath: string;
  channel: string;
  label: string;
  code: string;
  expiresAt: string;
}

export function validateTrackingLinkForm(
  values: TrackingLinkFormValues,
  mode: "create" | "edit"
): { ok: true } | { ok: false; errors: Partial<Record<keyof TrackingLinkFormValues, string>> } {
  const errors: Partial<Record<keyof TrackingLinkFormValues, string>> = {};
  const trimmedPath = values.targetPath.trim();
  if (!isValidInternalTargetPath(trimmedPath)) {
    errors.targetPath = "Đường dẫn đích phải là đường dẫn nội bộ hợp lệ bắt đầu bằng '/' (ví dụ /san-pham/am-tu-sa).";
  }

  const trimmedChannel = values.channel.trim();
  if (trimmedChannel && !(trimmedChannel in CHANNEL_LABELS)) {
    errors.channel = "Kênh theo dõi không hợp lệ.";
  }

  const trimmedLabel = values.label.trim();
  if (trimmedLabel.length > 160) {
    errors.label = "Nhãn mô tả tối đa 160 ký tự.";
  }

  if (mode === "create") {
    const trimmedCode = values.code.trim();
    if (trimmedCode && !isValidTrackingCodeFormat(trimmedCode)) {
      errors.code = "Mã tùy chọn phải gồm 6–12 ký tự chữ hoặc số (A-Z, a-z, 0-9).";
    }
  }

  const trimmedExpires = values.expiresAt.trim();
  if (trimmedExpires) {
    const parsed = vnLocalMs(trimmedExpires);
    if (Number.isNaN(parsed)) {
      errors.expiresAt = "Thời điểm hết hạn không hợp lệ.";
    } else if (mode === "create" && parsed <= Date.now()) {
      errors.expiresAt = "Thời điểm hết hạn phải lớn hơn thời điểm hiện tại.";
    }
  }

  return Object.keys(errors).length === 0 ? { ok: true } : { ok: false, errors };
}

export interface CampaignFormValues {
  code: string;
  name: string;
  kind: CampaignKind;
  channel: TrackingChannel;
  landingPath: string;
  messageTemplate: string;
  startsAt: string;
  endsAt: string;
  budgetVnd: string;
}

export function validateCampaignForm(
  values: CampaignFormValues,
  mode: "create" | "edit"
): { ok: true } | { ok: false; errors: Partial<Record<keyof CampaignFormValues, string>> } {
  const errors: Partial<Record<keyof CampaignFormValues, string>> = {};

  if (mode === "create") {
    const trimmedCode = values.code.trim();
    if (!isValidCampaignCode(trimmedCode)) {
      errors.code = "Mã chiến dịch phải gồm 3–40 ký tự chữ thường, số hoặc dấu gạch ngang (a-z, 0-9, -).";
    }
  }

  const trimmedName = values.name.trim();
  if (!trimmedName || trimmedName.length > 200) {
    errors.name = "Tên chiến dịch không được để trống và tối đa 200 ký tự.";
  }

  if (!(values.kind in KIND_LABELS)) {
    errors.kind = "Loại chiến dịch không hợp lệ.";
  }

  if (!(values.channel in CHANNEL_LABELS)) {
    errors.channel = "Kênh chiến dịch không hợp lệ.";
  }

  const trimmedLanding = values.landingPath.trim();
  if (trimmedLanding && !isValidInternalTargetPath(trimmedLanding)) {
    errors.landingPath = "Đường dẫn đích phải là đường dẫn nội bộ hợp lệ bắt đầu bằng '/'.";
  }

  if (values.messageTemplate.trim().length > 4000) {
    errors.messageTemplate = "Mẫu tin nhắn tối đa 4.000 ký tự.";
  }

  const startsTrimmed = values.startsAt.trim();
  const endsTrimmed = values.endsAt.trim();
  const startsMs = startsTrimmed ? vnLocalMs(startsTrimmed) : Number.NaN;
  const endsMs = endsTrimmed ? vnLocalMs(endsTrimmed) : Number.NaN;
  if (startsTrimmed && Number.isNaN(startsMs)) {
    errors.startsAt = "Thời điểm bắt đầu không hợp lệ.";
  }
  if (endsTrimmed && Number.isNaN(endsMs)) {
    errors.endsAt = "Thời điểm kết thúc không hợp lệ.";
  }
  if (!Number.isNaN(startsMs) && !Number.isNaN(endsMs) && endsMs < startsMs) {
    errors.endsAt = "Thời điểm kết thúc phải lớn hơn hoặc bằng thời điểm bắt đầu.";
  }

  const budgetTrimmed = values.budgetVnd.trim();
  if (budgetTrimmed) {
    const parsedBudget = /^\d+$/.test(budgetTrimmed) ? Number(budgetTrimmed) : Number.NaN;
    if (!Number.isSafeInteger(parsedBudget) || parsedBudget < 0) {
      errors.budgetVnd = "Ngân sách phải là số nguyên không âm (VND).";
    }
  }

  return Object.keys(errors).length === 0 ? { ok: true } : { ok: false, errors };
}

export interface CampaignAudienceFilterDraft {
  customerGroups: string[];
  vipFilter: "" | "true" | "false";
  tagIds: string[];
  purchasedWithinDays: string;
  notPurchasedForDays: string;
  minLtvVnd: string;
  maxLtvVnd: string;
}

export function buildCampaignFilterPayload(
  draft: CampaignAudienceFilterDraft
): { ok: true; payload: CampaignRecipientFilterRequest } | { ok: false; error: string } {
  const payload: CampaignRecipientFilterRequest = {};

  if (draft.customerGroups.length > 0) {
    payload.customerGroups = draft.customerGroups;
  }
  if (draft.vipFilter === "true") {
    payload.isVip = true;
  } else if (draft.vipFilter === "false") {
    payload.isVip = false;
  }
  if (draft.tagIds.length > 0) {
    payload.tagIds = draft.tagIds;
  }

  const within = draft.purchasedWithinDays.trim();
  if (within) {
    const num = /^\d+$/.test(within) ? Number(within) : Number.NaN;
    if (!Number.isSafeInteger(num) || num <= 0 || num > 36500) {
      return { ok: false, error: "Số ngày đã mua gần đây phải là số nguyên dương (1..36500)." };
    }
    payload.purchasedWithinDays = num;
  }

  const notFor = draft.notPurchasedForDays.trim();
  if (notFor) {
    const num = /^\d+$/.test(notFor) ? Number(notFor) : Number.NaN;
    if (!Number.isSafeInteger(num) || num <= 0 || num > 36500) {
      return { ok: false, error: "Số ngày chưa mua phải là số nguyên dương (1..36500)." };
    }
    payload.notPurchasedForDays = num;
  }

  const minRaw = draft.minLtvVnd.trim();
  let minNum: number | null = null;
  if (minRaw) {
    const num = /^\d+$/.test(minRaw) ? Number(minRaw) : Number.NaN;
    if (!Number.isSafeInteger(num) || num < 0) {
      return { ok: false, error: "Chi tiêu tối thiểu (LTV) phải là số nguyên không âm." };
    }
    minNum = num;
    payload.minLtvVnd = num;
  }

  const maxRaw = draft.maxLtvVnd.trim();
  if (maxRaw) {
    const num = /^\d+$/.test(maxRaw) ? Number(maxRaw) : Number.NaN;
    if (!Number.isSafeInteger(num) || num < 0) {
      return { ok: false, error: "Chi tiêu tối đa (LTV) phải là số nguyên không âm." };
    }
    if (minNum !== null && num < minNum) {
      return { ok: false, error: "Chi tiêu tối đa phải lớn hơn hoặc bằng chi tiêu tối thiểu." };
    }
    payload.maxLtvVnd = num;
  }

  return { ok: true, payload };
}

/** Public storefront address without its scheme, for search and social previews. */
export function storePublicHostLabel(): string {
  return resolveStorePublicBaseUrl().replace(/^https?:\/\//, "");
}

export function buildTrackingLinkUrl(code: string, storeBaseUrl?: string): string {
  const base = (storeBaseUrl ?? resolveStorePublicBaseUrl()).replace(/\/+$/, "");
  return `${base}/r/${encodeURIComponent(code)}`;
}

export function formatVietnamDateTime(iso: string | null | undefined): string {
  if (!iso) return "—";
  const parsed = new Date(iso);
  if (Number.isNaN(parsed.getTime())) return "—";
  return new Intl.DateTimeFormat("vi-VN", {
    timeZone: "Asia/Ho_Chi_Minh",
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false
  }).format(parsed);
}

const rateFormatter = new Intl.NumberFormat("vi-VN", {
  minimumFractionDigits: 1,
  maximumFractionDigits: 2
});

export function hasCostMetrics(metrics: CampaignMetricsView | null | undefined): boolean {
  return Boolean(
    metrics &&
      typeof metrics.cogsVnd === "number" &&
      typeof metrics.grossProfitVnd === "number" &&
      typeof metrics.profitAfterMarketingVnd === "number"
  );
}

export function formatAttributionWindow(
  startsAt: string | null | undefined,
  endsAtExclusive: string | null | undefined
): string {
  if (!startsAt && !endsAtExclusive) {
    return "Toàn thời gian (không giới hạn bắt đầu & kết thúc)";
  }
  if (startsAt && !endsAtExclusive) {
    return `Từ ${formatVietnamDateTime(startsAt)} (không giới hạn kết thúc)`;
  }
  if (!startsAt && endsAtExclusive) {
    return `Đến trước ${formatVietnamDateTime(endsAtExclusive)} (đã gồm +14 ngày)`;
  }
  return `${formatVietnamDateTime(startsAt)} → trước ${formatVietnamDateTime(endsAtExclusive)} (+14 ngày)`;
}

export function formatCampaignRate(value: number | null | undefined): string {
  if (value == null || !Number.isFinite(value)) return "—";
  return `${rateFormatter.format(value)}%`;
}

export function formatCampaignRoi(roiPercent: number | null | undefined): string {
  if (roiPercent == null || !Number.isFinite(roiPercent)) {
    return "— (chưa có chi phí M)";
  }
  const sign = roiPercent > 0 ? "+" : roiPercent < 0 ? "-" : "";
  return `${sign}${rateFormatter.format(Math.abs(roiPercent))}%`;
}

export interface CampaignFunnelBar {
  readonly key: string;
  readonly label: string;
  readonly count: number;
  readonly ratio: number;
  readonly tone: "primary" | "accent" | "success";
}

export function buildCampaignFunnelBars(metrics: CampaignMetricsView): CampaignFunnelBar[] {
  const rows: { key: string; label: string; count: number; tone: CampaignFunnelBar["tone"] }[] = [
    { key: "recipients", label: "Người nhận", count: Number(metrics.recipientsCount) || 0, tone: "primary" },
    { key: "sent", label: "Đã gửi", count: Number(metrics.sentRecipientsCount) || 0, tone: "primary" },
    { key: "clicked", label: "Đã click (không bot)", count: Number(metrics.clickedRecipientsCount) || 0, tone: "accent" },
    { key: "attributed", label: "Đơn gắn chiến dịch", count: Number(metrics.attributedOrdersCount) || 0, tone: "accent" },
    { key: "delivered", label: "Đơn đã giao", count: Number(metrics.deliveredOrdersCount) || 0, tone: "success" }
  ];
  const max = Math.max(1, ...rows.map(r => r.count));
  return rows.map(row => ({
    ...row,
    ratio: row.count > 0 ? Math.min(1, row.count / max) : 0
  }));
}

export function buildCampaignFinanceWaterfallBars(metrics: CampaignMetricsView): WaterfallBar[] {
  if (!hasCostMetrics(metrics)) {
    return [];
  }
  const nr = Number(metrics.netRevenueVnd) || 0;
  const cogs = Number(metrics.cogsVnd) || 0;
  const gp = Number(metrics.grossProfitVnd) || 0;
  const m = Number(metrics.marketingExpenseVnd) || 0;
  const pam = Number(metrics.profitAfterMarketingVnd) || 0;

  const raw: { code: string; label: string; value: number; tone: WaterfallBar["tone"] }[] = [
    { code: "NR", label: "Doanh thu thuần", value: nr, tone: nr < 0 ? "negative" : "revenue" },
    { code: "COGS", label: "Giá vốn hàng bán", value: cogs, tone: cogs < 0 ? "positive" : "cost" },
    { code: "GP", label: "Lãi gộp", value: gp, tone: gp < 0 ? "negative" : "positive" },
    { code: "M", label: "Chi phí MKT", value: m, tone: "cost" },
    { code: "GP-M", label: "Lãi sau MKT", value: pam, tone: pam < 0 ? "negative" : "positive" }
  ];
  const maxAbs = Math.max(1, ...raw.map(item => Math.abs(item.value)));
  return raw.map(item => ({
    ...item,
    heightRatio: item.value === 0 ? 0 : Math.min(1, Math.abs(item.value) / maxAbs)
  }));
}

// Query keys MUST NOT start with "auth" so AdminRuntime.clearOtherQueries() automatically purges marketing data on logout/401/permission change.
export const marketingQueryKeys = {
  root: ["marketing"] as const,
  trackingLinks: (channel: string, includeExpired: boolean, page: number, pageSize: number) =>
    ["marketing", "tracking-links", channel, includeExpired, page, pageSize] as const,
  campaigns: (status: string, kind: string, channel: string, page: number, pageSize: number) =>
    ["marketing", "campaigns", status, kind, channel, page, pageSize] as const,
  campaignDetail: (id: string) => ["marketing", "campaigns", "detail", id] as const,
  campaignMetrics: (id: string) => ["marketing", "campaigns", "metrics", id] as const,
  campaignRecipients: (id: string, status: string, page: number, pageSize: number) =>
    ["marketing", "campaigns", "recipients", id, status, page, pageSize] as const,
  campaignOptions: ["marketing", "campaigns", "options"] as const,
  referrals: (status: string, page: number, pageSize: number) =>
    ["marketing", "referrals", status, page, pageSize] as const,
  vouchers: (status: string, kind: string, q: string, page: number, pageSize: number) =>
    ["marketing", "vouchers", status, kind, q, page, pageSize] as const
};

function required<T>(data: T | undefined): T {
  if (data === undefined) throw new ApiError(502, {});
  return data;
}

export class MarketingApi {
  private readonly client;

  constructor(admin: AdminApi, readonly actorId: string) {
    this.client = admin.forActor(actorId);
  }

  async listTrackingLinks(
    query: { channel?: string; includeExpired?: boolean; page: number; pageSize: number },
    signal?: AbortSignal
  ): Promise<TrackingLinkPage> {
    const { data } = await this.client.GET("/api/v1/admin/tracking-links", {
      params: { query },
      signal
    });
    return required(data);
  }

  async createTrackingLink(body: CreateTrackingLinkRequest): Promise<TrackingLinkView> {
    const { data } = await this.client.POST("/api/v1/admin/tracking-links", { body });
    return required(data);
  }

  async updateTrackingLink(id: string, body: UpdateTrackingLinkRequest): Promise<TrackingLinkView> {
    const { data } = await this.client.PATCH("/api/v1/admin/tracking-links/{id}", {
      params: { path: { id } },
      body
    });
    return required(data);
  }

  async deleteTrackingLink(id: string): Promise<void> {
    await this.client.DELETE("/api/v1/admin/tracking-links/{id}", {
      params: { path: { id } }
    });
  }

  async listCampaigns(
    query: { status?: string; kind?: string; channel?: string; page: number; pageSize: number },
    signal?: AbortSignal
  ): Promise<CampaignPage> {
    const { data } = await this.client.GET("/api/v1/admin/campaigns", {
      params: { query },
      signal
    });
    return required(data);
  }

  /** Every campaign, for a pick list: the server answers at most 100 a page. */
  async listAllCampaigns(signal?: AbortSignal): Promise<CampaignSummaryView[]> {
    const rows: CampaignSummaryView[] = [];
    for (let page = 1; ; page++) {
      const batch = await this.listCampaigns({ page, pageSize: 100 }, signal);
      rows.push(...batch.items);
      if (rows.length >= Number(batch.totalItems)) return rows;
      if (!batch.items.length) throw new ApiError(502, { title: "Danh sách chiến dịch chưa đầy đủ. Hãy tải lại." });
    }
  }

  async getCampaign(id: string, signal?: AbortSignal): Promise<CampaignDetailView> {
    const { data } = await this.client.GET("/api/v1/admin/campaigns/{id}", {
      params: { path: { id } },
      signal
    });
    return required(data);
  }

  async createCampaign(body: CreateCampaignRequest): Promise<CampaignDetailView> {
    const { data } = await this.client.POST("/api/v1/admin/campaigns", {
      body,
      params: { header: { "X-CSRF-TOKEN": "" } }
    });
    return required(data);
  }

  async patchCampaign(id: string, body: PatchCampaignRequest): Promise<CampaignDetailView> {
    const { data } = await this.client.PATCH("/api/v1/admin/campaigns/{id}", {
      params: { path: { id }, header: { "X-CSRF-TOKEN": "" } },
      body
    });
    return required(data);
  }

  async putCampaignProducts(id: string, body: PutCampaignProductsRequest): Promise<CampaignDetailView> {
    const { data } = await this.client.PUT("/api/v1/admin/campaigns/{id}/products", {
      params: { path: { id }, header: { "X-CSRF-TOKEN": "" } },
      body
    });
    return required(data);
  }

  async previewCampaignRecipients(
    id: string,
    body: CampaignRecipientFilterRequest
  ): Promise<CampaignRecipientPreviewView> {
    const { data } = await this.client.POST("/api/v1/admin/campaigns/{id}/recipients/preview", {
      params: { path: { id }, header: { "X-CSRF-TOKEN": "" } },
      body
    });
    return required(data);
  }

  async generateCampaignRecipients(
    id: string,
    body: CampaignRecipientFilterRequest
  ): Promise<GenerateCampaignRecipientsResult> {
    const { data } = await this.client.POST("/api/v1/admin/campaigns/{id}/recipients", {
      params: { path: { id }, header: { "X-CSRF-TOKEN": "" } },
      body
    });
    return required(data);
  }

  async listCampaignRecipients(
    id: string,
    query: { status?: string; page: number; pageSize: number },
    signal?: AbortSignal
  ): Promise<CampaignRecipientPage> {
    const { data } = await this.client.GET("/api/v1/admin/campaigns/{id}/recipients", {
      params: { path: { id }, query },
      signal
    });
    return required(data);
  }

  async markRecipientSent(
    campaignId: string,
    recipientId: string
  ): Promise<CampaignRecipientItemView> {
    const { data } = await this.client.POST("/api/v1/admin/campaigns/{id}/recipients/{rid}/mark-sent", {
      params: { path: { id: campaignId, rid: recipientId }, header: { "X-CSRF-TOKEN": "" } }
    });
    return required(data);
  }

  async skipRecipient(
    campaignId: string,
    recipientId: string,
    body: SkipCampaignRecipientRequest
  ): Promise<CampaignRecipientItemView> {
    const { data } = await this.client.POST("/api/v1/admin/campaigns/{id}/recipients/{rid}/skip", {
      params: { path: { id: campaignId, rid: recipientId }, header: { "X-CSRF-TOKEN": "" } },
      body
    });
    return required(data);
  }

  async getCampaignMetrics(id: string, signal?: AbortSignal): Promise<CampaignMetricsView> {
    const { data } = await this.client.GET("/api/v1/admin/campaigns/{id}/metrics", {
      params: { path: { id } },
      signal
    });
    return required(data);
  }

  async listReferrals(
    query: { status?: string; page: number; pageSize: number },
    signal?: AbortSignal
  ): Promise<AdminReferralPage> {
    const { data } = await this.client.GET("/api/v1/admin/referrals", {
      params: { query },
      signal
    });
    return required(data);
  }

  async issueCustomerReferralCode(customerId: string): Promise<CustomerReferralCodeView> {
    const { data } = await this.client.POST("/api/v1/admin/customers/{id}/referral-code", {
      params: { path: { id: customerId }, header: { "X-CSRF-TOKEN": "" } }
    });
    return required(data);
  }

  async listVouchers(
    query: { status?: string; kind?: string; q?: string; page: number; pageSize: number },
    signal?: AbortSignal
  ): Promise<VoucherPage> {
    const { data } = await this.client.GET("/api/v1/admin/vouchers", {
      params: { query },
      signal
    });
    return required(data);
  }

  async getVoucher(id: string, signal?: AbortSignal): Promise<VoucherView> {
    const { data } = await this.client.GET("/api/v1/admin/vouchers/{id}", {
      params: { path: { id } },
      signal
    });
    return required(data);
  }

  async createVoucher(body: CreateVoucherRequest): Promise<VoucherView> {
    const { data } = await this.client.POST("/api/v1/admin/vouchers", {
      body,
      params: { header: { "X-CSRF-TOKEN": "" } }
    });
    return required(data);
  }

  async patchVoucher(id: string, body: PatchVoucherRequest): Promise<VoucherView> {
    const { data } = await this.client.PATCH("/api/v1/admin/vouchers/{id}", {
      params: { path: { id }, header: { "X-CSRF-TOKEN": "" } },
      body
    });
    return required(data);
  }
}
