import { hasNavigationPermission, type NavigationPermission } from "../../lib/navigation";
import { resolveStorePublicBaseUrl } from "../../lib/store-url";

export const ADMIN_FEATURE_FLAGS = {
  // "Bán tại cửa hàng" (POS) is an unconfirmed design assumption absent from docs/spec/.
  posInStoreChannel: false
} as const;

export type ShellIconName =
  | "dashboard"
  | "sales"
  | "products"
  | "inventory"
  | "customers"
  | "content"
  | "marketing"
  | "reports"
  | "settings"
  | "globe"
  | "store";

export interface ShellNavChild {
  readonly id: string;
  readonly label: string;
  readonly href: string;
  readonly permission: NavigationPermission;
  readonly activePrefixes?: readonly string[];
  readonly keywords?: readonly string[];
}

export interface ShellNavItem {
  readonly id: string;
  readonly label: string;
  readonly icon: ShellIconName;
  readonly href?: string;
  readonly external?: boolean;
  readonly permission: NavigationPermission;
  readonly activePrefixes?: readonly string[];
  readonly keywords?: readonly string[];
  readonly children?: readonly ShellNavChild[];
  readonly featureFlag?: keyof typeof ADMIN_FEATURE_FLAGS;
  readonly statusTag?: string;
}

export interface ShellNavGroup {
  readonly id: string;
  readonly label: string;
  readonly items: readonly ShellNavItem[];
}

const STOREFRONT_URL = resolveStorePublicBaseUrl();

