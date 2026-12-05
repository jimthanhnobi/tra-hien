export type BreadcrumbJsonLdInput = {
  name: string;
  path?: string;
};

export type BreadcrumbListJsonLd = {
  "@context": "https://schema.org";
  "@type": "BreadcrumbList";
  itemListElement: Array<{
    "@type": "ListItem";
    position: number;
    name: string;
    item?: string;
  }>;
};

/**
 * BR-SEO-50 & BR-SEO-72: BreadcrumbList JSON-LD with absolute item URLs.
 */
export function buildBreadcrumbJsonLd(
  siteUrl: string,
  items: BreadcrumbJsonLdInput[]
): BreadcrumbListJsonLd {
  const cleanOrigin = siteUrl.replace(/\/+$/, "");
  return {
    "@context": "https://schema.org",
    "@type": "BreadcrumbList",
    itemListElement: items.map((entry, idx) => ({
      "@type": "ListItem",
      position: idx + 1,
      name: entry.name,
      ...(entry.path
        ? {
            item: entry.path.startsWith("http")
              ? entry.path
              : `${cleanOrigin}${entry.path.startsWith("/") ? entry.path : `/${entry.path}`}`
          }
        : {})
    }))
  };
}
