"use client";

import { useEffect, useRef, type MouseEvent, type ReactNode } from "react";
import { createPortal } from "react-dom";
import Link from "next/link";

export default function MobileCatalogFilterModal({
  totalItems,
  showClearFiltersLink,
  clearFiltersHref,
  filterContent,
  onClose
}: {
  totalItems: number;
  showClearFiltersLink: boolean;
  clearFiltersHref: string;
  filterContent: ReactNode;
  onClose: (restoreFocus?: boolean) => void;
}) {
  const closeButtonRef = useRef<HTMLButtonElement | null>(null);

  useEffect(() => {
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    closeButtonRef.current?.focus();

    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") {
        onClose(true);
      }
    }

    window.addEventListener("keydown", onKeyDown);
    return () => {
      document.body.style.overflow = previousOverflow;
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [onClose]);

  function handleBodyClick(event: MouseEvent<HTMLDivElement>) {
    const target = event.target as HTMLElement | null;
    if (target?.closest("a")) {
      onClose(false);
    }
  }

  if (typeof document === "undefined") return null;

  return createPortal(
    <div
      id="mobile-catalog-filter-dialog"
      role="dialog"
      aria-modal="true"
      aria-label="Bộ lọc sản phẩm"
      data-testid="mobile-filter-drawer"
      className="fixed inset-0 z-[65] flex lg:hidden"
    >
      <div
        className="fixed inset-0 bg-[#1B120C]/55 backdrop-blur-[2px]"
        onClick={() => onClose(true)}
        aria-hidden="true"
      />

      <div className="relative z-10 flex h-full w-[320px] max-w-[88vw] flex-col bg-white shadow-2xl">
        <div className="store-widget-header flex items-center justify-between gap-2 px-4 py-3">
          <h2 className="text-[13px] font-bold uppercase tracking-[0.08em]">
            Bộ lọc sản phẩm
          </h2>
          <div className="flex items-center gap-2">
            {showClearFiltersLink ? (
              <Link
                href={clearFiltersHref}
                onClick={() => onClose(false)}
                className="rounded-[3px] border border-white/25 px-2 py-1 text-[11px] font-semibold text-[#FAF3E6] transition-colors hover:border-white/50 hover:bg-white/10 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#F5B332]"
              >
                Xóa lọc
              </Link>
            ) : null}
            <button
              ref={closeButtonRef}
              type="button"
              data-testid="mobile-filter-close"
              aria-label="Đóng bộ lọc sản phẩm"
              onClick={() => onClose(true)}
              className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-[4px] border border-white/20 text-[#FAF3E6] transition-colors hover:bg-white/10 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#F5B332]"
            >
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="h-4 w-4" aria-hidden="true">
                <path d="M18 6 6 18" /><path d="m6 6 12 12" />
              </svg>
            </button>
          </div>
        </div>

        <div
          className="flex-1 overflow-y-auto p-4"
          onClick={handleBodyClick}
          onSubmit={() => onClose(false)}
        >
          {filterContent}
        </div>

        <div className="border-t border-[#E6E0D5] bg-[#FAF8F4] p-3">
          <button
            type="button"
            onClick={() => onClose(true)}
            className="w-full rounded-[4px] bg-[var(--primary)] px-4 py-2.5 text-xs font-bold uppercase tracking-[0.06em] text-[#FAF3E6] transition-colors hover:bg-[var(--primary-hover)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--tea-btn)]"
          >
            Xem {totalItems} sản phẩm
          </button>
        </div>
      </div>
    </div>,
    document.body
  );
}
