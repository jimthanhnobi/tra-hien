"use client";

import Link from "next/link";
import { Plus } from "lucide-react";
import type { Auth } from "../../lib/api";
import { inventoryPermissions } from "../../lib/inventory-forms";
import { StatusPage } from "../shell/status-page";
import {
  PageHeader,
  SegmentedTabs,
  buttonClassName,
  type SegmentedTabItem
} from "../ui/index";
import type { InventoryQrTarget } from "../../lib/inventory-qr";
import { AdjustmentsPanel } from "./adjustments-panel";
import { useInventoryLayout } from "./inventory-layout";
import { MovementsPanel } from "./movements-panel";
import { OpeningImportPanel } from "./opening-import-panel";
import { ReceiptCreate, ReceiptDetail } from "./receipt-editor";
import { ReceiptsPanel } from "./receipts-panel";
import { StockListPanel } from "./stock-list-panel";
import { StockReportPanel } from "./stock-report-panel";
import { StocktakeDetail } from "./stocktake-detail";
import { StocktakesPanel } from "./stocktakes-panel";

export type InventoryPage =
  | "stock"
  | { kind: "movements"; variantId: string }
  | "opening-import"
  | "reports"
  | "receipts"
  | { kind: "receipt-new"; variantId?: string }
  | { kind: "receipt-detail"; id: string }
  | "adjustments"
  | "stocktakes"
  | { kind: "stocktake-detail"; id: string };

export function InventoryScreen({ page, user, inventoryQr, invalidInventoryQr }: {
  page: InventoryPage; user: Auth["user"]; inventoryQr?: InventoryQrTarget; invalidInventoryQr?: boolean;
}) {
  const inInventoryLayout = useInventoryLayout();
  const perms = inventoryPermissions(user.permissions);

  // Route-level permission gate before mounting child panels: 0 unauthorized requests fired.
  if (!perms.canRead) return <StatusPage status={403} embedded />;
  if (typeof page === "object" && page.kind === "movements" && !perms.canViewMovements) {
    return <StatusPage status={403} embedded />;
  }
  if (page === "opening-import" && !perms.canOpenImport) {
    return <StatusPage status={403} embedded />;
  }
  if (
    (page === "receipts" ||
      (typeof page === "object" &&
        (page.kind === "receipt-new" || page.kind === "receipt-detail"))) &&
    !perms.canUseReceipts
  ) {
    return <StatusPage status={403} embedded />;
  }
  if (page === "reports" && !perms.canViewReport) {
    return <StatusPage status={403} embedded />;
  }
  if (page === "adjustments" && !perms.canAdjust) {
    return <StatusPage status={403} embedded />;
  }
  if (
    (page === "stocktakes" || (typeof page === "object" && page.kind === "stocktake-detail")) &&
    !perms.canUseStocktakes
  ) {
    return <StatusPage status={403} embedded />;
  }

  const content = (
    <>
      {page === "stock" && <StockListPanel perms={perms} />}
      {typeof page === "object" && page.kind === "movements" && (
        <MovementsPanel variantId={page.variantId} perms={perms} />
      )}
      {page === "opening-import" && <OpeningImportPanel />}
      {page === "reports" && <StockReportPanel perms={perms} />}
      {page === "receipts" && <ReceiptsPanel />}
      {typeof page === "object" && page.kind === "receipt-new" && (
        <ReceiptCreate perms={perms} initialVariantId={page.variantId} />
      )}
      {typeof page === "object" && page.kind === "receipt-detail" && (
        <ReceiptDetail key={page.id} id={page.id} perms={perms} />
      )}
      {page === "adjustments" && <AdjustmentsPanel perms={perms} canReadCatalog={user.permissions.includes("catalog.read")}
        initialQr={inventoryQr} invalidQr={invalidInventoryQr}
        key={inventoryQr ? `${inventoryQr.productId}:${inventoryQr.variantId}` : "manual"} />}
      {page === "stocktakes" && <StocktakesPanel />}
      {typeof page === "object" && page.kind === "stocktake-detail" && (
        <StocktakeDetail key={page.id} id={page.id} perms={perms} userId={user.id} />
      )}
    </>
  );

  if (inInventoryLayout) {
    return <div className="min-w-0 space-y-4">{content}</div>;
  }

  const activeTab =
    page === "stock" || (typeof page === "object" && page.kind === "movements")
      ? "stock"
      : page === "receipts" ||
          (typeof page === "object" &&
            (page.kind === "receipt-new" || page.kind === "receipt-detail"))
        ? "receipts"
        : page === "adjustments"
          ? "adjustments"
          : page === "stocktakes" ||
              (typeof page === "object" && page.kind === "stocktake-detail")
            ? "stocktakes"
            : page === "reports"
              ? "reports"
              : "opening-import";

  const isHubPage = typeof page === "string";
  const showCreateReceiptCta =
    (page === "stock" || page === "receipts") && perms.canUseReceipts;

  const visibleTabs: SegmentedTabItem[] = [
    ...(perms.canRead ? [{ value: "stock", href: "/inventory", label: "Tồn kho" }] : []),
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
      ? [{ value: "opening-import", href: "/inventory/opening-import", label: "Tồn đầu kỳ" }]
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

      {content}
    </div>
  );
}
