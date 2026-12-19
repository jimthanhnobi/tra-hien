"use client";

import { createContext, useContext, type ReactNode } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { Plus } from "lucide-react";
import { customerPermissions } from "../../lib/customers-forms";
import { StatusPage } from "../shell/status-page";
import { useWorkspaceAuth } from "../shell/workspace-auth";
import {
  PageHeader,
  SegmentedTabs,
  buttonClassName,
  type SegmentedTabItem
} from "../ui/index";

const CustomersLayoutContext = createContext(false);

export function useCustomersLayout(): boolean {
  return useContext(CustomersLayoutContext);
}

const CUSTOMERS_HUB_PATHS = new Set([
  "/customers",
  "/customers/follow-ups",
  "/customers/import",
  "/customers/tags"
]);

export function CustomersModuleLayout({ children }: { children: ReactNode }) {
  const auth = useWorkspaceAuth();
  const rawPathname = usePathname() || "/customers";
  const normalized =
    rawPathname.length > 1 && rawPathname.endsWith("/")
      ? rawPathname.slice(0, -1)
      : rawPathname;

  const perms = customerPermissions(auth.user.permissions, auth.user.roles);

  // Route-level permission gates before mounting header, tabs, or child routes: 0 unauthorized calls.
  if (!perms.canRead) return <StatusPage status={403} embedded />;
  if (normalized === "/customers/new" && !perms.canCreate) {
    return <StatusPage status={403} embedded />;
  }
  if (normalized === "/customers/import" && !perms.canImport) {
    return <StatusPage status={403} embedded />;
  }
  if (normalized === "/customers/tags" && !perms.canManageTags) {
    return <StatusPage status={403} embedded />;
  }

  const isHubPage = CUSTOMERS_HUB_PATHS.has(normalized);

  // Detail (/customers/[id]) and create (/customers/new) render cleanly without Hub header/tabs.
  if (!isHubPage) {
    return (
      <div className="min-w-0 space-y-4">
        <CustomersLayoutContext.Provider value={true}>
          {children}
        </CustomersLayoutContext.Provider>
      </div>
    );
  }

  const activeTab =
    normalized === "/customers/follow-ups"
      ? "follow-ups"
      : normalized === "/customers/import"
        ? "import"
        : normalized === "/customers/tags"
          ? "tags"
          : "list";

  const visibleTabs: SegmentedTabItem[] = [
    ...(perms.canRead
      ? [{ value: "list", href: "/customers", label: "Khách hàng" }]
      : []),
    ...(perms.canRead
      ? [{ value: "follow-ups", href: "/customers/follow-ups", label: "Hẹn chăm sóc" }]
      : []),
    ...(perms.canImport
      ? [{ value: "import", href: "/customers/import", label: "Import khách cũ" }]
      : []),
    ...(perms.canManageTags
      ? [{ value: "tags", href: "/customers/tags", label: "Nhãn (Tags)" }]
      : [])
  ];

  const showCreateCta =
    (normalized === "/customers" || normalized === "/customers/follow-ups") &&
    perms.canCreate;

  return (
    <div className="min-w-0 space-y-4">
      <PageHeader
        title="Khách hàng"
        description="Quản lý hồ sơ khách 360°, lịch sử tương tác, hẹn chăm sóc Zalo/điện thoại và nhập danh sách khách cũ."
        actions={
          showCreateCta ? (
            <Link
              href="/customers/new"
              className={buttonClassName({ variant: "primary", size: "md" })}
            >
              <Plus size={15} aria-hidden="true" />
              <span>Tạo khách mới</span>
            </Link>
          ) : undefined
        }
      />

      <div className="flex flex-wrap items-center justify-between gap-2">
        <SegmentedTabs
          items={visibleTabs}
          value={activeTab}
          ariaLabel="Điều hướng khách hàng"
        />
      </div>

      <CustomersLayoutContext.Provider value={true}>
        {children}
      </CustomersLayoutContext.Provider>
    </div>
  );
}
