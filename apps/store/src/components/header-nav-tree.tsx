"use client";

import Link from "next/link";
import {
  memo,
  useCallback,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type KeyboardEvent as ReactKeyboardEvent,
  type MouseEvent as ReactMouseEvent,
  type PointerEvent as ReactPointerEvent
} from "react";
import type { StoreCategoryNode, StoreNavigation } from "@/lib/server-api";

function TreeIcon({ d, className = "h-3.5 w-3.5 shrink-0" }: { d: string; className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className={className} aria-hidden="true">
      <path d={d} />
    </svg>
  );
}
import {
  CategoryMenuColumns,
  categoryMenuScrollClass,
  categoryMenuWidthClass,
  usesCategoryColumns
} from "@/components/category-menu-columns";
import { DropdownFrameOverlay } from "@/components/ui/dropdown-frame-overlay";
import { getServerCatGapSnapshot, readCatGapXSnapshot, readCatGapYSnapshot, rStudio, subStudio, type CatBtnIconId, type CatMenuStyleId } from "@/lib/preview-runtime";
const readCatMenuStyleSnapshot = (): CatMenuStyleId => rStudio("trahien_cat_menu_style", "plain");
const getServerCatMenuStyleSnapshot = (): CatMenuStyleId => "plain";
const readCatBtnIconSnapshot = (): CatBtnIconId => rStudio("trahien_cat_btn_icon_preset", "bars-stagger");
const getServerCatBtnIconSnapshot = (): CatBtnIconId => "bars-stagger";
const subscribeCatBtnIcon = subStudio;

export interface NavTaxonomyItem {
  slug: string;
  name: string;
}

export function CategoryTriggerIcon({
  icon,
  className = "h-3.5 w-3.5 shrink-0"
}: {
  icon: CatBtnIconId;
  className?: string;
}) {
  switch (icon) {
    case "none":
      return null;
    case "grid-4":
      return <TreeIcon d="M3 3h7v7H3zM14 3h7v7h-7zM14 14h7v7h-7zM3 14h7v7H3z" className={className} />;
    case "bars-3":
      return <TreeIcon d="M4 6h16M4 12h16M4 18h16" className={className} />;
    case "bars-stagger":
      return <TreeIcon d="M15 12H3M17 18H3M21 6H3" className={className} />;
    case "tea-leaf":
      return <TreeIcon d="M11 20A7 7 0 0 1 9.8 6.1C15.5 5 17 4.48 19 2c1 2 2 4.18 2 8 0 5.5-4.78 10-10 10ZM2 21c0-3 1.85-5.36 5.08-6C9.5 14.52 12 13 13 12" className={className} />;
    case "diamond-compass":
      return (
        <svg
          viewBox="0 0 16 16"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.35"
          strokeLinecap="round"
          strokeLinejoin="round"
          className={className}
          aria-hidden="true"
        >
          <path d="M8 1.5L9.85 6.15L14.5 8L9.85 9.85L8 14.5L6.15 9.85L1.5 8L6.15 6.15Z" />
          <circle cx="8" cy="8" r="0.9" fill="currentColor" stroke="none" />
        </svg>
      );
    case "seal-square":
      return (
        <svg
          viewBox="0 0 16 16"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.3"
          strokeLinecap="round"
          strokeLinejoin="round"
          className={className}
          aria-hidden="true"
        >
          <rect x="2" y="2" width="12" height="12" rx="1.2" />
          <rect x="4.8" y="4.8" width="6.4" height="6.4" rx="0.4" strokeWidth="1.1" />
          <path d="M8 4.8V11.2M4.8 8H11.2" strokeWidth="1" />
        </svg>
      );
    default:
      return <TreeIcon d="M3 3h7v7H3zM14 3h7v7h-7zM14 14h7v7h-7zM3 14h7v7H3z" className={className} />;
  }
}

