"use client";

import {
  Suspense,
  lazy,
  useRef,
  useState,
  useSyncExternalStore,
  type ImgHTMLAttributes,
  type ReactNode
} from "react";
import type { PublicSettings, StoreNavigation } from "@/lib/server-api";
import type { NavTaxonomyItem } from "@/components/header-nav-tree";
import { useStoreCart } from "@/components/store-cart-context";
import {
  getServerStudioVisibleSnapshot,
  readHeaderOverrideSnapshot,
  subStudio
} from "@/lib/preview-runtime";

const MobileNavPanel = lazy(() => import("@/components/mobile-nav-panel"));
const LazySiteHeaderShell = lazy(() => import("@/components/site-header-shell"));
const LazyAccountMenu = lazy(() => import("@/components/site-header-account-menu"));

function HdrSvg({ d, c }: { d: string; c: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className={c} aria-hidden="true">
      <path d={d} />
    </svg>
  );
}

export function HeaderCartBadge({ variant = "nav" }: { variant?: "top" | "nav" }) {
  const { totalQuantity } = useStoreCart();
  const c = variant === "top" ? "bg-[var(--th-top-badge-bg)] text-[var(--th-top-badge-fg)]" : "bg-[var(--th-hdr-badge-bg)] text-[var(--th-hdr-badge-fg)]";
  return <span data-testid="header-cart-badge" className={`th-hdr-badge ${c}`}>{totalQuantity}</span>;
}

export function MobileNavDrawer({
  navigation,
  settings,
  variant = "nav"
}: {
  navigation: StoreNavigation | null;
  settings?: PublicSettings | null;
  variant?: "top" | "nav";
}) {
  const [open, setOpen] = useState(false);
  const t = variant === "top" ? "text-[var(--th-top-ink)] hover:bg-[var(--th-top-search-bg)]" : "text-[var(--th-hdr-ink)] hover:bg-[var(--th-hdr-search-bg)]";
  return (
    <>
      <button
        type="button"
        onClick={() => setOpen((p) => !p)}
        className={`th-hdr-menu-btn ${t}`}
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

export function AccountMenuTrigger({
  textSize = "text-[13.5px]",
  linkTone = "text-[var(--th-top-ink)] hover:text-[var(--th-top-accent)]"
}: {
  textSize?: string;
  linkTone?: string;
}) {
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
        className={`th-hdr-acct-btn ${textSize} ${linkTone}`}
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

export function SiteHeaderLayoutGate({
  defaultHeader,
  ...shellProps
}: {
  defaultHeader: ReactNode;
  brandName: string;
  logoLightProps: ImgHTMLAttributes<HTMLImageElement>;
  logoDarkProps: ImgHTMLAttributes<HTMLImageElement>;
  navigation: StoreNavigation | null;
  settings: PublicSettings | null;
  materials?: ReadonlyArray<NavTaxonomyItem>;
  artisans?: ReadonlyArray<NavTaxonomyItem>;
}) {
  const custom = useSyncExternalStore(subStudio, readHeaderOverrideSnapshot, getServerStudioVisibleSnapshot);
  return custom ? <Suspense fallback={defaultHeader}><LazySiteHeaderShell {...shellProps} /></Suspense> : <>{defaultHeader}</>;
}
