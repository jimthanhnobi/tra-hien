import type { components, paths } from "@teapremium/api-client";
import { AdminApi, ApiError } from "./api";
import { nextVnDate } from "./customers-forms";

export type AuditEntry = components["schemas"]["AdminOrderAuditEntry"];
export type AuditPage = components["schemas"]["CatalogPageOfAdminOrderAuditEntry"];
type AuditQuery = NonNullable<paths["/api/v1/admin/audit"]["get"]["parameters"]["query"]>;

export const auditKey = ["audit"] as const;
/** The API sends this in place of a value it will not show. */
export const REDACTED = "[redacted]";

export interface AuditFilters {
  readonly entityType: string;
  readonly entityId: string;
  readonly actorId: string;
  readonly from: string;
  /** Last day shown, as staff read it. The API takes the day after. */
  readonly to: string;
}

export const NO_AUDIT_FILTERS: AuditFilters = { entityType: "", entityId: "", actorId: "", from: "", to: "" };

export function auditQuery(filters: AuditFilters, page: number, pageSize: number): AuditQuery {
  return {
    ...(filters.entityType ? { entityType: filters.entityType } : {}),
    ...(filters.entityId ? { entityId: filters.entityId } : {}),
    ...(filters.actorId ? { actorId: filters.actorId } : {}),
    ...(filters.from ? { from: filters.from } : {}),
    ...(filters.to ? { to: nextVnDate(filters.to) } : {}),
    page,
    pageSize
  };
}

export class AuditApi {
  constructor(private readonly admin: AdminApi) {}

  async list(query: AuditQuery, signal?: AbortSignal): Promise<AuditPage> {
    const { data } = await this.admin.client.GET("/api/v1/admin/audit", { params: { query }, signal });
    if (!data) throw new ApiError(502, {});
    return data;
  }
}

export const ORDER_ENTITY = "sales.orders";

export const auditEntityLabels: Readonly<Record<string, string>> = {
  "sales.orders": "Đơn hàng",
  "sales.payments": "Thanh toán",
  "sales.refunds": "Hoàn tiền",
  "sales.return_requests": "Yêu cầu trả hàng",
  "sales.shipments": "Vận chuyển",
  "sales.cod_settlements": "Đối soát COD",
  "catalog.products": "Sản phẩm",
  "catalog.variants": "Biến thể sản phẩm",
  "catalog.categories": "Danh mục",
  "catalog.collections": "Bộ sưu tập",
  "catalog.materials": "Chất liệu",
  "catalog.artisans": "Nghệ nhân",
  "catalog.product_reviews": "Đánh giá sản phẩm",
  "pricing.sale_prices": "Giá khuyến mãi",
  "pricing.vouchers": "Voucher",
  "inventory.stock_levels": "Tồn kho",
  "inventory.receipts": "Phiếu nhập kho",
  "inventory.receipt_lines": "Dòng phiếu nhập kho",
  "inventory.stocktakes": "Phiên kiểm kê",
  "crm.customers": "Khách hàng",
  "crm.customer_accounts": "Tài khoản khách",
  "crm.customer_addresses": "Địa chỉ khách",
  "crm.customer_interests": "Sở thích khách",
  "crm.consents": "Đồng ý nhận tin",
  "crm.interactions": "Tương tác với khách",
  "crm.tags": "Nhãn khách hàng",
  "crm.data_requests": "Yêu cầu dữ liệu cá nhân",
  "marketing.campaigns": "Chiến dịch",
  "marketing.campaign_recipients": "Người nhận chiến dịch",
  "marketing.tracking_links": "Liên kết theo dõi",
  "marketing.referral_codes": "Mã giới thiệu",
  "marketing.referrals": "Lượt giới thiệu",
  "content.articles": "Bài viết",
  "content.article_categories": "Chuyên mục bài viết",
  "content.authors": "Tác giả",
  "content.landing_pages": "Trang chủ đề",
  "content.pages": "Trang nội dung",
  "content.redirects": "Chuyển hướng",
  "content.not_found_logs": "Đường dẫn 404",
  "finance.expenses": "Chi phí",
  "iam.staff_users": "Nhân viên",
  "platform.settings": "Cài đặt"
};

const actionLabels: Readonly<Record<string, string>> = {
  create: "Tạo mới",
  update: "Sửa",
  delete: "Xóa",
  state_change: "Đổi trạng thái",
  access: "Xem hoặc xuất dữ liệu"
};
const actorLabels: Readonly<Record<string, string>> = { staff: "Nhân viên", customer: "Khách hàng", system: "Hệ thống" };

export const auditEntityLabel = (type: string) => auditEntityLabels[type] ?? type;
export const auditActionLabel = (action: string) => actionLabels[action] ?? action;
export const auditActorLabel = (entry: Pick<AuditEntry, "actorType" | "actorName">) =>
  entry.actorName ?? actorLabels[entry.actorType] ?? entry.actorType;

export function auditValue(value: string | null | undefined): string {
  if (value === null || value === undefined || value === "") return "trống";
  if (value === REDACTED) return "đã ẩn";
  if (value === "true") return "có";
  if (value === "false") return "không";
  return value;
}

/** Only the records that have a page of their own. */
export function auditEntityHref(entry: Pick<AuditEntry, "entityType" | "entityId">): string | null {
  if (!entry.entityId) return null;
  if (entry.entityType === ORDER_ENTITY) return `/orders/${entry.entityId}`;
  if (entry.entityType === "crm.customers") return `/customers/${entry.entityId}`;
  if (entry.entityType === "catalog.products") return `/catalog/products/${entry.entityId}`;
  return null;
}
