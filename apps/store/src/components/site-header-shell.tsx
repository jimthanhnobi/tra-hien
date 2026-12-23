"use client";

import Link from "next/link";
import {
  memo,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type ImgHTMLAttributes
} from "react";
import { LOGO_WORDMARK } from "@/lib/seo/config";
import type { PublicSettings, StoreNavigation } from "@/lib/server-api";

function ShellIcon({
  name,
  className = "h-4 w-4 shrink-0"
}: {
  name: "chevron" | "package" | "search" | "cart" | "sliders" | "user";
  className?: string;
}) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" className={className} aria-hidden="true">
      {name === "chevron" ? <path d="m6 9 6 6 6-6" /> : null}
      {name === "search" ? (<><circle cx="11" cy="11" r="8" /><path d="m21 21-4.3-4.3" /></>) : null}
      {name === "cart" ? (<><circle cx="8" cy="21" r="1" /><circle cx="19" cy="21" r="1" /><path d="M2.05 2.05h2l2.66 12.42a2 2 0 0 0 2 1.58h9.78a2 2 0 0 0 1.95-1.57l1.65-7.43H5.12" /></>) : null}
      {name === "sliders" ? <path d="M21 4h-7M10 4H3M21 12h-9M8 12H3M21 20h-5M12 20H3M14 2v4M8 10v4M16 18v4" /> : null}
      {name === "user" ? (<><path d="M19 21v-2a4 4 0 0 0-4-4H9a4 4 0 0 0-4 4v2" /><circle cx="12" cy="7" r="4" /></>) : null}
      {name === "package" ? (<><path d="M21 10V8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l2-1.14M7.5 4.27l9 5.15M3.29 7 12 12l8.71-5M12 22V12" /><circle cx="18.5" cy="15.5" r="2.5" /><path d="M20.27 17.27 22 19" /></>) : null}
    </svg>
  );
}
import {
  DesktopHeaderNavGroup,
  type NavTaxonomyItem
} from "@/components/header-nav-tree";
import { HeaderCartBadge, MobileNavDrawer } from "@/components/site-header-client";
import { HeaderFrameOverlay } from "@/components/ui/header-frame-overlay";
import {
  getServerStudioVisibleSnapshot,
  rStudio,
  readStudioVisibleSnapshot,
  subStudio,
  subscribeStudioVisible,
  toggleStudioVisible,
  type BrandStackMode,
  type HeaderFrameBoundsId,
  type HeaderLayoutId
} from "@/lib/preview-runtime";
const readHeaderLayoutSnapshot = (): HeaderLayoutId => rStudio("trahien_hdr_layout_preset", "two-tier-editorial");
const getServerHeaderLayoutSnapshot = (): HeaderLayoutId => "two-tier-editorial";
const subscribeHeaderLayout = subStudio;
const readBrandStackSnapshot = (): BrandStackMode => rStudio("trahien_brand_stack_mode", "inline");
const getServerBrandStackSnapshot = (): BrandStackMode => "inline";
const subscribeBrandStack = subStudio;
const readHeaderFrameBoundsSnapshot = (): HeaderFrameBoundsId => rStudio("trahien_hdr_bounds_preset", "full-bar");
const getServerHeaderFrameBoundsSnapshot = (): HeaderFrameBoundsId => "full-bar";
const subscribeHeaderFrameBounds = subStudio;

