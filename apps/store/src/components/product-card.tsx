import { MessageCircle } from "@/components/ui/store-icons";
import { StoreImage } from "@/components/store-image";
import type { StoreProductCard } from "@/lib/server-api";
import { formatVnd, toNumber } from "@/lib/format";
import { TrackedProductLink } from "@/components/product-list-tracker";
import { ProductCardAddToCartButton } from "@/components/product-card-add-to-cart";
import { ImperialFrameOverlay } from "@/components/ui/imperial-frame-overlay";
import { OosCrestOverlay } from "@/components/ui/oos-crest-overlay";
import { PromoBadgeOverlay } from "@/components/ui/promo-badge-overlay";

export function ProductCard({
  product,
  listId,
  listName,
  index,
  priority = false
}: {
  product: StoreProductCard;
  listId?: string;
  listName?: string;
  index?: number;
  priority?: boolean;
}) {
  const effective = toNumber(product.price.effectivePriceVnd);
  const original =
    product.price.originalPriceVnd != null ? toNumber(product.price.originalPriceVnd) : null;
  const hasDiscount = original !== null && original > effective;
  const discountPct =
    hasDiscount && original ? Math.round(((original - effective) / original) * 100) : 0;
  const isSold = product.availability === "sold";
  const isOut = product.availability === "out_of_stock";
  const rawPromoTag =
    (product as StoreProductCard & { promoTag?: "sale" | "bestseller" | "hot" | null }).promoTag ??
    null;
  const promoRibbon =
    !isOut && !isSold
      ? hasDiscount || rawPromoTag === "sale"
        ? {
            kind: "sale" as const,
            label: discountPct >= 5 ? `SALE -${discountPct}%` : "SALE"
          }
        : rawPromoTag === "bestseller"
          ? { kind: "bestseller" as const, label: "BÁN CHẠY" }
          : rawPromoTag === "hot"
            ? { kind: "hot" as const, label: "HOT" }
            : null
      : null;
  const secondaryCover =
    (product as StoreProductCard & { secondaryCover?: StoreProductCard["cover"] | null })
      .secondaryCover ?? null;
  const analyticsItem = {
    itemId: product.slug,
    itemName: product.name,
    price: effective,
    quantity: 1,
    index
  };

  return (
    <article
      className={
        isOut || isSold
          ? "th-card-oos flex flex-col rounded-none border border-[var(--s-line)] bg-white"
          : "store-hover-card group flex flex-col rounded-none border border-[var(--s-line)] bg-white transition-colors duration-200 hover:border-[var(--s-line-strong)]"
      }
    >
      <TrackedProductLink
        href={`/san-pham/${product.slug}`}
        listId={listId}
        listName={listName}
        item={analyticsItem}
        className={
          isOut || isSold
            ? "th-img-oos relative block aspect-square w-full overflow-hidden bg-[#F4F2EC] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--tea-btn)]"
            : "store-card-shine relative block aspect-square w-full overflow-hidden bg-[#F4F2EC] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--tea-btn)]"
        }
      >
        {product.cover?.url ? (
          <>
            <StoreImage
              src={product.cover.url}
              alt={product.cover.alt || product.name}
              width={toNumber(product.cover.width) || 600}
              height={toNumber(product.cover.height) || 600}
              sizes="(max-width: 640px) 50vw, (max-width: 1024px) 50vw, 25vw"
              priority={priority}
              className="store-card-primary-img h-full w-full object-cover"
            />
            {!isOut && !isSold && secondaryCover?.url && secondaryCover.url !== product.cover.url ? (
              <StoreImage
                src={secondaryCover.url}
                alt=""
                width={toNumber(secondaryCover.width) || 600}
                height={toNumber(secondaryCover.height) || 600}
                sizes="(max-width: 640px) 50vw, (max-width: 1024px) 50vw, 25vw"
                className="store-card-hover-img pointer-events-none absolute inset-0 h-full w-full object-cover"
              />
            ) : null}
          </>
        ) : (
          <>
            <span className="sr-only">{product.name}</span>
            <div
              aria-hidden="true"
              className="flex h-full w-full items-center justify-center p-4 text-center text-xs text-[#63605A]"
            >
              Chưa có ảnh sản phẩm
            </div>
          </>
        )}
        {!isOut && !isSold ? <ImperialFrameOverlay /> : null}
        {isOut || isSold ? (
          <OosCrestOverlay isSold={isSold} testId="card-out-of-stock-overlay" />
        ) : promoRibbon ? (
          <PromoBadgeOverlay kind={promoRibbon.kind} label={promoRibbon.label} />
        ) : null}
      </TrackedProductLink>

      <div className="flex flex-1 flex-col items-center px-2.5 pb-3.5 pt-2.5 text-center sm:px-3 sm:pb-4 sm:pt-3">
        <h3 className="line-clamp-2 min-h-[36px] text-[13px] font-normal leading-snug text-[#232220] sm:min-h-[38px] sm:text-[14px]">
          <TrackedProductLink
            href={`/san-pham/${product.slug}`}
            listId={listId}
            listName={listName}
            item={analyticsItem}
            className="transition-colors hover:text-[#9E661F] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--tea-btn)]"
          >
            {product.name}
          </TrackedProductLink>
        </h3>

        <div className="mt-auto flex flex-wrap items-baseline justify-center gap-1.5 pt-2">
          <span className="text-[15px] font-bold text-[#DF0000] sm:text-[16px]">
            {formatVnd(effective)}
          </span>
          {hasDiscount ? (
            <span className="text-xs text-[#63605A] line-through">
              {formatVnd(original)}
            </span>
          ) : null}
        </div>

        {isOut || isSold ? (
          <TrackedProductLink
            href={`/san-pham/${product.slug}`}
            listId={listId}
            listName={listName}
            item={analyticsItem}
            className="mt-2.5 inline-flex w-fit items-center justify-center gap-1.5 rounded-none border-[1.5px] border-[var(--primary)] bg-white px-3 py-1 text-[10.5px] font-bold uppercase tracking-wide text-[var(--primary)] transition-colors hover:bg-[var(--primary)] hover:text-white focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--tea-btn)] sm:px-4 sm:text-[11px]"
          >
            <span
              data-testid="card-contact-badge"
              className="inline-flex items-center justify-center gap-1.5"
            >
              <MessageCircle className="h-3 w-3 shrink-0" aria-hidden="true" />
              <span>{isSold ? "Tư vấn mẫu tương tự" : "Liên hệ tư vấn"}</span>
            </span>
          </TrackedProductLink>
        ) : product.representativeVariantId ? (
          <ProductCardAddToCartButton
            productSlug={product.slug}
            productName={product.name}
            representativeVariantId={product.representativeVariantId}
            priceVnd={effective}
            coverUrl={product.cover?.url ?? null}
            coverAlt={product.cover?.alt ?? product.name}
          />
        ) : (
          <TrackedProductLink
            href={`/san-pham/${product.slug}`}
            listId={listId}
            listName={listName}
            item={analyticsItem}
            className="mt-2.5 inline-flex w-fit items-center justify-center rounded-none border-[1.5px] border-[var(--primary)] bg-white px-3 py-1 text-[10.5px] font-bold uppercase tracking-wide text-[var(--primary)] transition-colors hover:bg-[var(--primary)] hover:text-white focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--tea-btn)] sm:px-4 sm:text-[11px]"
          >
            Xem chi tiết
          </TrackedProductLink>
        )}
      </div>
    </article>
  );
}
