"use client";

import {
  Suspense,
  lazy,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type ImgHTMLAttributes,
  type ReactNode
} from "react";
import { useRouter } from "next/navigation";
import { announceNavigation } from "@/lib/navigation-loading";
import type { ProductReviewVideo } from "@/lib/product-videos";
import { useAnalyticsConsent } from "@/components/analytics-consent-provider";
import { useStoreCart } from "@/components/store-cart-context";
import { toGa4Item } from "@/components/product-list-tracker";
import { rStudio, subStudio } from "@/lib/preview-runtime";

const LazyUnavail = lazy(() => import("@/components/product-unavailable-panel"));

const rOpts = () => `${rStudio("trahien_pdp_autoplay", "on") === "on" ? 1 : 0}${rStudio("trahien_pdp_thumb_trigger", "hover") === "hover" ? 1 : 0}`;
const sOpts = () => "11";

function Ico({ d, c = "h-4 w-4 shrink-0" }: { d: string; c?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className={c} aria-hidden="true">
      <path d={d} />
    </svg>
  );
}

export function PdpAvailabilityBadges({
  availability,
  lowStock,
  fallbackText
}: {
  availability: string;
  lowStock?: boolean;
  fallbackText: string;
}) {
  const m =
    availability === "in_stock"
      ? ["in", "ok", "Còn hàng"]
      : availability === "out_of_stock"
        ? ["out", "out", "Hết hàng"]
        : availability === "sold"
          ? ["sold", "sold", "Đã bán"]
          : null;
  return (
    <>
      <span data-testid="pdp-availability" className={m ? `th-pdp-badge th-pdp-badge-${m[0]}` : "th-pdp-badge-fallback"}>
        {m ? <span aria-hidden="true" className={`th-status-dot th-status-dot-${m[1]}`} /> : null}
        {m ? m[2] : fallbackText}
      </span>
      {availability === "in_stock" && lowStock ? (
        <span className="th-pdp-badge th-pdp-badge-low">
          <span aria-hidden="true" className="th-status-dot th-status-dot-warn" />Sắp hết hàng
        </span>
      ) : null}
    </>
  );
}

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
  originalPriceVnd: number | null;
  effectivePriceFormatted: string;
  originalPriceFormatted: string | null;
  availabilityText: string;
  attributes: Array<{ code: string; name: string; formatted: string }>;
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
  productSpecAttributes = [],
  brandName = "Trà Tâm Giao",
  initialSku,
  zaloUrl,
  telHref,
  hotline,
  reviewVideo,
  videoThumbContent,
  staticSpecsSlot,
  titleSlot,
  brandRowSlot
}: {
  product: PdpProductSummary;
  gallery: OptimizedGalleryItem[];
  variantDisplay: Record<string, VariantDisplayInfo>;
  productSpecAttributes?: Array<{ code: string; name: string; formatted: string }>;
  brandName?: string;
  initialSku?: string;
  zaloUrl?: string | null;
  telHref?: string | null;
  hotline?: string | null;
  reviewVideo?: ProductReviewVideo | null;
  videoThumbContent?: ReactNode;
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
  const [media, setMedia] = useState<{ kind: "image"; idx: number } | { kind: "video" }>({ kind: "image", idx: 0 });
  const [dir, setDir] = useState<"next" | "prev">("next");
  const [anim, setAnim] = useState(false);
  const [hov, setHov] = useState(false);

  const opts = useSyncExternalStore(subStudio, rOpts, sOpts);
  const autoOn = opts[0] === "1";
  const hoverThumb = opts[1] === "1";

  const variant = useMemo(() => product.variants.find((v) => v.id === varId) ?? product.variants[0] ?? null, [product.variants, varId]);
  const imgs = useMemo(() => {
    if (!variant) return gallery;
    const o = [...gallery.filter((i) => i.variantId === variant.id), ...gallery.filter((i) => i.variantId == null)];
    return o.length ? o : gallery;
  }, [gallery, variant]);

  const n = imgs.length;
  const hasVid = Boolean(reviewVideo);
  const total = n + (hasVid ? 1 : 0);
  const idx = media.kind === "image" && n ? Math.min(media.idx, n - 1) : 0;
  const activeImg = imgs[idx] ?? imgs[0] ?? null;

  const goIdx = (i: number) => {
    if (i < 0 || i >= n || (media.kind === "image" && media.idx === i)) return;
    setAnim(true);
    setDir(i < idx ? "prev" : "next");
    setMedia({ kind: "image", idx: i });
  };

  const step = (d: 1 | -1) => {
    if (total <= 1) return;
    setAnim(true);
    setDir(d > 0 ? "next" : "prev");
    if (media.kind === "video") { if (n) setMedia({ kind: "image", idx: d > 0 ? 0 : n - 1 }); return; }
    const next = idx + d;
    if (next >= 0 && next < n) setMedia({ kind: "image", idx: next });
    else if (hasVid) setMedia({ kind: "video" });
    else setMedia({ kind: "image", idx: d > 0 ? 0 : n - 1 });
  };

  useEffect(() => {
    if (!autoOn || total <= 1 || hov || media.kind !== "image") return;
    const t = setInterval(() => {
      setAnim(true);
      setDir("next");
      setMedia((p) => (p.kind !== "image" ? p : p.idx < n - 1 ? { kind: "image", idx: p.idx + 1 } : hasVid ? { kind: "video" } : { kind: "image", idx: 0 }));
    }, 4500);
    return () => clearInterval(t);
  }, [autoOn, total, n, hasVid, hov, media.kind]);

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
    setDir("next");
    setMedia({ kind: "image", idx: 0 });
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

  const orig = info?.originalPriceVnd ?? null;
  const inStock = variant?.availability === "in_stock";
  const sold = variant?.availability === "sold";
  const oos = variant?.availability === "out_of_stock";

  const badge = variant && info ? (
    <PdpAvailabilityBadges
      availability={variant.availability}
      lowStock={variant.lowStock}
      fallbackText={info.availabilityText}
    />
  ) : null;

  const varCodes = new Set((info?.attributes ?? []).map((a) => a.code));

  return (
    <div className="grid gap-6 md:grid-cols-2 md:items-start">
      <div className="space-y-3" onMouseEnter={() => setHov(true)} onMouseLeave={() => setHov(false)}>
        <div className={`th-pdp-gallery-stage relative overflow-hidden${media.kind === "image" && (oos || sold) ? " th-img-oos" : ""}`}>
          <span aria-hidden="true" className="th-pdp-img-gold-inner pointer-events-none absolute inset-[5px] z-[6] hidden" />
          {media.kind === "video" && reviewVideo ? (
            <Suspense fallback={<div className="aspect-square w-full bg-[#18110D]" />}>
              <LazyUnavail
                mode="video"
                video={reviewVideo}
                loopVideo={!autoOn}
                onVideoEnded={() => { if (autoOn && n) { setDir("next"); setMedia({ kind: "image", idx: 0 }); } }}
              />
            </Suspense>
          ) : (
            <>
              <div key={`pdp-slide-${idx}`} data-slide-dir={dir} className={anim ? "th-pdp-slide-stage" : undefined}>
                {activeImg?.mainProps ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img {...activeImg.mainProps} alt={activeImg.alt} data-testid="pdp-main-image" />
                ) : (
                  <div className="th-pdp-empty-img">Chưa có hình ảnh sản phẩm</div>
                )}
              </div>
              {oos || sold ? <Suspense fallback={null}><LazyUnavail mode="overlay" isSold={sold} /></Suspense> : null}
            </>
          )}
          {total > 1 ? (
            <>
              <span className="th-pdp-counter">{media.kind === "video" ? n + 1 : idx + 1} / {total}</span>
              <button type="button" data-testid="pdp-gallery-prev" aria-label="Ảnh trước" onClick={() => step(-1)} className="th-pdp-nav-btn left-2.5"><Ico d="m15 18-6-6 6-6" /></button>
              <button type="button" data-testid="pdp-gallery-next" aria-label="Ảnh tiếp theo" onClick={() => step(1)} className="th-pdp-nav-btn right-2.5"><Ico d="m9 18 6-6-6-6" /></button>
            </>
          ) : null}
        </div>

        {n > 1 || hasVid ? (
          <ul className="flex flex-wrap gap-2" aria-label="Thư viện ảnh và video sản phẩm">
            {imgs.map((img, i) => {
              const on = media.kind === "image" && media.idx === i;
              return (
                <li key={`${img.url}-${i}`}>
                  <button
                    type="button"
                    onClick={() => goIdx(i)}
                    onMouseEnter={() => { if (hoverThumb) goIdx(i); }}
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
            {reviewVideo ? (
              <li>
                <button
                  type="button"
                  onClick={() => { setDir("next"); setMedia({ kind: "video" }); }}
                  aria-label="Xem video review sản phẩm"
                  aria-pressed={media.kind === "video"}
                  data-active={media.kind === "video" ? "true" : "false"}
                  data-testid="pdp-video-thumb"
                  className="th-pdp-thumb-btn th-pdp-thumb-vid group"
                >
                  {videoThumbContent}
                </button>
              </li>
            ) : null}
          </ul>
        ) : null}
      </div>

      <div className="th-pdp-info-col flex flex-col" data-testid="pdp-info-column">
        <div className="th-pdp-head-group flex flex-col">
          {titleSlot ?? <h1>{product.name}</h1>}
          {badge ? (
            <div className="th-pdp-badge-row">
              {badge}
              {oos || sold ? <Suspense fallback={null}><LazyUnavail mode="contact" isSold={sold} safeZaloUrl={zaloUrl ?? null} safeTelHref={telHref ?? null} /></Suspense> : null}
            </div>
          ) : null}
          {variant && info ? (
            <div className="flex flex-wrap items-center gap-2.5">
              <span className="th-pdp-price" data-testid="pdp-effective-price">{info.effectivePriceFormatted}</span>
              {price !== null && orig !== null && orig > price && info.originalPriceFormatted ? (
                <span className="th-pdp-orig-price" data-testid="pdp-original-price">{info.originalPriceFormatted}</span>
              ) : null}
            </div>
          ) : (
            <div className="th-pdp-empty-var">Sản phẩm hiện chưa có phiên bản mở bán.</div>
          )}
        </div>

        <section aria-label="Thông số sản phẩm" data-testid="pdp-specs-table">
          <dl className="th-pdp-specs-list">
            {variant ? <div className="th-pdp-spec-row"><dt>Mã sản phẩm</dt><dd><span className="font-mono text-xs text-[#1F1E1C]" data-testid="pdp-selected-sku">{variant.sku}</span></dd></div> : null}
            {staticSpecsSlot}
            {(info?.attributes ?? []).map((a) => <div key={`v-${a.code}`} className="th-pdp-spec-row"><dt>{a.name}</dt><dd>{a.formatted}</dd></div>)}
            {productSpecAttributes.filter((a) => !varCodes.has(a.code)).map((a) => <div key={`p-${a.code}`} className="th-pdp-spec-row"><dt>{a.name}</dt><dd>{a.formatted}</dd></div>)}
            {brandRowSlot}
          </dl>
        </section>

        {product.variants.length > 1 ? (
          <div>
            <p className="text-xs font-bold uppercase tracking-wide text-[#0A0A0A]">Chọn phiên bản / dung tích</p>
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
                <button type="button" onClick={() => setQty((q) => Math.max(1, q - 1))} aria-label="Giảm số lượng" className="th-pdp-qty-btn"><Ico d="M5 12h14" c="h-3.5 w-3.5" /></button>
                <span className="min-w-9 text-center text-sm font-semibold text-[#1F1E1C]" data-testid="pdp-qty">{qty}</span>
                <button type="button" onClick={() => setQty((q) => Math.min(20, q + 1))} aria-label="Tăng số lượng" className="th-pdp-qty-btn"><Ico d="M5 12h14M12 5v14" c="h-3.5 w-3.5" /></button>
              </div>
              <button type="button" disabled={busy !== null} onClick={() => void commit("buy")} data-testid="pdp-buy-now" className="th-pdp-buy-now th-pdp-buy-btn">
                <Ico d="M13 2 3 14h9l-1 8 10-12h-9z" />
                {busy === "buy" ? "Đang xử lý..." : "Mua ngay"}
              </button>
            </div>
            <button type="button" disabled={busy !== null} onClick={() => void commit("add")} data-testid="pdp-add-to-cart" className="th-pdp-atc-btn">
              <Ico d="M6 2 3 6v14h18V6l-3-4ZM3 6h18" />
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
