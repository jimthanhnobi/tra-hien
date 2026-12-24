"use client";

import {
  Suspense,
  lazy,
  useEffect,
  useRef,
  useState,
  type ImgHTMLAttributes,
  type ReactNode
} from "react";
import { useRouter } from "next/navigation";
import { announceNavigation } from "@/lib/navigation-loading";
import { useAnalyticsConsent } from "@/components/analytics-consent-provider";
import { useStoreCart } from "@/components/store-cart-context";
import { toGa4Item } from "@/components/product-list-tracker";
import { StrokeIcon } from "@/components/ui/stroke-icon";
import { galleryMayAdvance, wrapPhotoIndex } from "@/lib/pdp-gallery";

const LazyUnavail = lazy(() => import("@/components/product-unavailable-panel"));

export type PdpVariantSummary = {
  id: string;
  sku: string;
  name: string | null;
  availability: string;
  lowStock: boolean;
  effectivePriceVnd: number | string;
};

export type PdpProductSummary = {
  name: string;
  slug: string;
  variants: PdpVariantSummary[];
};

export type OptimizedGalleryItem = {
  url: string;
  variantId: string | null;
  alt: string;
  thumbAlt: string;
  mainProps: ImgHTMLAttributes<HTMLImageElement> | null;
  thumbProps: ImgHTMLAttributes<HTMLImageElement> | null;
};

export type VariantDisplayInfo = {
  effectivePriceVnd: number;
  effectivePriceFormatted: string;
  availabilityText: string;
  /** Drawn on the server (pdp-variant-parts.tsx), so they add no script to the page. */
  badges: ReactNode;
  price: ReactNode;
  skuRow: ReactNode;
  specRows: ReactNode;
};

const pickVariant = (vs: PdpVariantSummary[], sku?: string) =>
  (sku && vs.find((v) => v.sku.toLowerCase() === sku.toLowerCase())) ||
  vs.find((v) => v.availability === "in_stock") ||
  vs[0] ||
  null;

