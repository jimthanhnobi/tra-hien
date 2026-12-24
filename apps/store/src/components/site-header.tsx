import { getImageProps } from "next/image";
import Link from "next/link";
import { AlignLeft, ChevronDown, ChevronRight, Search, ShoppingCart } from "@/components/ui/store-icons";
import type { PublicSettings, StoreCategoryNode, StoreNavigation } from "@/lib/server-api";
import type { NavTaxonomyItem } from "@/components/header-nav-tree";
import {
  AccountMenuTrigger,
  HeaderCartBadge,
  MobileNavDrawer,
  SiteHeaderLayoutGate
} from "@/components/site-header-client";
import {
  CategoryMenuColumns,
  categoryMenuScrollClass,
  categoryMenuWidthClass,
  usesCategoryColumns
} from "@/components/category-menu-columns";
import { DropdownFrameOverlay } from "@/components/ui/dropdown-frame-overlay";
import { HeaderFrameOverlay } from "@/components/ui/header-frame-overlay";
import { LOGO_WORDMARK } from "@/lib/seo/config";

const DESKTOP_LINK_CLASS =
  "store-hdr-nav-item inline-flex h-full items-center whitespace-nowrap text-[13.5px] font-medium text-[var(--th-hdr-ink)] transition-colors hover:text-[var(--th-hdr-accent)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--tea-btn)]";

function SsrCategoryTreeBranch({
  node,
  depth = 0
}: {
  node: StoreCategoryNode;
  depth?: number;
}) {
  const children = node.children ?? [];
  const hasChildren = children.length > 0 && depth < 3;

  return (
    <li className="store-tree-node border-b border-[#EFECE5] last:border-b-0">
      <Link
        href={`/danh-muc/${node.slug}`}
        prefetch={false}
        className="store-cat-row flex items-center justify-between gap-2 px-4 py-2.5 text-[13.5px] font-medium text-[#232220] transition-colors hover:bg-[#F6F5F1] hover:text-[#3B1F11] focus-visible:bg-[#F6F5F1] focus-visible:text-[#3B1F11] focus-visible:outline-none"
      >
        <span className="truncate">{node.name}</span>
        {hasChildren ? (
          <ChevronRight
            className="h-3.5 w-3.5 shrink-0 text-[#63605A] transition-transform duration-150"
            aria-hidden="true"
          />
        ) : null}
      </Link>

      {hasChildren ? (
        <div className="store-tree-submenu z-[50] min-w-[244px] rounded-none border border-[#DFDCD4] bg-white py-1 shadow-xl">
          <DropdownFrameOverlay />
          <ul className="relative z-[2]">
            {children.map((child) => (
              <SsrCategoryTreeBranch key={child.slug} node={child} depth={depth + 1} />
            ))}
          </ul>
        </div>
      ) : null}
    </li>
  );
}

