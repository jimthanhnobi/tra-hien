import { cache } from "react";
import type { components } from "@teapremium/api-client";
import { isUpstreamOutageStatus, markPageOutage } from "@/lib/upstream-outage";

export type PublicSettings = components["schemas"]["PublicSettings"];
export type PublicSeoSettings = components["schemas"]["PublicSeoSettings"];
export type PublicDaysRange = components["schemas"]["PublicDaysRange"];
export type StoreNavigation = components["schemas"]["StoreNavigation"];
export type StoreCategoryNode = components["schemas"]["StoreCategoryNode"];
export type StoreReference = components["schemas"]["StoreReference"];
export type StoreProductPage = components["schemas"]["StoreProductPage"];
export type StoreProductCard = components["schemas"]["StoreProductCard"];
export type StoreProductDetail = components["schemas"]["StoreProductDetail"];
export type StoreVariant = components["schemas"]["StoreVariant"];
export type StoreFacet = components["schemas"]["StoreFacet"];
export type StoreTaxonomySummary = components["schemas"]["StoreTaxonomySummary"];
export type StoreTaxonomyDetail = components["schemas"]["StoreTaxonomyDetail"];
export type StoreRelatedArticle = components["schemas"]["StoreRelatedArticle"];
export type StoreProductTaxonomySummary = components["schemas"]["StoreProductTaxonomySummary"];
export type StoreArticleSummary = components["schemas"]["StoreArticleSummary"];
export type StoreArticleCategory = components["schemas"]["StoreArticleCategory"];
export type StoreArticleList = components["schemas"]["StoreArticleList"];
export type StoreArticle = components["schemas"]["StoreArticle"];
export type StoreEmbeddedProductCard = components["schemas"]["StoreEmbeddedProductCard"];
export type ContentListOfStoreArticleSummary = components["schemas"]["ContentListOfStoreArticleSummary"];
export type StoreAuthorDetail = components["schemas"]["StoreAuthorDetail"];
export type StoreLandingPageSummary = components["schemas"]["StoreLandingPageSummary"];
export type StoreLandingPage = components["schemas"]["StoreLandingPage"];
export type ContentListOfStoreLandingPageSummary = components["schemas"]["ContentListOfStoreLandingPageSummary"];
export type StoreContentPage = components["schemas"]["StoreContentPage"];
export type StoreSitemapEntry = components["schemas"]["StoreSitemapEntry"];
export type StoreSitemapImage = components["schemas"]["StoreSitemapImage"];
export type StoreMerchantFeed = components["schemas"]["StoreMerchantFeed"];
export type StoreMerchantFeedItem = components["schemas"]["StoreMerchantFeedItem"];
export type RedirectLocation = components["schemas"]["RedirectLocation"];
export type StoreProductReviewsView = components["schemas"]["StoreProductReviewsView"];
export type StoreProductReviewItem = components["schemas"]["StoreProductReviewItem"];
export type StoreReviewAggregate = components["schemas"]["StoreReviewAggregate"];
export type StoreReviewMediaView = components["schemas"]["StoreReviewMediaView"];
export type StoreReviewRequestView = components["schemas"]["StoreReviewRequestView"];

export const SITEMAP_TYPES = [
  "products",
  "categories",
  "collections",
  "landing",
  "materials",
  "artisans",
  "articles",
  "authors",
  "pages"
] as const;

export type StoreSitemapType = (typeof SITEMAP_TYPES)[number];

export const DEFAULT_STORE_REVALIDATE_SECONDS = 300;
export const MERCHANT_FEED_REVALIDATE_SECONDS = 3600;
/**
 * Sent by the API with `product:{slug}` when a sale or a stock change alters availability. Only reads that list or
 * count products by stock carry it, so one sale leaves the menu, taxonomy pages and articles cached.
 */
export const STOCK_TAG = "stock";

export type ServerFetchResult<T> = {
  status: number;
  data: T | null;
  unreachable?: boolean;
};

/** A read the API never answers must fail before the outage check in the proxy gives up. */
export const STORE_READ_TIMEOUT_MS = 5_000;
/** The sitemap and merchant feed reads cover the whole catalogue and are not behind that check. */
export const STORE_EXPORT_TIMEOUT_MS = 30_000;

export type ServerFetchOptions = {
  signal?: AbortSignal;
  revalidate?: number | false;
  tags?: string[];
  cache?: RequestCache;
};