export const SHELL_NAV_GROUPS: readonly ShellNavGroup[] = [
  {
    id: "main",
    label: "Menu chính",
    items: [
      {
        id: "overview",
        label: "Tổng quan",
        icon: "dashboard",
        href: "/",
        permission: null,
        keywords: ["dashboard", "trang chủ", "việc cần làm"]
      },
      {
        id: "sales",
        label: "Bán hàng",
        icon: "sales",
        permission: ["orders.read", "orders.write", "payments.write"],
        keywords: ["đơn hàng", "cod", "thanh toán"],
        children: [
          {
            id: "orders-list",
            label: "Đơn hàng",
            href: "/orders",
            permission: "orders.read",
            activePrefixes: ["/orders"],
            keywords: ["danh sách đơn", "vận đơn"]
          },
          {
            id: "orders-new",
            label: "Tạo đơn nhanh",
            href: "/orders/new",
            permission: "orders.write",
            activePrefixes: ["/orders/new"],
            keywords: ["đơn mới", "tạo đơn"]
          },
          {
            id: "orders-settlements",
            label: "Thanh toán & COD",
            href: "/orders/settlements",
            permission: "payments.write",
            activePrefixes: ["/orders/settlements"],
            keywords: ["đối soát", "chuyển khoản", "cod"]
          }
        ]
      },
      {
        id: "catalog",
        label: "Sản phẩm",
        icon: "products",
        permission: "catalog.read",
        keywords: ["catalog", "trà cụ", "ấm chén", "sku"],
        children: [
          {
            id: "catalog-products",
            label: "Tất cả sản phẩm",
            href: "/catalog/products",
            permission: "catalog.read",
            activePrefixes: ["/catalog/products"],
            keywords: ["sản phẩm", "danh sách sản phẩm", "biến thể", "import sản phẩm"]
          },
          {
            id: "catalog-hub",
            label: "Danh mục & Phân loại",
            href: "/catalog/categories",
            permission: "catalog.read",
            activePrefixes: [
              "/catalog/categories",
              "/catalog/product-types",
              "/catalog/materials",
              "/catalog/artisans",
              "/catalog/collections"
            ],
            keywords: [
              "danh mục",
              "cây danh mục",
              "phân loại",
              "loại sản phẩm",
              "thuộc tính",
              "chất liệu",
              "nghệ nhân",
              "bộ sưu tập",
              "taxonomy"
            ]
          }
        ]
      },
      {
        id: "inventory",
        label: "Kho",
        icon: "inventory",
        href: "/inventory",
        permission: "inventory.read",
        activePrefixes: ["/inventory"],
        keywords: ["tồn kho", "nhập kho", "phiếu nhập", "kiểm kê", "điều chỉnh kho", "tồn đầu kỳ"]
      },
      {
        id: "reports",
        label: "Báo cáo",
        icon: "reports",
        href: "/finance",
        permission: ["finance.read", "finance.write", "marketing.spend"],
        activePrefixes: ["/finance"],
        keywords: ["tài chính", "doanh thu", "p&l", "chi phí"]
      },
      {
        id: "customers",
        label: "Khách hàng",
        icon: "customers",
        permission: "customers.read",
        keywords: ["crm", "hồ sơ khách", "zalo"],
        children: [
          {
            id: "customers-list",
            label: "Danh sách khách",
            href: "/customers",
            permission: "customers.read",
            activePrefixes: ["/customers"],
            keywords: ["khách hàng", "vip"]
          },
          {
            id: "customers-followups",
            label: "Hẹn chăm sóc",
            href: "/customers/follow-ups",
            permission: "customers.read",
            activePrefixes: ["/customers/follow-ups"],
            keywords: ["chăm sóc", "lịch hẹn"]
          },
          {
            id: "customers-import",
            label: "Import khách",
            href: "/customers/import",
            permission: "customers.write",
            activePrefixes: ["/customers/import"],
            keywords: ["nhập khách cũ", "excel"]
          },
          {
            id: "customers-tags",
            label: "Nhãn khách hàng",
            href: "/customers/tags",
            permission: "customers.write",
            activePrefixes: ["/customers/tags"],
            keywords: ["tag", "phân nhóm"]
          }
        ]
      },
      {
        id: "content-seo",
        label: "Nội dung & SEO",
        icon: "content",
        permission: ["content.write", "catalog.read"],
        keywords: ["bài viết", "blog", "seo", "404", "redirect"],
        children: [
          {
            id: "content-hub",
            label: "Nội dung",
            href: "/content",
            permission: "content.write",
            activePrefixes: ["/content"],
            keywords: ["bài viết", "tác giả", "trang chủ đề", "đánh giá"]
          },
          {
            id: "seo-hub",
            label: "SEO Audit & 404",
            href: "/seo",
            permission: ["catalog.read", "content.write"],
            activePrefixes: ["/seo"],
            keywords: ["seo", "audit", "404", "chuyển hướng"]
          }
        ]
      },
      {
        id: "marketing",
        label: "Marketing",
        icon: "marketing",
        href: "/marketing",
        permission: "marketing.write",
        activePrefixes: ["/marketing"],
        keywords: ["chiến dịch zalo", "voucher", "giới thiệu"]
      },
      {
        id: "settings",
        label: "Cài đặt",
        icon: "settings",
        permission: ["settings.write", "staff.manage", "audit.read"],
        keywords: ["cấu hình", "nhân viên", "phân quyền"],
        children: [
          {
            id: "settings-general",
            label: "Cài đặt chung",
            href: "/settings",
            permission: "settings.write",
            activePrefixes: ["/settings"],
            keywords: ["cài đặt", "thông tin cửa hàng", "số điện thoại", "địa chỉ", "zalo", "chân trang"]
          },
          {
            id: "settings-staff",
            label: "Nhân viên",
            href: "/staff",
            permission: "staff.manage",
            activePrefixes: ["/staff"],
            keywords: ["tài khoản", "vai trò", "quyền"]
          },
          {
            id: "settings-system-log",
            label: "Nhật ký hệ thống",
            href: "/system/audit",
            permission: "audit.read",
            activePrefixes: ["/system"],
            keywords: ["audit", "nhật ký thao tác", "email lỗi", "telegram", "gửi lại", "thông báo"]
          }
        ]
      }
    ]
  },
  {
    id: "channels",
    label: "Kênh bán hàng",
    items: [
      {
        id: "view-storefront",
        label: "Xem website",
        icon: "globe",
        href: STOREFRONT_URL,
        external: true,
        permission: null,
        keywords: ["storefront", "website", "cửa hàng online"]
      },
      {
        id: "pos-in-store",
        label: "Bán tại cửa hàng",
        icon: "store",
        href: "/orders/new",
        permission: "orders.write",
        featureFlag: "posInStoreChannel",
        statusTag: "Chờ duyệt"
      }
    ]
  }
] as const;

export interface VisibleNavGroup {
  readonly id: string;
  readonly label: string;
  readonly items: readonly ShellNavItem[];
}

