import { ApiError } from "../../lib/api";

export const states: Record<string, string> = { draft: "Bản nháp", in_review: "Chờ duyệt", published: "Đã xuất bản", archived: "Đã lưu trữ" };

export function required<T>(value: T | undefined): T {
  if (value === undefined) throw new ApiError(502, {});
  return value;
}

export function field(form: FormData, name: string) {
  return String(form.get(name) ?? "").trim();
}
