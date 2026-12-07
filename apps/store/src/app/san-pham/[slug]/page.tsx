import type { Metadata } from "next";
import { getImageProps } from "next/image";
import Link from "next/link";
import { notFound } from "next/navigation";
import {
  assertFoundOrThrow,
  getPublicSettings,
  getStoreProductDetail,
  getStoreProductReviews,
  getStoreProducts
} from "@/lib/server-api";
import { resolveBrandName, resolveSiteUrl } from "@/lib/seo/config";
import { buildProductTitle, buildStoreMetadata, stripHtmlToText } from "@/lib/seo/metadata";
import { buildBreadcrumbJsonLd, buildProductJsonLd } from "@/lib/seo/jsonld";
import { availabilityLabel, formatAttributeValue, formatVnd, toNumber } from "@/lib/format";
import { Breadcrumbs } from "@/components/breadcrumbs";
import { JsonLdScript } from "@/components/json-ld";
import { ProductCard } from "@/components/product-card";
import { ProductDetailClient } from "@/components/product-detail-client";
import { ProductListTracker } from "@/components/product-list-tracker";
import { ProductReviewsSection } from "@/components/product-reviews-section";
import { RelatedArticles } from "@/components/related-articles";
import { RichHtml } from "@/components/rich-html";

export const dynamic = "force-dynamic";

export async function generateMetadata({
  params
}: {
  params: Promise<{ slug: string }>;
}): Promise<Metadata> {
  const { slug } = await params;
  const [res, settings] = await Promise.all([
    getStoreProductDetail(slug),
    getPublicSettings()
  ]);
  if (!res.data) return { title: "Sản phẩm không tồn tại", robots: { index: false, follow: false } };
  const product = res.data;
  const brand = resolveBrandName(settings);
  const representative = product.variants[0];
  const coverImage =
    product.images.find((i) => i.isCover && i.image?.url)?.image ??
    product.images.find((i) => i.image?.url)?.image ??
    null;
  const ogImage = product.seo.ogImage?.url ? product.seo.ogImage : coverImage;
  return buildStoreMetadata({
    title: buildProductTitle(product, brand),
    description:
      product.seo.description ||
      product.shortDescription ||
      stripHtmlToText(product.descriptionHtml),
    canonicalPath: `/san-pham/${product.slug}`,
    explicitCanonical: product.seo.canonicalUrl,
    entityIndexable: product.seo.indexable,
    keepSelfCanonicalWhenNoindex: true,
    ogType: "product",
    ogImageUrl: ogImage?.url ?? null,
    ogImageWidth: ogImage?.width ?? null,
    ogImageHeight: ogImage?.height ?? null,
    ogSubtitle: product.subtitle || product.shortDescription,
    ogBadge: product.material?.name || product.type?.name || brand,
    ogPriceVnd: representative?.price.effectivePriceVnd ?? null,
    settings
  });
}

