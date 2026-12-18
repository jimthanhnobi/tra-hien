import type { Metadata } from "next";
import { getImageProps } from "next/image";
import Link from "next/link";
import { notFound } from "next/navigation";
import {
  Award,
  BadgeCheck,
  ChevronRight,
  FolderOpen,
  HeartHandshake,
  PhoneCall,
  ShieldCheck,
  Sparkles
} from "@/components/ui/store-icons";
import {
  assertFoundOrThrow,
  getPublicSettings,
  getStoreNavigation,
  getStoreProductDetail,
  getStoreProductReviews,
  getStoreProducts
} from "@/lib/server-api";
import { resolveBrandName, resolveSiteUrl } from "@/lib/seo/config";
import { buildProductTitle, buildStoreMetadata, stripHtmlToText } from "@/lib/seo/metadata";
import { buildBreadcrumbJsonLd, buildProductJsonLd } from "@/lib/seo/jsonld";
import { availabilityLabel, formatAttributeValue, formatVnd, toNumber } from "@/lib/format";
import { getProductReviewVideo } from "@/lib/product-videos";
import { Breadcrumbs } from "@/components/breadcrumbs";
import { toSafeHttpsUrl, toSafeTelHref } from "@/components/floating-contact-dock";
import { JsonLdScript } from "@/components/json-ld";
import { PdpContentTabs } from "@/components/pdp-content-tabs";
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

  const [productRes, settings, reviewsRes, navigation] = await Promise.all([
    getStoreProductDetail(slug),
    getPublicSettings(),
    getStoreProductReviews(slug, reviewPage, 10),
    getStoreNavigation()
  ]);

  const product = assertFoundOrThrow(productRes, `sản phẩm ${slug}`, notFound);
  const brandName = resolveBrandName(settings);
  const reviews = reviewsRes.status === 200 ? reviewsRes.data : null;
  const allSold =
    product.variants.length > 0 && product.variants.every((v) => v.availability === "sold");
  const sidebarCategories =
    navigation?.categories && navigation.categories.length > 0
      ? navigation.categories.slice(0, 10).map((c) => ({ slug: c.slug, name: c.name }))
      : product.categories.slice(0, 10).map((c) => ({ slug: c.slug, name: c.name }));
  const hotline = settings?.site?.hotline?.trim() || null;
  const safeTelHref = toSafeTelHref(hotline);
  const safeZaloUrl = toSafeHttpsUrl(settings?.site?.zaloUrl);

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
    const width = toNumber(item.image.width) || 800;
    const height = toNumber(item.image.height) || 800;
    const main = url
      ? getImageProps({
          src: url,
          alt,
          width,
          height,
          sizes: "(max-width: 768px) 100vw, (max-width: 1024px) 50vw, 440px",
          priority: idx === initialLcpImageIdx,
          className: "aspect-square w-full object-cover"
        }).props
      : null;
    const thumb = url
      ? getImageProps({
          src: url,
          alt: thumbAlt,
          width: 72,
          height: 72,
          sizes: "72px",
          className: "h-[72px] w-[72px] object-cover"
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

  const productSpecAttributes = product.attributes.map((attr) => ({
    code: attr.code,
    name: attr.name,
    formatted: formatAttributeValue(attr)
  }));
  const reviewVideo = getProductReviewVideo(product);
  const videoThumbProps = getImageProps({
    src: reviewVideo.posterSrc,
    alt: reviewVideo.title,
    width: 72,
    height: 72,
    sizes: "72px",
    className: "h-[72px] w-[72px] object-cover transition-transform duration-300 group-hover:scale-105"
  }).props;
  const videoPosterSrc = getImageProps({
    src: reviewVideo.posterSrc,
    alt: reviewVideo.title,
    width: 640,
    height: 360,
    sizes: "(max-width: 768px) 100vw, 640px"
  }).props.src;
  const reviewCount = reviews ? toNumber(reviews.aggregate.count) : 0;
  const lcpMainProps = initialLcpImageIdx >= 0 ? optimizedGallery[initialLcpImageIdx]?.mainProps : null;
  const staticSpecsSlot = (
    <>
      {product.material ? (
        <div className="th-pdp-spec-row">
          <dt>Chất liệu</dt>
          <dd>
            <Link href={`/chat-lieu/${product.material.slug}`} className="text-[#1F1E1C] transition-colors hover:text-[#8A4B16]">
              {product.material.name}
            </Link>
          </dd>
        </div>
      ) : null}
      {product.artisan ? (
        <div className="th-pdp-spec-row">
          <dt>Nghệ nhân chế tác</dt>
          <dd>
            <Link href={`/nghe-nhan/${product.artisan.slug}`} className="text-[#1F1E1C] transition-colors hover:text-[#8A4B16]">
              {product.artisan.name}
            </Link>
          </dd>
        </div>
      ) : null}
    </>
  );
  const videoThumbContent = (
    <>
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img {...videoThumbProps} alt={reviewVideo.title} />
      <span aria-hidden="true" className="absolute inset-0 flex items-center justify-center bg-[#140D09]/45">
        <span className="flex h-7 w-7 items-center justify-center rounded-full border border-[#E5C787]/85 bg-[#1F1510]/85 text-[#FBF1DC]">
          <svg viewBox="0 0 24 24" fill="currentColor" className="ml-0.5 h-3.5 w-3.5" aria-hidden="true">
            <polygon points="6 3 20 12 6 21 6 3" />
          </svg>
        </span>
      </span>
      <span aria-hidden="true" className="absolute inset-x-0 bottom-0 bg-[#1F1510]/85 py-0.5 text-center text-[9px] font-bold uppercase tracking-[0.12em] text-[#FBF1DC]">
        VIDEO
      </span>
    </>
  );

  const titleSlot = (
    <h1 className="font-serif-store text-[22px] font-bold leading-snug text-[#1F1E1C] sm:text-[25px]">
      {product.name}
    </h1>
  );
  const brandRowSlot = (
    <div className="th-pdp-spec-row">
      <dt>Đơn vị phân phối</dt>
      <dd>{brandName}</dd>
    </div>
  );
  const pdpProduct = {
    name: product.name,
    slug: product.slug,
    variants: product.variants.map((v) => ({
      id: v.id,
      sku: v.sku,
      name: v.name ?? null,
      availability: v.availability,
      lowStock: Boolean(v.lowStock),
      effectivePriceVnd: v.price.effectivePriceVnd
    }))
  };

  return (
    <div className="space-y-8">
      {lcpMainProps?.src ? (
        <link
          rel="preload"
          as="image"
          href={lcpMainProps.src}
          imageSrcSet={lcpMainProps.srcSet}
          imageSizes={lcpMainProps.sizes}
          fetchPriority="high"
        />
      ) : null}
      <meta property="og:type" content="product" />
      <JsonLdScript id="jsonld-breadcrumb" data={breadcrumbJsonLd} />
      <JsonLdScript id="jsonld-product" data={productJsonLd} />
      <Breadcrumbs items={breadcrumbItems} />

      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_260px] lg:items-start">
        <ProductDetailClient
          product={pdpProduct}
          gallery={optimizedGallery}
          variantDisplay={variantDisplay}
          productSpecAttributes={productSpecAttributes}
          brandName={brandName}
          initialSku={initialSku}
          zaloUrl={safeZaloUrl}
          telHref={safeTelHref}
          hotline={hotline}
          reviewVideo={reviewVideo}
          videoThumbContent={videoThumbContent}
          staticSpecsSlot={staticSpecsSlot}
          titleSlot={titleSlot}
          brandRowSlot={brandRowSlot}
        />

        <aside aria-label="Danh mục và cam kết bán hàng" className="space-y-4">
          {sidebarCategories.length > 0 ? (
            <div
              data-testid="pdp-sidebar-categories"
              className="th-sidebar-card hidden lg:block"
            >
              <h2 className="th-sidebar-header store-widget-header px-4 py-2.5 text-[12.5px] font-bold uppercase tracking-[0.08em]">
                DANH MỤC SẢN PHẨM
              </h2>
              <div className="th-sidebar-body p-2.5">
                <ul className="th-sidebar-list">
                  {sidebarCategories.map((cat) => (
                    <li key={cat.slug}>
                      <Link href={`/danh-muc/${cat.slug}`} className="th-sidebar-item">
                        <span className="flex min-w-0 items-center gap-2.5">
                          <span aria-hidden="true" className="th-sidebar-bullet" />
                          <span className="truncate">{cat.name}</span>
                        </span>
                      </Link>
                    </li>
                  ))}
                </ul>
              </div>
            </div>
          ) : null}

          <div className="store-trust-box rounded-none p-4" data-testid="pdp-trust-box">
            <h2 className="store-trust-header pb-2 text-center text-[13px] font-bold uppercase tracking-[0.1em]">
              CAM KẾT
            </h2>
            <ul className="mt-3 grid grid-cols-2 gap-x-3 gap-y-2.5 text-[11px] font-semibold uppercase tracking-wide text-[#1F1E1C] lg:block lg:space-y-2.5 lg:text-[12px]">
              <li className="flex items-center gap-2.5">
                <ShieldCheck className="store-trust-icon h-4 w-4 shrink-0" aria-hidden="true" />
                <span>SẢN PHẨM CHÍNH HÃNG</span>
              </li>
              <li className="flex items-center gap-2.5">
                <BadgeCheck className="store-trust-icon h-4 w-4 shrink-0" aria-hidden="true" />
                <span>GIÁ LUÔN TỐT</span>
              </li>
              <li className="flex items-center gap-2.5">
                <Award className="store-trust-icon h-4 w-4 shrink-0" aria-hidden="true" />
                <span>BÁN HÀNG CHUYÊN NGHIỆP</span>
              </li>
              <li className="flex items-center gap-2.5">
                <HeartHandshake className="store-trust-icon h-4 w-4 shrink-0" aria-hidden="true" />
                <span>HẬU MÃI CHU ĐÁO</span>
              </li>
            </ul>
          </div>

          <div className="th-sidebar-card">
            <h2 className="th-sidebar-header store-widget-header px-3.5 py-2.5 text-[12.5px] font-bold uppercase tracking-[0.08em]">
              TRỢ GIÚP BÁN HÀNG
            </h2>
            <div className="flex flex-wrap items-center justify-between gap-2.5 p-3.5 text-sm lg:block lg:space-y-2.5">
              {hotline && safeTelHref ? (
                <a
                  href={safeTelHref}
                  className="flex items-center gap-2 font-bold text-[#DF0000] transition-colors hover:text-[var(--primary)]"
                >
                  <PhoneCall className="h-4 w-4 shrink-0 text-[var(--primary)]" aria-hidden="true" />
                  <span>{hotline}</span>
                </a>
              ) : null}
              {safeZaloUrl ? (
                <a
                  href={safeZaloUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex w-auto items-center justify-center rounded-[2px] border border-[var(--primary)] bg-white px-4 py-2 text-xs font-bold uppercase tracking-wide text-[var(--primary)] transition-colors hover:bg-[var(--primary)] hover:text-white lg:w-full"
                >
                  Tư vấn qua Zalo
                </a>
              ) : !hotline ? (
                <Link
                  href="/trang/lien-he"
                  className="inline-flex w-auto items-center justify-center rounded-[2px] border border-[var(--primary)] bg-white px-4 py-2 text-xs font-bold uppercase tracking-wide text-[var(--primary)] transition-colors hover:bg-[var(--primary)] hover:text-white lg:w-full"
                >
                  Liên hệ tư vấn
                </Link>
              ) : null}
              {settings?.site?.openingHours ? (
                <p className="w-full text-xs text-[#474747]">Giờ mở cửa: {settings.site.openingHours}</p>
              ) : null}
            </div>
          </div>
        </aside>
      </div>

      {allSold && similarWorks.length > 0 ? (
        <section
          aria-labelledby="similar-works-heading"
          data-testid="sold-similar-works"
          className="space-y-4"
        >
          <h2 id="similar-works-heading" className="text-xl font-bold uppercase tracking-wide text-[#3B1F11]">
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

      <PdpContentTabs
        defaultTab={reviewPage > 1 ? "reviews" : "description"}
        reviewCount={reviewCount}
        descriptionSlot={
          <div className="space-y-6">
            <RichHtml html={product.descriptionHtml} />

            <section
              aria-labelledby="pdp-desc-video-heading"
              data-testid="pdp-desc-video-section"
              className="space-y-3 border border-[var(--s-line)] bg-[var(--s-surface-warm)] p-4 sm:p-5"
            >
              <div className="flex flex-wrap items-baseline justify-between gap-2 border-b border-[var(--s-line)] pb-2.5">
                <h3
                  id="pdp-desc-video-heading"
                  className="font-serif-store text-base font-bold text-[var(--primary)] sm:text-lg"
                >
                  Video review &amp; thưởng trà thực tế
                </h3>
                <span className="text-xs text-[var(--s-muted)]">
                  {reviewVideo.channelName} · {reviewVideo.durationLabel}
                </span>
              </div>
              <div className="relative aspect-video w-full overflow-hidden bg-[#18110D]">
                <video
                  src={reviewVideo.videoSrc}
                  poster={videoPosterSrc}
                  controls
                  playsInline
                  preload="none"
                  aria-label={reviewVideo.title}
                  className="h-full w-full object-cover"
                  data-testid="pdp-desc-video-video"
                />
              </div>
              <p className="text-sm leading-relaxed text-[var(--s-body)]">
                {reviewVideo.summary}
              </p>
            </section>

            {product.careHtml ? (
              <div className="border-t border-[#EAEAEA] pt-6">
                <h3 className="text-base font-bold text-[#0A0A0A]">Cách dùng &amp; bảo quản</h3>
                <div className="mt-3">
                  <RichHtml html={product.careHtml} />
                </div>
              </div>
            ) : null}

            {product.originNote ? (
              <div className="rounded-none border border-[#EAEAEA] bg-[#FAF6F0] p-4 text-sm text-[#474747]">
                <strong className="text-[#0A0A0A]">Ghi chú xuất xứ:</strong> {product.originNote}
              </div>
            ) : null}

            {product.categories.length > 0 || (product.collections && product.collections.length > 0) ? (
              <div
                data-testid="pdp-taxonomy-highlight"
                className="rounded-[2px] border border-[#DECBA8] border-l-[3px] border-l-[var(--primary)] bg-gradient-to-r from-[#FDF9F0] via-[#F9F0DF] to-[#FCFBF7] px-4 py-4 shadow-[0_2px_10px_rgba(59,31,17,0.04)] sm:px-5"
              >
                <div className="space-y-3">
                  {product.categories.length > 0 ? (
                    <div className="flex flex-wrap items-center gap-2.5">
                      <span className="inline-flex items-center gap-1.5 text-[11.5px] font-bold uppercase tracking-[0.08em] text-[#8A4B16]">
                        <FolderOpen className="h-4 w-4 shrink-0 text-[#9E661F]" aria-hidden="true" />
                        Danh mục liên quan:
                      </span>
                      <div className="flex flex-wrap items-center gap-2">
                        {product.categories.map((cat) => (
                          <Link
                            key={cat.slug}
                            href={`/danh-muc/${cat.slug}`}
                            className="inline-flex items-center gap-1.5 rounded-full border border-[#C9A461]/85 bg-white px-3.5 py-1.5 text-[12.5px] font-semibold text-[#3B1F11] shadow-[0_1px_4px_rgba(59,31,17,0.06)] transition-all hover:-translate-y-[1px] hover:border-[var(--primary)] hover:bg-[var(--primary)] hover:text-[#FAF3E6]"
                          >
                            <span>{cat.name}</span>
                            <ChevronRight className="h-3.5 w-3.5 opacity-70" aria-hidden="true" />
                          </Link>
                        ))}
                      </div>
                    </div>
                  ) : null}

                  {product.collections && product.collections.length > 0 ? (
                    <div
                      className={`flex flex-wrap items-center gap-2.5${
                        product.categories.length > 0 ? " border-t border-[#E6D6B8]/70 pt-3" : ""
                      }`}
                    >
                      <span className="inline-flex items-center gap-1.5 text-[11.5px] font-bold uppercase tracking-[0.08em] text-[#8A4B16]">
                        <Sparkles className="h-4 w-4 shrink-0 text-[#9E661F]" aria-hidden="true" />
                        Bộ sưu tập:
                      </span>
                      <div className="flex flex-wrap items-center gap-2">
                        {product.collections.map((col) => (
                          <Link
                            key={col.slug}
                            href={`/bo-suu-tap/${col.slug}`}
                            className="inline-flex items-center gap-1.5 rounded-full border border-[#C9A461] bg-gradient-to-r from-[#FFFDF8] to-[#FAF0DC] px-3.5 py-1.5 text-[12.5px] font-semibold text-[#3B1F11] shadow-[0_1px_4px_rgba(59,31,17,0.06)] transition-all hover:-translate-y-[1px] hover:border-[var(--primary)] hover:bg-none hover:bg-[var(--primary)] hover:text-[#FAF3E6]"
                          >
                            <span>{col.name}</span>
                            <ChevronRight className="h-3.5 w-3.5 opacity-70" aria-hidden="true" />
                          </Link>
                        ))}
                      </div>
                    </div>
                  ) : null}
                </div>
              </div>
            ) : null}
          </div>
        }
        reviewsSlot={
          <ProductReviewsSection
            reviews={reviews}
            productSlug={product.slug}
            currentPage={reviewPage}
            embeddedInTab
          />
        }
      />

      {product.material?.summary || product.material?.excerpt || product.artisan?.summary || product.artisan?.excerpt ? (
        <div className="grid gap-6 md:grid-cols-2">
          {product.material && (product.material.summary || product.material.excerpt) ? (
            <section
              aria-labelledby="pdp-material-summary-heading"
              data-testid="pdp-material-summary"
              className="flex flex-col justify-between rounded-none border border-[#EAEAEA] bg-white p-6"
            >
              <div className="space-y-2">
                <h2 id="pdp-material-summary-heading" className="text-lg font-bold text-[#0A0A0A]">
                  Về chất liệu {product.material.name}
                </h2>
                {product.material.summary ? (
                  <p className="text-sm font-medium text-[#0A0A0A]">{product.material.summary}</p>
                ) : null}
                {product.material.excerpt && product.material.excerpt !== product.material.summary ? (
                  <p className="text-sm leading-relaxed text-[#474747]">{product.material.excerpt}</p>
                ) : null}
              </div>
              <div className="mt-4">
                <Link
                  href={`/chat-lieu/${product.material.slug}`}
                  className="text-sm font-semibold text-[#3B1F11] transition-colors hover:text-[#8A4B16]"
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
              className="flex flex-col justify-between rounded-none border border-[#EAEAEA] bg-white p-6"
            >
              <div className="space-y-2">
                <h2 id="pdp-artisan-summary-heading" className="text-lg font-bold text-[#0A0A0A]">
                  Về nghệ nhân {product.artisan.name}
                </h2>
                {product.artisan.summary ? (
                  <p className="text-sm font-medium text-[#0A0A0A]">{product.artisan.summary}</p>
                ) : null}
                {product.artisan.excerpt && product.artisan.excerpt !== product.artisan.summary ? (
                  <p className="text-sm leading-relaxed text-[#474747]">{product.artisan.excerpt}</p>
                ) : null}
              </div>
              <div className="mt-4">
                <Link
                  href={`/nghe-nhan/${product.artisan.slug}`}
                  className="text-sm font-semibold text-[#3B1F11] transition-colors hover:text-[#8A4B16]"
                >
                  Xem hồ sơ nghệ nhân {product.artisan.name}
                </Link>
              </div>
            </section>
          ) : null}
        </div>
      ) : null}

      <RelatedArticles
        articles={product.relatedArticles}
        heading="Bài viết kiến thức liên quan"
        headingId="pdp-related-articles-heading"
      />

      {product.relatedProducts.length > 0 ? (
        <section
          aria-labelledby="pdp-related-heading"
          className="rounded-none border border-[#EAEAEA] bg-white p-6"
        >
          <h2
            id="pdp-related-heading"
            className="border-b border-[#EAEAEA] pb-3 text-lg font-bold uppercase tracking-wide text-[#3B1F11]"
          >
            Sản phẩm tương tự
          </h2>
          <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            {product.relatedProducts.map((rel) => (
              <Link
                key={rel.slug}
                href={`/san-pham/${rel.slug}`}
                className="rounded-none border border-[#EAEAEA] bg-[#FAF6F0] p-4 text-sm font-medium text-[#0A0A0A] transition-colors hover:border-[#3B1F11] hover:text-[#3B1F11]"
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
