import { stripHtmlToText, trimWordsToLimit } from "@/lib/seo/metadata";

export type ProfilePageInput = {
  name: string;
  path: string;
  jobTitle?: string | null;
  description?: string | null;
  bioHtml?: string | null;
  imageUrl?: string | null;
};

/**
 * BR-SEO-74: ProfilePage with mainEntity = Person for artisans (/nghe-nhan/{slug}) and authors (/tac-gia/{slug}).
 */
export function buildProfilePageJsonLd(
  siteUrl: string,
  profile: ProfilePageInput
): Record<string, unknown> {
  const cleanOrigin = siteUrl.replace(/\/+$/, "");
  const pageUrl = `${cleanOrigin}${profile.path.startsWith("/") ? profile.path : `/${profile.path}`}`;
  const description = trimWordsToLimit(
    profile.description || stripHtmlToText(profile.bioHtml),
    300
  );

  return {
    "@context": "https://schema.org",
    "@type": "ProfilePage",
    url: pageUrl,
    mainEntity: {
      "@type": "Person",
      name: profile.name,
      url: pageUrl,
      ...(profile.jobTitle?.trim() ? { jobTitle: profile.jobTitle.trim() } : {}),
      ...(description ? { description } : {}),
      ...(profile.imageUrl?.trim() ? { image: profile.imageUrl.trim() } : {})
    }
  };
}