export default async function ProductDetailPage({
  params,
  searchParams
}: {
  params: Promise<{ slug: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { slug } = await params;
  const query = await searchParams;
  const rawSku = query["bien-the"];
  const initialSku = typeof rawSku === "string" ? rawSku : Array.isArray(rawSku) ? rawSku[0] : undefined;
  const rawReviewPage = query["trang-danh-gia"];
  const parsedReviewPage = Number(
    typeof rawReviewPage === "string" ? rawReviewPage : Array.isArray(rawReviewPage) ? rawReviewPage[0] : "1"
  );
  const reviewPage = Number.isInteger(parsedReviewPage) && parsedReviewPage >= 1 ? parsedReviewPage : 1;

  const [productRes, settings, reviewsRes] = await Promise.all([
    getStoreProductDetail(slug),
    getPublicSettings(),
    getStoreProductReviews(slug, reviewPage, 10)
  ]);

  const product = assertFoundOrThrow(productRes, `sản phẩm ${slug}`, notFound);
  const reviews = reviewsRes.status === 200 ? reviewsRes.data : null;
  const allSold =
    product.variants.length > 0 && product.variants.every((v) => v.availability === "sold");

  // BR-SEO-21: When a unique piece is sold, show up to 8 similar in-stock works right below the hero gallery,
  // prioritized in strict order: same artisan -> same material -> same product type.
  const similarWorks = [] as NonNullable<Awaited<ReturnType<typeof getStoreProducts>>["data"]>["items"];
  if (allSold) {
    const seen = new Set<string>([product.slug]);
    const tiers: Array<[string, string]> = [];
    if (product.artisan?.slug) tiers.push(["artisan", product.artisan.slug]);
    if (product.material?.slug) tiers.push(["material", product.material.slug]);
    if (product.type?.slug) tiers.push(["type", product.type.slug]);

    for (const [paramKey, paramValue] of tiers) {
      if (similarWorks.length >= 8) break;
      const similarParams = new URLSearchParams({
        inStock: "true",
        page: "1",
        pageSize: "9",
        [paramKey]: paramValue
      });
      const similarRes = await getStoreProducts(similarParams);
      for (const item of similarRes.data?.items ?? []) {
        if (similarWorks.length >= 8) break;
        if (seen.has(item.slug)) continue;
        seen.add(item.slug);
        similarWorks.push(item);
      }
    }
  }

  const siteUrl = resolveSiteUrl();
  const breadcrumbCategories =
    product.categoryBreadcrumb?.length > 0
      ? product.categoryBreadcrumb
      : product.categories[0]
        ? [product.categories[0]]
        : [];
  const breadcrumbItems = [
    { label: "Trang chủ", href: "/" },
    ...breadcrumbCategories.map((cat) => ({ label: cat.name, href: `/danh-muc/${cat.slug}` })),
    { label: product.name }
  ];
  const breadcrumbJsonLd = buildBreadcrumbJsonLd(siteUrl, [
    { name: "Trang chủ", path: "/" },
    ...breadcrumbCategories.map((cat) => ({ name: cat.name, path: `/danh-muc/${cat.slug}` })),
    { name: product.name, path: `/san-pham/${product.slug}` }
  ]);
  const productJsonLd = buildProductJsonLd(siteUrl, product, settings, reviews);

  // BR-SEO-84 & BR-SEO-86: Pre-compute Next Image optimization props on the server so PDP
  // delivers AVIF/WebP /_next/image srcSet + priority without shipping next/image client JS.
  // Align initial LCP priority image with the variant selected by ?bien-the=<SKU> (or first in-stock variant).
  const initialVariant =
    (initialSku
      ? product.variants.find((v) => v.sku.toLowerCase() === initialSku.toLowerCase())
      : undefined) ??
    product.variants.find((v) => v.availability === "in_stock") ??
    product.variants[0] ??
    null;
  const rawImages = product.images ?? [];
  const initialLcpImageIdx = (() => {
    if (rawImages.length === 0) return -1;
    if (!initialVariant) return 0;
    const variantIdx = rawImages.findIndex((img) => img.variantId === initialVariant.id);
    if (variantIdx >= 0) return variantIdx;
    const generalIdx = rawImages.findIndex((img) => img.variantId == null);
    return generalIdx >= 0 ? generalIdx : 0;
  })();

  const optimizedGallery = rawImages.map((item, idx) => {
    const url = item.image.url;
    const alt = item.image.alt || product.name;
    const thumbAlt = item.image.alt || `${product.name} - góc ${idx + 1}`;
    const width = toNumber(item.image.width) || 960;
    const height = toNumber(item.image.height) || 720;
    const main = url
      ? getImageProps({
          src: url,
          alt,
          width,
          height,
          sizes: "(max-width: 1024px) 100vw, 50vw",
          priority: idx === initialLcpImageIdx,
          className: "aspect-[4/3] w-full object-cover"
        }).props
      : null;
    const thumb = url
      ? getImageProps({
          src: url,
          alt: thumbAlt,
          width: 80,
          height: 60,
          sizes: "80px",
          className: "h-16 w-20 object-cover"
        }).props
      : null;
    return {
      url: url ?? "",
      variantId: item.variantId ?? null,
      alt,
      thumbAlt,
      mainProps: main,
      thumbProps: thumb
    };
  });

  const variantDisplay = Object.fromEntries(
    product.variants.map((variant) => {
      const effective = toNumber(variant.price.effectivePriceVnd);
      const original =
        variant.price.originalPriceVnd != null ? toNumber(variant.price.originalPriceVnd) : null;
      return [
        variant.id,
        {
          effectivePriceVnd: effective,
          originalPriceVnd: original,
          effectivePriceFormatted: formatVnd(effective),
          originalPriceFormatted: original !== null ? formatVnd(original) : null,
          availabilityText: availabilityLabel(variant.availability),
          attributes: variant.attributes.map((attr) => ({
            code: attr.code,
            name: attr.name,
            formatted: formatAttributeValue(attr)
          }))
        }
      ];
    })
  );

  return (
    <div className="space-y-10">
      <meta property="og:type" content="product" />
      <JsonLdScript id="jsonld-breadcrumb" data={breadcrumbJsonLd} />
      <JsonLdScript id="jsonld-product" data={productJsonLd} />
      <Breadcrumbs items={breadcrumbItems} />

      <ProductDetailClient
        product={product}
        gallery={optimizedGallery}
        variantDisplay={variantDisplay}
        initialSku={initialSku}
        zaloUrl={settings?.site?.zaloUrl}
        hotline={settings?.site?.hotline}
        headerSlot={
          <div>
            <p className="text-xs font-semibold uppercase tracking-wider text-[#7C2D12]">
              {product.type.name}
            </p>
            <h1 className="mt-1 text-2xl font-bold text-[#1C1917] sm:text-3xl">{product.name}</h1>
            {product.subtitle ? (
              <p className="mt-1 text-base text-[#57534E]">{product.subtitle}</p>
            ) : null}
          </div>
        }
        footerSlot={
          <>
            <div className="grid gap-3 border-t border-[#EFE7DB] pt-4 text-sm sm:grid-cols-2">
              {product.material ? (
                <div className="rounded-lg bg-[#FAF7F2] p-3">
                  <p className="text-xs text-[#57534E]">Chất liệu</p>
                  <Link
                    href={`/chat-lieu/${product.material.slug}`}
                    className="font-semibold text-[#7C2D12] hover:underline"
                  >
                    {product.material.name}
                  </Link>
                </div>
              ) : null}
              {product.artisan ? (
                <div className="rounded-lg bg-[#FAF7F2] p-3">
                  <p className="text-xs text-[#57534E]">Nghệ nhân</p>
                  <Link
                    href={`/nghe-nhan/${product.artisan.slug}`}
                    className="font-semibold text-[#7C2D12] hover:underline"
                  >
                    {product.artisan.name}
                  </Link>
                </div>
              ) : null}
            </div>

            {product.shortDescription ? (
              <p className="text-sm leading-relaxed text-[#57534E]">{product.shortDescription}</p>
            ) : null}
          </>
        }
      />

      {allSold && similarWorks.length > 0 ? (
        <section
          aria-labelledby="similar-works-heading"
          data-testid="sold-similar-works"
          className="space-y-4"
        >
          <h2 id="similar-works-heading" className="text-2xl font-bold text-[#1C1917]">
            Tác phẩm tương tự còn hàng
          </h2>
          <ProductListTracker
            listId="pdp:similar-sold"
            listName="Tác phẩm tương tự còn hàng"
            items={similarWorks.map((item, index) => ({
              itemId: item.slug,
              itemName: item.name,
              price: toNumber(item.price.effectivePriceVnd),
              quantity: 1,
              index
            }))}
          />
          <div className="grid gap-5 sm:grid-cols-2 lg:grid-cols-4">
            {similarWorks.map((item, index) => (
              <ProductCard
                key={item.slug}
                product={item}
                listId="pdp:similar-sold"
                listName="Tác phẩm tương tự còn hàng"
                index={index}
              />
            ))}
          </div>
        </section>
      ) : null}

      <div className="grid gap-8 lg:grid-cols-3">
        <section
          aria-labelledby="pdp-description-heading"
          className="space-y-6 rounded-2xl border border-[#DFD6C8] bg-white p-6 lg:col-span-2"
        >
          <h2 id="pdp-description-heading" className="text-xl font-bold text-[#1C1917]">
            Giới thiệu tác phẩm
          </h2>
          <RichHtml html={product.descriptionHtml} />

          {product.careHtml ? (
            <div className="border-t border-[#EFE7DB] pt-6">
              <h3 className="text-lg font-bold text-[#1C1917]">Cách dùng &amp; bảo quản</h3>
              <div className="mt-3">
                <RichHtml html={product.careHtml} />
              </div>
            </div>
          ) : null}

          {product.originNote ? (
            <div className="rounded-lg bg-[#FAF7F2] p-4 text-sm text-[#57534E]">
              <strong className="text-[#1C1917]">Ghi chú xuất xứ:</strong> {product.originNote}
            </div>
          ) : null}
        </section>

        <aside aria-labelledby="pdp-specs-heading" className="space-y-6">
          <div className="rounded-2xl border border-[#DFD6C8] bg-white p-6">
            <h2 id="pdp-specs-heading" className="text-xl font-bold text-[#1C1917]">
              Thông số sản phẩm
            </h2>
            <dl className="mt-4 divide-y divide-[#EFE7DB] text-sm">
              <div className="flex justify-between gap-3 py-2">
                <dt className="text-[#57534E]">Loại sản phẩm</dt>
                <dd className="font-medium text-[#1C1917]">{product.type.name}</dd>
              </div>
              {product.material ? (
                <div className="flex justify-between gap-3 py-2">
                  <dt className="text-[#57534E]">Chất liệu</dt>
                  <dd>
                    <Link
                      href={`/chat-lieu/${product.material.slug}`}
                      className="font-medium text-[#7C2D12] hover:underline"
                    >
                      {product.material.name}
                    </Link>
                  </dd>
                </div>
              ) : null}
              {product.artisan ? (
                <div className="flex justify-between gap-3 py-2">
                  <dt className="text-[#57534E]">Nghệ nhân</dt>
                  <dd>
                    <Link
                      href={`/nghe-nhan/${product.artisan.slug}`}
                      className="font-medium text-[#7C2D12] hover:underline"
                    >
                      {product.artisan.name}
                    </Link>
                  </dd>
                </div>
              ) : null}
              {product.attributes.map((attr) => (
                <div key={attr.code} className="flex justify-between gap-3 py-2">
                  <dt className="text-[#57534E]">{attr.name}</dt>
                  <dd className="text-right font-medium text-[#1C1917]">
                    {formatAttributeValue(attr)}
                  </dd>
                </div>
              ))}
            </dl>
          </div>

          {product.categories.length > 0 ? (
            <div className="rounded-2xl border border-[#DFD6C8] bg-white p-6">
              <h2 className="text-base font-bold text-[#1C1917]">Danh mục liên quan</h2>
              <div className="mt-3 flex flex-wrap gap-2">
                {product.categories.map((cat) => (
                  <Link
                    key={cat.slug}
                    href={`/danh-muc/${cat.slug}`}
                    className="rounded-full border border-[#DFD6C8] bg-[#FAF7F2] px-3 py-1 text-xs font-medium text-[#1C1917] hover:border-[#7C2D12] hover:text-[#7C2D12]"
                  >
                    {cat.name}
                  </Link>
                ))}
              </div>
            </div>
          ) : null}

          {product.collections && product.collections.length > 0 ? (
            <div className="rounded-2xl border border-[#DFD6C8] bg-white p-6">
              <h2 className="text-base font-bold text-[#1C1917]">Bộ sưu tập</h2>
              <div className="mt-3 flex flex-wrap gap-2">
                {product.collections.map((col) => (
                  <Link
                    key={col.slug}
                    href={`/bo-suu-tap/${col.slug}`}
                    className="rounded-full border border-[#DFD6C8] bg-[#FAF7F2] px-3 py-1 text-xs font-medium text-[#1C1917] hover:border-[#7C2D12] hover:text-[#7C2D12]"
                  >
                    {col.name}
                  </Link>
                ))}
              </div>
            </div>
          ) : null}
        </aside>
      </div>

      {product.material?.summary || product.material?.excerpt || product.artisan?.summary || product.artisan?.excerpt ? (
        <div className="grid gap-6 md:grid-cols-2">
          {product.material && (product.material.summary || product.material.excerpt) ? (
            <section
              aria-labelledby="pdp-material-summary-heading"
              data-testid="pdp-material-summary"
              className="flex flex-col justify-between rounded-2xl border border-[#DFD6C8] bg-white p-6"
            >
              <div className="space-y-2">
                <h2 id="pdp-material-summary-heading" className="text-lg font-bold text-[#1C1917]">
                  Về chất liệu {product.material.name}
                </h2>
                {product.material.summary ? (
                  <p className="text-sm font-medium text-[#1C1917]">{product.material.summary}</p>
                ) : null}
                {product.material.excerpt && product.material.excerpt !== product.material.summary ? (
                  <p className="text-sm leading-relaxed text-[#57534E]">{product.material.excerpt}</p>
                ) : null}
              </div>
              <div className="mt-4">
                <Link
                  href={`/chat-lieu/${product.material.slug}`}
                  className="text-sm font-semibold text-[#7C2D12] hover:underline"
                >
                  Tìm hiểu chất liệu {product.material.name}
                </Link>
              </div>
            </section>
          ) : null}

          {product.artisan && (product.artisan.summary || product.artisan.excerpt) ? (
            <section
              aria-labelledby="pdp-artisan-summary-heading"
              data-testid="pdp-artisan-summary"
              className="flex flex-col justify-between rounded-2xl border border-[#DFD6C8] bg-white p-6"
            >
              <div className="space-y-2">
                <h2 id="pdp-artisan-summary-heading" className="text-lg font-bold text-[#1C1917]">
                  Về nghệ nhân {product.artisan.name}
                </h2>
                {product.artisan.summary ? (
                  <p className="text-sm font-medium text-[#1C1917]">{product.artisan.summary}</p>
                ) : null}
                {product.artisan.excerpt && product.artisan.excerpt !== product.artisan.summary ? (
                  <p className="text-sm leading-relaxed text-[#57534E]">{product.artisan.excerpt}</p>
                ) : null}
              </div>
              <div className="mt-4">
                <Link
                  href={`/nghe-nhan/${product.artisan.slug}`}
                  className="text-sm font-semibold text-[#7C2D12] hover:underline"
                >
                  Xem hồ sơ nghệ nhân {product.artisan.name}
                </Link>
              </div>
            </section>
          ) : null}
        </div>
      ) : null}

      <ProductReviewsSection
        reviews={reviews}
        productSlug={product.slug}
        currentPage={reviewPage}
      />

      <RelatedArticles
        articles={product.relatedArticles}
        heading="Bài viết kiến thức liên quan"
        headingId="pdp-related-articles-heading"
      />

      {product.relatedProducts.length > 0 ? (
        <section
          aria-labelledby="pdp-related-heading"
          className="rounded-2xl border border-[#DFD6C8] bg-white p-6"
        >
          <h2 id="pdp-related-heading" className="text-xl font-bold text-[#1C1917]">
            Sản phẩm liên quan
          </h2>
          <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            {product.relatedProducts.map((rel) => (
              <Link
                key={rel.slug}
                href={`/san-pham/${rel.slug}`}
                className="rounded-lg border border-[#EFE7DB] bg-[#FAF7F2] p-4 font-medium text-[#1C1917] hover:border-[#7C2D12] hover:text-[#7C2D12]"
              >
                {rel.name}
              </Link>
            ))}
          </div>
        </section>
      ) : null}
    </div>
  );
}