function SsrTaxonomyNavDropdown({
  label,
  href,
  basePath,
  allLabel,
  items,
  testId
}: {
  label: string;
  href: string;
  basePath: string;
  allLabel: string;
  items: ReadonlyArray<NavTaxonomyItem>;
  testId: string;
}) {
  if (items.length === 0) {
    return (
      <Link href={href} className={DESKTOP_LINK_CLASS}>
        {label}
      </Link>
    );
  }

  return (
    <div className="store-nav-trigger relative flex h-full shrink-0 items-center">
      <Link href={href} data-testid={`${testId}-trigger`} className={`${DESKTOP_LINK_CLASS} gap-1`}>
        <span>{label}</span>
        <ChevronDown
          className="store-cat-chevron h-3.5 w-3.5 shrink-0 opacity-75 transition-transform duration-200"
          aria-hidden="true"
        />
      </Link>

      <div
        data-testid={`${testId}-menu`}
        className="store-nav-menu z-[50] w-[256px] rounded-none border border-[#DFDCD4] bg-white py-1 shadow-xl"
      >
        <DropdownFrameOverlay />
        <div className="relative z-[2]">
          <ul>
            {items.map((item) => (
              <li
                key={item.slug}
                className="store-cat-col-item border-b border-[#EFECE5] last:border-b-0"
              >
                <Link
                  href={`${basePath}/${item.slug}`}
                  prefetch={false}
                  className="store-cat-row block truncate px-4 py-2 text-[13.5px] font-medium text-[#232220] transition-colors hover:bg-[#F6F5F1] hover:text-[#3B1F11] focus-visible:bg-[#F6F5F1] focus-visible:text-[#3B1F11] focus-visible:outline-none"
                >
                  {item.name}
                </Link>
              </li>
            ))}
          </ul>

          <div className="store-cat-divider mt-1 border-t border-[#DFDCD4] px-2 pb-1.5 pt-2">
            <Link
              href={href}
              prefetch={false}
              className="store-cat-cta-btn flex items-center justify-between bg-[var(--primary)] px-3 py-2 text-xs font-semibold text-white transition-colors hover:bg-[var(--primary-hover)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--tea-btn)]"
            >
              <span>{allLabel}</span>
              <ChevronRight className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            </Link>
          </div>
        </div>
      </div>
    </div>
  );
}

