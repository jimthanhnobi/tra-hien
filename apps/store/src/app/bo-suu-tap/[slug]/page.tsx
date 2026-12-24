import type { Metadata } from "next";
import { notFound } from "next/navigation";
import {
  assertFoundOrThrow,
  assertUpstreamAvailable,
  getPublicSettings,
  getStoreCollection,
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
    getStoreCollection(slug),
    getPublicSettings()
  ]);
  if (!res.data) return buildMissingMetadata(res, "Bộ sưu tập không tồn tại");
  const brand = resolveBrandName(settings);
  const title = res.data.seo.title?.trim() || appendBrandIfFits(res.data.name, brand, 60);
  return buildStoreMetadata({
    title,
    description:
      res.data.seo.description ||
      res.data.summary ||
      stripHtmlToText(res.data.descriptionHtml),
    canonicalPath: `/bo-suu-tap/${slug}`,
    page: filterState.page,
    hasActiveFilters: hasActiveCatalogFilters(filterState),
    entityIndexable: res.data.seo.indexable,
    ogType: "website",
    ogImageUrl: res.data.image?.url ?? null,
    ogImageWidth: res.data.image?.width ?? null,
    ogImageHeight: res.data.image?.height ?? null,
    ogBadge: "Bộ sưu tập",
    settings
  });
}

export default async function CollectionPage({
  params,
  searchParams
}: {
  params: Promise<{ slug: string }>;
  searchParams: Promise<RawSearchParams>;
}) {
  const { slug } = await params;
  const raw = await searchParams;
  const filterState = parseCatalogSearchParams(raw);

  const [collectionRes, productsRes] = await Promise.all([
    getStoreCollection(slug),
    getStoreProducts(buildBackendProductQuery(filterState, { collection: slug }))
  ]);

  const collection = assertFoundOrThrow(collectionRes, `bộ sưu tập ${slug}`, notFound);
  assertUpstreamAvailable(productsRes, `sản phẩm của bộ sưu tập ${slug}`);
  const productPage = productsRes.data;
  const totalItems = toNumber(productPage?.totalItems);
  const pageSize = toNumber(productPage?.pageSize) || filterState.pageSize;
  const totalPages = Math.max(1, Math.ceil(totalItems / pageSize));
  if (filterState.page > totalPages) {
    notFound();
  }

  const breadcrumbJsonLd = buildBreadcrumbJsonLd(resolveSiteUrl(), [
    { name: "Trang chủ", path: "/" },
    { name: collection.name, path: `/bo-suu-tap/${slug}` }
  ]);

  return (
    <div className="space-y-6">
      <JsonLdScript id="jsonld-breadcrumb" data={breadcrumbJsonLd} />
      <div className="border-b border-[#EAEAEA] pb-5">
        <Breadcrumbs
          items={[
            { label: "Trang chủ", href: "/" },
            { label: collection.name }
          ]}
        />
        <h1 className="text-2xl font-bold text-[#3B1F11] sm:text-3xl">{collection.name}</h1>
        {collection.summary ? (
          <p className="mt-2 max-w-3xl text-[15px] leading-relaxed text-[#474747]">
            {collection.summary}
          </p>
        ) : null}
        {collection.descriptionHtml ? (
          <div className="mt-4 max-w-3xl">
            <RichHtml html={collection.descriptionHtml} />
          </div>
        ) : null}
      </div>

      <CatalogBrowser
        basePath={`/bo-suu-tap/${slug}`}
        filterState={filterState}
        productPage={productPage}
        listName={collection.name}
        hideCollectionFacet
        afterProducts={
          collection.bodyHtml ? (
            <CollapsibleRichContent
              html={collection.bodyHtml}
              ariaLabel={`Giới thiệu bộ sưu tập ${collection.name}`}
            />
          ) : null
        }
      />
    </div>
  );
}
