import { cache } from "react";
import type { components } from "@teapremium/api-client";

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

export type ServerFetchResult<T> = {
  status: number;
  data: T | null;
  unreachable?: boolean;
};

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
  if (res.unreachable || res.status >= 500 || res.status >= 400 || !res.data) {
    throw new UpstreamUnavailableError(res.status, resource);
  }
  return res.data;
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
    signal: options?.signal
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

export async function getStoreProducts(
  params: URLSearchParams,
  options?: { noStore?: boolean; extraTags?: string[] }
): Promise<ServerFetchResult<StoreProductPage>> {
  const qs = params.toString();
  const path = qs ? `/api/v1/store/products?${qs}` : "/api/v1/store/products";
  if (options?.noStore) {
    return serverStoreFetch<StoreProductPage>(path, { cache: "no-store" });
  }
  const tags = ["catalog", ...(options?.extraTags ?? [])];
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
export async function hasVisibleStoreProducts(): Promise<boolean> {
  const { data } = await getStoreProducts(new URLSearchParams({ page: "1", pageSize: "1" }));
  return !data || Number(data.totalItems) > 0;
}

export async function getStoreProductDetail(slug: string): Promise<ServerFetchResult<StoreProductDetail>> {
  return serverStoreFetch<StoreProductDetail>(
    `/api/v1/store/products/${encodeURIComponent(slug)}`,
    {
      revalidate: DEFAULT_STORE_REVALIDATE_SECONDS,
      tags: [`product:${slug}`, "catalog"]
    }
  );
}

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
      revalidate: DEFAULT_STORE_REVALIDATE_SECONDS,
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

export async function getStoreCategory(slug: string): Promise<ServerFetchResult<StoreTaxonomyDetail>> {
  return serverStoreFetch<StoreTaxonomyDetail>(
    `/api/v1/store/categories/${encodeURIComponent(slug)}`,
    {
      revalidate: DEFAULT_STORE_REVALIDATE_SECONDS,
      tags: [`category:${slug}`, "catalog"]
    }
  );
}

export async function getStoreCollection(slug: string): Promise<ServerFetchResult<StoreTaxonomyDetail>> {
  return serverStoreFetch<StoreTaxonomyDetail>(
    `/api/v1/store/collections/${encodeURIComponent(slug)}`,
    {
      revalidate: DEFAULT_STORE_REVALIDATE_SECONDS,
      tags: [`collection:${slug}`, "catalog"]
    }
  );
}

export const getStoreMaterials = cache(async (): Promise<ServerFetchResult<StoreTaxonomySummary[]>> => {
  return serverStoreFetch<StoreTaxonomySummary[]>("/api/v1/store/materials", {
    revalidate: DEFAULT_STORE_REVALIDATE_SECONDS,
    tags: ["catalog"]
  });
});

export async function getStoreMaterial(slug: string): Promise<ServerFetchResult<StoreTaxonomyDetail>> {
  return serverStoreFetch<StoreTaxonomyDetail>(
    `/api/v1/store/materials/${encodeURIComponent(slug)}`,
    {
      revalidate: DEFAULT_STORE_REVALIDATE_SECONDS,
      tags: [`material:${slug}`, "catalog"]
    }
  );
}

export const getStoreArtisans = cache(async (): Promise<ServerFetchResult<StoreTaxonomySummary[]>> => {
  return serverStoreFetch<StoreTaxonomySummary[]>("/api/v1/store/artisans", {
    revalidate: DEFAULT_STORE_REVALIDATE_SECONDS,
    tags: ["catalog"]
  });
});

export async function getStoreArtisan(slug: string): Promise<ServerFetchResult<StoreTaxonomyDetail>> {
  return serverStoreFetch<StoreTaxonomyDetail>(
    `/api/v1/store/artisans/${encodeURIComponent(slug)}`,
    {
      revalidate: DEFAULT_STORE_REVALIDATE_SECONDS,
      tags: [`artisan:${slug}`, "catalog"]
    }
  );
}

export async function getStoreArticles(params?: {
  category?: string;
  relatedTo?: string;
  page?: number;
  pageSize?: number;
}): Promise<ServerFetchResult<StoreArticleList>> {
  const search = new URLSearchParams();
  if (params?.category) search.set("category", params.category);
  if (params?.relatedTo) search.set("relatedTo", params.relatedTo);
  if (params?.page && params.page > 1) search.set("page", String(params.page));
  if (params?.pageSize) search.set("pageSize", String(params.pageSize));
  const qs = search.toString();
  return serverStoreFetch<StoreArticleList>(
    qs ? `/api/v1/store/articles?${qs}` : "/api/v1/store/articles",
    {
      revalidate: DEFAULT_STORE_REVALIDATE_SECONDS,
      tags: params?.category ? ["articles", `article-category:${params.category}`] : ["articles"]
    }
  );
}

export async function getStoreArticle(slug: string): Promise<ServerFetchResult<StoreArticle>> {
  return serverStoreFetch<StoreArticle>(
    `/api/v1/store/articles/${encodeURIComponent(slug)}`,
    {
      revalidate: DEFAULT_STORE_REVALIDATE_SECONDS,
      tags: [`article:${slug}`, "articles"]
    }
  );
}

export async function getStoreAuthor(
  slug: string,
  page = 1,
  pageSize = 12
): Promise<ServerFetchResult<StoreAuthorDetail>> {
  const search = new URLSearchParams();
  if (page > 1) search.set("page", String(page));
  search.set("pageSize", String(pageSize));
  return serverStoreFetch<StoreAuthorDetail>(
    `/api/v1/store/authors/${encodeURIComponent(slug)}?${search.toString()}`,
    {
      revalidate: DEFAULT_STORE_REVALIDATE_SECONDS,
      tags: [`author:${slug}`, "authors", "articles"]
    }
  );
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
  const tags = ["landing-pages", "catalog"];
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

export async function getStoreLandingPage(slug: string): Promise<ServerFetchResult<StoreLandingPage>> {
  return serverStoreFetch<StoreLandingPage>(
    `/api/v1/store/landing-pages/${encodeURIComponent(slug)}`,
    {
      revalidate: DEFAULT_STORE_REVALIDATE_SECONDS,
      tags: [`landing:${slug}`, "landing-pages", "catalog"]
    }
  );
}

export async function getStorePage(slug: string): Promise<ServerFetchResult<StoreContentPage>> {
  return serverStoreFetch<StoreContentPage>(
    `/api/v1/store/pages/${encodeURIComponent(slug)}`,
    {
      revalidate: DEFAULT_STORE_REVALIDATE_SECONDS,
      tags: [`page:${slug}`, "pages"]
    }
  );
}

export async function getStoreSitemapData(
  type: StoreSitemapType
): Promise<ServerFetchResult<StoreSitemapEntry[]>> {
  return serverStoreFetch<StoreSitemapEntry[]>(
    `/api/v1/store/sitemap-data?type=${encodeURIComponent(type)}`,
    {
      revalidate: DEFAULT_STORE_REVALIDATE_SECONDS,
      tags: ["sitemap", "catalog"]
    }
  );
}

export async function getStoreGoogleMerchantFeed(): Promise<ServerFetchResult<StoreMerchantFeed>> {
  return serverStoreFetch<StoreMerchantFeed>("/api/v1/store/feeds/google-merchant", {
    revalidate: MERCHANT_FEED_REVALIDATE_SECONDS,
    tags: ["feed", "catalog", "settings"]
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
