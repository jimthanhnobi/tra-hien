import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { StoreImage } from "@/components/store-image";
import {
  assertFoundOrThrow,
  assertUpstreamAvailable,
  getPublicSettings,
  getStoreArtisan,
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
import { buildBreadcrumbJsonLd, buildProfilePageJsonLd } from "@/lib/seo/jsonld";
import { toNumber } from "@/lib/format";
import { Breadcrumbs } from "@/components/breadcrumbs";
import { CatalogBrowser } from "@/components/catalog-browser";
import { RichHtml } from "@/components/rich-html";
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
    getStoreArtisan(slug),
    getPublicSettings()
  ]);
  if (!res.data) return buildMissingMetadata(res, "Nghệ nhân không tồn tại");
  const brand = resolveBrandName(settings);
  const title = res.data.seo.title?.trim() || appendBrandIfFits(`Nghệ nhân ${res.data.name}`, brand, 60);
  return buildStoreMetadata({
    title,
    description:
      res.data.seo.description ||
      res.data.summary ||
      stripHtmlToText(res.data.descriptionHtml),
    canonicalPath: `/nghe-nhan/${slug}`,
    page: filterState.page,
    hasActiveFilters: hasActiveCatalogFilters(filterState),
    entityIndexable: res.data.seo.indexable,
    ogType: "website",
    ogImageUrl: res.data.image?.url ?? null,
    ogImageWidth: res.data.image?.width ?? null,
    ogImageHeight: res.data.image?.height ?? null,
    ogBadge: "Nghệ nhân",
    settings
  });
}

export default async function ArtisanDetailPage({
  params,
  searchParams
}: {
  params: Promise<{ slug: string }>;
  searchParams: Promise<RawSearchParams>;
}) {
  const { slug } = await params;
  const raw = await searchParams;
  const filterState = parseCatalogSearchParams(raw);

  const [artisanRes, productsRes] = await Promise.all([
    getStoreArtisan(slug),
    getStoreProducts(buildBackendProductQuery(filterState, { artisan: slug }))
  ]);

  const artisan = assertFoundOrThrow(artisanRes, `nghệ nhân ${slug}`, notFound);
  assertUpstreamAvailable(productsRes, `sản phẩm của nghệ nhân ${slug}`);
  const productPage = productsRes.data;
  const totalItems = toNumber(productPage?.totalItems);
  const pageSize = toNumber(productPage?.pageSize) || filterState.pageSize;
  const totalPages = Math.max(1, Math.ceil(totalItems / pageSize));
  if (filterState.page > totalPages) {
    notFound();
  }
  const bioHtml = artisan.descriptionHtml || artisan.bodyHtml;
  // Chưa có tác phẩm nào đang bán: hiện trọn tiểu sử, không hiện bộ lọc rỗng.
  const hasNoWorks =
    productPage !== null && productPage !== undefined && totalItems === 0 && !hasActiveCatalogFilters(filterState);
  const siteUrl = resolveSiteUrl();
  const breadcrumbJsonLd = buildBreadcrumbJsonLd(siteUrl, [
    { name: "Trang chủ", path: "/" },
    { name: "Nghệ nhân", path: "/nghe-nhan" },
    { name: artisan.name, path: `/nghe-nhan/${slug}` }
  ]);
  const profileJsonLd = buildProfilePageJsonLd(siteUrl, {
    name: artisan.name,
    path: `/nghe-nhan/${slug}`,
    jobTitle: artisan.summary || "Nghệ nhân chế tác trà cụ",
    description: artisan.seo.description || artisan.summary,
    bioHtml: artisan.descriptionHtml || artisan.bodyHtml,
    imageUrl: artisan.image?.url ?? null
  });

  return (
    <div className="space-y-6">
      <JsonLdScript id="jsonld-breadcrumb" data={breadcrumbJsonLd} />
      <JsonLdScript id="jsonld-profile" data={profileJsonLd} />
      <div>
        <Breadcrumbs
          items={[
            { label: "Trang chủ", href: "/" },
            { label: "Nghệ nhân", href: "/nghe-nhan" },
            { label: artisan.name }
          ]}
        />
        <div className="flex flex-col gap-6 rounded-none border border-[#EAEAEA] bg-white p-5 sm:flex-row sm:items-center sm:p-6">
          {artisan.image?.url ? (
            <StoreImage
              src={artisan.image.url}
              alt={artisan.image.alt || artisan.name}
              width={toNumber(artisan.image.width) || 128}
              height={toNumber(artisan.image.height) || 128}
              sizes="112px"
              priority
              className="h-28 w-28 shrink-0 rounded-[2px] border border-[#EAEAEA] object-cover"
            />
          ) : null}
          <div>
            <p className="text-xs font-bold uppercase tracking-wider text-[#8A4B16]">
              Nghệ nhân chế tác
            </p>
            <h1 className="mt-1 text-2xl font-bold text-[#3B1F11] sm:text-3xl">{artisan.name}</h1>
            {artisan.summary ? (
              <p className="mt-2 max-w-3xl text-[15px] leading-relaxed text-[#474747]">
                {artisan.summary}
              </p>
            ) : null}
          </div>
        </div>
      </div>

      {hasNoWorks ? (
        <>
          <RichHtml html={bioHtml} imageCaptions className="border border-[#EAEAEA] bg-white px-5 py-6 sm:px-8 sm:py-7" />
          <p className="text-[15px] leading-relaxed text-[#474747]">
            Cửa hàng hiện chưa có tác phẩm của {artisan.name}.{" "}
            <Link href="/cua-hang" className="font-semibold text-[#8A4B16] transition-colors hover:text-[#3B1F11]">
              Xem các tác phẩm đang có →
            </Link>
          </p>
        </>
      ) : (
        <CatalogBrowser
          basePath={`/nghe-nhan/${slug}`}
          filterState={filterState}
          productPage={productsRes.data}
          listName={artisan.name}
          hideArtisanFacet
          afterProducts={
            bioHtml ? (
              <CollapsibleRichContent
                html={bioHtml}
                ariaLabel={`Tiểu sử nghệ nhân ${artisan.name}`}
              />
            ) : null
          }
        />
      )}

      <RelatedArticles
        articles={artisan.relatedArticles}
        heading={`Bài viết về nghệ nhân ${artisan.name}`}
        headingId="artisan-related-articles-heading"
      />
    </div>
  );
}