export function ProductDetailClient({
  product,
  gallery,
  variantDisplay,
  productSpecRows,
  brandName = "Trà Tâm Giao",
  initialSku,
  zaloUrl,
  telHref,
  hotline,
  staticSpecsSlot,
  titleSlot,
  brandRowSlot
}: {
  product: PdpProductSummary;
  gallery: OptimizedGalleryItem[];
  variantDisplay: Record<string, VariantDisplayInfo>;
  /** Rows to show when the product has no variant for sale; otherwise each variant brings its own. */
  productSpecRows?: ReactNode;
  brandName?: string;
  initialSku?: string;
  zaloUrl?: string | null;
  telHref?: string | null;
  hotline?: string | null;
  staticSpecsSlot?: ReactNode;
  titleSlot?: ReactNode;
  brandRowSlot?: ReactNode;
}) {
  const router = useRouter();
  const { setTotalQuantity, showCartToast } = useStoreCart();
  const { analyticsGranted, trackEvent } = useAnalyticsConsent();
  const viewedRef = useRef<string | null>(null);
  const [varId, setVarId] = useState(() => pickVariant(product.variants, initialSku)?.id ?? "");
  const [qty, setQty] = useState(1);
  const [busy, setBusy] = useState<"add" | "buy" | null>(null);
  const [fb, setFb] = useState<{ type: "success" | "error"; message: string } | null>(null);
  const [imgIdx, setImgIdx] = useState(0);
  const [anim, setAnim] = useState(false);
  const [hov, setHov] = useState(false);
  const [focused, setFocused] = useState(false);
  const [picked, setPicked] = useState(false);

  const variant = product.variants.find((v) => v.id === varId) ?? product.variants[0] ?? null;
  const own = variant ? gallery.filter((i) => i.variantId === variant.id) : [];
  const ofVariant = [...own, ...gallery.filter((i) => i.variantId == null)];
  const imgs = variant && ofVariant.length ? ofVariant : gallery;

  const n = imgs.length;
  const idx = n ? Math.min(imgIdx, n - 1) : 0;
  const activeImg = imgs[idx] ?? imgs[0] ?? null;

  const goIdx = (i: number) => {
    setPicked(true);
    if (imgIdx === i) return;
    setAnim(true);
    setImgIdx(i);
  };

  const step = (d: 1 | -1) => {
    if (n <= 1) return;
    setPicked(true);
    setAnim(true);
    setImgIdx(wrapPhotoIndex(idx, d, n));
  };

  const mayAdvance = galleryMayAdvance({ count: n, hovered: hov, focused, picked });
  useEffect(() => {
    if (!mayAdvance) return;
    const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");
    let timer: number | undefined;
    const sync = () => {
      window.clearInterval(timer);
      if (reducedMotion.matches) return;
      timer = window.setInterval(() => {
        setAnim(true);
        setImgIdx((i) => wrapPhotoIndex(i, 1, n));
      }, 4500);
    };
    sync();
    reducedMotion.addEventListener("change", sync);
    return () => {
      window.clearInterval(timer);
      reducedMotion.removeEventListener("change", sync);
    };
  }, [mayAdvance, n]);

  const info = variant ? variantDisplay[variant.id] ?? null : null;
  const price = info?.effectivePriceVnd ?? null;

  useEffect(() => {
    if (!analyticsGranted || !variant || price === null) return;
    const k = `${product.slug}:${variant.sku}`;
    if (viewedRef.current === k) return;
    const item = toGa4Item({ itemId: variant.sku, itemName: product.name, itemVariant: variant.name ?? undefined, price, quantity: 1 });
    if (trackEvent("view_item", { currency: "VND", value: item.price * item.quantity, items: [item] })) {
      viewedRef.current = k;
    }
  }, [analyticsGranted, price, product.name, product.slug, variant, trackEvent]);

  const pick = (v: PdpVariantSummary) => {
    setVarId(v.id);
    setAnim(true);
    setImgIdx(0);
    setQty(1);
    setFb(null);
    const u = new URL(window.location.href);
    u.searchParams.set("bien-the", v.sku);
    window.history.replaceState(null, "", u.toString());
  };

  async function commit(mode: "add" | "buy") {
    if (!variant || variant.availability !== "in_stock" || busy) return;
    setBusy(mode);
    setFb(null);
    try {
      const { runPdpCartCommit } = await import("@/lib/cart-add-action");
      const r = await runPdpCartCommit({
        mode,
        variantId: variant.id,
        sku: variant.sku,
        variantName: variant.name || null,
        productName: product.name,
        productSlug: product.slug,
        priceVnd: price ?? (Number(variant.effectivePriceVnd) || 0),
        quantity: qty,
        imageUrl: activeImg?.url || gallery[0]?.url || null,
        imageAlt: activeImg?.alt || product.name,
        setTotalQuantity,
        showCartToast,
        trackEvent,
        onBuySuccess: () => {
          announceNavigation("/thanh-toan");
          router.push("/thanh-toan");
        }
      });
      if (r) setFb(r);
    } finally {
      setBusy(null);
    }
  }

  const inStock = variant?.availability === "in_stock";
  const sold = variant?.availability === "sold";
  const oos = variant?.availability === "out_of_stock";

  return (
    <div className="grid gap-6 md:grid-cols-2 md:items-start">
      <div
        className="space-y-3"
        data-testid="pdp-gallery"
        onMouseEnter={() => setHov(true)}
        onMouseLeave={() => setHov(false)}
        onPointerDown={() => setPicked(true)}
        onFocus={() => setFocused(true)}
        onBlur={(e) => {
          if (!e.currentTarget.contains(e.relatedTarget)) setFocused(false);
        }}
      >
        <div className={`th-pdp-gallery-stage relative overflow-hidden${oos || sold ? " th-img-oos" : ""}`}>
          <div key={`pdp-slide-${idx}`} className={anim ? "th-pdp-slide-stage" : undefined}>
            {activeImg?.mainProps ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img {...activeImg.mainProps} alt={activeImg.alt} data-testid="pdp-main-image" />
            ) : (
              <div className="th-pdp-empty-img">Chưa có hình ảnh sản phẩm</div>
            )}
          </div>
          {oos || sold ? <Suspense fallback={null}><LazyUnavail mode="overlay" isSold={sold} /></Suspense> : null}
          {n > 1 ? (
            <>
              <span className="th-pdp-counter">{idx + 1} / {n}</span>
              <button type="button" data-testid="pdp-gallery-prev" aria-label="Ảnh trước" onClick={() => step(-1)} className="th-pdp-nav-btn left-2.5"><StrokeIcon d="m15 18-6-6 6-6" className="h-4 w-4 shrink-0" /></button>
              <button type="button" data-testid="pdp-gallery-next" aria-label="Ảnh tiếp theo" onClick={() => step(1)} className="th-pdp-nav-btn right-2.5"><StrokeIcon d="m9 18 6-6-6-6" className="h-4 w-4 shrink-0" /></button>
            </>
          ) : null}
        </div>

        {n > 1 ? (
          <ul className="flex flex-wrap gap-2" aria-label="Thư viện ảnh sản phẩm">
            {imgs.map((img, i) => {
              const on = imgIdx === i;
              return (
                <li key={`${img.url}-${i}`}>
                  <button
                    type="button"
                    onClick={() => goIdx(i)}
                    onMouseEnter={() => goIdx(i)}
                    aria-label={`Xem ảnh ${i + 1}`}
                    aria-pressed={on}
                    data-active={on ? "true" : "false"}
                    className="th-pdp-thumb-btn th-pdp-thumb-img"
                  >
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    {img.thumbProps ? <img {...img.thumbProps} alt={img.thumbAlt} /> : null}
                  </button>
                </li>
              );
            })}
          </ul>
        ) : null}
      </div>

      <div className="th-pdp-info-col flex flex-col" data-testid="pdp-info-column">
        <div className="th-pdp-head-group flex flex-col">
          {titleSlot ?? <h1>{product.name}</h1>}
          {info ? (
            <div className="th-pdp-badge-row">
              {info.badges}
              {oos || sold ? <Suspense fallback={null}><LazyUnavail mode="contact" isSold={sold} safeZaloUrl={zaloUrl ?? null} safeTelHref={telHref ?? null} /></Suspense> : null}
            </div>
          ) : null}
          {info ? info.price : (
            <div className="th-pdp-empty-var">Sản phẩm hiện chưa có phiên bản mở bán.</div>
          )}
        </div>

        <section aria-label="Thông số sản phẩm" data-testid="pdp-specs-table">
          <dl className="th-pdp-specs-list">
            {info?.skuRow}
            {staticSpecsSlot}
            {info ? info.specRows : productSpecRows}
            {brandRowSlot}
          </dl>
        </section>

        {product.variants.length > 1 ? (
          <div>
            <p className="th-pdp-var-title">Chọn phiên bản / dung tích</p>
            <div className="mt-2 flex flex-wrap gap-2" role="radiogroup" aria-label="Chọn phiên bản">
              {product.variants.map((v) => {
                const on = v.id === variant?.id;
                const vi = variantDisplay[v.id];
                return (
                  <button key={v.id} type="button" role="radio" aria-checked={on} onClick={() => pick(v)} data-testid={`variant-option-${v.sku}`} className="th-pdp-var-btn">
                    <span className="block">{v.name || v.sku}</span>
                    <span className={`block text-xs ${on ? "text-white/90" : "text-[#474747]"}`}>
                      {vi?.effectivePriceFormatted} · {v.availability === "in_stock" && v.lowStock ? "Sắp hết hàng" : vi?.availabilityText}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>
        ) : null}

        {inStock ? (
          <div className="space-y-2.5 pt-1">
            <div className="flex items-stretch gap-2.5">
              <div className="th-pdp-qty-box" aria-label="Số lượng">
                <button type="button" onClick={() => setQty((q) => Math.max(1, q - 1))} aria-label="Giảm số lượng" className="th-pdp-qty-btn"><StrokeIcon d="M5 12h14" className="h-3.5 w-3.5" /></button>
                <span className="th-pdp-qty" data-testid="pdp-qty">{qty}</span>
                <button type="button" onClick={() => setQty((q) => Math.min(10, q + 1))} aria-label="Tăng số lượng" className="th-pdp-qty-btn"><StrokeIcon d="M5 12h14M12 5v14" className="h-3.5 w-3.5" /></button>
              </div>
              <button type="button" disabled={busy !== null} onClick={() => void commit("buy")} data-testid="pdp-buy-now" className="th-pdp-buy-now th-pdp-buy-btn">
                <StrokeIcon d="M13 2 3 14h9l-1 8 10-12h-9z" className="h-4 w-4 shrink-0" />
                {busy === "buy" ? "Đang xử lý..." : "Mua ngay"}
              </button>
            </div>
            <button type="button" disabled={busy !== null} onClick={() => void commit("add")} data-testid="pdp-add-to-cart" className="th-pdp-atc-btn">
              <StrokeIcon d="M6 2 3 6v14h18V6l-3-4ZM3 6h18" className="h-4 w-4 shrink-0" />
              {busy === "add" ? "Đang thêm..." : "Thêm vào giỏ hàng"}
            </button>
            {fb ? <Suspense fallback={null}><LazyUnavail mode="feedback" feedback={fb} /></Suspense> : null}
          </div>
        ) : oos || sold ? (
          <Suspense fallback={null}>
            <LazyUnavail isSold={sold} brandName={brandName} safeZaloUrl={zaloUrl ?? null} safeTelHref={telHref ?? null} hotline={hotline} />
          </Suspense>
        ) : null}
      </div>
    </div>
  );
}