export function filterNavGroups(permissions: readonly string[]): VisibleNavGroup[] {
  const result: VisibleNavGroup[] = [];
  for (const group of SHELL_NAV_GROUPS) {
    const visibleItems: ShellNavItem[] = [];
    for (const item of group.items) {
      if (item.featureFlag && !ADMIN_FEATURE_FLAGS[item.featureFlag]) continue;
      if (!hasNavigationPermission(item.permission, permissions)) continue;

      if (item.children) {
        const visibleChildren = item.children.filter((child) =>
          hasNavigationPermission(child.permission, permissions)
        );
        if (visibleChildren.length === 0) continue;
        visibleItems.push({ ...item, children: visibleChildren });
      } else {
        visibleItems.push(item);
      }
    }
    if (visibleItems.length > 0) {
      result.push({ id: group.id, label: group.label, items: visibleItems });
    }
  }
  return result;
}

export function isChildActive(
  child: ShellNavChild,
  pathname: string,
  siblings: readonly ShellNavChild[]
): boolean {
  if (pathname === child.href) return true;
  const prefixes = child.activePrefixes ?? [child.href];
  const matchedPrefix = prefixes.find(
    (prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`)
  );
  if (!matchedPrefix) return false;

  // Prefer more specific sibling prefix (e.g. /orders/new over /orders)
  for (const sibling of siblings) {
    if (sibling.id === child.id) continue;
    const siblingPrefixes = sibling.activePrefixes ?? [sibling.href];
    const siblingMatch = siblingPrefixes.find(
      (prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`)
    );
    if (siblingMatch && siblingMatch.length > matchedPrefix.length) {
      return false;
    }
  }
  return true;
}

