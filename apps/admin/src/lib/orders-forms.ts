import { ApiError } from "./api";
import { fieldText } from "./field-texts";
import { serverNow } from "./server-clock";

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
  delivered: "Đã giao", failed: "Giao thất bại", returned: "Đã nhận hàng hoàn", lost: "Mất hàng", cancelled: "Đã hủy vận đơn"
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

/**
 * A blank time means now. The server clock estimate can be up to a second behind, so a step sent right after
 * the previous one would look earlier than it. `after` holds times the server already recorded: the latest one
 * is a safe floor, sent back unchanged because it has more digits than a Date keeps.
 */
export function transactionTime(raw: string, after: readonly (string | null | undefined)[] = []) {
  if (raw) return vietnamTime(raw);
  const now = serverNow();
  let latest = "";
  for (const time of after) {
    if (time && Date.parse(time) >= now && (!latest || Date.parse(time) > Date.parse(latest)
      || (Date.parse(time) === Date.parse(latest) && time > latest))) latest = time;
  }
  return latest || new Date(now + 7 * 60 * 60 * 1000).toISOString().replace("Z", "+07:00");
}

export function vietnamNow() {
  return new Date(serverNow() + 7 * 60 * 60 * 1000).toISOString().slice(0, 16);
}

export function uncertainWrite(error: unknown) {
  return !(error instanceof ApiError) || error.status >= 500 || error.status === 408
    || error.code === "idempotency_key_reused" || error.code === "idempotency_in_progress";
}

const notSellableReasons: Readonly<Record<string, string>> = {
  product_not_active: "sản phẩm chưa mở bán hoặc đã ngừng bán",
  variant_not_active: "biến thể đang tắt",
  price_not_sellable: "chưa có giá bán hợp lệ",
  not_found: "không còn trong danh mục"
};
const orderFieldCodes: Readonly<Record<string, string>> = {
  discount_note_required: "Nhập lý do giảm giá.",
  invalid_phone: "Số điện thoại người nhận chưa hợp lệ.",
  ward_required: "Chọn hoặc nhập phường/xã.",
  invalid_address_location: "Tỉnh/Thành phố hoặc Phường/Xã không hợp lệ hoặc đã ngừng hoạt động."
};

function asRecord(value: unknown): Record<string, unknown> {
  return value !== null && typeof value === "object" ? value as Record<string, unknown> : {};
}

function stockDetail(raw: string) {
  try {
    const item = asRecord(JSON.parse(raw));
    const available = Number(item.available);
    if (typeof item.sku !== "string" || !Number.isSafeInteger(available)) return null;
    return available > 0 ? `${item.sku}: chỉ còn bán thêm được ${available}.` : `${item.sku}: đã hết hàng.`;
  } catch {
    return null;
  }
}

/** Details of a refused order in words staff can act on; never the raw server values. */
export function orderErrorDetails(error: ApiError): { message: string; details: string[] } | null {
  const values = Object.values(error.fields).flat();
  if (error.code === "out_of_stock") {
    return {
      message: "Không đủ hàng để giữ cho đơn này. Giảm số lượng hoặc bỏ sản phẩm rồi lưu lại.",
      details: values.map(stockDetail).filter(detail => detail !== null)
    };
  }
  if (error.code === "variant_not_sellable") {
    const items = Array.isArray(error.data.items) ? error.data.items.map(asRecord) : [];
    return {
      message: "Đơn có sản phẩm chưa bán được. Bỏ sản phẩm đó hoặc mở bán rồi lưu lại.",
      details: items.map(item => {
        const reason = notSellableReasons[String(item.reason)] ?? "không bán được";
        return `${typeof item.sku === "string" ? item.sku : "Một sản phẩm"}: ${reason}.`;
      })
    };
  }
  if (values.some(value => orderFieldCodes[value])) {
    return { message: error.message, details: values.map(value => orderFieldCodes[value] ?? fieldText(value)) };
  }
  return null;
}

/** Why a variant cannot be put on an order (BR-CAT-15); null when it can. */
export function notSellableReason(
  productStatus: string | null | undefined,
  variantStatus: string | null | undefined,
  priceVnd: number | string | null | undefined
): string | null {
  if (productStatus === "archived") return "Đã ngừng bán";
  if (productStatus !== "active") return "Chưa mở bán";
  if (variantStatus !== "active") return "Biến thể đang tắt";
  const price = Number(priceVnd ?? 0);
  if (!Number.isSafeInteger(price) || price < 1 || price > 10_000_000_000) return "Chưa có giá bán";
  return null;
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
  cod_confirmation_required: "Đơn thu hộ (COD) cần tích “Đã gọi xác nhận với khách” và nhập ghi chú cuộc gọi.",
  cancel_reason_required: "Nhập lý do hủy đơn.",
  failure_reason_required: "Nhập lý do giao thất bại.",
  loss_reason_required: "Nhập lý do mất hàng.",
  invalid_delivered_at: "Thời điểm giao hàng không hợp lệ: không được ở tương lai hoặc trước bước giao trước đó.",
  invalid_event_time: "Thời điểm đã chọn không hợp lệ: không được ở tương lai hoặc trước bước giao trước đó.",
  settled_at_in_future: "Thời điểm đối soát không được ở tương lai.",
  settled_at_before_delivery: "Thời điểm đối soát không được trước lúc giao hàng.",
  backfilled_order_immutable: "Đơn lịch sử không ghi thêm khoản thu hoặc hoàn tiền.",
  negative_net_payment: "Tổng tiền hoàn không được vượt tổng tiền đã thu.",
  return_request_has_no_lines: "Phiếu đổi trả cần ít nhất một dòng hàng.",
  return_quantity_exceeds_order: "Số lượng hoàn vượt số lượng khách đã mua.",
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
