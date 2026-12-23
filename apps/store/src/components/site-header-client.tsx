"use client";

import { Suspense, lazy, useRef, useState } from "react";
import type { PublicSettings, StoreNavigation } from "@/lib/server-api";
import { useStoreCart } from "@/components/store-cart-context";

const MobileNavPanel = lazy(() => import("@/components/mobile-nav-panel"));
const LazyAccountMenu = lazy(() => import("@/components/site-header-account-menu"));

function HdrSvg({ d, c }: { d: string; c: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className={c} aria-hidden="true">
      <path d={d} />
    </svg>
  );
}

export function HeaderCartBadge() {
  const { totalQuantity } = useStoreCart();
  return (
    <span data-testid="header-cart-badge" className="th-hdr-badge bg-[var(--th-top-badge-bg)] text-[var(--th-top-badge-fg)]">
      {totalQuantity}
    </span>
  );
}

export function MobileNavDrawer({
  navigation,
  settings
}: {
  navigation: StoreNavigation | null;
  settings?: PublicSettings | null;
}) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button
        type="button"
        onClick={() => setOpen((p) => !p)}
        className="th-hdr-menu-btn text-[var(--th-top-ink)] hover:bg-[var(--th-top-search-bg)]"
        aria-label={open ? "Đóng menu điều hướng" : "Mở menu điều hướng"}
        aria-expanded={open}
      >
        <HdrSvg d={open ? "M18 6 6 18M6 6l12 12" : "M4 12h16M4 6h16M4 18h16"} c="h-5 w-5" />
      </button>
      {open ? (
        <Suspense fallback={null}>
          <MobileNavPanel navigation={navigation} settings={settings} onClose={() => setOpen(false)} />
        </Suspense>
      ) : null}
    </>
  );
}

export function AccountMenuTrigger() {
  const [open, setOpen] = useState(false);
  const wrapRef = useRef<HTMLDivElement | null>(null);
  return (
    <div ref={wrapRef} className="relative hidden lg:inline-flex">
      <button
        type="button"
        data-testid="header-account-trigger"
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen((p) => !p)}
        className="th-hdr-acct-btn text-[13.5px] text-[var(--th-top-ink)] hover:text-[var(--th-top-accent)]"
      >
        <HdrSvg d="M19 21v-2a4 4 0 0 0-4-4H9a4 4 0 0 0-4 4v2M12 3a4 4 0 1 0 0 8 4 4 0 0 0 0-8Z" c="h-[17px] w-[17px] shrink-0" />
        <span>Tài khoản</span>
        <HdrSvg d="m6 9 6 6 6-6" c={`h-3.5 w-3.5 shrink-0 opacity-75 transition-transform duration-200 ${open ? "rotate-180" : ""}`} />
      </button>
      {open ? (
        <Suspense fallback={null}>
          <LazyAccountMenu containerRef={wrapRef} onClose={() => setOpen(false)} />
        </Suspense>
      ) : null}
    </div>
  );
}