export function isNavItemActive(item: ShellNavItem, pathname: string): boolean {
  if (item.external) return false;
  if (item.children) {
    return item.children.some((child) =>
      isChildActive(child, pathname, item.children!)
    );
  }
  if (!item.href) return false;
  if (item.href === "/") return pathname === "/";
  const prefixes = item.activePrefixes ?? [item.href];
  return prefixes.some(
    (prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`)
  );
}

export interface CommandNavItem {
  readonly id: string;
  readonly label: string;
  readonly subtitle: string;
  readonly href: string;
  readonly group: "Thao tác nhanh" | "Điều hướng";
  readonly keywords: readonly string[];
}

export function getCommandNavItems(
  permissions: readonly string[]
): CommandNavItem[] {
  const entries: CommandNavItem[] = [];
  if (hasNavigationPermission("orders.write", permissions)) {
    entries.push({
      id: "action-new-order",
      label: "Tạo đơn nhanh",
      subtitle: "Lập đơn hàng mới cho khách",
      href: "/orders/new",
      group: "Thao tác nhanh",
      keywords: ["tao don nhanh", "ban hang", "order", "new"]
    });
  }
  if (hasNavigationPermission("catalog.write", permissions)) {
    entries.push({
      id: "action-new-product",
      label: "Thêm sản phẩm mới",
      subtitle: "Thêm sản phẩm mới, chưa bán ngay",
      href: "/catalog/products/new",
      group: "Thao tác nhanh",
      keywords: ["them san pham moi", "tao ban nhap", "catalog", "product", "new"]
    });
  }
  if (
    hasNavigationPermission("inventory.read", permissions) &&
    hasNavigationPermission("inventory.write", permissions)
  ) {
    entries.push({
      id: "action-new-receipt",
      label: "Tạo phiếu nhập kho",
      subtitle: "Lập phiếu nhập nháp mới vào kho hàng",
      href: "/inventory/receipts/new",
      group: "Thao tác nhanh",
      keywords: ["tao phieu nhap kho", "nhap hang", "inventory", "receipt", "new"]
    });
  }
  if (hasNavigationPermission("customers.write", permissions)) {
    entries.push({
      id: "action-new-customer",
      label: "Thêm khách hàng mới",
      subtitle: "Tạo hồ sơ khách hàng mới trong CRM",
      href: "/customers/new",
      group: "Thao tác nhanh",
      keywords: [
        "them khach hang moi",
        "thêm khách hàng mới",
        "tao khach hang",
        "khách hàng",
        "crm",
        "customer",
        "new"
      ]
    });
  }

  const groups = filterNavGroups(permissions);
  for (const group of groups) {
    for (const item of group.items) {
      if (item.external) continue;
      if (item.children) {
        for (const child of item.children) {
          if (child.id === "catalog-hub") {
            entries.push(
              {
                id: "nav-catalog-categories",
                label: "Cây danh mục",
                subtitle: "Sản phẩm · Danh mục & Phân loại",
                href: "/catalog/categories",
                group: "Điều hướng",
                keywords: [
                  "cây danh mục",
                  "danh mục",
                  "danh mục & phân loại",
                  "phân loại",
                  "categories",
                  "taxonomy",
                  "catalog",
                  "sản phẩm"
                ]
              },
              {
                id: "nav-catalog-product-types",
                label: "Loại SP & Thuộc tính",
                subtitle: "Sản phẩm · Danh mục & Phân loại",
                href: "/catalog/product-types",
                group: "Điều hướng",
                keywords: [
                  "loại sản phẩm",
                  "loại sp",
                  "thuộc tính",
                  "product types",
                  "attributes",
                  "phân loại",
                  "catalog",
                  "sản phẩm"
                ]
              },
              {
                id: "nav-catalog-materials",
                label: "Chất liệu",
                subtitle: "Sản phẩm · Danh mục & Phân loại",
                href: "/catalog/materials",
                group: "Điều hướng",
                keywords: [
                  "chất liệu",
                  "materials",
                  "tử sa",
                  "gốm",
                  "phân loại",
                  "catalog",
                  "sản phẩm"
                ]
              },
              {
                id: "nav-catalog-artisans",
                label: "Nghệ nhân",
                subtitle: "Sản phẩm · Danh mục & Phân loại",
                href: "/catalog/artisans",
                group: "Điều hướng",
                keywords: [
                  "nghệ nhân",
                  "artisans",
                  "tác giả gốm",
                  "phân loại",
                  "catalog",
                  "sản phẩm"
                ]
              },
              {
                id: "nav-catalog-collections",
                label: "Bộ sưu tập",
                subtitle: "Sản phẩm · Danh mục & Phân loại",
                href: "/catalog/collections",
                group: "Điều hướng",
                keywords: [
                  "bộ sưu tập",
                  "collections",
                  "phân loại",
                  "catalog",
                  "sản phẩm"
                ]
              }
            );
            continue;
          }
          entries.push({
            id: `nav-${child.id}`,
            label: child.label,
            subtitle: item.label,
            href: child.href,
            group: "Điều hướng",
            keywords: [
              item.label,
              child.label,
              ...(item.keywords ?? []),
              ...(child.keywords ?? [])
            ]
          });
        }
      } else if (item.href) {
        if (item.id === "inventory") {
          entries.push({
            id: "nav-inventory-stock",
            label: "Tồn kho",
            subtitle: "Kho · Quản lý kho hàng",
            href: "/inventory",
            group: "Điều hướng",
            keywords: ["kho", "tồn kho", "cảnh báo tồn", "biến thể tồn thấp", "inventory", "stock"]
          });
          if (hasNavigationPermission("inventory.write", permissions)) {
            entries.push(
              {
                id: "nav-inventory-receipts",
                label: "Phiếu nhập",
                subtitle: "Kho · Quản lý kho hàng",
                href: "/inventory/receipts",
                group: "Điều hướng",
                keywords: ["kho", "phiếu nhập", "nhập hàng", "giá vốn", "receipts"]
              },
              {
                id: "nav-inventory-adjustments",
                label: "Điều chỉnh kho",
                subtitle: "Kho · Quản lý kho hàng",
                href: "/inventory/adjustments",
                group: "Điều hướng",
                keywords: ["kho", "điều chỉnh kho", "vỡ hỏng", "xuất hủy", "adjustments"]
              },
              {
                id: "nav-inventory-stocktakes",
                label: "Kiểm kê",
                subtitle: "Kho · Quản lý kho hàng",
                href: "/inventory/stocktakes",
                group: "Điều hướng",
                keywords: ["kho", "kiểm kê", "đếm kho", "chênh lệch", "stocktakes"]
              }
            );
          }
          if (hasNavigationPermission("inventory.approve", permissions)) {
            entries.push({
              id: "nav-inventory-opening",
              label: "Nhập tồn đầu kỳ",
              subtitle: "Kho · Quản lý kho hàng",
              href: "/inventory/opening-import",
              group: "Điều hướng",
              keywords: ["kho", "tồn đầu kỳ", "nhập tồn đầu kỳ", "import tồn", "csv", "opening"]
            });
          }
          if (hasNavigationPermission("costs.read", permissions)) {
            entries.push({
              id: "nav-inventory-reports",
              label: "Báo cáo kho",
              subtitle: "Kho · Quản lý kho hàng",
              href: "/inventory/reports",
              group: "Điều hướng",
              keywords: ["kho", "báo cáo kho", "nhập xuất tồn", "tồn lệch", "giá trị tồn", "xuất excel", "report"]
            });
          }
          continue;
        }
        entries.push({
          id: `nav-${item.id}`,
          label: item.label,
          subtitle: group.label,
          href: item.href,
          group: "Điều hướng",
          keywords: [group.label, item.label, ...(item.keywords ?? [])]
        });
      }
    }
  }

  return entries;
}

export interface BreadcrumbItem {
  readonly label: string;
  readonly href?: string;
}

export function resolveBreadcrumbs(
  pathname: string,
  fallbackPath = "/"
): BreadcrumbItem[] {
  const raw = pathname || fallbackPath;
  const effectivePath =
    raw.length > 1 && raw.endsWith("/") ? raw.slice(0, -1) : raw;

  if (effectivePath === "/403") {
    return [{ label: "Trà Tâm Giao", href: "/" }, { label: "Không có quyền truy cập" }];
  }
  if (effectivePath === "/") {
    return [{ label: "Trà Tâm Giao", href: "/" }, { label: "Tổng quan" }];
  }
  if (effectivePath === "/orders") {
    return [
      { label: "Bán hàng", href: "/orders" },
      { label: "Đơn hàng", href: "/orders" }
    ];
  }
  if (effectivePath.startsWith("/orders/")) {
    if (effectivePath === "/orders/new") {
      return [
        { label: "Bán hàng", href: "/orders" },
        { label: "Đơn hàng", href: "/orders" },
        { label: "Tạo đơn mới" }
      ];
    }
    if (effectivePath === "/orders/settlements") {
      return [
        { label: "Bán hàng", href: "/orders" },
        { label: "Đối soát", href: "/orders/settlements" }
      ];
    }
    return [
      { label: "Bán hàng", href: "/orders" },
      { label: "Đơn hàng", href: "/orders" },
      { label: "Chi tiết đơn" }
    ];
  }
  if (effectivePath === "/customers") {
    return [
      { label: "Khách hàng", href: "/customers" },
      { label: "Danh sách khách", href: "/customers" }
    ];
  }
  if (effectivePath.startsWith("/customers/")) {
    if (effectivePath === "/customers/new") {
      return [
        { label: "Khách hàng", href: "/customers" },
        { label: "Danh sách khách", href: "/customers" },
        { label: "Thêm khách hàng" }
      ];
    }
    if (effectivePath === "/customers/follow-ups") {
      return [
        { label: "Khách hàng", href: "/customers" },
        { label: "Hẹn chăm sóc", href: "/customers/follow-ups" }
      ];
    }
    if (effectivePath === "/customers/import") {
      return [
        { label: "Khách hàng", href: "/customers" },
        { label: "Import khách cũ", href: "/customers/import" }
      ];
    }
    if (effectivePath === "/customers/tags") {
      return [
        { label: "Khách hàng", href: "/customers" },
        { label: "Nhãn (Tags)", href: "/customers/tags" }
      ];
    }
    return [
      { label: "Khách hàng", href: "/customers" },
      { label: "Danh sách khách", href: "/customers" },
      { label: "Hồ sơ khách hàng" }
    ];
  }
  if (effectivePath === "/content" || effectivePath.startsWith("/content/")) {
    return [
      { label: "Nội dung & SEO", href: "/content" },
      { label: "Nội dung", href: "/content" }
    ];
  }
  if (effectivePath === "/seo" || effectivePath.startsWith("/seo/")) {
    return [
      { label: "Nội dung & SEO" },
      { label: "SEO Audit & 404", href: "/seo" }
    ];
  }
  if (effectivePath === "/marketing" || effectivePath.startsWith("/marketing/")) {
    return [
      { label: "Trà Tâm Giao", href: "/" },
      { label: "Marketing", href: "/marketing" }
    ];
  }
  if (effectivePath === "/finance" || effectivePath.startsWith("/finance/")) {
    return [
      { label: "Trà Tâm Giao", href: "/" },
      { label: "Báo cáo tài chính", href: "/finance" }
    ];
  }
  if (effectivePath === "/catalog") {
    return [
      { label: "Sản phẩm", href: "/catalog/products" },
      { label: "Danh mục & Phân loại", href: "/catalog/categories" },
      { label: "Loại SP & Thuộc tính" }
    ];
  }
  if (effectivePath === "/inventory") {
    return [
      { label: "Kho", href: "/inventory" },
      { label: "Tồn kho", href: "/inventory" }
    ];
  }
  if (effectivePath.startsWith("/inventory/")) {
    if (effectivePath === "/inventory/receipts") {
      return [
        { label: "Kho", href: "/inventory" },
        { label: "Phiếu nhập", href: "/inventory/receipts" }
      ];
    }
    if (effectivePath === "/inventory/receipts/new") {
      return [
        { label: "Kho", href: "/inventory" },
        { label: "Phiếu nhập", href: "/inventory/receipts" },
        { label: "Tạo phiếu nhập" }
      ];
    }
    if (effectivePath.startsWith("/inventory/receipts/")) {
      return [
        { label: "Kho", href: "/inventory" },
        { label: "Phiếu nhập", href: "/inventory/receipts" },
        { label: "Chi tiết phiếu" }
      ];
    }
    if (effectivePath === "/inventory/adjustments") {
      return [
        { label: "Kho", href: "/inventory" },
        { label: "Điều chỉnh kho", href: "/inventory/adjustments" }
      ];
    }
    if (effectivePath === "/inventory/stocktakes") {
      return [
        { label: "Kho", href: "/inventory" },
        { label: "Kiểm kê", href: "/inventory/stocktakes" }
      ];
    }
    if (effectivePath.startsWith("/inventory/stocktakes/")) {
      return [
        { label: "Kho", href: "/inventory" },
        { label: "Kiểm kê", href: "/inventory/stocktakes" },
        { label: "Phiên kiểm kê" }
      ];
    }
    if (effectivePath === "/inventory/opening-import") {
      return [
        { label: "Kho", href: "/inventory" },
        { label: "Tồn đầu kỳ", href: "/inventory/opening-import" }
      ];
    }
    if (effectivePath === "/inventory/reports") {
      return [
        { label: "Kho", href: "/inventory" },
        { label: "Báo cáo", href: "/inventory/reports" }
      ];
    }
    if (effectivePath.endsWith("/movements")) {
      return [
        { label: "Kho", href: "/inventory" },
        { label: "Tồn kho", href: "/inventory" },
        { label: "Sổ kho biến thể" }
      ];
    }
  }

  for (const group of SHELL_NAV_GROUPS) {
    for (const item of group.items) {
      if (item.external) continue;
      if (item.children) {
        const activeChild = item.children.find((child) =>
          isChildActive(child, effectivePath, item.children!)
        );
        if (activeChild) {
          const crumbs: BreadcrumbItem[] = [
            { label: item.label, href: item.children[0]?.href },
            { label: activeChild.label, href: activeChild.href }
          ];
          if (effectivePath === "/catalog/products/new") {
            crumbs.push({ label: "Thêm sản phẩm" });
          } else if (effectivePath === "/catalog/products/import") {
            crumbs.push({ label: "Import sản phẩm" });
          } else if (
            effectivePath.startsWith("/catalog/products/") &&
            effectivePath !== "/catalog/products"
          ) {
            crumbs.push({ label: "Chi tiết" });
          } else if (effectivePath === "/catalog/categories") {
            crumbs.push({ label: "Cây danh mục" });
          } else if (effectivePath === "/catalog/product-types") {
            crumbs.push({ label: "Loại SP & Thuộc tính" });
          } else if (effectivePath === "/catalog/materials") {
            crumbs.push({ label: "Chất liệu" });
          } else if (effectivePath === "/catalog/artisans") {
            crumbs.push({ label: "Nghệ nhân" });
          } else if (effectivePath === "/catalog/collections") {
            crumbs.push({ label: "Bộ sưu tập" });
          }
          return crumbs;
        }
      } else if (isNavItemActive(item, effectivePath)) {
        return [{ label: "Trà Tâm Giao", href: "/" }, { label: item.label }];
      }
    }
  }

  return [{ label: "Trà Tâm Giao", href: "/" }, { label: "Trang không khả dụng" }];
}

export function formatUserInitials(displayName: string): string {
  const parts = displayName
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (parts.length === 0) return "TH";
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0] ?? ""}${parts[parts.length - 1][0] ?? ""}`.toUpperCase();
}

const ROLE_LABELS: Record<string, string> = {
  owner: "Chủ shop · owner",
  manager: "Quản lý · manager",
  sales: "Bán hàng · sales",
  warehouse: "Kho vận · warehouse",
  content: "Nội dung · content",
  accountant: "Kế toán · accountant"
};

export function formatUserRoleLabel(roles: readonly string[]): string {
  const primary = roles[0];
  if (!primary) return "Nhân viên Trà Tâm Giao";
  return ROLE_LABELS[primary] ?? primary;
}
