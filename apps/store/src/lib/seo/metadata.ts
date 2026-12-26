import type { Metadata } from "next";
import {
  isUpstreamOutage,
  type PublicSettings,
  type ServerFetchResult,
  type StoreProductDetail
} from "@/lib/server-api";
import { isSiteIndexable, resolveBrandName, resolveSiteUrl } from "@/lib/seo/config";
import { formatVnd, toNumber } from "@/lib/format";

export type OgImageParams = {
  title: string;
  subtitle?: string | null;
  badge?: string | null;
  price?: string | null;
};

export function trimWordsToLimit(raw: string, limit: number): string {
  const normalized = raw.replace(/\s+/g, " ").trim();
  if (!normalized) return "";
  const words = normalized.split(" ");
  let result = "";
  for (const word of words) {
    const candidate = result ? `${result} ${word}` : word;
    if (Array.from(candidate).length > limit) {
      return result || word;
    }
    result = candidate;
  }
  return result;
}

export function stripHtmlToText(html: string | null | undefined): string {
  if (!html) return "";
  return html
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/\s+/g, " ")
    .trim();
}

export function appendBrandIfFits(baseTitle: string, brand: string, maxChars = 60): string {
  const cleanBase = baseTitle.replace(/\s+/g, " ").trim();
  const cleanBrand = brand.replace(/\s+/g, " ").trim();
  if (!cleanBrand || cleanBase.toLowerCase().includes(cleanBrand.toLowerCase())) {
    return trimWordsToLimit(cleanBase, maxChars);
  }
  const withBrand = `${cleanBase} | ${cleanBrand}`;
  if (Array.from(withBrand).length <= maxChars) {
    return withBrand;
  }
  return trimWordsToLimit(cleanBase, maxChars);
}

/**
 * BR-SEO-31: Product title fallback `{name} – {material} {capacity}ml | {brand}` (skip missing parts).
 */
export function buildProductTitle(product: StoreProductDetail, brand: string): string {
  const explicit = product.seo.title?.trim();
  if (explicit) return explicit;

  const capacityAttr =
    product.variants[0]?.attributes.find((a) => a.code === "capacity_ml" || a.code === "capacity") ??
    product.attributes.find((a) => a.code === "capacity_ml" || a.code === "capacity");
  const rawCapacity = capacityAttr?.number;
  const parsedCapacity =
    rawCapacity !== null && rawCapacity !== undefined && String(rawCapacity).trim() !== ""
      ? toNumber(rawCapacity)
      : Number.NaN;
  const capacityUnit = capacityAttr?.unit?.trim() || "ml";
  const capacityVal =
    Number.isFinite(parsedCapacity) && parsedCapacity > 0
      ? `${parsedCapacity}${capacityUnit}`
      : null;

  const detailParts = [product.material?.name?.trim(), capacityVal].filter(Boolean);
  const base = detailParts.length > 0 ? `${product.name} – ${detailParts.join(" ")}` : product.name;
  return appendBrandIfFits(base, brand, 60);
}

export function buildOgImageUrl(siteUrl: string, params: OgImageParams): string {
  const search = new URLSearchParams();
  search.set("title", trimWordsToLimit(params.title, 90));
  if (params.subtitle?.trim()) {
    search.set("subtitle", trimWordsToLimit(params.subtitle, 120));
  }
  if (params.badge?.trim()) {
    search.set("badge", trimWordsToLimit(params.badge, 40));
  }
  if (params.price?.trim()) {
    search.set("price", trimWordsToLimit(params.price, 32));
  }
  return `${siteUrl}/og?${search.toString()}`;
}

export function resolveAbsoluteCanonicalUrl(
  siteUrl: string,
  canonicalPath: string,
  explicitCanonical?: string | null
): string {
  const cleanExplicit = explicitCanonical?.trim();
  if (cleanExplicit) {
    if (cleanExplicit.startsWith("/") && !cleanExplicit.startsWith("//")) {
      return `${siteUrl}${cleanExplicit}`;
    }
    try {
      const parsed = new URL(cleanExplicit);
      const site = new URL(siteUrl);
      if (parsed.origin === site.origin) {
        return parsed.toString();
      }
    } catch {
      // Ignore invalid explicit canonical and fall back to self canonical.
    }
  }
  return `${siteUrl}${canonicalPath.startsWith("/") ? canonicalPath : `/${canonicalPath}`}`;
}

