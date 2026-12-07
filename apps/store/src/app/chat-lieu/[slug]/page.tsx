import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { StoreImage } from "@/components/store-image";
import {
  assertFoundOrThrow,
  getPublicSettings,
  getStoreLandingPages,
  getStoreMaterial,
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
    getStoreMaterial(slug),
    getPublicSettings()
  ]);
  if (!res.data) return { title: "Chất liệu không tồn tại", robots: { index: false, follow: false } };
  const brand = resolveBrandName(settings);
  const title =
    res.data.seo.title?.trim() ||
    appendBrandIfFits(`${res.data.name}: đặc điểm, cách chọn và tác phẩm`, brand, 60);
  return buildStoreMetadata({
    title,
    description:
      res.data.seo.description ||
      res.data.summary ||
      stripHtmlToText(res.data.descriptionHtml),
    canonicalPath: `/chat-lieu/${slug}`,
    page: filterState.page,
    hasActiveFilters: hasActiveCatalogFilters(filterState),
    entityIndexable: res.data.seo.indexable,
    ogType: "website",
    ogImageUrl: res.data.image?.url ?? null,
    ogImageWidth: res.data.image?.width ?? null,
    ogImageHeight: res.data.image?.height ?? null,
    ogBadge: "Chất liệu",
    settings
  });
}

export default async function MaterialDetailPage({
  params,
  searchParams
}: {
  params: Promise<{ slug: string }>;
  searchParams: Promise<RawSearchParams>;
}) {
  const { slug } = await params;
  const raw = await searchParams;
  const filterState = parseCatalogSearchParams(raw);

  const [materialRes, productsRes, landingsRes] = await Promise.all([
    getStoreMaterial(slug),
    getStoreProducts(buildBackendProductQuery(filterState, { material: slug })),
    getStoreLandingPages({ material: slug, pageSize: 12 })
  ]);

  const material = assertFoundOrThrow(materialRes, `chất liệu ${slug}`, notFound);
  const productPage = productsRes.data;
  const totalItems = toNumber(productPage?.totalItems);
  const pageSize = toNumber(productPage?.pageSize) || filterState.pageSize;
  const totalPages = Math.max(1, Math.ceil(totalItems / pageSize));
  if (filterState.page > totalPages) {
    notFound();
  }
  const relatedLandings = (landingsRes.data?.items ?? []).filter((lp) => lp.indexable);
  const breadcrumbJsonLd = buildBreadcrumbJsonLd(resolveSiteUrl(), [
    { name: "Trang chủ", path: "/" },
    { name: "Chất liệu", path: "/chat-lieu" },
    { name: material.name, path: `/chat-lieu/${slug}` }
  ]);

  return (
    <div className="space-y-8">
      <JsonLdScript id="jsonld-breadcrumb" data={breadcrumbJsonLd} />
      <div>
        <Breadcrumbs
          items={[
            { label: "Trang chủ", href: "/" },
            { label: "Chất liệu", href: "/chat-lieu" },
            { label: material.name }
          ]}
        />
        <div className="grid gap-6 rounded-2xl border border-[#DFD6C8] bg-white p-6 md:grid-cols-[1fr_280px] md:items-center">
          <div>
            <h1 className="text-3xl font-bold text-[#1C1917]">{material.name}</h1>
            {material.summary ? (
              <p className="mt-2 text-base text-[#57534E]">{material.summary}</p>
            ) : null}
          </div>
          {material.image?.url ? (
            <StoreImage
              src={material.image.url}
              alt={material.image.alt || material.name}
              width={toNumber(material.image.width) || 400}
              height={toNumber(material.image.height) || 300}
              sizes="(max-width: 768px) 100vw, 280px"
              priority
              className="aspect-[4/3] w-full rounded-xl object-cover"
            />
          ) : null}
        </div>
      </div>

      <CatalogBrowser
        basePath={`/chat-lieu/${slug}`}
        filterState={filterState}
        productPage={productsRes.data}
        listName={material.name}
        relatedLandings={relatedLandings}
        hideMaterialFacet
      />

      {material.descriptionHtml || material.bodyHtml ? (
        <section
          aria-label={`Thông tin chi tiết về ${material.name}`}
          className="rounded-2xl border border-[#DFD6C8] bg-white p-6 sm:p-8"
        >
          <RichHtml html={material.descriptionHtml || material.bodyHtml} />
        </section>
      ) : null}

      <RelatedArticles
        articles={material.relatedArticles}
        heading={`Bài viết về chất liệu ${material.name}`}
        headingId="material-related-articles-heading"
      />
    </div>
  );
}