export class UpstreamUnavailableError extends Error {
  constructor(
    readonly status: number,
    readonly resource: string
  ) {
    super(`Không thể tải dữ liệu ${resource} từ máy chủ (HTTP ${status}).`);
    this.name = "UpstreamUnavailableError";
  }
}

/**
 * Distinguishes true HTTP 404 from upstream 5xx / unreachable failures so
 * transient backend outages render error.tsx instead of false HTTP 404.
 */
export function assertFoundOrThrow<T>(
  res: ServerFetchResult<T>,
  resource: string,
  onNotFound: () => never
): T {
  if (res.status === 404) {
    onNotFound();
  }
  assertUpstreamAvailable(res, resource);
  if (res.status >= 400 || !res.data) {
    throw new UpstreamUnavailableError(res.status, resource);
  }
  return res.data;
}

export function isUpstreamOutage(res: ServerFetchResult<unknown>): boolean {
  return Boolean(res.unreachable) || isUpstreamOutageStatus(res.status);
}

/** Lists must fail in an outage instead of looking empty; a rejected filter (HTTP 400) stays an empty list. */
export function assertUpstreamAvailable(res: ServerFetchResult<unknown>, resource: string): void {
  if (isUpstreamOutage(res)) {
    markPageOutage();
    throw new UpstreamUnavailableError(res.status, resource);
  }
}

export function resolveApiInternalBaseUrl(): string | null {
  const raw = process.env.API_INTERNAL_URL?.trim();
  if (!raw) return null;
  try {
    const parsed = new URL(raw);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return null;
    return parsed.origin + parsed.pathname.replace(/\/+$/, "");
  } catch {
    return null;
  }
}

export async function serverStoreFetch<T>(
  path: string,
  options?: ServerFetchOptions
): Promise<ServerFetchResult<T>> {
  const baseUrl = resolveApiInternalBaseUrl();
  if (!baseUrl) {
    return { status: 503, data: null, unreachable: true };
  }
  const normalizedPath = path.startsWith("/") ? path : `/${path}`;
  const url = `${baseUrl}${normalizedPath}`;
  const useNoStore = options?.cache === "no-store" || options?.revalidate === false;
  const fetchInit: RequestInit & { next?: { revalidate?: number; tags?: string[] } } = {
    method: "GET",
    headers: { Accept: "application/json" },
    signal: options?.signal ?? AbortSignal.timeout(STORE_READ_TIMEOUT_MS)
  };

  if (useNoStore) {
    fetchInit.cache = "no-store";
  } else if (options?.tags?.length || typeof options?.revalidate === "number") {
    fetchInit.next = {
      revalidate:
        typeof options?.revalidate === "number"
          ? options.revalidate
          : DEFAULT_STORE_REVALIDATE_SECONDS,
      ...(options?.tags?.length ? { tags: options.tags } : {})
    };
  } else {
    fetchInit.cache = "no-store";
  }

  try {
    const response = await fetch(url, fetchInit);
    if (!response.ok) {
      return { status: response.status, data: null };
    }
    const data = (await response.json()) as T;
    return { status: response.status, data };
  } catch {
    return { status: 503, data: null, unreachable: true };
  }
}

export const getPublicSettings = cache(async (): Promise<PublicSettings | null> => {
  const res = await serverStoreFetch<PublicSettings>("/api/v1/store/settings", {
    revalidate: DEFAULT_STORE_REVALIDATE_SECONDS,
    tags: ["settings"]
  });
  return res.data;
});

export const getStoreNavigation = cache(async (): Promise<StoreNavigation | null> => {
  const res = await serverStoreFetch<StoreNavigation>("/api/v1/store/navigation", {
    revalidate: DEFAULT_STORE_REVALIDATE_SECONDS,
    tags: ["catalog", "navigation"]
  });
  return res.data;
});

/** Real lists end long before this; an address with a higher page number is read without keeping a file. */
const MAX_CACHED_PAGE = 20;
const CACHED_PRODUCT_PARAMS = new Set([
  "category", "collection", "material", "artisan", "landing", "type", "inStock", "sort", "page", "pageSize"
]);

/**
 * Next.js writes one file per address to the disk the database shares and never removes it before the next release.
 * Only lists with a limited number of addresses are kept: at most one group, no price, attribute or search text.
 */
