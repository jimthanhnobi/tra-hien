import type { Auth } from "./api";

export type NavigationPermission = string | readonly string[] | null;

export interface NavigationItem {
  readonly path: string;
  readonly label: string;
  readonly permission: NavigationPermission;
  readonly icon:
    | "home"
    | "package"
    | "warehouse"
    | "orders"
    | "users"
    | "megaphone"
    | "file"
    | "search"
    | "chart"
    | "settings"
    | "staff";
}

export const navigation: readonly NavigationItem[] = [
  { path: "/", label: "Tổng quan", permission: null, icon: "home" },
  { path: "/catalog", label: "Sản phẩm", permission: "catalog.read", icon: "package" },
  { path: "/inventory", label: "Kho hàng", permission: "inventory.read", icon: "warehouse" },
  { path: "/orders", label: "Đơn hàng", permission: "orders.read", icon: "orders" },
  { path: "/customers", label: "Khách hàng", permission: "customers.read", icon: "users" },
  { path: "/marketing", label: "Tiếp thị", permission: "marketing.write", icon: "megaphone" },
  { path: "/content", label: "Nội dung", permission: "content.write", icon: "file" },
  { path: "/seo", label: "SEO", permission: ["catalog.read", "content.write"], icon: "search" },
  { path: "/finance", label: "Tài chính", permission: ["finance.read", "finance.write", "marketing.spend"], icon: "chart" },
  { path: "/settings", label: "Cài đặt", permission: "settings.write", icon: "settings" },
  { path: "/staff", label: "Nhân viên", permission: "staff.manage", icon: "staff" },
  { path: "/system", label: "Nhật ký hệ thống", permission: "audit.read", icon: "settings" }
] as const;

export function hasNavigationPermission(
  permission: NavigationPermission,
  permissions: readonly string[]
): boolean {
  if (permission === null) return true;
  if (typeof permission === "string") return permissions.includes(permission);
  return permission.some(p => permissions.includes(p));
}

export function visibleNavigation(permissions: readonly string[]) {
  return navigation.filter(item => hasNavigationPermission(item.permission, permissions));
}

// BR-IAM-02: backend flags alone decide onboarding; roles never grant UI permissions.
export function destination(auth: Auth | null) {
  if (!auth) return "/login";
  if (auth.passwordChangeRequired) return "/change-password";
  if (auth.totpRequired) return "/totp-setup";
  return "/";
}
