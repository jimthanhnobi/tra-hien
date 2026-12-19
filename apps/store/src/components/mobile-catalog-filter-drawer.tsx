"use client";

import { Suspense, lazy, useCallback, useRef, useState, type ReactNode } from "react";
import Link from "next/link";

const LazyMobileCatalogFilterModal = lazy(
  () => import("@/components/mobile-catalog-filter-modal")
);

export interface MobileSortLink {
  value: string;
  label: string;
  href: string;
  active: boolean;
}

export function MobileCatalogFilterDrawer({
  itemsCount,
  totalItems,
  activeFilterCount,
  inStock,
  inStockHref,
  sortLinks,
  showClearFiltersLink,
  clearFiltersHref,
  filterContent
}: {
  itemsCount: number;
  totalItems: number;
  activeFilterCount: number;
  inStock: boolean;
  inStockHref: string;
  sortLinks: ReadonlyArray<MobileSortLink>;
  showClearFiltersLink: boolean;
  clearFiltersHref: string;
  filterContent: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const triggerRef = useRef<HTMLButtonElement | null>(null);

  const closeDrawer = useCallback((restoreFocus = false) => {
    setOpen(false);
    if (restoreFocus) {
      requestAnimationFrame(() => {
        triggerRef.current?.focus();
      });
    }
  }, []);

  return (
    <>
      <div className="mb-4 space-y-2 lg:hidden">
        <div className="flex items-center justify-between gap-2">
          <button
            ref={triggerRef}
            type="button"
            data-testid="mobile-filter-trigger"
            aria-expanded={open}
            aria-controls="mobile-catalog-filter-dialog"
            onClick={() => setOpen(true)}
            className="inline-flex shrink-0 items-center gap-1.5 rounded-[4px] border border-[var(--primary)] bg-[var(--primary)] px-3 py-1.5 text-xs font-semibold text-[#FAF3E6] shadow-xs transition-colors hover:bg-[var(--primary-hover)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--tea-btn)]"
          >
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="h-3.5 w-3.5 shrink-0" aria-hidden="true">
              <path d="M21 4h-7M10 4H3M21 12h-9M8 12H3M21 20h-5M12 20H3M14 2v4M8 10v4M16 18v4" />
            </svg>
            <span>Bộ lọc</span>
            {activeFilterCount > 0 ? (
              <span className="rounded-full bg-[#F5B332] px-1.5 py-0.5 text-[10px] font-bold leading-none text-[#24130B]">
                {activeFilterCount}
              </span>
            ) : null}
          </button>

          <span className="truncate text-[11.5px] text-[#5A5853]">
            <strong className="font-semibold text-[#1F1E1C]">{itemsCount}</strong>/{totalItems} SP
          </span>

          <Link
            href={inStockHref}
            data-testid="mobile-filter-in-stock"
            className={`inline-flex shrink-0 items-center gap-1.5 rounded-full border px-2.5 py-1.5 text-[11.5px] font-semibold transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--tea-btn)] ${
              inStock
                ? "border-[#1B6B53] bg-[#1B6B53] text-white"
                : "border-[#D6D1C8] bg-white text-[#232220] hover:border-[var(--primary)]"
            }`}
          >
            <span
              aria-hidden="true"
              className={`h-1.5 w-1.5 rounded-full ${inStock ? "bg-[#6EE7B7]" : "bg-[#1B6B53]"}`}
            />
            <span>Còn hàng</span>
          </Link>
        </div>

        <div className="no-scrollbar flex items-center gap-1.5 overflow-x-auto pb-0.5">
          {sortLinks.map((opt) => (
            <Link
              key={opt.value}
              href={opt.href}
              className={`shrink-0 whitespace-nowrap rounded-full border px-3 py-1 text-[11.5px] font-semibold transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--tea-btn)] ${
                opt.active
                  ? "border-[var(--primary)] bg-[var(--primary)] text-white"
                  : "border-[#D6D1C8] bg-white text-[#232220] hover:border-[var(--primary)] hover:text-[var(--primary)]"
              }`}
            >
              {opt.label}
            </Link>
          ))}

          {showClearFiltersLink ? (
            <Link
              href={clearFiltersHref}
              className="shrink-0 whitespace-nowrap rounded-full border border-[#D8B894] bg-[#FAF4EC] px-2.5 py-1 text-[11.5px] font-semibold text-[#7A3F10] transition-colors hover:border-[#7A3F10] hover:bg-[#7A3F10] hover:text-white focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--tea-btn)]"
            >
              Xóa lọc ×
            </Link>
          ) : null}
        </div>
      </div>

      {open ? (
        <Suspense fallback={null}>
          <LazyMobileCatalogFilterModal
            totalItems={totalItems}
            showClearFiltersLink={showClearFiltersLink}
            clearFiltersHref={clearFiltersHref}
            filterContent={filterContent}
            onClose={closeDrawer}
          />
        </Suspense>
      ) : null}
    </>
  );
}