function isCacheableProductList(params: URLSearchParams): boolean {
  const names = [...params.keys()];
  const groups = ["category", "collection", "material", "artisan", "landing", "type"].filter((name) => params.has(name));
  return (
    names.every((name) => CACHED_PRODUCT_PARAMS.has(name)) &&
    groups.length <= 1 &&
    Number(params.get("page") ?? 1) <= MAX_CACHED_PAGE
  );
}

export async function getStoreProducts(
  params: URLSearchParams,
  options?: { noStore?: boolean; extraTags?: string[] }
): Promise<ServerFetchResult<StoreProductPage>> {
  const qs = params.toString();
  const path = qs ? `/api/v1/store/products?${qs}` : "/api/v1/store/products";
  if (options?.noStore || !isCacheableProductList(params)) {
    return serverStoreFetch<StoreProductPage>(path, { cache: "no-store" });
  }
  const tags = ["catalog", STOCK_TAG, ...(options?.extraTags ?? [])];
  const category = params.get("category");
  const collection = params.get("collection");
  const material = params.get("material");
  const artisan = params.get("artisan");
  const landing = params.get("landing");
  if (category) tags.push(`category:${category}`);
  if (collection) tags.push(`collection:${collection}`);
  if (material) tags.push(`material:${material}`);
  if (artisan) tags.push(`artisan:${artisan}`);
  if (landing) tags.push(`landing:${landing}`);
  return serverStoreFetch<StoreProductPage>(path, {
    revalidate: DEFAULT_STORE_REVALIDATE_SECONDS,
    tags: Array.from(new Set(tags))
  });
}

/**
 * `/cua-hang` follows the category rule of 09-seo.md §2: noindex and out of the sitemap while the shop is empty.
 * An upstream failure counts as "has products" so a short outage never drops the page from Google.
 */
export const hasVisibleStoreProducts = cache(async (): Promise<boolean> => {
  const { data } = await getStoreProducts(new URLSearchParams({ page: "1", pageSize: "1" }));
  return !data || Number(data.totalItems) > 0;
});

/*
 * generateMetadata and the page both call the detail reads below. Next.js does not reliably share a fetch that has a
 * signal. cache() always gives both the same answer; without it, a page that reads later than a failed metadata
 * read ends as a 200 with noindex.
 * cache() compares arguments by identity: pass plain values only.
 */
export const getStoreProductDetail = cache(async (slug: string): Promise<ServerFetchResult<StoreProductDetail>> => {
  return serverStoreFetch<StoreProductDetail>(
    `/api/v1/store/products/${encodeURIComponent(slug)}`,
    {
      revalidate: DEFAULT_STORE_REVALIDATE_SECONDS,
      tags: [`product:${slug}`, "catalog"]
    }
  );
});

export async function getStoreProductReviews(
  slug: string,
  page = 1,
  pageSize = 10
): Promise<ServerFetchResult<StoreProductReviewsView>> {
  const qs = new URLSearchParams({
    page: String(page),
    pageSize: String(pageSize)
  });
  return serverStoreFetch<StoreProductReviewsView>(
    `/api/v1/store/products/${encodeURIComponent(slug)}/reviews?${qs.toString()}`,
    {
      revalidate: page <= MAX_CACHED_PAGE && DEFAULT_STORE_REVALIDATE_SECONDS,
      tags: [`product:${slug}`, "catalog"]
    }
  );
}

export async function getStoreReviewRequest(
  token: string
): Promise<ServerFetchResult<StoreReviewRequestView>> {
  return serverStoreFetch<StoreReviewRequestView>(
    `/api/v1/store/reviews/request/${encodeURIComponent(token)}`,
    {
      cache: "no-store"
    }
  );
}

export const getStoreCategory = cache(async (slug: string): Promise<ServerFetchResult<StoreTaxonomyDetail>> => {
  return serverStoreFetch<StoreTaxonomyDetail>(
    `/api/v1/store/categories/${encodeURIComponent(slug)}`,
    {
      revalidate: DEFAULT_STORE_REVALIDATE_SECONDS,
      tags: [`category:${slug}`, "catalog"]
    }
  );
});

