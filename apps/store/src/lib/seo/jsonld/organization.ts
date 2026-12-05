import type { PublicSettings } from "@/lib/server-api";
import { resolveBrandName } from "@/lib/seo/config";

export type OrganizationJsonLd = {
  "@context": "https://schema.org";
  "@type": "Organization";
  name: string;
  url: string;
  logo?: string;
  sameAs?: string[];
  contactPoint?: Array<{
    "@type": "ContactPoint";
    telephone: string;
    contactType: "customer service";
    availableLanguage: string;
  }>;
};

export type WebSiteJsonLd = {
  "@context": "https://schema.org";
  "@type": "WebSite";
  name: string;
  url: string;
};

export function buildOrganizationJsonLd(
  siteUrl: string,
  settings?: PublicSettings | null
): OrganizationJsonLd {
  const name = resolveBrandName(settings);
  const sameAs = [settings?.site?.facebookUrl, settings?.site?.zaloUrl]
    .map((u) => u?.trim())
    .filter((u): u is string => Boolean(u));
  const hotline = settings?.site?.hotline?.trim();
  const logo = settings?.site?.logoUrl?.trim();

  return {
    "@context": "https://schema.org",
    "@type": "Organization",
    name,
    url: siteUrl,
    ...(logo ? { logo } : {}),
    ...(sameAs.length > 0 ? { sameAs } : {}),
    ...(hotline
      ? {
          contactPoint: [
            {
              "@type": "ContactPoint",
              telephone: hotline,
              contactType: "customer service",
              availableLanguage: "Vietnamese"
            }
          ]
        }
      : {})
  };
}

/**
 * BR-SEO-70 & BR-SEO-75: WebSite schema without SearchAction.
 */
export function buildWebSiteJsonLd(
  siteUrl: string,
  settings?: PublicSettings | null
): WebSiteJsonLd {
  return {
    "@context": "https://schema.org",
    "@type": "WebSite",
    name: resolveBrandName(settings),
    url: siteUrl
  };
}
