import { Badge, type BadgeProps, type BadgeTone } from "./badge";

export type StatusTone = BadgeTone;

export interface StatusMeta {
  readonly label: string;
  readonly tone: StatusTone;
}

export const PRODUCT_STATUS_BADGE: Readonly<Record<string, StatusMeta>> = {
  active: { label: "Đang bán", tone: "ok" },
  draft: { label: "Chưa bán", tone: "warn" },
  archived: { label: "Ngừng bán", tone: "neu" }
};

export const CATALOG_STATUS_BADGE: Readonly<Record<string, StatusMeta>> = {
  visible: { label: "Hiển thị", tone: "ok" },
  hidden: { label: "Ẩn", tone: "neu" },
  published: { label: "Đã xuất bản", tone: "ok" },
  draft: { label: "Bản nháp", tone: "warn" },
  archived: { label: "Đã lưu trữ", tone: "neu" },
  active: { label: "Hoạt động", tone: "ok" },
  inactive: { label: "Ngừng hoạt động", tone: "neu" }
};

export const ACTIVE_FLAG_BADGE: Readonly<Record<"active" | "inactive", StatusMeta>> = {
  active: { label: "Hoạt động", tone: "ok" },
  inactive: { label: "Ngừng hoạt động", tone: "neu" }
};

export const INVENTORY_AVAILABILITY_BADGE: Readonly<Record<string, StatusMeta>> = {
  in_stock: { label: "Còn hàng", tone: "ok" },
  low_stock: { label: "Tồn thấp", tone: "warn" },
  out_of_stock: { label: "Hết hàng", tone: "bad" }
};

export const RECEIPT_STATUS_BADGE: Readonly<Record<string, StatusMeta>> = {
  draft: { label: "Bản nháp", tone: "warn" },
  posted: { label: "Đã chốt", tone: "ok" },
  cancelled: { label: "Đã hủy", tone: "neu" }
};

export const STOCKTAKE_STATUS_BADGE: Readonly<Record<string, StatusMeta>> = {
  counting: { label: "Đang đếm", tone: "info" },
  submitted: { label: "Chờ duyệt", tone: "warn" },
  approved: { label: "Đã duyệt", tone: "ok" },
  cancelled: { label: "Đã hủy", tone: "neu" }
};

export const ORDER_STATUS_BADGE: Readonly<Record<string, StatusMeta>> = {
  pending: { label: "Chờ xác nhận", tone: "warn" },
  confirmed: { label: "Đã xác nhận", tone: "info" },
  shipping: { label: "Đang giao", tone: "primary" },
  delivered: { label: "Đã giao", tone: "ok" },
  delivery_failed: { label: "Giao thất bại", tone: "bad" },
  cancelled: { label: "Đã hủy", tone: "neu" }
};

export const PAYMENT_STATUS_BADGE: Readonly<Record<string, StatusMeta>> = {
  unpaid: { label: "Chưa thanh toán", tone: "warn" },
  partially_paid: { label: "Thanh toán một phần", tone: "info" },
  paid: { label: "Đã thanh toán", tone: "ok" },
  partially_refunded: { label: "Hoàn một phần", tone: "warn" },
  refunded: { label: "Đã hoàn tiền", tone: "neu" },
  awaiting_settlement: { label: "Chờ đối soát", tone: "warn" },
  confirmed: { label: "Đã ghi nhận", tone: "ok" },
  voided: { label: "Đã hủy khoản thu", tone: "bad" }
};

export const SHIPMENT_STATUS_BADGE: Readonly<Record<string, StatusMeta>> = {
  created: { label: "Đã tạo vận đơn", tone: "neu" },
  picked_up: { label: "Đã lấy hàng", tone: "info" },
  in_transit: { label: "Đang vận chuyển", tone: "primary" },
  delivered: { label: "Đã giao", tone: "ok" },
  failed: { label: "Giao thất bại", tone: "bad" },
  returned: { label: "Đã nhận hàng hoàn", tone: "warn" },
  lost: { label: "Mất hàng", tone: "bad" },
  cancelled: { label: "Đã hủy vận đơn", tone: "neu" }
};

