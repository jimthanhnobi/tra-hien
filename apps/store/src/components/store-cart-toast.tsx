"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { StoreImage } from "@/components/store-image";
import { formatVnd } from "@/lib/format";

export interface CartToastItem {
  id: number;
  kind: "success" | "error";
  title: string;
  productName?: string;
  productSlug?: string;
  variantName?: string | null;
  priceVnd?: number | null;
  imageUrl?: string | null;
  imageAlt?: string | null;
  addedQuantity?: number;
  totalCartQuantity?: number;
  message?: string;
}

export interface StoreCartToastProps {
  toast: CartToastItem;
  onClose: () => void;
}

const TOAST_CORNER_POSITIONS = [
  "top-[2px] left-[2px]",
  "top-[2px] right-[2px] -scale-x-100",
  "bottom-[2px] left-[2px] -scale-y-100",
  "bottom-[2px] right-[2px] -scale-x-100 -scale-y-100"
] as const;

/** Closes by itself; the countdown restarts when the pointer leaves. Give each message its own `key`. */
export function StoreCartToast({ toast, onClose }: StoreCartToastProps) {
  const [paused, setPaused] = useState(false);

  useEffect(() => {
    if (paused) return;
    const timer = setTimeout(onClose, 4800);
    return () => clearTimeout(timer);
  }, [paused, onClose]);

  const productHref = toast.productSlug ? `/san-pham/${toast.productSlug}` : null;

  const thumbnailContent = toast.imageUrl ? (
    <StoreImage
      src={toast.imageUrl}
      alt={toast.imageAlt || toast.productName || "Sản phẩm"}
      width={112}
      height={112}
      sizes="56px"
      className="h-full w-full object-cover"
    />
  ) : (
    <span className="flex h-full w-full items-center justify-center">
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="h-5 w-5 text-[#8A4B16]" aria-hidden="true">
        <path d="M6 2 3 6v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V6l-3-4Z" /><path d="M3 6h18" /><path d="M16 10a4 4 0 0 1-8 0" />
      </svg>
    </span>
  );

  return (
    <div
      role={toast.kind === "error" ? "alert" : "status"}
      aria-live="polite"
      data-testid="cart-added-toast"
      onMouseEnter={() => setPaused(true)}
      onMouseLeave={() => setPaused(false)}
      className="th-cart-toast fixed inset-x-3 top-[68px] z-[80] overflow-hidden sm:inset-x-auto sm:right-5 sm:top-[88px] sm:w-[372px]"
    >
      <span aria-hidden="true" className="pointer-events-none absolute inset-0 z-[5]">
        <span className="th-cart-toast-border-outer pointer-events-none absolute inset-[3px]" />
        <span className="th-cart-toast-border-inner pointer-events-none absolute inset-[6px]" />
        {TOAST_CORNER_POSITIONS.map((positionClass) => (
          <svg
            key={positionClass}
            viewBox="0 0 64 64"
            fill="none"
            focusable="false"
            className={`pointer-events-none absolute h-[20px] w-[20px] ${positionClass}`}
          >
            <use href="#th-corner-dragon" />
          </svg>
        ))}
      </span>

      <div className="relative z-[2] px-4 pb-3.5 pt-3.5 sm:px-5 sm:pb-4 sm:pt-4">
        <div className="flex items-center justify-between gap-2">
          <div className="flex min-w-0 items-center gap-2">
            {toast.kind === "success" ? (
              <>
                <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full border border-[#1B6B53]/30 bg-[#1B6B53]/12 text-[#1B6B53]">
                  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" className="h-3.5 w-3.5" aria-hidden="true">
                    <path d="M20 6 9 17l-5-5" />
                  </svg>
                </span>
                <span className="text-[11.5px] font-bold uppercase tracking-[0.11em] text-[var(--primary)]">
                  {toast.title}
                </span>
              </>
            ) : (
              <>
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="h-4 w-4 shrink-0 text-[#B91C1C]" aria-hidden="true">
                  <circle cx="12" cy="12" r="10" /><line x1="12" x2="12" y1="8" y2="12" /><line x1="12" x2="12.01" y1="16" y2="16" />
                </svg>
                <span className="text-[11.5px] font-bold uppercase tracking-[0.11em] text-[#B91C1C]">
                  {toast.title}
                </span>
              </>
            )}
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Đóng thông báo"
            className="inline-flex h-6 w-6 cursor-pointer items-center justify-center text-[#63605A] transition-colors hover:text-[#232220]"
          >
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="h-4 w-4" aria-hidden="true">
              <path d="M18 6 6 18" /><path d="m6 6 12 12" />
            </svg>
          </button>
        </div>

        {toast.kind === "success" ? (
          <>
            <div className="mt-3 flex items-center gap-3">
              <div className="h-14 w-14 shrink-0 overflow-hidden border border-[#E6D8B8] bg-[#FAF6F0]">
                {productHref ? (
                  <Link href={productHref} onClick={onClose} className="block h-full w-full">
                    {thumbnailContent}
                  </Link>
                ) : (
                  thumbnailContent
                )}
              </div>

              <div className="min-w-0 flex-1">
                {toast.productName ? (
                  productHref ? (
                    <Link
                      href={productHref}
                      onClick={onClose}
                      className="font-serif-store line-clamp-2 text-[14px] font-medium leading-snug text-[#232220] transition-colors hover:text-[#9E661F]"
                    >
                      {toast.productName}
                    </Link>
                  ) : (
                    <p className="font-serif-store line-clamp-2 text-[14px] font-medium leading-snug text-[#232220]">
                      {toast.productName}
                    </p>
                  )
                ) : null}

                {toast.variantName ? (
                  <p className="mt-0.5 truncate text-[11.5px] text-[#63605A]">{toast.variantName}</p>
                ) : null}

                <div className="mt-1 flex flex-wrap items-center gap-2">
                  {typeof toast.priceVnd === "number" ? (
                    <span className="text-[13.5px] font-bold text-[#DF0000]">
                      {formatVnd(toast.priceVnd)}
                    </span>
                  ) : null}
                  {toast.addedQuantity === 0 ? null : (
                    <span className="border border-[#C7922E]/45 bg-[#FAF6F0] px-1.5 py-0.5 text-[10.5px] font-semibold text-[#8A4B16]">
                      +{toast.addedQuantity ?? 1}
                    </span>
                  )}
                </div>

                {typeof toast.totalCartQuantity === "number" ? (
                  <p className="mt-1 text-[11.5px] text-[#63605A]">
                    Giỏ hàng hiện có{" "}
                    <strong className="font-semibold text-[#232220]">
                      {toast.totalCartQuantity}
                    </strong>{" "}
                    sản phẩm
                  </p>
                ) : null}
              </div>
            </div>

            {toast.message ? (
              <p data-testid="cart-toast-message" className="mt-2.5 text-[12.5px] leading-relaxed text-[#63605A]">
                {toast.message}
              </p>
            ) : null}

            <div className="mt-3.5 grid grid-cols-2 gap-2">
              <Link
                href="/gio-hang"
                onClick={onClose}
                className="inline-flex items-center justify-center border border-[var(--primary)] bg-white px-3 py-1.5 text-[11.5px] font-bold uppercase tracking-wide text-[var(--primary)] transition-colors hover:bg-[var(--primary)] hover:text-white"
              >
                Mở giỏ hàng
              </Link>
              <Link
                href="/thanh-toan"
                onClick={onClose}
                className="inline-flex items-center justify-center border border-[var(--primary)] bg-[var(--primary)] px-3 py-1.5 text-[11.5px] font-bold uppercase tracking-wide text-white transition-colors hover:bg-[var(--primary-hover)]"
              >
                Thanh toán
              </Link>
            </div>
          </>
        ) : (
          <p className="mt-2.5 text-[13px] leading-relaxed text-[#7F1D1D]">
            {toast.message || "Không thể thêm sản phẩm vào giỏ hàng. Vui lòng thử lại."}
          </p>
        )}
      </div>

      <div
        aria-hidden="true"
        className="th-cart-toast-progress absolute bottom-[6px] left-[6px] right-[6px] z-[6] h-[2px]"
      />
    </div>
  );
}

export default StoreCartToast;
