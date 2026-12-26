import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { StoreImage } from "@/components/store-image";
import {
  assertFoundOrThrow,
  assertUpstreamAvailable,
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
import { buildMissingMetadata, appendBrandIfFits, buildStoreMetadata, stripHtmlToText } from "@/lib/seo/metadata";
import { buildBreadcrumbJsonLd } from "@/lib/seo/jsonld";
import { toNumber } from "@/lib/format";
import { Breadcrumbs } from "@/components/breadcrumbs";
import { CatalogBrowser } from "@/components/catalog-browser";
import { CollapsibleRichContent } from "@/components/collapsible-rich-content";
import { JsonLdScript } from "@/components/json-ld";
import { RelatedArticles } from "@/components/related-articles";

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
  if (!res.data) return buildMissingMetadata(res, "Chất liệu không tồn tại");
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
  assertUpstreamAvailable(productsRes, `sản phẩm của chất liệu ${slug}`);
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
    <div className="space-y-6">
      <JsonLdScript id="jsonld-breadcrumb" data={breadcrumbJsonLd} />
      <div>
        <Breadcrumbs
          items={[
            { label: "Trang chủ", href: "/" },
            { label: "Chất liệu", href: "/chat-lieu" },
            { label: material.name }
          ]}
        />
        <div className="grid gap-6 rounded-none border border-[#EAEAEA] bg-white p-5 sm:p-6 md:grid-cols-[1fr_280px] md:items-center">
          <div>
            <p className="text-xs font-bold uppercase tracking-wider text-[#8A4B16]">
              Chất liệu &amp; chất đất
            </p>
            <h1 className="mt-1 text-2xl font-bold text-[#3B1F11] sm:text-3xl">{material.name}</h1>
            {material.summary ? (
              <p className="mt-2 text-[15px] leading-relaxed text-[#474747]">{material.summary}</p>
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
              className="aspect-[4/3] w-full rounded-none border border-[#EAEAEA] object-cover"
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
        afterProducts={
          material.descriptionHtml || material.bodyHtml ? (
            <CollapsibleRichContent
              html={material.descriptionHtml || material.bodyHtml}
              ariaLabel={`Thông tin chi tiết về ${material.name}`}
            />
          ) : null
        }
      />

      <RelatedArticles
        articles={material.relatedArticles}
        heading={`Bài viết về chất liệu ${material.name}`}
        headingId="material-related-articles-heading"
      />
    </div>
  );
}