function CategoryTreeBranch({
  node,
  depth = 0,
  side,
  onNavigateClick
}: {
  node: StoreCategoryNode;
  depth?: number;
  side?: "left" | "right";
  onNavigateClick?: (event: ReactMouseEvent<HTMLAnchorElement>) => void;
}) {
  const children = node.children ?? [];
  const hasChildren = children.length > 0 && depth < 3;

  return (
    <li data-side={side} className="store-tree-node border-b border-[#EFECE5] last:border-b-0">
      <Link
        href={`/danh-muc/${node.slug}`}
        prefetch={false}
        onClick={onNavigateClick}
        className="store-cat-row flex items-center justify-between gap-2 px-4 py-2.5 text-[13.5px] font-medium text-[#232220] transition-colors hover:bg-[#F6F5F1] hover:text-[#3B1F11] focus-visible:bg-[#F6F5F1] focus-visible:text-[#3B1F11] focus-visible:outline-none"
      >
        <span className="truncate"><span className="store-cat-line">{node.name}</span></span>
        {hasChildren ? (
          <TreeIcon
            d="m9 18 6-6-6-6"
            className="h-3.5 w-3.5 shrink-0 text-[#63605A] transition-transform duration-150"
          />
        ) : null}
      </Link>

      {hasChildren ? (
        <div className="store-tree-submenu z-[50] min-w-[244px] rounded-none border border-[#DFDCD4] bg-white py-1 shadow-xl">
          <DropdownFrameOverlay />
          <ul className="relative z-[2]">
            {children.map((child) => (
              <CategoryTreeBranch
                key={child.slug}
                node={child}
                depth={depth + 1}
                onNavigateClick={onNavigateClick}
              />
            ))}
          </ul>
        </div>
      ) : null}
    </li>
  );
}

const SCREEN_EDGE = 24;
const MAX_FLYOUT_SHIFT = 90;

/** Giữ menu ngay dưới nút mà không tràn màn hình. Mẫu 1-5 đủ hẹp nên không cần chỉnh. */
function fitCategoryMenu(trigger: HTMLElement) {
  const menu = trigger.querySelector<HTMLElement>("[data-cat-menu]");
  if (!menu) return;
  menu.style.removeProperty("margin-left");

  if (menu.dataset.catMenu?.startsWith("children")) {
    const room = document.documentElement.clientWidth - SCREEN_EDGE - trigger.getBoundingClientRect().left;
    if (menu.offsetWidth > room) menu.style.marginLeft = `${Math.floor(room - menu.offsetWidth)}px`;
    return;
  }

  // Mẫu 9: cột trái mở mục con sang trái. Thiếu chỗ thì dịch menu sang phải một chút; vẫn thiếu thì mở đè sang phải.
  const row = menu.querySelector<HTMLElement>('[data-side="left"]');
  if (menu.dataset.catMenu !== "flyout" || !row) return;
  menu.dataset.flyout = "left";
  const widths = [...menu.querySelectorAll<HTMLElement>('[data-side="left"] > .store-tree-submenu')].map((el) => el.offsetWidth);
  const missing = Math.ceil(Math.max(0, ...widths) + 32 - row.getBoundingClientRect().left);
  if (missing > MAX_FLYOUT_SHIFT) menu.dataset.flyout = "right";
  else if (missing > 0) menu.style.marginLeft = `${missing}px`;
}