function BrandLockup({
  brandName,
  logoLightProps,
  logoDarkProps,
  zone,
  stack,
  isTwoTier
}: {
  brandName: string;
  logoLightProps: ImgHTMLAttributes<HTMLImageElement>;
  logoDarkProps: ImgHTMLAttributes<HTMLImageElement>;
  zone: "top" | "nav";
  stack: BrandStackMode;
  isTwoTier: boolean;
}) {
  const lightClass = zone === "top" ? "th-top-logo-light" : "th-hdr-logo-light";
  const darkClass = zone === "top" ? "th-top-logo-dark" : "th-hdr-logo-dark";
  const inkClass =
    zone === "top"
      ? "text-[var(--th-top-ink)] group-hover:text-[var(--th-top-accent)]"
      : "text-[var(--th-hdr-ink)] group-hover:text-[var(--th-hdr-accent)]";

  if (stack === "stacked") {
    const logoSizeClass = isTwoTier
      ? "h-[40px] w-[40px] lg:h-[46px] lg:w-[46px]"
      : "h-[28px] w-[28px] lg:h-[32px] lg:w-[32px]";
    const textSizeClass = isTwoTier
      ? "text-[12.5px] tracking-[0.14em] uppercase lg:text-[13.5px]"
      : "text-[10.5px] tracking-[0.12em] uppercase lg:text-[11px]";

    return (
      <Link
        href="/"
        aria-label={`Trang chủ ${brandName}`}
        className="group inline-flex flex-col items-center justify-center gap-0.5 text-center focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--tea-btn)]"
      >
        <span className={`relative shrink-0 transition-[width,height] duration-200 ${logoSizeClass}`}>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            {...logoLightProps}
            alt={brandName}
            className={`${lightClass} h-full w-full object-contain`}
          />
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            {...logoDarkProps}
            alt={brandName}
            className={`${darkClass} h-full w-full object-contain`}
          />
        </span>
        <span
          className={`font-serif-store whitespace-nowrap font-semibold leading-none transition-colors ${textSizeClass} ${inkClass}`}
        >
          {LOGO_WORDMARK}
        </span>
      </Link>
    );
  }

  return (
    <Link
      href="/"
      aria-label={`Trang chủ ${brandName}`}
      className="group inline-flex items-center gap-2.5 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--tea-btn)]"
    >
      <span
        className={`relative shrink-0 transition-[width,height] duration-200 ${
          isTwoTier
            ? "h-[40px] w-[40px] lg:h-[48px] lg:w-[48px]"
            : "h-[var(--th-hdr-logo-mobile)] w-[var(--th-hdr-logo-mobile)] lg:h-[var(--th-hdr-logo-desktop)] lg:w-[var(--th-hdr-logo-desktop)]"
        }`}
      >
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          {...logoLightProps}
          alt={brandName}
          className={`${lightClass} h-full w-full object-contain`}
        />
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          {...logoDarkProps}
          alt={brandName}
          className={`${darkClass} h-full w-full object-contain`}
        />
      </span>
      <span
        className={`font-serif-store whitespace-nowrap font-semibold leading-none transition-colors ${
          isTwoTier ? "text-[20px] lg:text-[23px]" : "text-[var(--th-hdr-brand-size)]"
        } ${inkClass}`}
      >
        {LOGO_WORDMARK}
      </span>
    </Link>
  );
}

function HeaderSearchForm({
  zone,
  widthClass
}: {
  zone: "top" | "nav";
  widthClass: string;
}) {
  const pillStyle =
    zone === "top"
      ? "h-[38px] border-[var(--th-top-search-border)] bg-[var(--th-top-search-bg)] focus-within:border-[var(--th-top-search-focus)]"
      : "h-[var(--th-hdr-search-h)] border-[var(--th-hdr-search-border)] bg-[var(--th-hdr-search-bg)] focus-within:border-[var(--th-hdr-search-focus)]";
  const btnStyle =
    zone === "top"
      ? "text-[var(--th-top-search-placeholder)] hover:text-[var(--th-top-ink)]"
      : "text-[var(--th-hdr-search-placeholder)] hover:text-[var(--th-hdr-ink)]";
  const inputStyle =
    zone === "top"
      ? "text-[var(--th-top-search-ink)] placeholder:text-[var(--th-top-search-placeholder)]"
      : "text-[var(--th-hdr-search-ink)] placeholder:text-[var(--th-hdr-search-placeholder)]";

  return (
    <form
      action="/tim-kiem"
      method="get"
      role="search"
      aria-label="Tìm kiếm trà cụ"
      className="hidden lg:flex"
    >
      <label htmlFor="header-search-input" className="sr-only">
        Tìm kiếm sản phẩm
      </label>
      <div
        className={`flex items-center gap-2 rounded-full border px-3.5 transition-[width,height,border-color,background-color] duration-200 ${widthClass} ${pillStyle}`}
      >
        <button
          type="submit"
          aria-label="Tìm kiếm"
          className={`shrink-0 transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--tea-btn)] ${btnStyle}`}
        >
          <ShellIcon name="search" className="h-[15px] w-[15px]" />
        </button>
        <input
          id="header-search-input"
          name="q"
          type="search"
          placeholder="Tìm ấm, trà cụ…"
          className={`h-full w-full bg-transparent text-[13px] focus:outline-none ${inputStyle}`}
        />
      </div>
    </form>
  );
}