export const getStoreCollection = cache(async (slug: string): Promise<ServerFetchResult<StoreTaxonomyDetail>> => {
  return serverStoreFetch<StoreTaxonomyDetail>(
    `/api/v1/store/collections/${encodeURIComponent(slug)}`,
    {
      revalidate: DEFAULT_STORE_REVALIDATE_SECONDS,
      tags: [`collection:${slug}`, "catalog"]
    }
  );
});

export const getStoreMaterials = cache(async (): Promise<ServerFetchResult<StoreTaxonomySummary[]>> => {
  return serverStoreFetch<StoreTaxonomySummary[]>("/api/v1/store/materials", {
    revalidate: DEFAULT_STORE_REVALIDATE_SECONDS,
    tags: ["catalog"]
  });
});

export const getStoreMaterial = cache(async (slug: string): Promise<ServerFetchResult<StoreTaxonomyDetail>> => {
  return serverStoreFetch<StoreTaxonomyDetail>(
    `/api/v1/store/materials/${encodeURIComponent(slug)}`,
    {
      revalidate: DEFAULT_STORE_REVALIDATE_SECONDS,
      tags: [`material:${slug}`, "catalog"]
    }
  );
});

export const getStoreArtisans = cache(async (): Promise<ServerFetchResult<StoreTaxonomySummary[]>> => {
  return serverStoreFetch<StoreTaxonomySummary[]>("/api/v1/store/artisans", {
    revalidate: DEFAULT_STORE_REVALIDATE_SECONDS,
    tags: ["catalog"]
  });
});

export const getStoreArtisan = cache(async (slug: string): Promise<ServerFetchResult<StoreTaxonomyDetail>> => {
  return serverStoreFetch<StoreTaxonomyDetail>(
    `/api/v1/store/artisans/${encodeURIComponent(slug)}`,
    {
      revalidate: DEFAULT_STORE_REVALIDATE_SECONDS,
      tags: [`artisan:${slug}`, "catalog"]
    }
  );
});

const readStoreArticles = cache(
  async (
    category: string | undefined,
    relatedTo: string | undefined,
    page: number,
    pageSize: number | undefined
  ): Promise<ServerFetchResult<StoreArticleList>> => {
    const search = new URLSearchParams();
    if (category) search.set("category", category);
    if (relatedTo) search.set("relatedTo", relatedTo);
    if (page > 1) search.set("page", String(page));
    if (pageSize) search.set("pageSize", String(pageSize));
    const qs = search.toString();
    return serverStoreFetch<StoreArticleList>(
      qs ? `/api/v1/store/articles?${qs}` : "/api/v1/store/articles",
      {
        revalidate: page <= MAX_CACHED_PAGE && DEFAULT_STORE_REVALIDATE_SECONDS,
        tags: category ? ["articles", `article-category:${category}`] : ["articles"]
      }
    );
  }
);

export function getStoreArticles(params?: {
  category?: string;
  relatedTo?: string;
  page?: number;
  pageSize?: number;
}): Promise<ServerFetchResult<StoreArticleList>> {
  return readStoreArticles(params?.category, params?.relatedTo, params?.page ?? 1, params?.pageSize);
}

export const getStoreArticle = cache(async (slug: string): Promise<ServerFetchResult<StoreArticle>> => {
  return serverStoreFetch<StoreArticle>(
    `/api/v1/store/articles/${encodeURIComponent(slug)}`,
    {
      revalidate: DEFAULT_STORE_REVALIDATE_SECONDS,
      // Prices of embedded product cards change with "catalog"; their stock comes from withCurrentStock.
      tags: [`article:${slug}`, "articles", "catalog"]
    }
  );
});

/** BR-CAT-11: a card shows the lowest effective price among variants in stock, or among all when none is. */
export function representativeVariant(variants: StoreVariant[]): StoreVariant {
  const inStock = variants.filter((variant) => variant.availability === "in_stock");
  return (inStock.length > 0 ? inStock : variants).reduce((best, variant) =>
    Number(variant.price.effectivePriceVnd) < Number(best.price.effectivePriceVnd) ? variant : best
  );
}

/**
 * Stock of a product card inside an article, read through the product's own cache entry: a sale refreshes that
 * product only, not every article. Returns the card unchanged when the product cannot be read.
 */
export async function withCurrentStock(card: StoreEmbeddedProductCard): Promise<StoreEmbeddedProductCard> {
  const variants = (await getStoreProductDetail(card.slug)).data?.variants;
  if (!variants?.length) return card;
  const shown = representativeVariant(variants);
  return { ...card, price: shown.price, availability: shown.availability, lowStock: shown.lowStock };
}

