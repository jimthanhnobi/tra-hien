import Link from "next/link";
import { StoreImage } from "@/components/store-image";
import { Container, SectionHeading } from "@/components/ui";
import { ImperialFrameOverlay } from "@/components/ui/imperial-frame-overlay";
import { ProductCard } from "@/components/product-card";
import { ProductListTracker } from "@/components/product-list-tracker";
import { toNumber } from "@/lib/format";
import type { StoreProductCard } from "@/lib/server-api";

export interface CategoryProductShelf {
  slug: string;
  name: string;
  products: ReadonlyArray<StoreProductCard>;
}

export interface CollectionCardItem {
  slug: string;
  name: string;
  imageUrl?: string | null;
  imageAlt?: string | null;
}

export interface CollectionsAndNewestSectionProps {
  collections: ReadonlyArray<CollectionCardItem>;
  newestProducts: ReadonlyArray<StoreProductCard>;
  categoryShelves?: ReadonlyArray<CategoryProductShelf>;
  heroHasImage: boolean;
}

export function CollectionsAndNewestSection({
  collections,
  newestProducts,
  heroHasImage
}: CollectionsAndNewestSectionProps) {
  const visibleCollections = collections.slice(0, 4);

  return (
    <div className="bg-[var(--s-paper)] transition-colors duration-300">
      <Container className="space-y-12 pb-7 pt-14 sm:space-y-14 lg:pb-8 lg:pt-16">
        <section aria-labelledby="home-newest-heading">
          <SectionHeading
            id="home-newest-heading"
            title="Sản phẩm nổi bật"
            actionHref="/tim-kiem?sort=newest"
            align="center"
          />

          {newestProducts.length > 0 ? (
            <>
              <ProductListTracker
                listId="home:newest"
                listName="Sản phẩm nổi bật"
                items={newestProducts.map((product, index) => ({
                  itemId: product.slug,
                  itemName: product.name,
                  price: toNumber(product.price.effectivePriceVnd),
                  quantity: 1,
                  index
                }))}
              />
              <div className="mt-6 grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-4">
                {newestProducts.map((product, index) => (
                  <ProductCard
                    key={product.slug}
                    product={product}
                    listId="home:newest"
                    listName="Sản phẩm nổi bật"
                    index={index}
                    priority={index === 0 && !heroHasImage}
                  />
                ))}
              </div>
            </>
          ) : (
            <div className="mt-6 rounded-none border border-[var(--s-line)] bg-white p-6 text-center text-sm text-[#63605A]">
              Chưa có sản phẩm nào được hiển thị.
            </div>
          )}
        </section>

        {visibleCollections.length > 0 ? (
          <section aria-labelledby="home-collections-heading">
            <SectionHeading
              id="home-collections-heading"
              title="Bộ sưu tập"
              actionHref="/tim-kiem"
              align="center"
            />
            <div className="mt-6 grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-4">
              {visibleCollections.map((col) => (
                <Link
                  key={col.slug}
                  href={`/bo-suu-tap/${col.slug}`}
                  className="store-hover-card group flex flex-col rounded-none border border-[var(--s-line)] bg-white transition-colors duration-200 hover:border-[var(--s-line-strong)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--tea-btn)]"
                >
                  <div className="store-card-shine relative aspect-square w-full overflow-hidden bg-[#F4F2EC]">
                    {col.imageUrl ? (
                      <StoreImage
                        src={col.imageUrl}
                        alt={col.imageAlt || col.name}
                        width={480}
                        height={480}
                        sizes="(max-width: 640px) 50vw, 25vw"
                        className="h-full w-full object-cover"
                      />
                    ) : (
                      <div
                        aria-hidden="true"
                        className="flex h-full w-full items-center justify-center bg-[#F4F2EC] text-lg font-bold text-[#3B1F11]/40"
                      >
                        {col.name.slice(0, 1).toUpperCase()}
                      </div>
                    )}
                    <ImperialFrameOverlay />
                  </div>
                  <div className="px-3 py-3.5 text-center">
                    <h3 className="line-clamp-2 text-[14px] font-semibold text-[#232220] transition-colors group-hover:text-[var(--primary)]">
                      {col.name}
                    </h3>
                  </div>
                </Link>
              ))}
            </div>
          </section>
        ) : null}
      </Container>
    </div>
  );
}