function AccountMenuDropdown({
  textSize,
  linkTone
}: {
  textSize: string;
  linkTone: string;
}) {
  const [accountOpen, setAccountOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement | null>(null);
  const studioVisible = useSyncExternalStore(
    subscribeStudioVisible,
    readStudioVisibleSnapshot,
    getServerStudioVisibleSnapshot
  );

  useEffect(() => {
    if (!accountOpen) return;

    function handleOutsidePointerDown(event: PointerEvent) {
      if (
        menuRef.current &&
        event.target instanceof Node &&
        !menuRef.current.contains(event.target)
      ) {
        setAccountOpen(false);
      }
    }

    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") {
        setAccountOpen(false);
      }
    }

    document.addEventListener("pointerdown", handleOutsidePointerDown);
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("pointerdown", handleOutsidePointerDown);
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [accountOpen]);

  return (
    <div ref={menuRef} className="relative hidden lg:inline-flex">
      <button
        type="button"
        data-testid="header-account-trigger"
        aria-haspopup="menu"
        aria-expanded={accountOpen}
        onClick={() => setAccountOpen((prev) => !prev)}
        className={`inline-flex h-10 cursor-pointer items-center gap-1.5 whitespace-nowrap rounded-[4px] px-1.5 font-medium transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--tea-btn)] ${textSize} ${linkTone}`}
      >
        <ShellIcon name="user" className="h-[17px] w-[17px] shrink-0" />
        <span>Tài khoản</span>
        <ShellIcon
          name="chevron"
          className={`h-3.5 w-3.5 shrink-0 opacity-75 transition-transform duration-200 ${
            accountOpen ? "rotate-180" : ""
          }`}
        />
      </button>

      {accountOpen ? (
        <div
          role="menu"
          data-testid="header-account-menu"
          className="absolute right-0 top-full z-[60] mt-2 w-[272px] rounded-none border border-[#DFDCD4] bg-white py-1.5 text-[#232220] shadow-xl"
        >
          <div className="px-3.5 pb-1.5 pt-1">
            <p className="text-[10.5px] font-bold uppercase tracking-[0.12em] text-[#63605A]">
              Tài khoản &amp; Hiển thị
            </p>
          </div>

          <button
            type="button"
            role="menuitemcheckbox"
            aria-checked={studioVisible}
            data-testid="account-studio-toggle"
            onClick={() => toggleStudioVisible()}
            className="flex w-full cursor-pointer items-center justify-between gap-3 px-3.5 py-2.5 text-left transition-colors hover:bg-[#F6F5F1] focus-visible:bg-[#F6F5F1] focus-visible:outline-none"
          >
            <span className="flex min-w-0 items-start gap-2.5">
              <ShellIcon
                name="sliders"
                className="mt-0.5 h-4 w-4 shrink-0 text-[var(--primary)]"
              />
              <span className="min-w-0">
                <span className="block text-[13px] font-semibold text-[#232220]">
                  Tùy chỉnh giao diện
                </span>
                <span className="block text-[11px] text-[#63605A]">
                  {studioVisible ? "Đang bật thanh chỉnh mẫu" : "Đang ẩn · dùng bản chuẩn"}
                </span>
              </span>
            </span>

            <span
              aria-hidden="true"
              className={`relative inline-flex h-5 w-9 shrink-0 items-center rounded-full transition-colors duration-200 ${
                studioVisible ? "bg-[#1B5E3F]" : "bg-[#D4CFC5]"
              }`}
            >
              <span
                className={`inline-block h-3.5 w-3.5 transform rounded-full bg-white shadow-sm transition-transform duration-200 ${
                  studioVisible ? "translate-x-[18px]" : "translate-x-[3px]"
                }`}
              />
            </span>
          </button>

          <div className="my-1 border-t border-[#EFECE5]" />

          <Link
            href="/tai-khoan"
            prefetch={false}
            role="menuitem"
            onClick={() => setAccountOpen(false)}
            className="flex items-center gap-2.5 px-3.5 py-2 text-[13px] font-medium text-[#232220] transition-colors hover:bg-[#F6F5F1] hover:text-[var(--primary)] focus-visible:bg-[#F6F5F1] focus-visible:outline-none"
          >
            <ShellIcon name="user" className="h-4 w-4 shrink-0 text-[#63605A]" />
            <span>Quản lý tài khoản</span>
          </Link>

          <Link
            href="/tra-cuu-don"
            prefetch={false}
            role="menuitem"
            onClick={() => setAccountOpen(false)}
            className="flex items-center gap-2.5 px-3.5 py-2 text-[13px] font-medium text-[#232220] transition-colors hover:bg-[#F6F5F1] hover:text-[var(--primary)] focus-visible:bg-[#F6F5F1] focus-visible:outline-none"
          >
            <ShellIcon name="package" className="h-4 w-4 shrink-0 text-[#63605A]" />
            <span>Tra cứu đơn hàng</span>
          </Link>
        </div>
      ) : null}
    </div>
  );
}

