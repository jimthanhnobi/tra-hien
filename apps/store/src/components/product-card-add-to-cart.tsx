"use client";

import { useEffect, useRef, useState } from "react";
import { useStoreCart } from "@/components/store-cart-context";
import { useAnalyticsConsent } from "@/components/analytics-consent-provider";

export interface ProductCardAddToCartProps {
  productSlug: string;
  productName: string;
  representativeVariantId: string;
  priceVnd: number;
  coverUrl?: string | null;
  coverAlt?: string | null;
}

export function ProductCardAddToCartButton({
  productSlug,
  productName,
  representativeVariantId,
  priceVnd,
  coverUrl = null,
  coverAlt = null
}: ProductCardAddToCartProps) {
  const { setTotalQuantity, showCartToast } = useStoreCart();
  const { trackEvent } = useAnalyticsConsent();
  const [status, setStatus] = useState<"idle" | "busy" | "done">("idle");
  const timerRef = useRef<number | null>(null);

  useEffect(() => () => { if (timerRef.current !== null) clearTimeout(timerRef.current); }, []);

  async function onClick() {
    if (status === "busy" || !representativeVariantId) return;
    if (timerRef.current !== null) clearTimeout(timerRef.current);
    setStatus("busy");
    const { runQuickCardAddToCart } = await import("@/lib/cart-add-action");
    const ok = await runQuickCardAddToCart({
      productSlug,
      productName,
      representativeVariantId,
      priceVnd,
      coverUrl,
      coverAlt,
      setTotalQuantity,
      showCartToast,
      trackEvent
    });
    setStatus(ok ? "done" : "idle");
    if (ok) timerRef.current = window.setTimeout(() => setStatus("idle"), 1200);
  }

  return (
    <button
      type="button"
      onClick={() => void onClick()}
      disabled={status === "busy"}
      data-testid="card-add-to-cart-btn"
      className="th-card-atc-btn"
    >
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className={`h-3 w-3 shrink-0${status === "busy" ? " animate-spin" : ""}`} aria-hidden="true">
        <path d={status === "busy" ? "M21 12a9 9 0 1 1-6.219-8.56" : status === "done" ? "M20 6 9 17l-5-5" : "M6 2 3 6v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V6l-3-4ZM3 6h18M16 10a4 4 0 0 1-8 0"} />
      </svg>
      <span>{status === "busy" ? "Đang thêm..." : status === "done" ? "Đã thêm" : "Thêm vào giỏ"}</span>
      <span className="sr-only"> — {productName}</span>
    </button>
  );
}
