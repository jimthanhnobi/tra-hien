"use client";

import { createContext, useContext, type ReactNode } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { Plus } from "lucide-react";
import { StatusPage } from "../shell/status-page";
import { useWorkspaceAuth } from "../shell/workspace-auth";
import {
  PageHeader,
  SegmentedTabs,
  buttonClassName,
  type SegmentedTabItem
} from "../ui/index";

const OrdersLayoutContext = createContext(false);

export function useOrdersLayout(): boolean {
  return useContext(OrdersLayoutContext);
}

const ORDERS_HUB_PATHS = new Set(["/orders", "/orders/settlements"]);

export function OrdersModuleLayout({ children }: { children: ReactNode }) {
  const auth = useWorkspaceAuth();
  const rawPathname = usePathname() || "/orders";
  const normalized =
    rawPathname.length > 1 && rawPathname.endsWith("/")
      ? rawPathname.slice(0, -1)
      : rawPathname;

  const perms = auth.user.permissions;
  const canReadOrders = perms.includes("orders.read");
  const canWriteOrders = perms.includes("orders.write");
  const canWritePayments = perms.includes("payments.write");

  if (!canReadOrders) {
    return <StatusPage status={403} embedded />;
  }

  const isSettlementsPath = normalized === "/orders/settlements";
  const isHubPage =
    ORDERS_HUB_PATHS.has(normalized) &&
    (!isSettlementsPath || canWritePayments);

  const activeTab = isSettlementsPath ? "settlements" : "orders";

  const visibleTabs: SegmentedTabItem[] = [
    { value: "orders", href: "/orders", label: "Đơn hàng" },
    ...(canWritePayments
      ? [{ value: "settlements", href: "/orders/settlements", label: "Đối soát" }]
      : [])
  ];

  return (
    <div className="min-w-0 space-y-4">
      {isHubPage && (
        <>
          <PageHeader
            title="Bán hàng"
            description="Quản lý đơn hàng, vận đơn, thanh toán và đối soát COD theo quyền được cấp."
            actions={
              canWriteOrders ? (
                <Link
                  href="/orders/new"
                  className={buttonClassName({ variant: "primary", size: "md" })}
                >
                  <Plus size={15} aria-hidden="true" />
                  <span>Tạo đơn hàng</span>
                </Link>
              ) : undefined
            }
          />

          <div className="flex flex-wrap items-center justify-between gap-2">
            <SegmentedTabs
              items={visibleTabs}
              value={activeTab}
              ariaLabel="Điều hướng phân hệ bán hàng"
            />
          </div>
        </>
      )}

      <OrdersLayoutContext.Provider value={true}>
        {children}
      </OrdersLayoutContext.Provider>
    </div>
  );
}