function AccountAndCartActions({ zone }: { zone: "top" | "nav" }) {
  const linkTone =
    zone === "top"
      ? "text-[var(--th-top-ink)] hover:text-[var(--th-top-accent)]"
      : "text-[var(--th-hdr-ink)] hover:text-[var(--th-hdr-accent)]";
  const textSize = zone === "nav" ? "text-[13px]" : "text-[13.5px]";

  return (
    <>
      <AccountMenuDropdown textSize={textSize} linkTone={linkTone} />

      <Link
        href="/gio-hang"
        prefetch={false}
        data-testid="header-cart-link"
        className={`inline-flex h-10 items-center gap-1.5 whitespace-nowrap rounded-[4px] px-1.5 font-medium transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--tea-btn)] ${textSize} ${linkTone}`}
      >
        <ShellIcon name="cart" className="h-[18px] w-[18px] shrink-0" />
        <span className="sr-only sm:not-sr-only">Giỏ hàng</span>
        <HeaderCartBadge variant={zone} />
      </Link>
    </>
  );
}

export const SiteHeaderShell = memo(function SiteHeaderShell({
  brandName,
  logoLightProps,
  logoDarkProps,
  navigation,
  settings,
  materials = [],
  artisans = []
}: {
  brandName: string;
  logoLightProps: ImgHTMLAttributes<HTMLImageElement>;
  logoDarkProps: ImgHTMLAttributes<HTMLImageElement>;
  navigation: StoreNavigation | null;
  settings: PublicSettings | null;
  materials?: ReadonlyArray<NavTaxonomyItem>;
  artisans?: ReadonlyArray<NavTaxonomyItem>;
}) {
  const hdrLayout = useSyncExternalStore(
    subscribeHeaderLayout,
    readHeaderLayoutSnapshot,
    getServerHeaderLayoutSnapshot
  );
  const brandStack = useSyncExternalStore(
    subscribeBrandStack,
    readBrandStackSnapshot,
    getServerBrandStackSnapshot
  );
  const frameBounds = useSyncExternalStore(
    subscribeHeaderFrameBounds,
    readHeaderFrameBoundsSnapshot,
    getServerHeaderFrameBoundsSnapshot
  );

  const collections = navigation?.collections ?? [];

  if (hdrLayout === "single-row") {
    return (
      <div className="relative h-[var(--th-hdr-h-mobile)] border-b border-[var(--th-hdr-border)] bg-[var(--th-hdr-bg)] backdrop-blur-sm transition-[height,background-color,border-color] duration-200 lg:h-[var(--th-hdr-h-desktop)]">
        {frameBounds === "full-bar" ? <HeaderFrameOverlay /> : null}
        <div
          data-testid="site-header-inner"
          className="relative z-[3] mx-auto flex h-full w-full max-w-[var(--th-hdr-max-w)] items-center justify-between gap-3 px-4 transition-[max-width,padding] duration-200 sm:px-6 xl:px-[var(--th-hdr-px-xl)]"
        >
          {frameBounds === "content-fit" ? <HeaderFrameOverlay /> : null}

          <div className="relative z-[3] flex shrink-0 items-center gap-3">
            <div className="lg:hidden">
              <MobileNavDrawer navigation={navigation} settings={settings} />
            </div>
            <BrandLockup
              brandName={brandName}
              logoLightProps={logoLightProps}
              logoDarkProps={logoDarkProps}
              zone="nav"
              stack={brandStack}
              isTwoTier={false}
            />
          </div>

          <div
            data-testid="site-header-nav-group"
            className={`relative z-[3] hidden h-full items-center gap-[var(--th-hdr-nav-gap)] lg:flex ${
              frameBounds === "nav-tight" ? "px-5" : ""
            }`}
          >
            {frameBounds === "nav-tight" ? <HeaderFrameOverlay /> : null}
            <DesktopHeaderNavGroup
              navigation={navigation}
              collections={collections}
              materials={materials}
              artisans={artisans}
              className="relative z-[3] flex h-full items-center gap-[var(--th-hdr-nav-gap)]"
            />
          </div>

          <div className="relative z-[3] flex shrink-0 items-center gap-2.5 xl:gap-3">
            <HeaderSearchForm zone="nav" widthClass="w-[var(--th-hdr-search-w)]" />
            <span
              aria-hidden="true"
              className="hidden h-5 w-px bg-[var(--th-hdr-divider)] lg:block"
            />
            <AccountAndCartActions zone="nav" />
          </div>
        </div>
      </div>
    );
  }

  const isCentered = hdrLayout === "two-tier-center";
  const isEditorial = hdrLayout === "two-tier-editorial";

  return (
    <div className="w-full">
      {/* Tier 1: Top Brand & Utilities Band (independent background color) */}
      <div
        data-testid="site-header-top-band"
        style={{ background: "var(--th-top-bg)" }}
        className={`border-b border-[var(--th-top-border)] transition-colors duration-200 ${
          brandStack === "stacked"
            ? "py-2.5 lg:min-h-[84px] lg:py-2"
            : "min-h-[60px] py-2 lg:min-h-[70px]"
        }`}
      >
        <div
          data-testid="site-header-inner"
          className={`mx-auto flex w-full max-w-[var(--th-hdr-max-w)] items-center gap-3 px-4 transition-[max-width,padding] duration-200 sm:px-6 xl:px-[var(--th-hdr-px-xl)] ${
            isCentered ? "justify-between lg:grid lg:grid-cols-[1fr_auto_1fr]" : "justify-between"
          }`}
        >
          {isCentered ? (
            <>
              <div className="flex items-center gap-3">
                <div className="lg:hidden">
                  <MobileNavDrawer navigation={navigation} settings={settings} variant="top" />
                </div>
                <HeaderSearchForm zone="top" widthClass="w-[230px] xl:w-[260px]" />
              </div>

              <div className="flex justify-center">
                <BrandLockup
                  brandName={brandName}
                  logoLightProps={logoLightProps}
                  logoDarkProps={logoDarkProps}
                  zone="top"
                  stack={brandStack}
                  isTwoTier={true}
                />
              </div>

              <div className="flex items-center justify-end gap-3.5">
                <AccountAndCartActions zone="top" />
              </div>
            </>
          ) : isEditorial ? (
            <>
              <div className="flex shrink-0 items-center gap-3">
                <div className="lg:hidden">
                  <MobileNavDrawer navigation={navigation} settings={settings} variant="top" />
                </div>
                <BrandLockup
                  brandName={brandName}
                  logoLightProps={logoLightProps}
                  logoDarkProps={logoDarkProps}
                  zone="top"
                  stack={brandStack}
                  isTwoTier={true}
                />
              </div>

              <div className="hidden flex-1 justify-center px-4 lg:flex">
                <HeaderSearchForm zone="top" widthClass="w-[340px] xl:w-[410px]" />
              </div>

              <div className="flex shrink-0 items-center gap-3.5">
                <AccountAndCartActions zone="top" />
              </div>
            </>
          ) : (
            <>
              <div className="flex shrink-0 items-center gap-3">
                <div className="lg:hidden">
                  <MobileNavDrawer navigation={navigation} settings={settings} variant="top" />
                </div>
                <BrandLockup
                  brandName={brandName}
                  logoLightProps={logoLightProps}
                  logoDarkProps={logoDarkProps}
                  zone="top"
                  stack={brandStack}
                  isTwoTier={true}
                />
              </div>

              <div className="flex shrink-0 items-center gap-3.5 xl:gap-5">
                <HeaderSearchForm zone="top" widthClass="w-[250px] xl:w-[300px]" />
                <span
                  aria-hidden="true"
                  className="hidden h-5 w-px bg-[var(--th-top-divider)] lg:block"
                />
                <AccountAndCartActions zone="top" />
              </div>
            </>
          )}
        </div>
      </div>

      {/* Tier 2: Desktop Navigation Bar with Themeable Frame Overlay & Alignment */}
      <div
        data-testid="site-header-nav-bar"
        className="relative hidden h-[50px] border-b border-[var(--th-hdr-border)] bg-[var(--th-hdr-bg)] backdrop-blur-sm transition-[height,background-color,border-color] duration-200 lg:block"
      >
        {frameBounds === "full-bar" ? <HeaderFrameOverlay /> : null}
        <div
          className={`store-hdr-nav-container relative z-[3] mx-auto flex h-full w-full max-w-[var(--th-hdr-max-w)] items-center px-4 transition-[max-width,padding] duration-200 sm:px-6 xl:px-[var(--th-hdr-px-xl)] ${
            isCentered ? "justify-center" : "justify-start"
          }`}
        >
          {frameBounds === "content-fit" ? <HeaderFrameOverlay /> : null}

          <div
            data-testid="site-header-nav-group"
            className={`store-hdr-nav-group-wrap relative z-[3] flex h-full items-center gap-[var(--th-hdr-nav-gap)] ${
              frameBounds === "nav-tight" ? "px-6" : ""
            }`}
          >
            {frameBounds === "nav-tight" ? <HeaderFrameOverlay /> : null}
            <DesktopHeaderNavGroup
              navigation={navigation}
              collections={collections}
              materials={materials}
              artisans={artisans}
              className="store-hdr-nav-group-inner relative z-[3] flex h-full items-center gap-[var(--th-hdr-nav-gap)]"
            />
          </div>
        </div>
      </div>
    </div>
  );
});

export default SiteHeaderShell;
