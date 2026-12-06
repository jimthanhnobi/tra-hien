"use client";

import { useEffect, useMemo, useRef, useState, type ImgHTMLAttributes, type ReactNode } from "react";
import Link from "next/link";
import type { StoreProductDetail, StoreVariant } from "@/lib/server-api";

export type OptimizedGalleryItem = {
  url: string;
  variantId: string | null;
  alt: string;
  thumbAlt: string;
  mainProps: ImgHTMLAttributes<HTMLImageElement> | null;
  thumbProps: ImgHTMLAttributes<HTMLImageElement> | null;
};
import { buildAddToCartParams, buildViewItemParams } from "@/lib/analytics/ga4";
import { useAnalyticsConsent } from "@/components/analytics-consent-provider";
import { useStoreCart } from "@/components/store-cart-context";

export type VariantDisplayInfo = {
  effectivePriceVnd: number;
  originalPriceVnd: number | null;
  effectivePriceFormatted: string;
  originalPriceFormatted: string | null;
  availabilityText: string;
  attributes: Array<{ code: string; name: string; formatted: string }>;
};

function toQty(value: number | string | null | undefined): number {
  const n = typeof value === "number" ? value : Number(value);
  return Number.isFinite(n) ? n : 0;
}

function selectInitialVariant(variants: StoreVariant[], initialSku?: string): StoreVariant | null {
  if (variants.length === 0) return null;
  if (initialSku) {
    const matched = variants.find((v) => v.sku.toLowerCase() === initialSku.toLowerCase());
    if (matched) return matched;
  }
  const firstAvailable = variants.find((v) => v.availability === "in_stock");
  return firstAvailable ?? variants[0];
}

