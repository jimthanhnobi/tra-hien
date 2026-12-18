import { ApiError } from "../../lib/api";
import { CONTENT_STATUS_BADGE, type StatusMeta } from "../ui/index";

export const states: Record<string, string> = {
  draft: "Bản nháp",
  in_review: "Chờ duyệt",
  published: "Đã xuất bản",
  archived: "Đã lưu trữ"
};

export const PAGE_KIND_LABELS: Readonly<Record<string, string>> = {
  about: "Giới thiệu",
  policy_return: "Đổi trả",
  policy_shipping: "Vận chuyển",
  policy_payment: "Thanh toán",
  policy_privacy: "Bảo mật",
  terms: "Điều khoản",
  custom: "Trang khác"
};

export function resolveContentStatusBadge(status?: string | null): StatusMeta {
  if (!status) {
    return { label: "Bản nháp", tone: "warn" };
  }
  return CONTENT_STATUS_BADGE[status] ?? { label: states[status] ?? status, tone: "neu" };
}

export function formatDateTime(value?: string | null): string | null {
  if (!value) return null;
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime()) ? value : parsed.toLocaleString("vi-VN");
}

export function required<T>(value: T | undefined): T {
  if (value === undefined) throw new ApiError(502, {});
  return value;
}

export function field(form: FormData, name: string) {
  return String(form.get(name) ?? "").trim();
}
