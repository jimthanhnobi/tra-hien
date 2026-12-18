import type { Metadata } from "next";
import { API_BASE_PATH } from "@teapremium/api-client";
import {
  getPublicSettings,
  getStoreArticle,
  getStoreArticles,
  getStoreArtisans,
  getStoreCollection,
  getStoreMaterials,
  getStoreNavigation,
  getStoreProducts
} from "@/lib/server-api";
import { resolveBrandName, resolveSiteUrl } from "@/lib/seo/config";
import { buildStoreMetadata } from "@/lib/seo/metadata";
import { buildOrganizationJsonLd, buildWebSiteJsonLd } from "@/lib/seo/jsonld";
import { JsonLdScript } from "@/components/json-ld";
import { HeroSection } from "@/components/home/hero-section";
import {
  CollectionsAndNewestSection,
  type CollectionCardItem
} from "@/components/home/collections-and-newest-section";
import { MaterialsSection } from "@/components/home/materials-section";
import {
  StoryAndJournalSection,
  type EnrichedHomeArticle
} from "@/components/home/story-and-journal-section";

export const dynamic = "force-dynamic";

export async function generateMetadata(): Promise<Metadata> {
  const settings = await getPublicSettings();
  const brand = resolveBrandName(settings);
  return buildStoreMetadata({
    title: `${brand} — Ấm tử sa & trà cụ thủ công tuyển chọn`,
    description: `${brand} chuyên ấm tử sa nguyên khoáng, trà cụ thủ công tuyển chọn minh bạch chất đất và nghệ nhân chế tác.`,
    canonicalPath: "/",
    ogType: "website",
    ogCard: false,
    ogBadge: brand,
    settings
  });
}

export default async function HomePage() {
  const [settings, navigation, newestRes, materialsRes, artisansRes, articlesRes] =
    await Promise.all([
      getPublicSettings(),
      getStoreNavigation(),
      getStoreProducts(new URLSearchParams({ sort: "newest", page: "1", pageSize: "8" })),
      getStoreMaterials(),
      getStoreArtisans(),
      getStoreArticles({ page: 1, pageSize: 3 })
    ]);

  const brandName = resolveBrandName(settings);
  const siteUrl = resolveSiteUrl();
  const categories = navigation?.categories ?? [];
  const rawCollections = (navigation?.collections ?? []).slice(0, 4);
  const newestProducts = newestRes.data?.items ?? [];
  const materials = (materialsRes.data ?? []).slice(0, 4);
  const artisans = (artisansRes.data ?? []).slice(0, 4);
  const rawArticles = (articlesRes.data?.items ?? []).slice(0, 3);

  const [collectionDetails, articleDetails] = await Promise.all([
    Promise.all(rawCollections.map((col) => getStoreCollection(col.slug))),
    Promise.all(rawArticles.map((art) => getStoreArticle(art.slug)))
  ]);

  const collections: CollectionCardItem[] = rawCollections.map((col, idx) => {
    const detailImg = collectionDetails[idx]?.data?.image;
    const fallbackProductImg = newestProducts[idx]?.cover;
    return {
      slug: col.slug,
      name: col.name,
      imageUrl: detailImg?.url ?? fallbackProductImg?.url ?? null,
      imageAlt: detailImg?.alt ?? fallbackProductImg?.alt ?? col.name
    };
  });

  const articles: EnrichedHomeArticle[] = rawArticles.map((art, idx) => {
    const detail = articleDetails[idx]?.data;
    return {
      ...art,
      coverUrl: detail?.coverUrl ?? null,
      coverAlt: detail?.coverAlt ?? art.title
    };
  });

  return (
    <div data-store-fullbleed="" data-api-base-path={API_BASE_PATH} className="bg-[var(--s-paper)] transition-colors duration-300">
      <JsonLdScript id="jsonld-organization" data={buildOrganizationJsonLd(siteUrl, settings)} />
      <JsonLdScript id="jsonld-website" data={buildWebSiteJsonLd(siteUrl, settings)} />

      <HeroSection
        brandName={brandName}
        categories={categories}
        collections={rawCollections}
        featuredProduct={newestProducts[0] ?? null}
        materials={materials}
        settings={settings}
      />
      <CollectionsAndNewestSection
        collections={collections}
        newestProducts={newestProducts}
        heroHasImage={true}
      />
      <MaterialsSection materials={materials} />
      <StoryAndJournalSection artisans={artisans} articles={articles} />
    </div>
  );
}
