import type { components } from "@teapremium/api-client";

export type PublicSettings = components["schemas"]["PublicSettings"];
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
export type StoreArticleSummary = components["schemas"]["StoreArticleSummary"];
export type StoreArticle = components["schemas"]["StoreArticle"];
export type ContentListOfStoreArticleSummary = components["schemas"]["ContentListOfStoreArticleSummary"];
export type StoreAuthorDetail = components["schemas"]["StoreAuthorDetail"];
export type StoreLandingPageSummary = components["schemas"]["StoreLandingPageSummary"];
export type StoreLandingPage = components["schemas"]["StoreLandingPage"];
export type ContentListOfStoreLandingPageSummary = components["schemas"]["ContentListOfStoreLandingPageSummary"];
export type StoreContentPage = components["schemas"]["StoreContentPage"];

export type ServerFetchResult<T> = {
  status: number;
  data: T | null;
  unreachable?: boolean;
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
  options?: { signal?: AbortSignal }
): Promise<ServerFetchResult<T>> {
  const baseUrl = resolveApiInternalBaseUrl();
  if (!baseUrl) {
    return { status: 503, data: null, unreachable: true };
  }
  const normalizedPath = path.startsWith("/") ? path : `/${path}`;
  const url = `${baseUrl}${normalizedPath}`;
  try {
    const response = await fetch(url, {
      method: "GET",
      headers: { Accept: "application/json" },
      cache: "no-store",
      signal: options?.signal
    });
    if (!response.ok) {
      return { status: response.status, data: null };
    }
    const data = (await response.json()) as T;
    return { status: response.status, data };
  } catch {
    return { status: 503, data: null, unreachable: true };
  }
}

export async function getPublicSettings(): Promise<PublicSettings | null> {
  const res = await serverStoreFetch<PublicSettings>("/api/v1/store/settings");
  return res.data;
}

export async function getStoreNavigation(): Promise<StoreNavigation | null> {
  const res = await serverStoreFetch<StoreNavigation>("/api/v1/store/navigation");
  return res.data;
}

export async function getStoreProducts(params: URLSearchParams): Promise<ServerFetchResult<StoreProductPage>> {
  const qs = params.toString();
  return serverStoreFetch<StoreProductPage>(
    qs ? `/api/v1/store/products?${qs}` : "/api/v1/store/products"
  );
}

export async function getStoreProductDetail(slug: string): Promise<ServerFetchResult<StoreProductDetail>> {
  return serverStoreFetch<StoreProductDetail>(
    `/api/v1/store/products/${encodeURIComponent(slug)}`
  );
}

export async function getStoreCategory(slug: string): Promise<ServerFetchResult<StoreTaxonomyDetail>> {
  return serverStoreFetch<StoreTaxonomyDetail>(
    `/api/v1/store/categories/${encodeURIComponent(slug)}`
  );
}

export async function getStoreCollection(slug: string): Promise<ServerFetchResult<StoreTaxonomyDetail>> {
  return serverStoreFetch<StoreTaxonomyDetail>(
    `/api/v1/store/collections/${encodeURIComponent(slug)}`
  );
}

export async function getStoreMaterials(): Promise<ServerFetchResult<StoreTaxonomySummary[]>> {
  return serverStoreFetch<StoreTaxonomySummary[]>("/api/v1/store/materials");
}

export async function getStoreMaterial(slug: string): Promise<ServerFetchResult<StoreTaxonomyDetail>> {
  return serverStoreFetch<StoreTaxonomyDetail>(
    `/api/v1/store/materials/${encodeURIComponent(slug)}`
  );
}

export async function getStoreArtisans(): Promise<ServerFetchResult<StoreTaxonomySummary[]>> {
  return serverStoreFetch<StoreTaxonomySummary[]>("/api/v1/store/artisans");
}

export async function getStoreArtisan(slug: string): Promise<ServerFetchResult<StoreTaxonomyDetail>> {
  return serverStoreFetch<StoreTaxonomyDetail>(
    `/api/v1/store/artisans/${encodeURIComponent(slug)}`
  );
}

export async function getStoreArticles(params?: {
  category?: string;
  relatedTo?: string;
  page?: number;
  pageSize?: number;
}): Promise<ServerFetchResult<ContentListOfStoreArticleSummary>> {
  const search = new URLSearchParams();
  if (params?.category) search.set("category", params.category);
  if (params?.relatedTo) search.set("relatedTo", params.relatedTo);
  if (params?.page && params.page > 1) search.set("page", String(params.page));
  if (params?.pageSize) search.set("pageSize", String(params.pageSize));
  const qs = search.toString();
  return serverStoreFetch<ContentListOfStoreArticleSummary>(
    qs ? `/api/v1/store/articles?${qs}` : "/api/v1/store/articles"
  );
}

export async function getStoreArticle(slug: string): Promise<ServerFetchResult<StoreArticle>> {
  return serverStoreFetch<StoreArticle>(
    `/api/v1/store/articles/${encodeURIComponent(slug)}`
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
    `/api/v1/store/authors/${encodeURIComponent(slug)}?${search.toString()}`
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
  return serverStoreFetch<ContentListOfStoreLandingPageSummary>(
    qs ? `/api/v1/store/landing-pages?${qs}` : "/api/v1/store/landing-pages"
  );
}

export async function getStoreLandingPage(slug: string): Promise<ServerFetchResult<StoreLandingPage>> {
  return serverStoreFetch<StoreLandingPage>(
    `/api/v1/store/landing-pages/${encodeURIComponent(slug)}`
  );
}

export async function getStorePage(slug: string): Promise<ServerFetchResult<StoreContentPage>> {
  return serverStoreFetch<StoreContentPage>(
    `/api/v1/store/pages/${encodeURIComponent(slug)}`
  );
}
