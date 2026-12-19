import type { components } from "@teapremium/api-client";
import { AdminApi, ApiError } from "./api";

type Schemas = components["schemas"];

export type StaffView = Schemas["StaffView"];
export type StaffPage = Schemas["StaffPage"];
export type CreateStaffRequest = Schemas["CreateStaffRequest"];
export type PatchStaffRequest = Schemas["PatchStaffRequest"];

export const staffRootKey = ["staff-admin"] as const;
export const staffListKey = (page: number, pageSize: number) =>
  [...staffRootKey, "list", page, pageSize] as const;
export const staffDetailKey = (id: string) =>
  [...staffRootKey, "detail", id] as const;

/**
 * Exact role definitions matching backend `StaffPermissions.ByRole`
 * (`backend/src/TeaPremium.Application/Iam/StaffPermissions.cs`) and `docs/spec/02-architecture.md` §7.
 * Never add roles absent from the committed backend/spec matrix.
 */
export const STAFF_ROLES = ["owner", "sales", "content"] as const;
export type StaffRole = (typeof STAFF_ROLES)[number];

export interface StaffRoleMeta {
  readonly code: StaffRole;
  readonly label: string;
  readonly tone: "tea" | "primary" | "info";
  readonly summary: string;
  readonly permissions: readonly string[];
}

export const STAFF_ROLE_META: Readonly<Record<StaffRole, StaffRoleMeta>> = {
  owner: {
    code: "owner",
    label: "Chủ shop",
    tone: "tea",
    summary:
      "Toàn quyền quản trị: sản phẩm, giá bán/giá vốn, kho & duyệt kiểm kê, đơn hàng, hoàn tiền, khách hàng (gồm xuất/xóa/gộp), marketing & chi phí, nội dung, tài chính, cài đặt, nhân viên và nhật ký hệ thống.",
    permissions: [
      "catalog.read",
      "catalog.write",
      "catalog.publish",
      "pricing.write",
      "costs.read",
      "inventory.read",
      "inventory.write",
      "inventory.approve",
      "orders.read",
      "orders.write",
      "orders.override_price",
      "payments.write",
      "refunds.write",
      "returns.write",
      "customers.read",
      "customers.write",
      "customers.export",
      "customers.erase",
      "customers.merge",
      "marketing.write",
      "marketing.spend",
      "content.write",
      "content.publish",
      "finance.read",
      "finance.write",
      "settings.write",
      "staff.manage",
      "audit.read"
    ]
  },
  sales: {
    code: "sales",
    label: "Bán hàng & Kho",
    tone: "primary",
    summary:
      "Xem sản phẩm, nhập/điều chỉnh/kiểm kê kho, xử lý đơn hàng, sửa giá dòng đơn, ghi nhận thanh toán & hoàn trả, quản lý khách hàng và chiến dịch marketing.",
    permissions: [
      "catalog.read",
      "inventory.read",
      "inventory.write",
      "orders.read",
      "orders.write",
      "orders.override_price",
      "payments.write",
      "returns.write",
      "customers.read",
      "customers.write",
      "marketing.write"
    ]
  },
  content: {
    code: "content",
    label: "Nội dung & SEO",
    tone: "info",
    summary:
      "Tạo, sửa và xuất bản sản phẩm/danh mục, xem trạng thái tồn kho (còn/hết hàng), biên tập và xuất bản nội dung bài viết, trang chủ đề và SEO.",
    permissions: [
      "catalog.read",
      "catalog.write",
      "catalog.publish",
      "inventory.read",
      "content.write",
      "content.publish"
    ]
  }
};

export const STAFF_PERMISSION_LABELS: Readonly<Record<string, string>> = {
  "catalog.read": "Xem sản phẩm & danh mục",
  "catalog.write": "Sửa sản phẩm, ảnh, thuộc tính & SEO",
  "catalog.publish": "Xuất bản sản phẩm",
  "pricing.write": "Cập nhật giá bán & giá khuyến mãi",
  "costs.read": "Xem giá vốn & biên lãi",
  "inventory.read": "Xem tồn kho",
  "inventory.write": "Nhập kho, điều chỉnh & đếm kiểm kê",
  "inventory.approve": "Duyệt kiểm kê & điều chỉnh tăng tồn",
  "orders.read": "Xem đơn hàng",
  "orders.write": "Tạo & xử lý đơn hàng",
  "orders.override_price": "Sửa giá dòng đơn hàng",
  "payments.write": "Ghi nhận & đối soát thanh toán",
  "refunds.write": "Hoàn tiền đơn hàng",
  "returns.write": "Xử lý hoàn trả hàng",
  "customers.read": "Xem hồ sơ khách hàng",
  "customers.write": "Tạo & sửa khách hàng, tương tác",
  "customers.export": "Xuất danh sách khách hàng",
  "customers.erase": "Xóa dữ liệu cá nhân khách hàng",
  "customers.merge": "Gộp hồ sơ khách hàng trùng",
  "marketing.write": "Quản lý chiến dịch & liên kết theo dõi",
  "marketing.spend": "Ghi nhận chi phí marketing",
  "content.write": "Soạn thảo bài viết, tác giả & trang chủ đề",
  "content.publish": "Xuất bản nội dung",
  "finance.read": "Xem báo cáo tài chính",
  "finance.write": "Ghi nhận & quản lý chi phí tài chính",
  "settings.write": "Cấu hình hệ thống",
  "staff.manage": "Quản lý tài khoản & phân quyền nhân viên",
  "audit.read": "Xem nhật ký kiểm toán"
};