export type BuildStoreMetadataInput = {
  title: string;
  description?: string | null;
  canonicalPath: string;
  explicitCanonical?: string | null;
  page?: number;
  hasActiveFilters?: boolean;
  entityIndexable?: boolean;
  keepSelfCanonicalWhenNoindex?: boolean;
  ogType?: "website" | "article" | "product";
  ogImageUrl?: string | null;
  ogImageWidth?: number | string | null;
  ogImageHeight?: number | string | null;
  ogCard?: boolean;
  ogSubtitle?: string | null;
  ogBadge?: string | null;
  ogPriceVnd?: number | string | null;
  publishedTime?: string | null;
  modifiedTime?: string | null;
  settings?: PublicSettings | null;
};

function toPositiveDimension(value: number | string | null | undefined): number | undefined {
  if (value === null || value === undefined || value === "") return undefined;
  const num = toNumber(value);
  return Number.isFinite(num) && num > 0 ? Math.trunc(num) : undefined;
}

/**
 * Unified SEO metadata builder enforcing 09-seo.md §2, BR-SEO-02/10/11/30/31/32/33,
 * AC-P3-09, AC-P3-10, and AC-P3-14.
 */
export function buildStoreMetadata(input: BuildStoreMetadataInput): Metadata {
  const siteUrl = resolveSiteUrl();
  const brand = resolveBrandName(input.settings);
  const siteIndexable = isSiteIndexable(input.settings);
  const page = input.page && input.page > 1 ? input.page : 1;
  const hasActiveFilters = Boolean(input.hasActiveFilters);
  const entityIndexable = input.entityIndexable !== false;

  const baseTitle = input.title.trim() || brand;
  const finalTitle = page > 1 ? `${baseTitle} – Trang ${page}` : baseTitle;
  const finalDescription = input.description
    ? trimWordsToLimit(input.description, 160)
    : `${brand} – Ấm tử sa và trà cụ thủ công tuyển chọn.`;

  // 09-seo.md §2 index matrix
  let robots: Metadata["robots"];
  let canonicalUrl: string | undefined;

  if (!siteIndexable) {
    // SITE_INDEXABLE=false overrides everything: noindex,nofollow and no canonical
    robots = { index: false, follow: false };
    canonicalUrl = undefined;
  } else if (hasActiveFilters) {
    // Filtered/sorted catalog URL: noindex,follow and NO canonical pointing elsewhere
    robots = { index: false, follow: true };
    canonicalUrl = undefined;
  } else if (!entityIndexable) {
    // Thin product / manual noindex / landing < 4 products
    robots = { index: false, follow: true };
    canonicalUrl = input.keepSelfCanonicalWhenNoindex
      ? resolveAbsoluteCanonicalUrl(siteUrl, input.canonicalPath, input.explicitCanonical)
      : undefined;
  } else {
    // Lets Google show the full-size product photo instead of a thumbnail.
    robots = { index: true, follow: true, "max-image-preview": "large" };
    const paginatedPath =
      page > 1 ? `${input.canonicalPath}?trang=${page}` : input.canonicalPath;
    canonicalUrl = resolveAbsoluteCanonicalUrl(
      siteUrl,
      paginatedPath,
      page === 1 ? input.explicitCanonical : undefined
    );
  }

  const ogUrl =
    canonicalUrl ??
    resolveAbsoluteCanonicalUrl(
      siteUrl,
      page > 1 ? `${input.canonicalPath}?trang=${page}` : input.canonicalPath
    );

  // OG image fallback order (BR-SEO-33):
  // 1. Entity-specific ogImageUrl (attach width/height ONLY when real dimensions are known).
  // 2. Dynamic /og?... card (1200x630 exact PNG) when ogCard applies (PDP/entity/article).
  // 3. Site-wide settings.site.defaultOgUrl (no fabricated 1200x630).
  // 4. Ultimate fallback to dynamic /og?... (1200x630 exact PNG).
  const entityOgUrl = input.ogImageUrl?.trim() || null;
  const defaultSiteOgUrl = input.settings?.site?.defaultOgUrl?.trim() || null;
  const hasCardSignals =
    input.ogType === "product" ||
    input.ogType === "article" ||
    Boolean(input.ogBadge?.trim()) ||
    Boolean(input.ogSubtitle?.trim()) ||
    (input.ogPriceVnd !== undefined && input.ogPriceVnd !== null);
  const preferDynamicOgCard =
    input.ogCard === true || (input.ogCard !== false && hasCardSignals);

  const dynamicOgUrl = buildOgImageUrl(siteUrl, {
    title: baseTitle,
    subtitle: input.ogSubtitle ?? finalDescription,
    badge: input.ogBadge ?? brand,
    price:
      input.ogPriceVnd !== undefined && input.ogPriceVnd !== null
        ? formatVnd(input.ogPriceVnd)
        : null
  });

  let resolvedOgImage: string;
  let resolvedOgWidth: number | undefined;
  let resolvedOgHeight: number | undefined;

  if (entityOgUrl) {
    resolvedOgImage = entityOgUrl;
    const realWidth = toPositiveDimension(input.ogImageWidth);
    const realHeight = toPositiveDimension(input.ogImageHeight);
    if (realWidth && realHeight) {
      resolvedOgWidth = realWidth;
      resolvedOgHeight = realHeight;
    }
  } else if (preferDynamicOgCard) {
    resolvedOgImage = dynamicOgUrl;
    resolvedOgWidth = 1200;
    resolvedOgHeight = 630;
  } else if (defaultSiteOgUrl) {
    resolvedOgImage = defaultSiteOgUrl;
  } else {
    resolvedOgImage = dynamicOgUrl;
    resolvedOgWidth = 1200;
    resolvedOgHeight = 630;
  }

  const ogImageEntry = {
    url: resolvedOgImage,
    alt: finalTitle,
    ...(resolvedOgWidth && resolvedOgHeight
      ? { width: resolvedOgWidth, height: resolvedOgHeight }
      : {})
  };

  // Next.js 16 Metadata.openGraph.type only supports a fixed union and throws for "product",
  // while Metadata.other emits <meta name="..."> instead of <meta property="...">.
  // For ogType="product", omit `type` from `openGraph` so Next.js emits NO conflicting
  // `og:type="website"`, and let the PDP Server Component emit `<meta property="og:type" content="product" />`
  // which React 19 hoists cleanly into <head>.
  const baseOpenGraph = {
    title: finalTitle,
    description: finalDescription,
    url: ogUrl,
    siteName: brand,
    locale: "vi_VN",
    images: [ogImageEntry]
  };

  const openGraph: NonNullable<Metadata["openGraph"]> =
    input.ogType === "product"
      ? baseOpenGraph
      : input.ogType === "article"
        ? {
            ...baseOpenGraph,
            type: "article",
            ...(input.publishedTime
              ? {
                  publishedTime: input.publishedTime,
                  modifiedTime: input.modifiedTime ?? input.publishedTime
                }
              : {})
          }
        : {
            ...baseOpenGraph,
            type: "website"
          };

  return {
    title: { absolute: finalTitle },
    description: finalDescription,
    robots,
    ...(canonicalUrl ? { alternates: { canonical: canonicalUrl } } : {}),
    openGraph,
    twitter: {
      card: "summary_large_image",
      title: finalTitle,
      description: finalDescription,
      images: [resolvedOgImage]
    }
  };
}

/** Title for a public page without data: a real 404 says so, an API outage must not. */
export function buildMissingMetadata(
  res: ServerFetchResult<unknown>,
  notFoundTitle: string
): Metadata {
  return {
    title: isUpstreamOutage(res) ? "Không thể tải nội dung lúc này" : notFoundTitle,
    robots: { index: false, follow: false }
  };
}

export function buildNoIndexMetadata(
  title: string,
  follow: boolean,
  settings?: PublicSettings | null
): Metadata {
  const brand = resolveBrandName(settings);
  const siteIndexable = isSiteIndexable(settings);
  return {
    title: { absolute: appendBrandIfFits(title, brand, 60) },
    robots: { index: false, follow: siteIndexable ? follow : false }
  };
}
