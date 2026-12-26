"use client";

import { createContext, useContext, type ReactNode } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { Plus } from "lucide-react";
import { inventoryPermissions } from "../../lib/inventory-forms";
import { StatusPage } from "../shell/status-page";
import { useWorkspaceAuth } from "../shell/workspace-auth";
import {
  PageHeader,
  SegmentedTabs,
  buttonClassName,
  type SegmentedTabItem
} from "../ui/index";

const InventoryLayoutContext = createContext(false);

export function useInventoryLayout(): boolean {
  return useContext(InventoryLayoutContext);
}

const INVENTORY_HUB_PATHS = new Set([
  "/inventory",
  "/inventory/receipts",
  "/inventory/adjustments",
  "/inventory/stocktakes",
  "/inventory/opening-import",
  "/inventory/reports"
]);

export function InventoryModuleLayout({ children }: { children: ReactNode }) {
  const auth = useWorkspaceAuth();
  const rawPathname = usePathname() || "/inventory";
  const normalized =
    rawPathname.length > 1 && rawPathname.endsWith("/")
      ? rawPathname.slice(0, -1)
      : rawPathname;

  const perms = inventoryPermissions(auth.user.permissions);

  // Route-level permission gates before mounting header, tabs, or child routes.
  if (!perms.canRead) return <StatusPage status={403} embedded />;
  if (normalized.endsWith("/movements") && !perms.canViewMovements) {
    return <StatusPage status={403} embedded />;
  }
  if (normalized === "/inventory/opening-import" && !perms.canOpenImport) {
    return <StatusPage status={403} embedded />;
  }
  if (
    (normalized === "/inventory/receipts" ||
      normalized.startsWith("/inventory/receipts/")) &&
    !perms.canUseReceipts
  ) {
    return <StatusPage status={403} embedded />;
  }
  if (normalized === "/inventory/reports" && !perms.canViewReport) {
    return <StatusPage status={403} embedded />;
  }
  if (normalized === "/inventory/adjustments" && !perms.canAdjust) {
    return <StatusPage status={403} embedded />;
  }
  if (
    (normalized === "/inventory/stocktakes" ||
      normalized.startsWith("/inventory/stocktakes/")) &&
    !perms.canUseStocktakes
  ) {
    return <StatusPage status={403} embedded />;
  }

  const activeTab =
    normalized === "/inventory" || normalized.endsWith("/movements")
      ? "stock"
      : normalized === "/inventory/receipts" ||
          normalized.startsWith("/inventory/receipts/")
        ? "receipts"
        : normalized === "/inventory/adjustments"
          ? "adjustments"
          : normalized === "/inventory/stocktakes" ||
              normalized.startsWith("/inventory/stocktakes/")
            ? "stocktakes"
            : normalized === "/inventory/opening-import"
              ? "opening-import"
              : normalized === "/inventory/reports"
                ? "reports"
                : "stock";

  const isHubPage = INVENTORY_HUB_PATHS.has(normalized);
  const showCreateReceiptCta =
    (normalized === "/inventory" || normalized === "/inventory/receipts") &&
    perms.canUseReceipts;

  const visibleTabs: SegmentedTabItem[] = [
    ...(perms.canRead
      ? [{ value: "stock", href: "/inventory", label: "Tồn kho" }]
      : []),
    ...(perms.canUseReceipts
      ? [{ value: "receipts", href: "/inventory/receipts", label: "Phiếu nhập" }]
      : []),
    ...(perms.canAdjust
      ? [{ value: "adjustments", href: "/inventory/adjustments", label: "Điều chỉnh" }]
      : []),
    ...(perms.canUseStocktakes
      ? [{ value: "stocktakes", href: "/inventory/stocktakes", label: "Kiểm kê" }]
      : []),
    ...(perms.canOpenImport
      ? [
          {
            value: "opening-import",
            href: "/inventory/opening-import",
            label: "Tồn đầu kỳ"
          }
        ]
      : []),
    ...(perms.canViewReport
      ? [{ value: "reports", href: "/inventory/reports", label: "Báo cáo" }]
      : [])
  ];

  return (
    <div className="min-w-0 space-y-4">
      {isHubPage && (
        <PageHeader
          title="Kho hàng"
          description="Theo dõi tồn kho, sổ kho, phiếu nhập, điều chỉnh và kiểm kê theo quyền được cấp."
          actions={
            showCreateReceiptCta ? (
              <Link
                href="/inventory/receipts/new"
                className={buttonClassName({ variant: "primary", size: "md" })}
              >
                <Plus size={15} aria-hidden="true" />
                <span>Tạo phiếu nhập</span>
              </Link>
            ) : undefined
          }
        />
      )}

      <div className="flex flex-wrap items-center justify-between gap-2">
        <SegmentedTabs
          items={visibleTabs}
          value={activeTab}
          ariaLabel="Điều hướng kho hàng"
        />
      </div>

      <InventoryLayoutContext.Provider value={true}>
        {children}
      </InventoryLayoutContext.Provider>
    </div>
  );
}
