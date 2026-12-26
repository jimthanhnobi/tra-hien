import type { MetadataRoute } from "next";
import { getPublicSettings } from "@/lib/server-api";
import { isSiteIndexable, resolveSiteUrl } from "@/lib/seo/config";

export const dynamic = "force-dynamic";

/**
 * BR-SEO-12 & AC-P3-09:
 * - SITE_INDEXABLE=false -> Disallow: / (no sitemap).
 * - SITE_INDEXABLE=true  -> Disallow transactional routes only (never Disallow /tim-kiem or filters) + Sitemap index.
 */
export default async function robots(): Promise<MetadataRoute.Robots> {
  const settings = await getPublicSettings();
  const siteIndexable = isSiteIndexable(settings);

  if (!siteIndexable) {
    return {
      rules: [
        {
          userAgent: "*",
          disallow: "/"
        }
      ]
    };
  }

  const siteUrl = resolveSiteUrl();
  return {
    rules: [
      {
        userAgent: "*",
        allow: "/",
        disallow: [
          "/gio-hang",
          "/thanh-toan",
          "/tai-khoan",
          "/tra-cuu-don",
          "/danh-gia/",
          "/r/",
          "/q/",
          "/api/"
        ]
      }
    ],
    sitemap: `${siteUrl}/sitemap.xml`
  };
}
