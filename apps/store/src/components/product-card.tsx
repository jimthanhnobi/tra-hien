import { StoreImage } from "@/components/store-image";
import type { StoreProductCard } from "@/lib/server-api";
import { availabilityLabel, formatVnd, toNumber } from "@/lib/format";
import { TrackedProductLink } from "@/components/product-list-tracker";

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
  const isSold = product.availability === "sold";
  const isOut = product.availability === "out_of_stock";
  const analyticsItem = {
    itemId: product.slug,
    itemName: product.name,
    price: effective,
    quantity: 1,
    index
  };

  return (
    <article className="group flex flex-col overflow-hidden rounded-xl border border-[#DFD6C8] bg-white transition-shadow hover:shadow-md">
      <TrackedProductLink
        href={`/san-pham/${product.slug}`}
        listId={listId}
        listName={listName}
        item={analyticsItem}
        className="relative block aspect-[4/3] w-full overflow-hidden bg-[#F3EDE4] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#7C2D12]"
      >
        {product.cover?.url ? (
          <StoreImage
            src={product.cover.url}
            alt={product.cover.alt || product.name}
            width={toNumber(product.cover.width) || 640}
            height={toNumber(product.cover.height) || 480}
            sizes="(max-width: 640px) 100vw, (max-width: 1024px) 50vw, 25vw"
            priority={priority}
            className="h-full w-full object-cover transition-transform duration-300 group-hover:scale-105"
          />
        ) : (
          <div className="flex h-full w-full items-center justify-center text-sm text-[#57534E]">
            Chưa có ảnh sản phẩm
          </div>
        )}
        <div className="absolute left-3 top-3 flex flex-wrap gap-1.5">
          {isSold ? (
            <span className="rounded-full bg-[#1C1917] px-2.5 py-0.5 text-xs font-medium text-white">
              Đã bán
            </span>
          ) : isOut ? (
            <span className="rounded-full bg-[#57534E] px-2.5 py-0.5 text-xs font-medium text-white">
              Hết hàng
            </span>
          ) : product.lowStock ? (
            <span className="rounded-full bg-[#7C2D12] px-2.5 py-0.5 text-xs font-medium text-white">
              Sắp hết hàng
            </span>
          ) : null}
          {hasDiscount && !isSold ? (
            <span className="rounded-full bg-[#14532D] px-2.5 py-0.5 text-xs font-medium text-white">
              Ưu đãi
            </span>
          ) : null}
        </div>
      </TrackedProductLink>

      <div className="flex flex-1 flex-col p-4">
        <h3 className="text-base font-semibold leading-snug text-[#1C1917]">
          <TrackedProductLink
            href={`/san-pham/${product.slug}`}
            listId={listId}
            listName={listName}
            item={analyticsItem}
            className="hover:text-[#7C2D12] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#7C2D12]"
          >
            {product.name}
          </TrackedProductLink>
        </h3>
        {product.subtitle ? (
          <p className="mt-1 line-clamp-2 text-sm text-[#57534E]">{product.subtitle}</p>
        ) : product.shortDescription ? (
          <p className="mt-1 line-clamp-2 text-sm text-[#57534E]">{product.shortDescription}</p>
        ) : null}

        <div className="mt-auto pt-3">
          <div className="flex flex-wrap items-baseline gap-2">
            <span className="text-base font-bold text-[#7C2D12]">{formatVnd(effective)}</span>
            {hasDiscount ? (
              <span className="text-sm text-[#57534E] line-through">{formatVnd(original)}</span>
            ) : null}
          </div>
          <p className="mt-1 text-xs text-[#57534E]">{availabilityLabel(product.availability)}</p>
        </div>
      </div>
    </article>
  );
}