export function SiteHeader({
  navigation,
  settings,
  materials = [],
  artisans = []
}: {
  navigation: StoreNavigation | null;
  settings: PublicSettings | null;
  materials?: ReadonlyArray<NavTaxonomyItem>;
  artisans?: ReadonlyArray<NavTaxonomyItem>;
}) {
  const brandName = settings?.site?.name?.trim() || "Trà Tâm Giao";
  const categories = navigation?.categories ?? [];
  const collections = navigation?.collections ?? [];

  const logoLightProps = getImageProps({
    src: "/images/logo-tam-giao-mark.png",
    alt: brandName,
    width: 50,
    height: 50,
    sizes: "50px",
    priority: true
  }).props;
  const logoDarkProps = getImageProps({
    src: "/images/logo-tam-giao-mark-light.png",
    alt: brandName,
    width: 50,
    height: 50,
    sizes: "50px",
    priority: true
  }).props;

  const defaultHeader = (
    <div className="w-full">
      {/* Tier 1: Setup 1 Editorial Top Brand & Utilities Band */}
      <div
        data-testid="site-header-top-band"
        style={{ background: "var(--th-top-bg)" }}
        className="min-h-[60px] border-b border-[var(--th-top-border)] py-2 transition-colors duration-200 lg:min-h-[70px]"
      >
        <div
          data-testid="site-header-inner"
          className="mx-auto flex w-full max-w-[var(--th-hdr-max-w)] items-center justify-between gap-3 px-4 transition-[max-width,padding] duration-200 sm:px-6 xl:px-[var(--th-hdr-px-xl)]"
        >
          <div className="flex shrink-0 items-center gap-3">
            <div className="lg:hidden">
              <MobileNavDrawer navigation={navigation} settings={settings} variant="top" />
            </div>
            <Link
              href="/"
              aria-label={`Trang chủ ${brandName}`}
              className="group inline-flex items-center gap-2.5 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--tea-btn)]"
            >
              <span className="relative h-[40px] w-[40px] shrink-0 transition-[width,height] duration-200 lg:h-[48px] lg:w-[48px]">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  {...logoLightProps}
                  alt={brandName}
                  className="th-top-logo-light h-full w-full object-contain"
                />
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  {...logoDarkProps}
                  alt={brandName}
                  className="th-top-logo-dark h-full w-full object-contain"
                />
              </span>
              <span className="font-serif-store whitespace-nowrap text-[20px] font-semibold leading-none text-[var(--th-top-ink)] transition-colors group-hover:text-[var(--th-top-accent)] lg:text-[23px]">
                {LOGO_WORDMARK}
              </span>
            </Link>
          </div>

          <div className="hidden flex-1 justify-center px-4 lg:flex">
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
              <div className="flex h-[38px] w-[340px] items-center gap-2 rounded-full border border-[var(--th-top-search-border)] bg-[var(--th-top-search-bg)] px-3.5 transition-[width,height,border-color,background-color] duration-200 focus-within:border-[var(--th-top-search-focus)] xl:w-[410px]">
                <button
                  type="submit"
                  aria-label="Tìm kiếm"
                  className="shrink-0 text-[var(--th-top-search-placeholder)] transition-colors hover:text-[var(--th-top-ink)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--tea-btn)]"
                >
                  <Search className="h-[15px] w-[15px]" aria-hidden="true" />
                </button>
                <input
                  id="header-search-input"
                  name="q"
                  type="search"
                  placeholder="Tìm ấm, trà cụ…"
                  className="h-full w-full bg-transparent text-[13px] text-[var(--th-top-search-ink)] placeholder:text-[var(--th-top-search-placeholder)] focus:outline-none"
                />
              </div>
            </form>
          </div>

          <div className="flex shrink-0 items-center gap-3.5">
            <AccountMenuTrigger />

            <Link
              href="/gio-hang"
              prefetch={false}
              data-testid="header-cart-link"
              className="inline-flex h-10 items-center gap-1.5 whitespace-nowrap rounded-[4px] px-1.5 text-[13.5px] font-medium text-[var(--th-top-ink)] transition-colors hover:text-[var(--th-top-accent)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--tea-btn)]"
            >
              <ShoppingCart className="h-[18px] w-[18px] shrink-0" aria-hidden="true" />
              <span className="sr-only sm:not-sr-only">Giỏ hàng</span>
              <HeaderCartBadge variant="top" />
            </Link>
          </div>
        </div>
      </div>

      {/* Tier 2: Desktop Navigation Bar (100% SSR HTML for SEO crawlability & 0 KB nav JS) */}
      <div
        data-testid="site-header-nav-bar"
        className="relative hidden h-[50px] border-b border-[var(--th-hdr-border)] bg-[var(--th-hdr-bg)] backdrop-blur-sm transition-[height,background-color,border-color] duration-200 lg:block"
      >
        <HeaderFrameOverlay />
        <div className="store-hdr-nav-container relative z-[3] mx-auto flex h-full w-full max-w-[var(--th-hdr-max-w)] items-center justify-start px-4 transition-[max-width,padding] duration-200 sm:px-6 xl:px-[var(--th-hdr-px-xl)]">
          <div
            data-testid="site-header-nav-group"
            className="store-hdr-nav-group-wrap relative z-[3] flex h-full items-center gap-[var(--th-hdr-nav-gap)]"
          >
            <div className="store-hdr-nav-group-inner relative z-[3] flex h-full items-center gap-[var(--th-hdr-nav-gap)]">
              <div
                data-cat-primary="true"
                className="store-nav-trigger relative flex h-full shrink-0 items-center"
              >
                <button
                  type="button"
                  data-testid="header-category-trigger"
                  aria-haspopup="true"
                  className="store-cat-trigger-btn inline-flex items-center gap-1.5 whitespace-nowrap text-[13.5px] font-semibold text-[var(--th-hdr-ink)] transition-colors hover:text-[var(--th-hdr-accent)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--tea-btn)]"
                >
                  <AlignLeft className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                  <span>Danh mục sản phẩm</span>
                  <ChevronDown
                    className="store-cat-chevron h-3.5 w-3.5 shrink-0 transition-transform duration-200"
                    aria-hidden="true"
                  />
                </button>

                <div
                  data-testid="header-category-menu"
                  className={`store-nav-menu z-[50] rounded-none border border-[#DFDCD4] bg-white py-1 shadow-xl ${categoryMenuWidthClass(categories)}`}
                >
                  <DropdownFrameOverlay />
                  <div className="relative z-[2]">
                    <div className={categoryMenuScrollClass(categories)}>
                      {usesCategoryColumns(categories) ? (
                        <CategoryMenuColumns categories={categories} />
                      ) : categories.length > 0 ? (
                        <ul>
                          {categories.map((cat) => (
                            <SsrCategoryTreeBranch key={cat.slug} node={cat} />
                          ))}
                        </ul>
                      ) : null}

                      {collections.length > 0 ? (
                        <div
                          className={
                            categories.length > 0
                              ? "store-cat-divider mt-1 border-t border-[#DFDCD4] pt-1"
                              : undefined
                          }
                        >
                          <p className="store-cat-section-label px-4 py-1.5 text-[11px] font-semibold uppercase tracking-[0.12em] text-[#63605A]">
                            Bộ sưu tập
                          </p>
                          <ul>
                            {collections.map((col) => (
                              <li
                                key={col.slug}
                                className="store-cat-col-item border-b border-[#EFECE5] last:border-b-0"
                              >
                                <Link
                                  href={`/bo-suu-tap/${col.slug}`}
                                  prefetch={false}
                                  className="store-cat-row block truncate px-4 py-2 text-[13.5px] text-[#3E3C38] transition-colors hover:bg-[#F6F5F1] hover:text-[#3B1F11] focus-visible:bg-[#F6F5F1] focus-visible:text-[#3B1F11] focus-visible:outline-none"
                                >
                                  {col.name}
                                </Link>
                              </li>
                            ))}
                          </ul>
                        </div>
                      ) : null}
                    </div>

                    <div className="store-cat-divider mt-1 border-t border-[#DFDCD4] px-2 pb-1.5 pt-2">
                      <Link
                        href="/cua-hang"
                        prefetch={false}
                        className="store-cat-cta-btn flex items-center justify-between bg-[var(--primary)] px-3 py-2 text-xs font-semibold text-white transition-colors hover:bg-[var(--primary-hover)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--tea-btn)]"
                      >
                        <span>Xem tất cả sản phẩm</span>
                        <ChevronRight className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                      </Link>
                    </div>
                  </div>
                </div>
              </div>

              <nav
                aria-label="Điều hướng chính"
                className="store-hdr-nav-links flex h-full items-center gap-[var(--th-hdr-nav-gap)]"
              >
                <SsrTaxonomyNavDropdown
                  label="Bộ sưu tập"
                  href="/#home-collections-heading"
                  basePath="/bo-suu-tap"
                  allLabel="Xem tất cả bộ sưu tập"
                  items={collections}
                  testId="nav-collections"
                />
                <SsrTaxonomyNavDropdown
                  label="Chất liệu"
                  href="/chat-lieu"
                  basePath="/chat-lieu"
                  allLabel="Xem tất cả chất liệu"
                  items={materials}
                  testId="nav-materials"
                />
                <SsrTaxonomyNavDropdown
                  label="Nghệ nhân"
                  href="/nghe-nhan"
                  basePath="/nghe-nhan"
                  allLabel="Xem tất cả nghệ nhân"
                  items={artisans}
                  testId="nav-artisans"
                />
                <Link href="/kien-thuc" className={DESKTOP_LINK_CLASS}>
                  Chuyện trà
                </Link>
                <Link href="/trang/gioi-thieu" className={DESKTOP_LINK_CLASS}>
                  Giới thiệu
                </Link>
              </nav>
            </div>
          </div>
        </div>
      </div>
    </div>
  );

  return (
    <header className="sticky top-0 z-[40] w-full">
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-3 focus:z-[90] focus:rounded-[2px] focus:bg-[var(--primary)] focus:px-3.5 focus:py-2 focus:text-sm focus:font-semibold focus:text-white focus:shadow-lg"
      >
        Chuyển tới nội dung chính
      </a>

      <SiteHeaderLayoutGate
        defaultHeader={defaultHeader}
        brandName={brandName}
        logoLightProps={logoLightProps}
        logoDarkProps={logoDarkProps}
        navigation={navigation}
        settings={settings}
        materials={materials}
        artisans={artisans}
      />
    </header>
  );
}