export const RETURN_STATUS_BADGE: Readonly<Record<string, StatusMeta>> = {
  requested: { label: "Chờ duyệt", tone: "warn" },
  approved: { label: "Đã duyệt", tone: "info" },
  rejected: { label: "Đã từ chối", tone: "bad" },
  resolved: { label: "Đã xử lý", tone: "ok" }
};

export const CUSTOMER_CONTACT_STATUS_BADGE: Readonly<Record<string, StatusMeta>> = {
  active: { label: "Đang hoạt động", tone: "ok" },
  do_not_contact: { label: "Không liên hệ (DNC)", tone: "warn" },
  erased: { label: "Đã xóa dữ liệu", tone: "bad" }
};

export const CUSTOMER_GROUP_BADGE: Readonly<Record<string, StatusMeta>> = {
  retail: { label: "Khách lẻ", tone: "neu" },
  wholesale: { label: "Khách sỉ", tone: "info" },
  reseller: { label: "Đại lý", tone: "tea" }
};

export const CONTENT_STATUS_BADGE: Readonly<Record<string, StatusMeta>> = {
  draft: { label: "Bản nháp", tone: "warn" },
  in_review: { label: "Chờ duyệt", tone: "info" },
  published: { label: "Đã xuất bản", tone: "ok" },
  archived: { label: "Đã lưu trữ", tone: "neu" }
};

export const REVIEW_STATUS_BADGE: Readonly<Record<string, StatusMeta>> = {
  pending: { label: "Chờ duyệt", tone: "warn" },
  approved: { label: "Đã duyệt", tone: "ok" },
  rejected: { label: "Từ chối", tone: "bad" }
};

export const CAMPAIGN_STATUS_BADGE: Readonly<Record<string, StatusMeta>> = {
  draft: { label: "Nháp", tone: "warn" },
  active: { label: "Đang chạy", tone: "ok" },
  completed: { label: "Hoàn tất", tone: "info" },
  cancelled: { label: "Đã hủy", tone: "neu" }
};

export const VOUCHER_STATUS_BADGE: Readonly<Record<string, StatusMeta>> = {
  active: { label: "Đang hoạt động", tone: "ok" },
  disabled: { label: "Đã tạm tắt", tone: "neu" }
};

export const REFERRAL_STATUS_BADGE: Readonly<Record<string, StatusMeta>> = {
  pending: { label: "Chờ đủ điều kiện", tone: "warn" },
  qualified: { label: "Đạt điều kiện", tone: "info" },
  rewarded: { label: "Đã phát hành thưởng", tone: "ok" },
  rejected: { label: "Bị từ chối", tone: "bad" }
};

export const SEO_LEVEL_BADGE: Readonly<Record<string, StatusMeta>> = {
  error: { label: "Lỗi", tone: "bad" },
  warning: { label: "Cảnh báo", tone: "warn" },
  info: { label: "Thông tin", tone: "info" }
};

export const EXPENSE_CATEGORY_BADGE: Readonly<Record<string, StatusMeta>> = {
  marketing: { label: "Marketing (M)", tone: "primary" },
  fixed: { label: "Chi phí cố định (X)", tone: "neu" },
  packaging: { label: "Đóng gói (F)", tone: "tea" },
  shipping_other: { label: "Vận chuyển khác (F)", tone: "info" },
  payment_fee: { label: "Phí thanh toán (F)", tone: "warn" },
  damage_other: { label: "Hao hụt / vỡ khác (F)", tone: "bad" },
  other: { label: "Chi phí khác (X)", tone: "neu" }
};

export interface StatusBadgeProps extends Omit<BadgeProps, "children"> {
  label: string;
  tone: StatusTone;
  showDot?: boolean;
}

export function StatusBadge({
  label,
  tone,
  showDot = true,
  ...props
}: StatusBadgeProps) {
  return (
    <Badge tone={tone} showDot={showDot} {...props}>
      {label}
    </Badge>
  );
}