const readStoreAuthor = cache(
  async (slug: string, page: number, pageSize: number): Promise<ServerFetchResult<StoreAuthorDetail>> => {
    const search = new URLSearchParams();
    if (page > 1) search.set("page", String(page));
    search.set("pageSize", String(pageSize));
    return serverStoreFetch<StoreAuthorDetail>(
      `/api/v1/store/authors/${encodeURIComponent(slug)}?${search.toString()}`,
      {
        revalidate: page <= MAX_CACHED_PAGE && DEFAULT_STORE_REVALIDATE_SECONDS,
        tags: [`author:${slug}`, "authors", "articles"]
      }
    );
  }
);

export function getStoreAuthor(
  slug: string,
  page = 1,
  pageSize = 12
): Promise<ServerFetchResult<StoreAuthorDetail>> {
  return readStoreAuthor(slug, page, pageSize);
}

export async function getStoreLandingPages(params?: {
  category?: string;
  material?: string;
  page?: number;
  pageSize?: number;
}): Promise<ServerFetchResult<ContentListOfStoreLandingPageSummary>> {
  const search = new URLSearchParams();
  if (params?.category) search.set("category", params.category);
  if (params?.material) search.set("material", params.material);
  if (params?.page && params.page > 1) search.set("page", String(params.page));
  if (params?.pageSize) search.set("pageSize", String(params.pageSize));
  const qs = search.toString();
  const tags = ["landing-pages", "catalog", STOCK_TAG];
  if (params?.category) tags.push(`category:${params.category}`);
  if (params?.material) tags.push(`material:${params.material}`);
  return serverStoreFetch<ContentListOfStoreLandingPageSummary>(
    qs ? `/api/v1/store/landing-pages?${qs}` : "/api/v1/store/landing-pages",
    {
      revalidate: DEFAULT_STORE_REVALIDATE_SECONDS,
      tags
    }
  );
}

export const getStoreLandingPage = cache(async (slug: string): Promise<ServerFetchResult<StoreLandingPage>> => {
  return serverStoreFetch<StoreLandingPage>(
    `/api/v1/store/landing-pages/${encodeURIComponent(slug)}`,
    {
      revalidate: DEFAULT_STORE_REVALIDATE_SECONDS,
      tags: [`landing:${slug}`, "landing-pages", "catalog", STOCK_TAG]
    }
  );
});

export const getStorePage = cache(async (slug: string): Promise<ServerFetchResult<StoreContentPage>> => {
  return serverStoreFetch<StoreContentPage>(
    `/api/v1/store/pages/${encodeURIComponent(slug)}`,
    {
      revalidate: DEFAULT_STORE_REVALIDATE_SECONDS,
      tags: [`page:${slug}`, "pages"]
    }
  );
});

export async function getStoreSitemapData(
  type: StoreSitemapType
): Promise<ServerFetchResult<StoreSitemapEntry[]>> {
  return serverStoreFetch<StoreSitemapEntry[]>(
    `/api/v1/store/sitemap-data?type=${encodeURIComponent(type)}`,
    {
      revalidate: DEFAULT_STORE_REVALIDATE_SECONDS,
      // A topic page can leave the sitemap when its in-stock products run out.
      tags: type === "landing" ? ["sitemap", "catalog", STOCK_TAG] : ["sitemap", "catalog"],
      signal: AbortSignal.timeout(STORE_EXPORT_TIMEOUT_MS)
    }
  );
}

export async function getStoreGoogleMerchantFeed(): Promise<ServerFetchResult<StoreMerchantFeed>> {
  return serverStoreFetch<StoreMerchantFeed>("/api/v1/store/feeds/google-merchant", {
    revalidate: MERCHANT_FEED_REVALIDATE_SECONDS,
    tags: ["feed", "catalog", "settings"],
    signal: AbortSignal.timeout(STORE_EXPORT_TIMEOUT_MS)
  });
}

export async function lookupStoreRedirect(
  path: string,
  signal?: AbortSignal
): Promise<ServerFetchResult<RedirectLocation>> {
  return serverStoreFetch<RedirectLocation>(
    `/api/v1/store/redirects?path=${encodeURIComponent(path)}`,
    { cache: "no-store", signal }
  );
}
