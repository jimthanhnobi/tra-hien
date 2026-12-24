import type { Metadata } from "next";
import { notFound } from "next/navigation";
import {
  assertFoundOrThrow,
  assertUpstreamAvailable,
  getPublicSettings,
  getStoreLandingPage,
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
    getStoreLandingPage(slug),
    getPublicSettings()
  ]);
  if (!res.data) return buildMissingMetadata(res, "Chủ đề không tồn tại");
  const landing = res.data;
  const brand = resolveBrandName(settings);
  const title = landing.seo.title?.trim() || appendBrandIfFits(landing.title, brand, 60);
  return buildStoreMetadata({
    title,
    description: landing.seo.description || stripHtmlToText(landing.introHtml),
    canonicalPath: `/chu-de/${slug}`,
    page: filterState.page,
    hasActiveFilters: hasActiveCatalogFilters(filterState),
    entityIndexable: landing.indexable && !landing.robotsNoindex,
    keepSelfCanonicalWhenNoindex: false,
    ogType: "website",
    ogImageUrl: landing.cover?.url ?? null,
    ogImageWidth: landing.cover?.width ?? null,
    ogImageHeight: landing.cover?.height ?? null,
    ogBadge: "Chủ đề",
    settings
  });
}

export default async function LandingTopicPage({
  params,
  searchParams
}: {
  params: Promise<{ slug: string }>;
  searchParams: Promise<RawSearchParams>;
}) {
  const { slug } = await params;
  const raw = await searchParams;
  const filterState = parseCatalogSearchParams(raw);

  const [landingRes, productsRes] = await Promise.all([
    getStoreLandingPage(slug),
    getStoreProducts(buildBackendProductQuery(filterState, { landing: slug }))
  ]);

  const landing = assertFoundOrThrow(landingRes, `chủ đề ${slug}`, notFound);
  assertUpstreamAvailable(productsRes, `sản phẩm của chủ đề ${slug}`);
  const productPage = productsRes.data;
  const totalItems = toNumber(productPage?.totalItems);
  const pageSize = toNumber(productPage?.pageSize) || filterState.pageSize;
  const totalPages = Math.max(1, Math.ceil(totalItems / pageSize));
  if (filterState.page > totalPages) {
    notFound();
  }

  const breadcrumbJsonLd = buildBreadcrumbJsonLd(resolveSiteUrl(), [
    { name: "Trang chủ", path: "/" },
    { name: landing.h1 || landing.title, path: `/chu-de/${slug}` }
  ]);

  return (
    <div className="space-y-6">
      <JsonLdScript id="jsonld-breadcrumb" data={breadcrumbJsonLd} />
      <div className="border-b border-[#EAEAEA] pb-5">
        <Breadcrumbs
          items={[
            { label: "Trang chủ", href: "/" },
            { label: landing.h1 || landing.title }
          ]}
        />
        <h1 className="text-2xl font-bold text-[#3B1F11] sm:text-3xl">
          {landing.h1 || landing.title}
        </h1>
        <div className="mt-4 max-w-3xl">
          <RichHtml html={landing.introHtml} />
        </div>
      </div>

      <CatalogBrowser
        basePath={`/chu-de/${slug}`}
        filterState={filterState}
        productPage={productsRes.data}
        listName={landing.h1 || landing.title}
        afterProducts={
          landing.bodyHtml ? (
            <CollapsibleRichContent
              html={landing.bodyHtml}
              ariaLabel={`Nội dung chuyên sâu về ${landing.title}`}
            />
          ) : null
        }
      />
    </div>
  );
}