export const CategoryDropdownButton = memo(function CategoryDropdownButton({
  navigation,
  isOpen = false,
  isHoverSuppressed = false,
  onTriggerClick,
  onTriggerPointerEnter,
  onTriggerPointerLeave,
  onNavigateClick
}: {
  navigation: StoreNavigation | null;
  isOpen?: boolean;
  isHoverSuppressed?: boolean;
  onTriggerClick?: (event: ReactMouseEvent<HTMLButtonElement>) => void;
  onTriggerPointerEnter?: (event: ReactPointerEvent<HTMLDivElement>) => void;
  onTriggerPointerLeave?: (event: ReactPointerEvent<HTMLDivElement>) => void;
  onNavigateClick?: (event: ReactMouseEvent<HTMLAnchorElement>) => void;
}) {
  const catBtnIcon = useSyncExternalStore(
    subscribeCatBtnIcon,
    readCatBtnIconSnapshot,
    getServerCatBtnIconSnapshot
  );

  const categories = navigation?.categories ?? [];
  const chosenMenuStyle = useSyncExternalStore(
    subStudio,
    readCatMenuStyleSnapshot,
    getServerCatMenuStyleSnapshot
  );
  const gapX = useSyncExternalStore(subStudio, readCatGapXSnapshot, getServerCatGapSnapshot);
  const gapY = useSyncExternalStore(subStudio, readCatGapYSnapshot, getServerCatGapSnapshot);
  const menuStyle = usesCategoryColumns(categories) ? chosenMenuStyle : "plain";
  const collections = navigation?.collections ?? [];
  const triggerRef = useRef<HTMLDivElement>(null);
  // Bảng điều chỉnh có thể ghim menu mở sẵn, lúc đó đổi mẫu mà không có lần rê chuột nào.
  useEffect(() => {
    if (triggerRef.current) fitCategoryMenu(triggerRef.current);
  }, [menuStyle, gapX, gapY, categories.length]);

  return (
    <div
      ref={triggerRef}
      data-cat-primary="true"
      data-menu-open={isOpen ? "true" : undefined}
      data-hover-suppressed={isHoverSuppressed ? "true" : undefined}
      onPointerEnter={(event) => {
        fitCategoryMenu(event.currentTarget);
        onTriggerPointerEnter?.(event);
      }}
      onFocus={(event) => fitCategoryMenu(event.currentTarget)}
      onPointerLeave={onTriggerPointerLeave}
      className="store-nav-trigger relative flex h-full shrink-0 items-center"
    >
      <button
        type="button"
        data-testid="header-category-trigger"
        aria-haspopup="true"
        aria-expanded={isOpen ? true : undefined}
        onClick={onTriggerClick}
        className="store-cat-trigger-btn inline-flex items-center gap-1.5 whitespace-nowrap text-[13.5px] font-semibold text-[var(--th-hdr-ink)] transition-colors hover:text-[var(--th-hdr-accent)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--tea-btn)]"
      >
        <CategoryTriggerIcon icon={catBtnIcon} className="h-3.5 w-3.5 shrink-0" />
        <span>Danh mục sản phẩm</span>
        <TreeIcon
          d="m6 9 6 6 6-6"
          className="store-cat-chevron h-3.5 w-3.5 shrink-0 transition-transform duration-200"
        />
      </button>

      <div
        data-testid="header-category-menu"
        data-cat-menu={menuStyle}
        data-cat-gap-x={gapX}
        data-cat-gap-y={gapY}
        className={`store-nav-menu z-[50] rounded-none border border-[#DFDCD4] bg-white py-1 shadow-xl ${categoryMenuWidthClass(categories)}`}
      >
        <DropdownFrameOverlay />

        <div className="relative z-[2]">
          <div className={menuStyle === "flyout" ? undefined : categoryMenuScrollClass(categories)}>
            {menuStyle === "flyout" ? (
              <ul
                data-testid="header-category-flyouts"
                className="store-cat-flyout-list grid grid-flow-col grid-cols-2 gap-x-3"
                style={{ gridTemplateRows: `repeat(${Math.ceil(categories.length / 2)}, auto)` }}
              >
                {categories.map((cat, index) => (
                  <CategoryTreeBranch
                    key={cat.slug}
                    node={cat}
                    side={index < Math.ceil(categories.length / 2) ? "left" : "right"}
                    onNavigateClick={onNavigateClick}
                  />
                ))}
              </ul>
            ) : usesCategoryColumns(categories) ? (
              <CategoryMenuColumns categories={categories} menuStyle={menuStyle} onNavigateClick={onNavigateClick} />
            ) : categories.length > 0 ? (
              <ul>
                {categories.map((cat) => (
                  <CategoryTreeBranch
                    key={cat.slug}
                    node={cat}
                    onNavigateClick={onNavigateClick}
                  />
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
                        onClick={onNavigateClick}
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
              onClick={onNavigateClick}
              className="store-cat-cta-btn flex items-center justify-between bg-[var(--primary)] px-3 py-2 text-xs font-semibold text-white transition-colors hover:bg-[var(--primary-hover)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--tea-btn)]"
            >
              <span>Xem tất cả sản phẩm</span>
              <TreeIcon d="m9 18 6-6-6-6" className="h-3.5 w-3.5 shrink-0" />
            </Link>
          </div>
        </div>
      </div>
    </div>
  );
});

const DESKTOP_LINK_CLASS =
  "store-hdr-nav-item inline-flex h-[40px] items-center whitespace-nowrap text-[14px] font-medium text-[var(--th-hdr-muted)] transition-colors hover:text-[var(--th-hdr-ink)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--tea-btn)]";

function TaxonomyNavDropdown({
  label,
  href,
  basePath,
  allLabel,
  items,
  testId,
  isOpen = false,
  isHoverSuppressed = false,
  onItemPointerEnter,
  onItemPointerLeave,
  onNavigateClick
}: {
  label: string;
  href: string;
  basePath: string;
  allLabel: string;
  items: ReadonlyArray<NavTaxonomyItem>;
  testId: string;
  isOpen?: boolean;
  isHoverSuppressed?: boolean;
  onItemPointerEnter?: (menuId: string | null, pointerType: string) => void;
  onItemPointerLeave?: (menuId: string, pointerType: string) => void;
  onNavigateClick?: (menuId: string | null, event: ReactMouseEvent<HTMLAnchorElement>) => void;
}) {
  if (items.length === 0) {
    return (
      <Link
        href={href}
        onPointerEnter={(event) => onItemPointerEnter?.(null, event.pointerType)}
        onClick={(event) => onNavigateClick?.(null, event)}
        className={DESKTOP_LINK_CLASS}
      >
        {label}
      </Link>
    );
  }

  return (
    <div
      data-menu-open={isOpen ? "true" : undefined}
      data-hover-suppressed={isHoverSuppressed ? "true" : undefined}
      onPointerEnter={(event) => onItemPointerEnter?.(testId, event.pointerType)}
      onPointerLeave={(event) => onItemPointerLeave?.(testId, event.pointerType)}
      className="store-nav-trigger relative flex h-full shrink-0 items-center"
    >
      <Link
        href={href}
        data-testid={`${testId}-trigger`}
        onClick={(event) => onNavigateClick?.(testId, event)}
        className={`${DESKTOP_LINK_CLASS} gap-1`}
      >
        <span>{label}</span>
        <TreeIcon
          d="m6 9 6 6 6-6"
          className="store-cat-chevron h-3.5 w-3.5 shrink-0 opacity-75 transition-transform duration-200"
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
                  onClick={(event) => onNavigateClick?.(testId, event)}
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
              onClick={(event) => onNavigateClick?.(testId, event)}
              className="store-cat-cta-btn flex items-center justify-between bg-[var(--primary)] px-3 py-2 text-xs font-semibold text-white transition-colors hover:bg-[var(--primary-hover)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--tea-btn)]"
            >
              <span>{allLabel}</span>
              <TreeIcon d="m9 18 6-6-6-6" className="h-3.5 w-3.5 shrink-0" />
            </Link>
          </div>
        </div>
      </div>
    </div>
  );
}

export const DesktopNavLinks = memo(function DesktopNavLinks({
  collections = [],
  materials = [],
  artisans = [],
  openMenuId = null,
  suppressedHoverId = null,
  onItemPointerEnter,
  onItemPointerLeave,
  onNavigateClick
}: {
  collections?: ReadonlyArray<NavTaxonomyItem>;
  materials?: ReadonlyArray<NavTaxonomyItem>;
  artisans?: ReadonlyArray<NavTaxonomyItem>;
  openMenuId?: string | null;
  suppressedHoverId?: string | null;
  onItemPointerEnter?: (menuId: string | null, pointerType: string) => void;
  onItemPointerLeave?: (menuId: string, pointerType: string) => void;
  onNavigateClick?: (menuId: string | null, event: ReactMouseEvent<HTMLAnchorElement>) => void;
}) {
  return (
    <nav
      aria-label="Điều hướng chính"
      className="store-hdr-nav-links flex h-full items-center gap-[var(--th-hdr-nav-gap)]"
    >
      <TaxonomyNavDropdown
        label="Bộ sưu tập"
        href="/#home-collections-heading"
        basePath="/bo-suu-tap"
        allLabel="Xem tất cả bộ sưu tập"
        items={collections}
        testId="nav-collections"
        isOpen={openMenuId === "nav-collections"}
        isHoverSuppressed={suppressedHoverId === "nav-collections"}
        onItemPointerEnter={onItemPointerEnter}
        onItemPointerLeave={onItemPointerLeave}
        onNavigateClick={onNavigateClick}
      />
      <TaxonomyNavDropdown
        label="Chất liệu"
        href="/chat-lieu"
        basePath="/chat-lieu"
        allLabel="Xem tất cả chất liệu"
        items={materials}
        testId="nav-materials"
        isOpen={openMenuId === "nav-materials"}
        isHoverSuppressed={suppressedHoverId === "nav-materials"}
        onItemPointerEnter={onItemPointerEnter}
        onItemPointerLeave={onItemPointerLeave}
        onNavigateClick={onNavigateClick}
      />
      <TaxonomyNavDropdown
        label="Nghệ nhân"
        href="/nghe-nhan"
        basePath="/nghe-nhan"
        allLabel="Xem tất cả nghệ nhân"
        items={artisans}
        testId="nav-artisans"
        isOpen={openMenuId === "nav-artisans"}
        isHoverSuppressed={suppressedHoverId === "nav-artisans"}
        onItemPointerEnter={onItemPointerEnter}
        onItemPointerLeave={onItemPointerLeave}
        onNavigateClick={onNavigateClick}
      />
      <Link
        href="/kien-thuc"
        onPointerEnter={(event) => onItemPointerEnter?.(null, event.pointerType)}
        onClick={(event) => onNavigateClick?.(null, event)}
        className={DESKTOP_LINK_CLASS}
      >
        Chuyện trà
      </Link>
      <Link
        href="/trang/gioi-thieu"
        onPointerEnter={(event) => onItemPointerEnter?.(null, event.pointerType)}
        onClick={(event) => onNavigateClick?.(null, event)}
        className={DESKTOP_LINK_CLASS}
      >
        Giới thiệu
      </Link>
    </nav>
  );
});

export const DesktopHeaderNavGroup = memo(function DesktopHeaderNavGroup({
  navigation,
  collections = [],
  materials = [],
  artisans = [],
  className = "relative z-[3] flex h-full items-center gap-[var(--th-hdr-nav-gap)]"
}: {
  navigation: StoreNavigation | null;
  collections?: ReadonlyArray<NavTaxonomyItem>;
  materials?: ReadonlyArray<NavTaxonomyItem>;
  artisans?: ReadonlyArray<NavTaxonomyItem>;
  className?: string;
}) {
  const navGroupRef = useRef<HTMLDivElement | null>(null);
  const [openMenuId, setOpenMenuId] = useState<string | null>(null);
  const [suppressedHoverId, setSuppressedHoverId] = useState<string | null>(null);

  const blurActiveInsideNav = useCallback(() => {
    if (typeof document === "undefined") return;
    const active = document.activeElement;
    if (active instanceof HTMLElement && navGroupRef.current?.contains(active)) {
      active.blur();
    }
  }, []);

  const handleItemPointerEnter = useCallback(
    (itemId: string | null, pointerType: string) => {
      if (pointerType !== "mouse") return;
      setOpenMenuId((prev) => (prev !== null && prev !== itemId ? null : prev));
      setSuppressedHoverId((prev) => (prev !== null && prev !== itemId ? null : prev));
      blurActiveInsideNav();
    },
    [blurActiveInsideNav]
  );

  const handleItemPointerLeave = useCallback(
    (itemId: string, pointerType: string) => {
      if (pointerType !== "mouse") return;
      setOpenMenuId((prev) => {
        if (prev === itemId) {
          blurActiveInsideNav();
          return null;
        }
        return prev;
      });
      setSuppressedHoverId((prev) => (prev === itemId ? null : prev));
    },
    [blurActiveInsideNav]
  );

  const handleGroupPointerLeave = useCallback(
    (event: ReactPointerEvent<HTMLDivElement>) => {
      if (event.pointerType !== "mouse") return;
      setOpenMenuId(null);
      setSuppressedHoverId(null);
      blurActiveInsideNav();
    },
    [blurActiveInsideNav]
  );

  const handleCategoryTriggerClick = useCallback(
    (event: ReactMouseEvent<HTMLButtonElement>) => {
      const isMouseClick = event.detail > 0;
      setOpenMenuId((prev) => {
        if (prev === "categories") {
          if (isMouseClick) {
            setSuppressedHoverId("categories");
          }
          return null;
        }
        setSuppressedHoverId(null);
        return "categories";
      });
      if (isMouseClick) {
        event.currentTarget.blur();
      }
    },
    []
  );

  const handleNavigateClick = useCallback(
    (menuId: string | null, event: ReactMouseEvent<HTMLAnchorElement>) => {
      setOpenMenuId(null);
      if (menuId) {
        setSuppressedHoverId(menuId);
      }
      if (event.detail > 0) {
        event.currentTarget.blur();
      }
      blurActiveInsideNav();
    },
    [blurActiveInsideNav]
  );

  const handleCategoryNavigateClick = useCallback(
    (event: ReactMouseEvent<HTMLAnchorElement>) => {
      handleNavigateClick("categories", event);
    },
    [handleNavigateClick]
  );

  const handleGroupKeyDown = useCallback(
    (event: ReactKeyboardEvent<HTMLDivElement>) => {
      if (event.key === "Escape") {
        setOpenMenuId(null);
        setSuppressedHoverId(null);
        blurActiveInsideNav();
      }
    },
    [blurActiveInsideNav]
  );

  useEffect(() => {
    if (openMenuId === null) return;

    function handleOutsidePointerDown(event: PointerEvent) {
      const target = event.target;
      if (target instanceof Node && navGroupRef.current?.contains(target)) {
        return;
      }
      setOpenMenuId(null);
      setSuppressedHoverId(null);
      blurActiveInsideNav();
    }

    function handleDocumentKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") {
        setOpenMenuId(null);
        setSuppressedHoverId(null);
        blurActiveInsideNav();
      }
    }

    document.addEventListener("pointerdown", handleOutsidePointerDown);
    document.addEventListener("keydown", handleDocumentKeyDown);
    return () => {
      document.removeEventListener("pointerdown", handleOutsidePointerDown);
      document.removeEventListener("keydown", handleDocumentKeyDown);
    };
  }, [openMenuId, blurActiveInsideNav]);

  const handleCategoryPointerEnter = useCallback(
    (event: ReactPointerEvent<HTMLDivElement>) => {
      handleItemPointerEnter("categories", event.pointerType);
    },
    [handleItemPointerEnter]
  );

  const handleCategoryPointerLeave = useCallback(
    (event: ReactPointerEvent<HTMLDivElement>) => {
      handleItemPointerLeave("categories", event.pointerType);
    },
    [handleItemPointerLeave]
  );

  return (
    <div
      ref={navGroupRef}
      onPointerLeave={handleGroupPointerLeave}
      onKeyDown={handleGroupKeyDown}
      className={className}
    >
      <CategoryDropdownButton
        navigation={navigation}
        isOpen={openMenuId === "categories"}
        isHoverSuppressed={suppressedHoverId === "categories"}
        onTriggerClick={handleCategoryTriggerClick}
        onTriggerPointerEnter={handleCategoryPointerEnter}
        onTriggerPointerLeave={handleCategoryPointerLeave}
        onNavigateClick={handleCategoryNavigateClick}
      />
      <DesktopNavLinks
        collections={collections}
        materials={materials}
        artisans={artisans}
        openMenuId={openMenuId}
        suppressedHoverId={suppressedHoverId}
        onItemPointerEnter={handleItemPointerEnter}
        onItemPointerLeave={handleItemPointerLeave}
        onNavigateClick={handleNavigateClick}
      />
    </div>
  );
});
