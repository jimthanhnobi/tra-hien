import type { Metadata } from "next";
import { notFound } from "next/navigation";
import {
  assertFoundOrThrow,
  getPublicSettings,
  getStoreCategory,
  getStoreLandingPages,
  getStoreProducts
} from "@/lib/server-api";
import {
  buildBackendProductQuery,
  hasActiveCatalogFilters,
  parseCatalogSearchParams,
  type RawSearchParams
} from "@/lib/catalog-query";
import { resolveBrandName, resolveSiteUrl } from "@/lib/seo/config";
import { appendBrandIfFits, buildStoreMetadata, stripHtmlToText } from "@/lib/seo/metadata";
import { buildBreadcrumbJsonLd } from "@/lib/seo/jsonld";
import { toNumber } from "@/lib/format";
import { Breadcrumbs } from "@/components/breadcrumbs";
import { CatalogBrowser } from "@/components/catalog-browser";
import { JsonLdScript } from "@/components/json-ld";
import { RelatedArticles } from "@/components/related-articles";
import { RichHtml } from "@/components/rich-html";

export const dynamic = "force-dynamic";

export async function generateMetadata({
  params,
  searchParams
}: {
  params: Promise<{ slug: string }>;
  searchParams: Promise<RawSearchParams>;
}): Promise<Metadata> {
  const { slug } = await params;
  const raw = await searchParams;
  const filterState = parseCatalogSearchParams(raw);
  const [res, settings] = await Promise.all([
    getStoreCategory(slug),
    getPublicSettings()
  ]);
  if (!res.data) return { title: "Danh mục không tồn tại", robots: { index: false, follow: false } };
  const brand = resolveBrandName(settings);
  const title = res.data.seo.title?.trim() || appendBrandIfFits(res.data.name, brand, 60);
  return buildStoreMetadata({
    title,
    description:
      res.data.seo.description ||
      res.data.summary ||
      stripHtmlToText(res.data.descriptionHtml),
    canonicalPath: `/danh-muc/${slug}`,
    page: filterState.page,
    hasActiveFilters: hasActiveCatalogFilters(filterState),
    entityIndexable: res.data.seo.indexable,
    ogType: "website",
    ogImageUrl: res.data.image?.url ?? null,
    ogImageWidth: res.data.image?.width ?? null,
    ogImageHeight: res.data.image?.height ?? null,
    ogBadge: "Danh mục",
    settings
  });
}

export default async function CategoryPage({
  params,
  searchParams
}: {
  params: Promise<{ slug: string }>;
  searchParams: Promise<RawSearchParams>;
}) {
  const { slug } = await params;
  const raw = await searchParams;
  const filterState = parseCatalogSearchParams(raw);

  const [categoryRes, productsRes, landingsRes] = await Promise.all([
    getStoreCategory(slug),
    getStoreProducts(buildBackendProductQuery(filterState, { category: slug })),
    getStoreLandingPages({ category: slug, pageSize: 12 })
  ]);

  const category = assertFoundOrThrow(categoryRes, `danh mục ${slug}`, notFound);
  const productPage = productsRes.data;
  const totalItems = toNumber(productPage?.totalItems);
  const pageSize = toNumber(productPage?.pageSize) || filterState.pageSize;
  const totalPages = Math.max(1, Math.ceil(totalItems / pageSize));
  if (filterState.page > totalPages) {
    notFound();
  }

  const relatedLandings = (landingsRes.data?.items ?? []).filter((lp) => lp.indexable);
  const siteUrl = resolveSiteUrl();
  const ancestors = category.ancestors ?? [];
  const breadcrumbItems = [
    { label: "Trang chủ", href: "/" },
    ...ancestors.map((a) => ({ label: a.name, href: `/danh-muc/${a.slug}` })),
    { label: category.name }
  ];
  const breadcrumbJsonLd = buildBreadcrumbJsonLd(siteUrl, [
    { name: "Trang chủ", path: "/" },
    ...ancestors.map((a) => ({ name: a.name, path: `/danh-muc/${a.slug}` })),
    { name: category.name, path: `/danh-muc/${slug}` }
  ]);

  return (
    <div className="space-y-8">
      <JsonLdScript id="jsonld-breadcrumb" data={breadcrumbJsonLd} />
      <div>
        <Breadcrumbs items={breadcrumbItems} />
        <h1 className="text-3xl font-bold text-[#1C1917]">{category.name}</h1>
        {category.summary ? (
          <p className="mt-2 max-w-3xl text-base text-[#57534E]">{category.summary}</p>
        ) : null}
        {category.descriptionHtml ? (
          <div className="mt-4 max-w-3xl">
            <RichHtml html={category.descriptionHtml} />
          </div>
        ) : null}
      </div>

      <CatalogBrowser
        basePath={`/danh-muc/${slug}`}
        filterState={filterState}
        productPage={productPage}
        listName={category.name}
        relatedLandings={relatedLandings}
        hideCategoryFacet
      />

      {category.bodyHtml ? (
        <section
          aria-label={`Hướng dẫn chọn ${category.name}`}
          className="rounded-2xl border border-[#DFD6C8] bg-white p-6 sm:p-8"
        >
          <RichHtml html={category.bodyHtml} />
        </section>
      ) : null}

      <RelatedArticles
        articles={category.relatedArticles}
        heading={`Bài viết liên quan về ${category.name}`}
        headingId="category-related-articles-heading"
      />
    </div>
  );
}
