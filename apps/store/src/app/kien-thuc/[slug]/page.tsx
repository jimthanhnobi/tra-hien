import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { StoreImage } from "@/components/store-image";
import { assertFoundOrThrow, getPublicSettings, getStoreArticle } from "@/lib/server-api";
import { resolveSiteUrl } from "@/lib/seo/config";
import { buildStoreMetadata, trimWordsToLimit } from "@/lib/seo/metadata";
import { buildBlogPostingJsonLd, buildBreadcrumbJsonLd } from "@/lib/seo/jsonld";
import { availabilityLabel, formatDateVn, formatVnd, toNumber } from "@/lib/format";
import { Breadcrumbs } from "@/components/breadcrumbs";
import { JsonLdScript } from "@/components/json-ld";
import { RichHtml } from "@/components/rich-html";

export const dynamic = "force-dynamic";

export async function generateMetadata({
  params
}: {
  params: Promise<{ slug: string }>;
}): Promise<Metadata> {
  const { slug } = await params;
  const [res, settings] = await Promise.all([
    getStoreArticle(slug),
    getPublicSettings()
  ]);
  if (!res.data) return { title: "Bài viết không tồn tại", robots: { index: false, follow: false } };
  const { article } = res.data;
  return buildStoreMetadata({
    title: res.data.seoTitle?.trim() || trimWordsToLimit(article.title, 60),
    description: res.data.seoDescription || article.excerpt,
    canonicalPath: `/kien-thuc/${slug}`,
    explicitCanonical: res.data.canonicalUrl,
    entityIndexable: res.data.indexable && !res.data.robotsNoindex,
    keepSelfCanonicalWhenNoindex: true,
    ogType: "article",
    ogImageUrl: res.data.ogUrl || res.data.coverUrl || null,
    ogBadge: article.category?.name || "Kiến thức trà",
    publishedTime: article.publishedAt,
    modifiedTime: res.data.updatedAt,
    settings
  });
}

