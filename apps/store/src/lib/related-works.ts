import {
  getStoreProductDetail,
  getStoreProducts,
  isUpstreamOutage,
  representativeVariant,
  type StoreProductCard,
  type StoreProductDetail
} from "@/lib/server-api";

export const RELATED_WORKS_LIMIT = 8;

function toProductCard(product: StoreProductDetail): StoreProductCard | null {
  if (product.variants.length === 0) return null;
  const shown = representativeVariant(product.variants);
  const cover = product.images.find((item) => item.isCover) ?? product.images[0];
  return {
    slug: product.slug,
    name: product.name,
    subtitle: product.subtitle,
    shortDescription: product.shortDescription,
    cover: cover?.image ?? null,
    price: shown.price,
    availability: shown.availability,
    lowStock: shown.lowStock,
    representativeVariantId: shown.id
  };
}

/** Works the shop picked by hand, read through each product's own cache entry so price and stock stay current. */
async function pickedWorks(product: StoreProductDetail): Promise<StoreProductCard[]> {
  const slugs = Array.from(new Set(product.relatedProducts.map((item) => item.slug)))
    .filter((slug) => slug !== product.slug)
    .slice(0, RELATED_WORKS_LIMIT);
  const details = await Promise.all(slugs.map((slug) => getStoreProductDetail(slug)));
  return details.flatMap((res) => (res.data ? (toProductCard(res.data) ?? []) : []));
}

/** Adds in-stock works up to the limit, in strict order: same artisan, same material, same product type. */
async function fillWorks(product: StoreProductDetail, picked: StoreProductCard[]): Promise<StoreProductCard[]> {
  const works = [...picked];
  const seen = new Set<string>([product.slug, ...picked.map((item) => item.slug)]);
  const tiers: Array<[string, string | undefined]> = [
    ["artisan", product.artisan?.slug],
    ["material", product.material?.slug],
    ["type", product.type?.slug]
  ];
  for (const [key, value] of tiers) {
    if (works.length >= RELATED_WORKS_LIMIT) break;
    if (!value) continue;
    // One more than the limit is always enough: this product and the works already chosen are the only ones skipped.
    const params = new URLSearchParams({
      inStock: "true",
      page: "1",
      pageSize: String(RELATED_WORKS_LIMIT + 1),
      [key]: value
    });
    const res = await getStoreProducts(params);
    if (isUpstreamOutage(res)) break;
    for (const item of res.data?.items ?? []) {
      if (works.length >= RELATED_WORKS_LIMIT) break;
      if (seen.has(item.slug)) continue;
      seen.add(item.slug);
      works.push(item);
    }
  }
  return works;
}

/**
 * BR-SEO-51: hand-picked works first, then filled up to 8. BR-SEO-21: a sold unique piece shows its in-stock works
 * right below the gallery (`similarWorks`), so its lower block keeps only picked works not already shown there.
 */
export async function loadRelatedWorks(
  product: StoreProductDetail,
  allSold: boolean
): Promise<{ similarWorks: StoreProductCard[]; relatedWorks: StoreProductCard[] }> {
  if (!allSold) {
    return { similarWorks: [], relatedWorks: await fillWorks(product, await pickedWorks(product)) };
  }
  const [similarWorks, picked] = await Promise.all([fillWorks(product, []), pickedWorks(product)]);
  const shown = new Set(similarWorks.map((item) => item.slug));
  return { similarWorks, relatedWorks: picked.filter((item) => !shown.has(item.slug)) };
}
