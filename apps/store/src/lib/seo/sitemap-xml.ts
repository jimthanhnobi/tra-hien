import {
  getPublicSettings,
  getStoreSitemapData,
  hasVisibleStoreProducts,
  SITEMAP_TYPES,
  type StoreSitemapEntry,
  type StoreSitemapType
} from "@/lib/server-api";
import { isSiteIndexable, isSiteIndexableUnknown, resolveSiteUrl } from "@/lib/seo/config";
import { outageResponse } from "@/lib/upstream-outage";

const XML_HEADER = '<?xml version="1.0" encoding="UTF-8"?>';
const SITEMAP_NS = "http://www.sitemaps.org/schemas/sitemap/0.9";
const IMAGE_NS = "http://www.google.com/schemas/sitemap-image/1.1";
const STATIC_HUB_PATHS = ["/", "/chat-lieu", "/nghe-nhan", "/kien-thuc"] as const;

export function escapeXml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

export function renderSitemapIndexXml(siteUrl: string, siteIndexable: boolean): string {
  const cleanOrigin = siteUrl.replace(/\/+$/, "");
  if (!siteIndexable) {
    return `${XML_HEADER}\n<sitemapindex xmlns="${SITEMAP_NS}"></sitemapindex>\n`;
  }
  const nodes = SITEMAP_TYPES.map(
    (type) => `  <sitemap><loc>${escapeXml(`${cleanOrigin}/sitemap-${type}.xml`)}</loc></sitemap>`
  ).join("\n");
  return `${XML_HEADER}\n<sitemapindex xmlns="${SITEMAP_NS}">\n${nodes}\n</sitemapindex>\n`;
}

export function renderChildSitemapXml(
  siteUrl: string,
  type: StoreSitemapType,
  entries: StoreSitemapEntry[],
  siteIndexable: boolean
): string {
  const cleanOrigin = siteUrl.replace(/\/+$/, "");
  const includeImageNs = type === "products";
  const openTag = includeImageNs
    ? `<urlset xmlns="${SITEMAP_NS}" xmlns:image="${IMAGE_NS}">`
    : `<urlset xmlns="${SITEMAP_NS}">`;

  if (!siteIndexable) {
    return `${XML_HEADER}\n${openTag}</urlset>\n`;
  }

  let effectiveEntries: StoreSitemapEntry[] = entries;
  if (type === "pages") {
    const merged: StoreSitemapEntry[] = [];
    const seenPaths = new Set<string>();
    for (const hubPath of STATIC_HUB_PATHS) {
      seenPaths.add(hubPath);
      merged.push({ path: hubPath, lastModified: "", images: [] });
    }
    for (const entry of entries) {
      const normalized = entry.path.startsWith("/") ? entry.path : `/${entry.path}`;
      if (!seenPaths.has(normalized)) {
        seenPaths.add(normalized);
        merged.push(entry);
      }
    }
    effectiveEntries = merged;
  }

  if (effectiveEntries.length === 0) {
    return `${XML_HEADER}\n${openTag}</urlset>\n`;
  }

  const urls = effectiveEntries
    .slice(0, 50_000)
    .map((entry) => {
      const loc = `${cleanOrigin}${entry.path.startsWith("/") ? entry.path : `/${entry.path}`}`;
      const lastmod = entry.lastModified
        ? `<lastmod>${escapeXml(entry.lastModified)}</lastmod>`
        : "";
      const images =
        includeImageNs && entry.images?.length
          ? entry.images
              .map((img) => {
                const title = img.title?.trim()
                  ? `<image:title>${escapeXml(img.title.trim())}</image:title>`
                  : "";
                return `<image:image><image:loc>${escapeXml(img.url)}</image:loc>${title}</image:image>`;
              })
              .join("")
          : "";
      return `  <url><loc>${escapeXml(loc)}</loc>${lastmod}${images}</url>`;
    })
    .join("\n");

  return `${XML_HEADER}\n${openTag}\n${urls}\n</urlset>\n`;
}

/** An empty sitemap would tell crawlers the pages are gone, so an outage answers 503 instead. */
function sitemapUnavailable(): Response {
  return outageResponse("Sitemap upstream unavailable.", "text/plain; charset=utf-8");
}

export async function renderSitemapIndexResponse(): Promise<Response> {
  const settings = await getPublicSettings();
  if (isSiteIndexableUnknown(settings)) return sitemapUnavailable();
  const siteIndexable = isSiteIndexable(settings);
  const xml = renderSitemapIndexXml(resolveSiteUrl(), siteIndexable);
  return new Response(xml, {
    status: 200,
    headers: {
      "Content-Type": "application/xml; charset=utf-8",
      "Cache-Control": "public, max-age=300, stale-while-revalidate=3600"
    }
  });
}

export async function renderChildSitemapResponse(type: StoreSitemapType): Promise<Response> {
  const settings = await getPublicSettings();
  if (isSiteIndexableUnknown(settings)) return sitemapUnavailable();
  const siteIndexable = isSiteIndexable(settings);
  let entries = siteIndexable ? (await getStoreSitemapData(type)).data : [];
  if (!entries) return sitemapUnavailable();
  if (siteIndexable && type === "pages" && (await hasVisibleStoreProducts())) {
    entries = [{ path: "/cua-hang", lastModified: "", images: [] }, ...entries];
  }
  const xml = renderChildSitemapXml(resolveSiteUrl(), type, entries, siteIndexable);
  return new Response(xml, {
    status: 200,
    headers: {
      "Content-Type": "application/xml; charset=utf-8",
      "Cache-Control": "public, max-age=300, stale-while-revalidate=3600"
    }
  });
}