export function isStaffRole(value: string): value is StaffRole {
  return (STAFF_ROLES as readonly string[]).includes(value);
}

export function getStaffRoleMeta(role: string): StaffRoleMeta | null {
  return isStaffRole(role) ? STAFF_ROLE_META[role] : null;
}

export function getStaffRoleLabel(role: string): string {
  return getStaffRoleMeta(role)?.label ?? role;
}

export function getStaffPermissionLabel(permission: string): string {
  return STAFF_PERMISSION_LABELS[permission] ?? permission;
}

export function getEffectivePermissions(roles: readonly string[]): string[] {
  const unique = new Set<string>();
  for (const role of roles) {
    const meta = getStaffRoleMeta(role);
    if (!meta) continue;
    for (const permission of meta.permissions) {
      unique.add(permission);
    }
  }
  return Array.from(unique).sort();
}

export const STAFF_UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isValidUuid(value: string): boolean {
  return STAFF_UUID_PATTERN.test(value);
}

export const STAFF_PASSWORD_MIN_LENGTH = 12;
export const STAFF_PASSWORD_MAX_LENGTH = 1024;

export interface PasswordPolicyResult {
  readonly minLength: boolean;
  readonly maxLength: boolean;
  readonly hasUppercase: boolean;
  readonly hasLowercase: boolean;
  readonly hasDigit: boolean;
  readonly hasNonAlphanumeric: boolean;
  readonly valid: boolean;
}

/**
 * Pure `BR-IAM-01` password policy validator matching ASP.NET Core Identity password options:
 * length 12..1024, >=1 uppercase `[A-Z]`, >=1 lowercase `[a-z]`, >=1 digit `[0-9]`,
 * and >=1 non-alphanumeric `[^A-Za-z0-9]`.
 */
export function validateStaffPassword(password: string): PasswordPolicyResult {
  const minLength = password.length >= STAFF_PASSWORD_MIN_LENGTH;
  const maxLength = password.length <= STAFF_PASSWORD_MAX_LENGTH;
  const hasUppercase = /[A-Z]/.test(password);
  const hasLowercase = /[a-z]/.test(password);
  const hasDigit = /[0-9]/.test(password);
  const hasNonAlphanumeric = /[^A-Za-z0-9]/.test(password);
  const valid =
    minLength &&
    maxLength &&
    hasUppercase &&
    hasLowercase &&
    hasDigit &&
    hasNonAlphanumeric;

  return {
    minLength,
    maxLength,
    hasUppercase,
    hasLowercase,
    hasDigit,
    hasNonAlphanumeric,
    valid
  };
}

export interface PatchStaffInput {
  isActive?: boolean | null;
  locked?: boolean | null;
  roles?: readonly string[] | null;
  newPassword?: string | null;
}

/**
 * Builds a complete `PatchStaffRequest` with all 5 required keys explicitly populated
 * (`null` for untouched fields) to satisfy generated OpenAPI schema & strict TypeScript.
 */
export function buildPatchStaffRequest(
  rowVersion: string,
  patch: PatchStaffInput
): PatchStaffRequest {
  return {
    rowVersion,
    isActive: patch.isActive ?? null,
    locked: patch.locked ?? null,
    roles: patch.roles != null ? [...patch.roles] : null,
    newPassword: patch.newPassword ?? null
  };
}

function required<T>(data: T | undefined): T {
  if (data === undefined) throw new ApiError(502, {});
  return data;
}

function assertUuid(id: string) {
  if (!isValidUuid(id)) {
    throw new ApiError(400, { code: "validation_failed" });
  }
}

export class StaffApi {
  constructor(private readonly admin: AdminApi) {}

  async list(page = 1, pageSize = 20, signal?: AbortSignal): Promise<StaffPage> {
    return required(
      (
        await this.admin.client.GET("/api/v1/admin/staff", {
          params: { query: { page, pageSize } },
          signal
        })
      ).data
    );
  }

  async get(id: string, signal?: AbortSignal): Promise<StaffView> {
    assertUuid(id);
    return required(
      (
        await this.admin.client.GET("/api/v1/admin/staff/{id}", {
          params: { path: { id } },
          signal
        })
      ).data
    );
  }

  async create(body: CreateStaffRequest): Promise<StaffView> {
    return required(
      (
        await this.admin.client.POST("/api/v1/admin/staff", {
          body
        })
      ).data
    );
  }

  async patch(id: string, body: PatchStaffRequest): Promise<StaffView> {
    assertUuid(id);
    return required(
      (
        await this.admin.client.PATCH("/api/v1/admin/staff/{id}", {
          params: { path: { id } },
          body
        })
      ).data
    );
  }
}
