import { ApiError } from "./api";

export const orderStatuses = {
  pending: "Chờ xác nhận", confirmed: "Đã xác nhận", shipping: "Đang giao",
  delivered: "Đã giao", delivery_failed: "Giao thất bại", cancelled: "Đã hủy"
};
export const paymentStatuses = {
  unpaid: "Chưa thanh toán", partially_paid: "Thanh toán một phần", paid: "Đã thanh toán",
  partially_refunded: "Hoàn một phần", refunded: "Đã hoàn tiền",
  awaiting_settlement: "Chờ đối soát", confirmed: "Đã ghi nhận", voided: "Đã hủy khoản thu"
};
export const shipmentStatuses = {
  created: "Đã tạo vận đơn", picked_up: "Đã lấy hàng", in_transit: "Đang vận chuyển",
  delivered: "Đã giao", failed: "Giao thất bại", returned: "Đã nhận hàng hoàn", cancelled: "Đã hủy vận đơn"
};
export const salesChannels = {
  web: "Website", zalo_personal: "Zalo cá nhân", zalo_oa: "Zalo OA",
  facebook: "Facebook", phone: "Điện thoại", in_person: "Tại cửa hàng", other: "Khác"
};
export const paymentMethods = { cod: "Thu hộ COD", bank_transfer: "Chuyển khoản", cash: "Tiền mặt" };
export const returnStatuses = { requested: "Chờ duyệt", approved: "Đã duyệt", rejected: "Đã từ chối", resolved: "Đã xử lý" };
export const returnReasons = { damaged_in_transit: "Hỏng khi vận chuyển", defective: "Lỗi sản phẩm", wrong_item: "Giao nhầm" };
export const returnResolutions = { refund: "Hoàn tiền", replacement: "Đổi hàng" };
export const refundKinds = { overpayment: "Hoàn phần thu thừa", return: "Hoàn do trả hàng", cancellation: "Hoàn đơn hủy hoặc giao thất bại", adjustment: "Hoàn điều chỉnh" };

const money = new Intl.NumberFormat("vi-VN", { style: "currency", currency: "VND" });
const clock = new Intl.DateTimeFormat("vi-VN", { timeZone: "Asia/Ho_Chi_Minh", dateStyle: "short", timeStyle: "short" });

export function vnd(amount: number | null | undefined) {
  return amount == null ? "—" : money.format(amount);
}

export function dateTime(value: string | null | undefined) {
  if (!value || !Number.isFinite(Date.parse(value))) return "—";
  return clock.format(new Date(value));
}

export function label(labels: Readonly<Record<string, string>>, value: string | null | undefined) {
  return value ? labels[value] ?? "Không rõ" : "—";
}

export function readText(input: FormData, key: string) {
  return String(input.get(key) ?? "").trim();
}

export function readInteger(value: string, field: string, min = 0, max = Number.MAX_SAFE_INTEGER) {
  const result = Number(value);
  if (!/^\d+$/.test(value) || !Number.isSafeInteger(result) || result < min || result > max) {
    throw invalidField(field, "Nhập số nguyên hợp lệ.");
  }
  return result;
}

export function invalidField(field: string, message: string) {
  return new ApiError(400, { code: "validation_failed", errors: { [field]: [message] } });
}

export function optionalInteger(input: FormData, key: string) {
  const value = readText(input, key);
  return value === "" ? undefined : readInteger(value, key);
}

export function vietnamTime(raw: string) {
  const parsed = Date.parse(raw + ":00Z");
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(raw) || !Number.isFinite(parsed)
    || new Date(parsed).toISOString().slice(0, 16) !== raw) {
    throw invalidField("time", "Nhập thời điểm hợp lệ theo giờ Việt Nam.");
  }
  return raw + ":00+07:00";
}

export function transactionTime(raw: string) {
  return raw ? vietnamTime(raw) : new Date(Date.now() + 7 * 60 * 60 * 1000).toISOString().replace("Z", "+07:00");
}

export function vietnamNow() {
  return new Date(Date.now() + 7 * 60 * 60 * 1000).toISOString().slice(0, 16);
}

export function uncertainWrite(error: unknown) {
  return !(error instanceof ApiError) || error.status >= 500 || error.status === 408
    || error.code === "idempotency_key_reused" || error.code === "idempotency_in_progress";
}

export const orderErrors: Readonly<Record<string, string>> = {
  order_recovery_storage_unavailable: "Trình duyệt chưa thể lưu hoặc điều phối thao tác giữa các tab. Kiểm tra lưu trữ trước khi gửi.",
  order_actor_changed: "Tài khoản đã thay đổi. Hãy đối chiếu yêu cầu của tài khoản đã gửi ban đầu.",
  order_recovery_busy: "Một tab khác đang xử lý thao tác này.",
  idempotency_reconciliation_required: "Máy chủ không còn kết quả để phát lại. Hãy đối chiếu yêu cầu ban đầu.",
  order_retry_expired: "Đã quá thời hạn gửi lại. Hãy đối chiếu kết quả trước khi tạo yêu cầu mới.",
  return_refund_required: "Phiếu vẫn còn quyền hoàn tiền hàng hoặc phí giao hàng.",
  return_window_expired: "Phiếu đã vượt thời hạn yêu cầu đổi trả.",
  return_quantity_exceeded: "Số lượng đổi trả vượt số hàng còn có thể trả.",
  replacement_shipment_pending: "Lần gửi trước chưa kết thúc hoặc chưa nhập hoàn đủ.",
  discount_requires_owner: "Mức giảm này cần chủ shop duyệt.",
  cod_call_required: "Cần xác nhận đã gọi khách và ghi chú cuộc gọi.",
  fee_exceeds_gross_cod: "Phí đối soát vượt tiền COD đã chọn.",
  carrier_mismatch: "Chỉ đối soát các khoản thuộc cùng một hãng vận chuyển.",
  payment_has_refunds: "Không thể hủy khoản thu vì đơn đã hoàn tiền.",
  refund_limit_exceeded: "Số tiền đề nghị vượt giới hạn hoàn được phép.",
  no_restockable_lines: "Phiếu không có hàng có thể nhập lại kho.",
  evidence_read_failed: "Không tải được bằng chứng. Hãy thử lại để lấy liên kết mới nếu cần.",
  evidence_file_invalid: "Chọn ảnh JPEG, PNG, WebP, AVIF tối đa 15 MiB hoặc MP4, MOV tối đa 50 MiB.",
  evidence_upload_expired: "Liên kết tải bằng chứng đã hết hạn.",
  evidence_upload_failed: "Tải bằng chứng thất bại. Hãy chọn tệp để thử lại."
};