export function ProductDetailClient({
  product,
  gallery,
  variantDisplay,
  initialSku,
  zaloUrl,
  hotline,
  headerSlot,
  footerSlot
}: {
  product: StoreProductDetail;
  gallery: OptimizedGalleryItem[];
  variantDisplay: Record<string, VariantDisplayInfo>;
  initialSku?: string;
  zaloUrl?: string | null;
  hotline?: string | null;
  headerSlot?: ReactNode;
  footerSlot?: ReactNode;
}) {
  const { setTotalQuantity } = useStoreCart();
  const { analyticsGranted, trackEvent } = useAnalyticsConsent();
  const viewedVariantKeyRef = useRef<string | null>(null);
  const [selectedVariantId, setSelectedVariantId] = useState<string>(
    () => selectInitialVariant(product.variants, initialSku)?.id ?? ""
  );
  const [quantity, setQuantity] = useState(1);
  const [submitting, setSubmitting] = useState(false);
  const [feedback, setFeedback] = useState<{ type: "success" | "error"; message: string } | null>(
    null
  );

  const selectedVariant = useMemo(
    () => product.variants.find((v) => v.id === selectedVariantId) ?? product.variants[0] ?? null,
    [product.variants, selectedVariantId]
  );

  const galleryImages = useMemo(() => {
    const all = gallery ?? [];
    if (!selectedVariant) return all;
    const forVariant = all.filter((img) => img.variantId === selectedVariant.id);
    const general = all.filter((img) => img.variantId === null || img.variantId === undefined);
    const ordered = [...forVariant, ...general];
    return ordered.length > 0 ? ordered : all;
  }, [gallery, selectedVariant]);

  const [selectedImageIdx, setSelectedImageIdx] = useState(0);
  const activeImage = galleryImages[selectedImageIdx] ?? galleryImages[0] ?? null;

  function handleSelectVariant(variant: StoreVariant) {
    setSelectedVariantId(variant.id);
    setSelectedImageIdx(0);
    setQuantity(1);
    setFeedback(null);
    if (typeof window !== "undefined") {
      const url = new URL(window.location.href);
      url.searchParams.set("bien-the", variant.sku);
      window.history.replaceState(null, "", url.toString());
    }
  }

  async function handleAddToCart() {
    if (!selectedVariant || selectedVariant.availability !== "in_stock") return;
    setSubmitting(true);
    setFeedback(null);
    try {
      const { storeApi } = await import("@/lib/browser-api");
      // Backend PUT /api/v1/store/cart/items/{variantId} is an absolute SetItemQuantityAsync,
      // so fetch the current cart first and send (existingQty + quantity) to avoid overwriting down.
      const currentCart = await storeApi.getCart();
      const existingQty = toQty(
        currentCart.items.find((item) => item.variantId === selectedVariant.id)?.quantity
      );
      const cart = await storeApi.putCartItem(selectedVariant.id, existingQty + quantity);
      setTotalQuantity(toQty(cart.totalQuantity));
      const actualNewQty = toQty(
        cart.items.find((item) => item.variantId === selectedVariant.id)?.quantity
      );
      const addedDelta = actualNewQty - existingQty;
      if (addedDelta > 0) {
        trackEvent(
          "add_to_cart",
          buildAddToCartParams([
            {
              itemId: selectedVariant.sku,
              itemName: product.name,
              itemVariant: selectedVariant.name,
              price: variantDisplay[selectedVariant.id]?.effectivePriceVnd ?? toQty(selectedVariant.price.effectivePriceVnd),
              quantity: addedDelta
            }
          ])
        );
      }
      const warningText =
        cart.warnings.length > 0 ? ` (${cart.warnings.map((w) => w.message).join("; ")})` : "";
      setFeedback({
        type: "success",
        message: `Đã thêm ${selectedVariant.name || product.name} vào giỏ hàng.${warningText}`
      });
    } catch (error) {
      const message =
        error instanceof Error && error.name === "StoreApiError"
          ? error.message
          : "Không thể thêm sản phẩm vào giỏ hàng. Vui lòng thử lại.";
      setFeedback({
        type: "error",
        message
      });
    } finally {
      setSubmitting(false);
    }
  }

  const selectedDisplay = selectedVariant ? variantDisplay[selectedVariant.id] ?? null : null;
  const effectivePrice = selectedDisplay?.effectivePriceVnd ?? null;

  useEffect(() => {
    if (!analyticsGranted || !selectedVariant || effectivePrice === null) return;
    const key = `${product.slug}:${selectedVariant.sku}`;
    if (viewedVariantKeyRef.current === key) return;
    const sent = trackEvent(
      "view_item",
      buildViewItemParams({
        itemId: selectedVariant.sku,
        itemName: product.name,
        itemVariant: selectedVariant.name,
        price: effectivePrice,
        quantity: 1
      })
    );
    if (sent) {
      viewedVariantKeyRef.current = key;
    }
  }, [analyticsGranted, effectivePrice, product.name, product.slug, selectedVariant, trackEvent]);
  const originalPrice = selectedDisplay?.originalPriceVnd ?? null;
  const hasDiscount =
    effectivePrice !== null && originalPrice !== null && originalPrice > effectivePrice;

  const isInStock = selectedVariant?.availability === "in_stock";
  const isSold = selectedVariant?.availability === "sold";
  const isOutOfStock = selectedVariant?.availability === "out_of_stock";

  return (
    <div className="grid gap-8 lg:grid-cols-2 lg:items-start">
      <div className="space-y-3">
        <div className="overflow-hidden rounded-2xl border border-[#DFD6C8] bg-[#F3EDE4]">
          {activeImage?.mainProps ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              {...activeImage.mainProps}
              alt={activeImage.alt}
              data-testid="pdp-main-image"
            />
          ) : (
            <div className="flex aspect-[4/3] w-full items-center justify-center text-sm text-[#57534E]">
              Chưa có hình ảnh sản phẩm
            </div>
          )}
        </div>

        {galleryImages.length > 1 ? (
          <div className="flex flex-wrap gap-2" role="list" aria-label="Thư viện ảnh sản phẩm">
            {galleryImages.map((img, idx) => (
              <button
                key={`${img.url}-${idx}`}
                type="button"
                onClick={() => setSelectedImageIdx(idx)}
                aria-label={`Xem ảnh ${idx + 1}`}
                aria-pressed={idx === selectedImageIdx}
                className={`overflow-hidden rounded-lg border-2 ${
                  idx === selectedImageIdx ? "border-[#7C2D12]" : "border-[#DFD6C8]"
                }`}
              >
                {img.thumbProps ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img {...img.thumbProps} alt={img.thumbAlt} />
                ) : null}
              </button>
            ))}
          </div>
        ) : null}
      </div>

      <div className="space-y-6 rounded-2xl border border-[#DFD6C8] bg-white p-6">
        {headerSlot}

        {selectedVariant && selectedDisplay ? (
          <div className="space-y-2 border-y border-[#EFE7DB] py-4">
            <div className="flex flex-wrap items-baseline gap-3">
              <span className="text-2xl font-bold text-[#7C2D12]" data-testid="pdp-effective-price">
                {selectedDisplay.effectivePriceFormatted}
              </span>
              {hasDiscount && selectedDisplay.originalPriceFormatted ? (
                <span className="text-base text-[#57534E] line-through" data-testid="pdp-original-price">
                  {selectedDisplay.originalPriceFormatted}
                </span>
              ) : null}
            </div>
            <div className="flex flex-wrap items-center gap-3 text-sm">
              <span className="font-mono text-xs text-[#57534E]" data-testid="pdp-selected-sku">
                SKU: {selectedVariant.sku}
              </span>
              <span
                data-testid="pdp-availability"
                className={`rounded-full px-2.5 py-0.5 text-xs font-semibold ${
                  isInStock
                    ? "bg-[#DCFCE7] text-[#14532D]"
                    : isSold
                      ? "bg-[#1C1917] text-white"
                      : "bg-[#F3EDE4] text-[#57534E]"
                }`}
              >
                {selectedDisplay.availabilityText}
              </span>
              {isInStock && selectedVariant.lowStock ? (
                <span className="rounded-full bg-[#FEF3C7] px-2.5 py-0.5 text-xs font-semibold text-[#7C2D12]">
                  Sắp hết hàng
                </span>
              ) : null}
            </div>
          </div>
        ) : (
          <div className="rounded-lg border border-[#DFD6C8] bg-[#FAF7F2] p-4 text-sm text-[#57534E]">
            Sản phẩm hiện chưa có phiên bản mở bán.
          </div>
        )}

        {product.variants.length > 1 ? (
          <div>
            <p className="text-sm font-semibold text-[#1C1917]">Chọn phiên bản / dung tích</p>
            <div className="mt-2 flex flex-wrap gap-2" role="radiogroup" aria-label="Chọn phiên bản">
              {product.variants.map((variant) => {
                const selected = variant.id === selectedVariant?.id;
                const label = variant.name || variant.sku;
                const info = variantDisplay[variant.id];
                return (
                  <button
                    key={variant.id}
                    type="button"
                    role="radio"
                    aria-checked={selected}
                    onClick={() => handleSelectVariant(variant)}
                    data-testid={`variant-option-${variant.sku}`}
                    className={`rounded-lg border px-3.5 py-2 text-left text-sm transition-colors ${
                      selected
                        ? "border-[#7C2D12] bg-[#7C2D12] font-semibold text-white"
                        : "border-[#DFD6C8] bg-[#FAF7F2] text-[#1C1917] hover:border-[#7C2D12]"
                    }`}
                  >
                    <span className="block">{label}</span>
                    <span className={`block text-xs ${selected ? "text-white/90" : "text-[#57534E]"}`}>
                      {info?.effectivePriceFormatted} · {info?.availabilityText}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>
        ) : null}

        {selectedDisplay && selectedDisplay.attributes.length > 0 ? (
          <dl className="grid grid-cols-2 gap-2 rounded-lg bg-[#FAF7F2] p-3 text-sm">
            {selectedDisplay.attributes.map((attr) => (
              <div key={attr.code}>
                <dt className="text-xs text-[#57534E]">{attr.name}</dt>
                <dd className="font-medium text-[#1C1917]">{attr.formatted}</dd>
              </div>
            ))}
          </dl>
        ) : null}

        {isInStock ? (
          <div className="space-y-3">
            <div className="flex flex-wrap items-center gap-3">
              <div className="inline-flex items-center rounded-lg border border-[#DFD6C8] bg-[#FAF7F2]">
                <button
                  type="button"
                  onClick={() => setQuantity((q) => Math.max(1, q - 1))}
                  aria-label="Giảm số lượng"
                  className="px-3 py-2 text-[#1C1917] hover:bg-[#EFE7DB]"
                >
                  <svg className="h-4 w-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                    <path d="M5 12h14" />
                  </svg>
                </button>
                <span className="min-w-10 text-center text-sm font-semibold" data-testid="pdp-qty">
                  {quantity}
                </span>
                <button
                  type="button"
                  onClick={() => setQuantity((q) => Math.min(20, q + 1))}
                  aria-label="Tăng số lượng"
                  className="px-3 py-2 text-[#1C1917] hover:bg-[#EFE7DB]"
                >
                  <svg className="h-4 w-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                    <path d="M5 12h14" />
                    <path d="M12 5v14" />
                  </svg>
                </button>
              </div>

              <button
                type="button"
                disabled={submitting}
                onClick={handleAddToCart}
                data-testid="pdp-add-to-cart"
                className="inline-flex flex-1 items-center justify-center gap-2 rounded-lg bg-[#7C2D12] px-5 py-2.5 text-sm font-semibold text-white hover:bg-[#62220D] disabled:opacity-60"
              >
                <svg className="h-4 w-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <path d="M6 2 3 6v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V6l-3-4Z" />
                  <path d="M3 6h18" />
                  <path d="M16 10a4 4 0 0 1-8 0" />
                </svg>
                {submitting ? "Đang thêm..." : "Thêm vào giỏ hàng"}
              </button>
            </div>

            {feedback ? (
              <div
                role={feedback.type === "error" ? "alert" : "status"}
                data-testid="pdp-cart-feedback"
                className={`flex flex-wrap items-center justify-between gap-2 rounded-lg border px-3.5 py-2.5 text-sm ${
                  feedback.type === "success"
                    ? "border-[#14532D]/30 bg-[#DCFCE7] text-[#14532D]"
                    : "border-red-300 bg-red-50 text-red-900"
                }`}
              >
                <span className="flex items-center gap-2">
                  {feedback.type === "success" ? (
                    <svg className="h-4 w-4 shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                      <circle cx="12" cy="12" r="10" />
                      <path d="m9 12 2 2 4-4" />
                    </svg>
                  ) : null}
                  {feedback.message}
                </span>
                {feedback.type === "success" ? (
                  <Link href="/gio-hang" className="font-semibold underline">
                    Xem giỏ hàng
                  </Link>
                ) : null}
              </div>
            ) : null}
          </div>
        ) : isOutOfStock ? (
          <div className="rounded-lg border border-[#DFD6C8] bg-[#FAF7F2] p-4">
            <p className="text-sm font-semibold text-[#1C1917]">Phiên bản này hiện tạm hết hàng.</p>
            <p className="mt-1 text-xs text-[#57534E]">
              Nhắn tin cho Trà Hiên để nhận thông báo ngay khi có đợt hàng mới.
            </p>
            <div className="mt-3 flex flex-wrap gap-2">
              {zaloUrl ? (
                <a
                  href={zaloUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="rounded-lg bg-[#7C2D12] px-4 py-2 text-sm font-semibold text-white hover:bg-[#62220D]"
                >
                  Báo khi có hàng qua Zalo
                </a>
              ) : (
                <Link
                  href="/trang/lien-he"
                  className="rounded-lg bg-[#7C2D12] px-4 py-2 text-sm font-semibold text-white hover:bg-[#62220D]"
                >
                  Báo khi có hàng
                </Link>
              )}
              {hotline ? (
                <a
                  href={`tel:${hotline.replace(/\s+/g, "")}`}
                  className="rounded-lg border border-[#DFD6C8] bg-white px-4 py-2 text-sm font-medium text-[#1C1917]"
                >
                  Gọi {hotline}
                </a>
              ) : null}
            </div>
          </div>
        ) : isSold ? (
          <div
            data-testid="pdp-sold-unique-notice"
            className="rounded-lg border border-[#1C1917] bg-[#FAF7F2] p-4"
          >
            <p className="text-sm font-semibold text-[#1C1917]">
              Tác phẩm độc bản này đã có chủ sở hữu.
            </p>
            <p className="mt-1 text-xs text-[#57534E]">
              Mời bạn tham khảo các tác phẩm tương tự còn hàng bên dưới hoặc liên hệ để tìm mẫu cùng chất đất/nghệ nhân.
            </p>
          </div>
        ) : null}

        {footerSlot}
      </div>
    </div>
  );
}
