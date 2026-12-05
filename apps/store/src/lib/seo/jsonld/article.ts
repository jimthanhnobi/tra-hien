import type { PublicSettings, StoreArticle } from "@/lib/server-api";
import { resolveBrandName } from "@/lib/seo/config";

/**
 * BR-SEO-73: BlogPosting JSON-LD with author Person URL and publisher Organization.
 */
export function buildBlogPostingJsonLd(
  siteUrl: string,
  data: StoreArticle,
  settings?: PublicSettings | null
): Record<string, unknown> {
  const cleanOrigin = siteUrl.replace(/\/+$/, "");
  const articleUrl = `${cleanOrigin}/kien-thuc/${data.article.slug}`;
  const authorUrl = `${cleanOrigin}/tac-gia/${data.article.author.slug}`;
  const brandName = resolveBrandName(settings);
  const logoUrl = settings?.site?.logoUrl?.trim();
  const image = data.ogUrl || data.coverUrl || undefined;

  return {
    "@context": "https://schema.org",
    "@type": "BlogPosting",
    headline: data.article.title,
    ...(data.seoDescription || data.article.excerpt
      ? { description: data.seoDescription || data.article.excerpt }
      : {}),
    ...(image ? { image: [image] } : {}),
    datePublished: data.article.publishedAt,
    dateModified: data.updatedAt || data.article.publishedAt,
    mainEntityOfPage: {
      "@type": "WebPage",
      "@id": articleUrl
    },
    author: {
      "@type": "Person",
      name: data.article.author.name,
      url: authorUrl
    },
    publisher: {
      "@type": "Organization",
      name: brandName,
      url: cleanOrigin,
      ...(logoUrl
        ? {
            logo: {
              "@type": "ImageObject",
              url: logoUrl
            }
          }
        : {})
    }
  };
}