export default async function ArticleDetailPage({
  params
}: {
  params: Promise<{ slug: string }>;
}) {
  const { slug } = await params;
  const [res, settings] = await Promise.all([
    getStoreArticle(slug),
    getPublicSettings()
  ]);
  const data = assertFoundOrThrow(res, `bài viết ${slug}`, notFound);
  const { article } = data;
  const embeddedById = new Map((data.embeddedProducts ?? []).map((p) => [p.productId, p]));
  const siteUrl = resolveSiteUrl();
  const breadcrumbJsonLd = buildBreadcrumbJsonLd(siteUrl, [
    { name: "Trang chủ", path: "/" },
    { name: "Kiến thức trà", path: "/kien-thuc" },
    ...(article.category
      ? [{ name: article.category.name, path: `/kien-thuc/chuyen-muc/${article.category.slug}` }]
      : []),
    { name: article.title, path: `/kien-thuc/${slug}` }
  ]);
  const blogPostingJsonLd = buildBlogPostingJsonLd(siteUrl, data, settings);

  return (
    <article className="mx-auto max-w-3xl space-y-6">
      <JsonLdScript id="jsonld-breadcrumb" data={breadcrumbJsonLd} />
      <JsonLdScript id="jsonld-article" data={blogPostingJsonLd} />
      <Breadcrumbs
        items={[
          { label: "Trang chủ", href: "/" },
          { label: "Kiến thức trà", href: "/kien-thuc" },
          ...(article.category
            ? [{ label: article.category.name, href: `/kien-thuc/chuyen-muc/${article.category.slug}` }]
            : []),
          { label: article.title }
        ]}
      />

      <header className="space-y-3">
        {article.category ? (
          <Link
            href={`/kien-thuc/chuyen-muc/${article.category.slug}`}
            className="text-xs font-semibold uppercase tracking-wider text-[#7C2D12] hover:underline"
          >
            {article.category.name}
          </Link>
        ) : null}
        <h1 className="text-3xl font-bold leading-tight text-[#1C1917] sm:text-4xl">
          {article.title}
        </h1>
        {article.excerpt ? (
          <p className="text-base text-[#57534E]">{article.excerpt}</p>
        ) : null}
        <div className="flex flex-wrap items-center gap-4 border-y border-[#DFD6C8] py-3 text-sm text-[#57534E]">
          <span>
            Tác giả:{" "}
            <Link
              href={`/tac-gia/${article.author.slug}`}
              className="font-semibold text-[#7C2D12] hover:underline"
            >
              {article.author.name}
            </Link>
          </span>
          <span>
            Xuất bản:{" "}
            <time dateTime={article.publishedAt}>{formatDateVn(article.publishedAt)}</time>
          </span>
          {data.updatedAt ? (
            <span>
              Cập nhật: <time dateTime={data.updatedAt}>{formatDateVn(data.updatedAt)}</time>
            </span>
          ) : null}
        </div>
      </header>

      {data.coverUrl ? (
        <figure className="overflow-hidden rounded-2xl border border-[#DFD6C8] bg-[#F3EDE4]">
          <StoreImage
            src={data.coverUrl}
            alt={data.coverAlt || article.title}
            width={960}
            height={540}
            sizes="(max-width: 768px) 100vw, 768px"
            priority
            className="aspect-[16/9] w-full object-cover"
          />
        </figure>
      ) : null}

      <div className="space-y-6 rounded-2xl border border-[#DFD6C8] bg-white p-6 sm:p-8">
        {data.parts.map((part, idx) => {
          if (part.html) {
            return <RichHtml key={`html-${idx}`} html={part.html} />;
          }
          if (part.productId) {
            // BR-SEO-52: Render embedded active product card; auto-hide archived/unavailable product nodes.
            const embedded = embeddedById.get(part.productId);
            if (!embedded) return null;
            return (
              <aside
                key={`product-${idx}`}
                data-testid={`embedded-product-${embedded.slug}`}
                className="flex flex-col gap-4 rounded-xl border border-[#DFD6C8] bg-[#FAF7F2] p-4 sm:flex-row sm:items-center"
              >
                {embedded.cover?.url ? (
                  <Link
                    href={`/san-pham/${embedded.slug}`}
                    className="block h-24 w-28 shrink-0 overflow-hidden rounded-lg bg-[#EFE7DB]"
                  >
                    <StoreImage
                      src={embedded.cover.url}
                      alt={embedded.cover.alt || embedded.name}
                      width={toNumber(embedded.cover.width) || 224}
                      height={toNumber(embedded.cover.height) || 192}
                      sizes="112px"
                      className="h-full w-full object-cover"
                    />
                  </Link>
                ) : null}
                <div className="flex-1 space-y-1">
                  <p className="text-xs font-semibold uppercase tracking-wider text-[#7C2D12]">
                    Tác phẩm liên quan
                  </p>
                  <p className="font-semibold text-[#1C1917]">
                    <Link href={`/san-pham/${embedded.slug}`} className="hover:text-[#7C2D12]">
                      {embedded.name}
                    </Link>
                  </p>
                  <div className="flex flex-wrap items-center gap-3 text-sm">
                    <span className="font-bold text-[#7C2D12]">
                      {formatVnd(embedded.price.effectivePriceVnd)}
                    </span>
                    {embedded.price.originalPriceVnd ? (
                      <span className="text-xs text-[#57534E] line-through">
                        {formatVnd(embedded.price.originalPriceVnd)}
                      </span>
                    ) : null}
                    <span className="rounded-full bg-white px-2.5 py-0.5 text-xs font-medium text-[#1C1917]">
                      {availabilityLabel(embedded.availability)}
                    </span>
                  </div>
                </div>
                <Link
                  href={`/san-pham/${embedded.slug}`}
                  className="shrink-0 rounded-lg bg-[#7C2D12] px-4 py-2 text-center text-sm font-semibold text-white hover:bg-[#62220D]"
                >
                  Xem {embedded.name}
                </Link>
              </aside>
            );
          }
          return null;
        })}
      </div>
    </article>
  );
}
