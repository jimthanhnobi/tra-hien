let vndFormatter: Intl.NumberFormat | null = null;
let dateTimeFormatter: Intl.DateTimeFormat | null = null;
let dateFormatter: Intl.DateTimeFormat | null = null;

export function toNumber(value: number | string | null | undefined): number {
  if (typeof value === "number") return Number.isFinite(value) ? value : 0;
  if (typeof value === "string" && value.trim().length > 0) {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : 0;
  }
  return 0;
}

export function formatVnd(value: number | string | null | undefined): string {
  vndFormatter ??= new Intl.NumberFormat("vi-VN");
  return `${vndFormatter.format(Math.round(toNumber(value)))} ₫`;
}

export function formatDateTimeVn(iso: string | null | undefined): string {
  if (!iso) return "";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  dateTimeFormatter ??= new Intl.DateTimeFormat("vi-VN", {
    timeZone: "Asia/Ho_Chi_Minh",
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit"
  });
  return dateTimeFormatter.format(date);
}

export function formatDateVn(iso: string | null | undefined): string {
  if (!iso) return "";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  dateFormatter ??= new Intl.DateTimeFormat("vi-VN", {
    timeZone: "Asia/Ho_Chi_Minh",
    day: "2-digit",
    month: "2-digit",
    year: "numeric"
  });
  return dateFormatter.format(date);
}

export function normalizeVnPhone(raw: string): string | null {
  const cleaned = raw.replace(/[\s.\-()]/g, "");
  if (/^0[35789]\d{8}$/.test(cleaned)) return `+84${cleaned.slice(1)}`;
  if (/^84[35789]\d{8}$/.test(cleaned)) return `+${cleaned}`;
  if (/^\+84[35789]\d{8}$/.test(cleaned)) return cleaned;
  return null;
}

export function availabilityLabel(availability: string | null | undefined): string {
  switch (availability) {
    case "in_stock":
      return "Còn hàng";
    case "sold":
      return "Đã bán";
    case "out_of_stock":
    default:
      return "Hết hàng";
  }
}

export function paymentMethodLabel(method: string | null | undefined): string {
  switch (method) {
    case "bank_transfer":
      return "Chuyển khoản ngân hàng (VietQR)";
    case "cod":
      return "Thanh toán khi nhận hàng (COD)";
    default:
      return method || "Chưa xác định";
  }
}

export function paymentStatusLabel(status: string | null | undefined): string {
  switch (status) {
    case "paid":
      return "Đã thanh toán";
    case "partially_paid":
      return "Thanh toán một phần";
    case "refunded":
      return "Đã hoàn tiền";
    case "partially_refunded":
      return "Hoàn tiền một phần";
    case "unpaid":
    default:
      return "Chưa thanh toán";
  }
}

export function orderStatusLabel(status: string, paymentMethod?: string, paymentStatus?: string): string {
  if (status === "pending" && paymentMethod === "bank_transfer" && paymentStatus !== "paid") {
    return "Chờ thanh toán";
  }
  switch (status) {
    case "pending":
      return "Chờ xác nhận";
    case "confirmed":
      return "Đã xác nhận";
    case "shipping":
      return "Đang giao";
    case "delivered":
      return "Đã giao";
    case "delivery_failed":
      return "Giao không thành công";
    case "cancelled":
      return "Đã hủy";
    default:
      return status;
  }
}

export function shipmentStatusLabel(status: string): string {
  switch (status) {
    case "created":
      return "Đã tạo vận đơn";
    case "picked_up":
      return "Đã lấy hàng";
    case "in_transit":
      return "Đang vận chuyển";
    case "delivered":
      return "Giao thành công";
    case "failed":
      return "Giao thất bại";
    case "returned":
      return "Đã hoàn kho";
    case "lost":
      return "Thất lạc khi giao";
    default:
      return status;
  }
}

export function formatAttributeValue(attr: {
  optionLabel?: string | null;
  text?: string | null;
  number?: number | string | null;
  unit?: string | null;
  boolean?: boolean | null;
  dimensions?: {
    l?: number | string | null;
    w?: number | string | null;
    h?: number | string | null;
    d?: number | string | null;
    mouth?: number | string | null;
  } | null;
}): string {
  if (attr.optionLabel) return attr.optionLabel;
  if (attr.text) return attr.text;
  if (attr.number !== null && attr.number !== undefined && `${attr.number}`.trim() !== "") {
    return attr.unit ? `${attr.number} ${attr.unit}` : `${attr.number}`;
  }
  if (typeof attr.boolean === "boolean") return attr.boolean ? "Có" : "Không";
  if (attr.dimensions) {
    const parts: string[] = [];
    if (attr.dimensions.l != null) parts.push(`Dài ${attr.dimensions.l}`);
    if (attr.dimensions.w != null) parts.push(`Rộng ${attr.dimensions.w}`);
    if (attr.dimensions.h != null) parts.push(`Cao ${attr.dimensions.h}`);
    if (attr.dimensions.d != null) parts.push(`Đường kính ${attr.dimensions.d}`);
    if (attr.dimensions.mouth != null) parts.push(`Miệng ${attr.dimensions.mouth}`);
    if (parts.length > 0) {
      return attr.unit ? `${parts.join(" × ")} (${attr.unit})` : parts.join(" × ");
    }
  }
  return "—";
}
