import type { components } from "@teapremium/api-client";
import { AdminApi, ApiError } from "./api";
import { isUuid } from "./inventory-forms";

type Schemas = components["schemas"];

export type NotificationRef = Schemas["SystemNotificationRef"];
export type SystemNotification = Schemas["SystemNotificationView"];
export type SystemNotificationPage = Schemas["SystemNotificationPage"];
export type OutboxMessage = Schemas["SystemOutboxMessageView"];
export type OutboxPage = Schemas["SystemOutboxPage"];

export type NotificationChannel = "email" | "telegram";
export type NotificationStatus = "queued" | "sent" | "failed";
export type OutboxStatus = "dead" | "pending";

export const systemRootKey = ["system"] as const;
export const systemNotificationsKey = [...systemRootKey, "notifications"] as const;
export const systemOutboxKey = [...systemRootKey, "outbox"] as const;

function required<T>(data: T | undefined): T {
  if (data === undefined) throw new ApiError(502, {});
  return data;
}

/** Every call here is for the owner role only; screens check it before they mount. */
export class SystemApi {
  constructor(private readonly admin: AdminApi) {}

  async notifications(
    query: { channel?: NotificationChannel; status?: NotificationStatus; page: number; pageSize: number },
    signal?: AbortSignal
  ): Promise<SystemNotificationPage> {
    return required((await this.admin.client.GET("/api/v1/admin/system/notifications", { params: { query }, signal })).data);
  }

  async outbox(
    query: { status: OutboxStatus; page: number; pageSize: number },
    signal?: AbortSignal
  ): Promise<OutboxPage> {
    return required((await this.admin.client.GET("/api/v1/admin/system/outbox", { params: { query }, signal })).data);
  }

  /** The server queues a stopped message once; a repeated request is a conflict, not a second send. */
  async retry(id: string): Promise<OutboxMessage> {
    if (!isUuid(id)) throw new ApiError(400, { code: "validation_failed" });
    return required((await this.admin.client.POST("/api/v1/admin/system/outbox/{id}/retry", {
      params: { path: { id } }
    })).data);
  }
}

export const channelLabels: Readonly<Record<string, string>> = { email: "Email", telegram: "Telegram" };

const templateLabels: Readonly<Record<string, string>> = {
  order_placed_shop: "Báo shop có đơn mới",
  daily_digest_shop: "Tổng kết ngày cho shop",
  inventory_reconciliation_shop: "Báo shop lệch tồn kho",
  outbox_dead_shop: "Báo shop có việc bị lỗi",
  seo_audit_weekly_shop: "Báo cáo SEO hằng tuần",
  job_failure_shop: "Báo shop có việc chạy nền lỗi liên tục",
  order_placed_customer: "Xác nhận đơn cho khách",
  payment_received_customer: "Báo khách đã nhận tiền",
  order_shipped_customer: "Báo khách đơn đang giao",
  order_cancelled_customer: "Báo khách đơn đã hủy",
  referral_reward_customer: "Tặng voucher giới thiệu",
  review_request_customer: "Mời khách đánh giá",
  account_password_reset: "Đặt lại mật khẩu khách",
  account_email_verification: "Xác minh email khách"
};

const messageTypeLabels: Readonly<Record<string, string>> = {
  NotificationDelivery: "Gửi thông báo",
  OrderPlaced: "Xử lý đơn mới",
  OrderConfirmed: "Xử lý đơn đã xác nhận",
  OrderShipped: "Xử lý đơn đã gửi",
  OrderDelivered: "Xử lý đơn đã giao",
  OrderCancelled: "Xử lý đơn đã hủy",
  OrderDeliveryFailed: "Xử lý đơn giao không thành công",
  StorefrontInvalidate: "Cập nhật trang bán hàng",
  InventoryAlert: "Cảnh báo tồn kho",
  CustomerStatsRecompute: "Tính lại số liệu khách",
  DeleteMediaFiles: "Xóa tệp ảnh",
  RebuildProductSearchText: "Cập nhật tìm kiếm sản phẩm"
};

const NOT_CONFIGURED = "Chưa cài đặt kênh gửi này trên máy chủ.";
const REFUSED = "Nơi nhận từ chối tin này. Kiểm tra lại địa chỉ hoặc nội dung.";
const errorLabels: Readonly<Record<string, string>> = {
  smtp_not_configured: NOT_CONFIGURED,
  telegram_not_configured: NOT_CONFIGURED,
  smtp_auth_failed: "Máy chủ email từ chối tài khoản gửi.",
  telegram_auth_failed: "Telegram từ chối mã bot.",
  smtp_tls_failed: "Không mở được kết nối an toàn tới máy chủ email.",
  smtp_tls_required_for_auth: "Máy chủ email chưa có kết nối an toàn.",
  smtp_connect_failed: "Không kết nối được máy chủ email.",
  smtp_connection_closed: "Máy chủ email ngắt kết nối giữa chừng.",
  smtp_io_error: "Mất kết nối khi đang gửi email.",
  smtp_timeout: "Máy chủ email trả lời quá chậm.",
  smtp_transient_error: "Máy chủ email đang bận.",
  smtp_protocol_error: "Máy chủ email trả lời không hợp lệ.",
  smtp_rejected: REFUSED,
  telegram_api_rejected: REFUSED,
  telegram_bad_request: REFUSED,
  telegram_invalid_recipient: "Mã cuộc trò chuyện Telegram không đúng.",
  telegram_invalid_payload: "Nội dung tin Telegram không hợp lệ.",
  telegram_invalid_response: "Telegram trả lời không hợp lệ.",
  telegram_http_error: "Telegram báo lỗi.",
  telegram_server_error: "Telegram đang gặp sự cố.",
  telegram_rate_limited: "Telegram tạm chặn vì gửi quá nhiều.",
  telegram_network_error: "Mất kết nối tới Telegram.",
  telegram_timeout: "Telegram trả lời quá chậm.",
  delivery_cancelled: "Việc gửi bị dừng giữa chừng.",
  customer_delivery_suppressed: "Không gửi vì khách không còn nhận tin này.",
  attempts_exhausted: "Đã thử nhiều lần nhưng không được.",
  handler_unavailable: "Hệ thống chưa có phần xử lý việc này.",
  handler_failed: "Lỗi khi xử lý.",
  invalid_notification_payload: "Dữ liệu thông báo không hợp lệ."
};

// The other side may have accepted the message before the connection was lost.
const maybeDelivered = new Set([
  "smtp_timeout", "smtp_connection_closed", "smtp_io_error", "telegram_timeout", "telegram_network_error", "delivery_cancelled"
]);

export const templateLabel = (template: string) => templateLabels[template] ?? template;
export const messageTypeLabel = (type: string) => messageTypeLabels[type] ?? type;
export const deliveryErrorLabel = (code: string | null | undefined) =>
  code ? errorLabels[code] ?? "Lỗi chưa rõ nguyên nhân." : null;
export const mayHaveArrived = (code: string | null | undefined) => Boolean(code && maybeDelivered.has(code));

/** The order page, for the notifications that are about an order. */
export const notificationOrderHref = (ref: NotificationRef) =>
  ref.refType === "order" && isUuid(ref.refId) ? `/orders/${ref.refId}` : null;
