"use client";

import { Suspense, lazy, useState } from "react";
import type { StoreNavigation } from "@/lib/server-api";
import { useStoreCart } from "@/components/store-cart-context";

const MobileNavPanel = lazy(() => import("@/components/mobile-nav-panel"));

export function HeaderCartBadge() {
  const { totalQuantity } = useStoreCart();
  return (
    <span
      data-testid="header-cart-badge"
      className="inline-flex min-w-5 items-center justify-center rounded-full bg-white px-1.5 text-xs font-bold text-[#7C2D12]"
    >
      {totalQuantity}
    </span>
  );
}

export function MobileNavDrawer({ navigation }: { navigation: StoreNavigation | null }) {
  const [mobileOpen, setMobileOpen] = useState(false);

  return (
    <>
      <button
        type="button"
        onClick={() => setMobileOpen((prev) => !prev)}
        className="inline-flex h-10 w-10 items-center justify-center rounded-lg border border-[#DFD6C8] bg-white text-[#1C1917] lg:hidden"
        aria-label={mobileOpen ? "Đóng menu điều hướng" : "Mở menu điều hướng"}
        aria-expanded={mobileOpen}
      >
        {mobileOpen ? (
          <svg className="h-5 w-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="M18 6 6 18" />
            <path d="m6 6 12 12" />
          </svg>
        ) : (
          <svg className="h-5 w-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="M4 5h16" />
            <path d="M4 12h16" />
            <path d="M4 19h16" />
          </svg>
        )}
      </button>

      {mobileOpen ? (
        <Suspense fallback={null}>
          <MobileNavPanel navigation={navigation} onClose={() => setMobileOpen(false)} />
        </Suspense>
      ) : null}
    </>
  );
}
