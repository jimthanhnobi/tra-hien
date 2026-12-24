import type { Metadata } from "next";
import Link from "next/link";
import { StoreImage } from "@/components/store-image";
import { notFound } from "next/navigation";
import {
  assertFoundOrThrow,
  getPublicSettings,
  getStoreArticle,
  getStoreAuthor
} from "@/lib/server-api";
import { resolveBrandName, resolveSiteUrl } from "@/lib/seo/config";
import { buildMissingMetadata, appendBrandIfFits, buildStoreMetadata, stripHtmlToText } from "@/lib/seo/metadata";
import { buildBreadcrumbJsonLd, buildProfilePageJsonLd } from "@/lib/seo/jsonld";
import { toNumber } from "@/lib/format";
import { Breadcrumbs } from "@/components/breadcrumbs";
import {
  EditorialArticleCard,
  extractArticleCoverFromUnknown,
  type EditorialArticleCardItem
} from "@/components/editorial-article-card";
import { JsonLdScript } from "@/components/json-ld";
import { RichHtml } from "@/components/rich-html";

export const dynamic = "force-dynamic";

const PAGE_SIZE = 12;

export async function generateMetadata({
  params,
  searchParams
}: {
  params: Promise<{ slug: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}): Promise<Metadata> {
  const { slug } = await params;
  const raw = await searchParams;
  const rawPage = typeof raw.trang === "string" ? raw.trang : "1";
  const page = /^\d+$/.test(rawPage) && Number(rawPage) > 0 ? Number(rawPage) : 1;
  const [res, settings] = await Promise.all([
    // The same read as the page, so both get the same answer.
    getStoreAuthor(slug, page, PAGE_SIZE),
    getPublicSettings()
  ]);
  if (!res.data) return buildMissingMetadata(res, "Tác giả không tồn tại");
  const brand = resolveBrandName(settings);
  const desc = res.data.jobTitle
    ? `${res.data.name} – ${res.data.jobTitle} tại ${brand}.`
    : stripHtmlToText(res.data.bioHtml) || `Các bài viết của tác giả ${res.data.name} tại ${brand}.`;
  return buildStoreMetadata({
    title: appendBrandIfFits(res.data.name, brand, 60),
    description: desc,
    canonicalPath: `/tac-gia/${slug}`,
    page,
    ogType: "website",
    ogImageUrl: res.data.avatar?.url ?? null,
    ogImageWidth: res.data.avatar?.width ?? null,
    ogImageHeight: res.data.avatar?.height ?? null,
    ogBadge: "Tác giả",
    settings
  });
}

export default async function AuthorDetailPage({
  params,
  searchParams
}: {
  params: Promise<{ slug: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { slug } = await params;
  const raw = await searchParams;
  const rawPage = typeof raw.trang === "string" ? raw.trang : "1";
  const page = /^\d+$/.test(rawPage) && Number(rawPage) > 0 ? Number(rawPage) : 1;

  const res = await getStoreAuthor(slug, page, PAGE_SIZE);
  const author = assertFoundOrThrow(res, `tác giả ${slug}`, notFound);
  const articles = author.articles.items;
  const totalItems = toNumber(author.articles.totalItems);
  const totalPages = Math.max(1, Math.ceil(totalItems / PAGE_SIZE));
  if (page > totalPages) {
    notFound();
  }

  const enrichedArticles: EditorialArticleCardItem[] = await Promise.all(
    articles.map(async (article) => {
      const inlineCover = extractArticleCoverFromUnknown(article);
      if (inlineCover.coverUrl) {
        return {
          slug: article.slug,
          title: article.title,
          excerpt: article.excerpt,
          publishedAt: article.publishedAt,
          coverUrl: inlineCover.coverUrl,
          coverAlt: inlineCover.coverAlt ?? article.title,
          category: article.category
        };
      }
      const detail = await getStoreArticle(article.slug);
      return {
        slug: article.slug,
        title: article.title,
        excerpt: article.excerpt,
        publishedAt: article.publishedAt,
        coverUrl: detail.data?.coverUrl ?? null,
        coverAlt: detail.data?.coverAlt ?? article.title,
        category: article.category
      };
    })
  );

  const siteUrl = resolveSiteUrl();
  const breadcrumbJsonLd = buildBreadcrumbJsonLd(siteUrl, [
    { name: "Trang chủ", path: "/" },
    { name: "Kiến thức trà", path: "/kien-thuc" },
    { name: author.name, path: `/tac-gia/${slug}` }
  ]);
  const profileJsonLd = buildProfilePageJsonLd(siteUrl, {
    name: author.name,
    path: `/tac-gia/${slug}`,
    jobTitle: author.jobTitle,
    bioHtml: author.bioHtml,
    imageUrl: author.avatar?.url ?? null
  });

  return (
    <div className="space-y-8">
      <JsonLdScript id="jsonld-breadcrumb" data={breadcrumbJsonLd} />
      <JsonLdScript id="jsonld-profile" data={profileJsonLd} />
      <Breadcrumbs
        items={[
          { label: "Trang chủ", href: "/" },
          { label: "Kiến thức trà", href: "/kien-thuc" },
          { label: author.name }
        ]}
      />

      <section className="flex flex-col gap-6 rounded-none border border-[#EAEAEA] bg-white p-6 sm:flex-row sm:items-start">
        {author.avatar?.url ? (
          <StoreImage
            src={author.avatar.url}
            alt={author.avatar.alt || author.name}
            width={toNumber(author.avatar.width) || 112}
            height={toNumber(author.avatar.height) || 112}
            sizes="96px"
            priority
            className="h-24 w-24 shrink-0 rounded-full border border-[#EAEAEA] object-cover"
          />
        ) : (
          <div className="flex h-24 w-24 shrink-0 items-center justify-center rounded-full border border-[#EAEAEA] bg-[#FAF6F0] text-2xl font-bold text-[#3B1F11]">
            {author.name.slice(0, 1)}
          </div>
        )}
        <div className="space-y-2">
          <p className="text-xs font-semibold uppercase tracking-wider text-[#8A4B16]">
            Tác giả biên tập
          </p>
          <h1 className="text-2xl font-bold text-[#0A0A0A] sm:text-3xl">{author.name}</h1>
          {author.jobTitle ? (
            <p className="text-sm font-medium text-[#474747]">{author.jobTitle}</p>
          ) : null}
          <RichHtml html={author.bioHtml} />
        </div>
      </section>

      <section aria-labelledby="author-articles-heading" className="space-y-4">
        <h2
          id="author-articles-heading"
          className="border-b border-[#EAEAEA] pb-2.5 text-xl font-bold uppercase tracking-wide text-[#3B1F11]"
        >
          Bài viết của {author.name}
        </h2>
        {enrichedArticles.length > 0 ? (
          <div className="grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
            {enrichedArticles.map((article, idx) => (
              <EditorialArticleCard
                key={article.slug}
                article={article}
                variant="grid"
                headingTag="h3"
                fallbackIndex={idx}
              />
            ))}
          </div>
        ) : (
          <p className="text-sm text-[#474747]">Chưa có bài viết đã xuất bản.</p>
        )}

        {totalPages > 1 ? (
          <nav aria-label="Phân trang bài viết tác giả" className="flex flex-wrap justify-center gap-2 pt-4">
            {Array.from({ length: totalPages }, (_, idx) => idx + 1).map((p) => (
              <Link
                key={p}
                href={p === 1 ? `/tac-gia/${slug}` : `/tac-gia/${slug}?trang=${p}`}
                aria-current={p === page ? "page" : undefined}
                className={`rounded-[2px] px-3.5 py-2 text-sm font-medium transition-colors ${
                  p === page
                    ? "bg-[#3B1F11] text-white"
                    : "border border-[#EAEAEA] bg-white text-[#0A0A0A] hover:border-[#3B1F11] hover:text-[#3B1F11]"
                }`}
              >
                {p}
              </Link>
            ))}
          </nav>
        ) : null}
      </section>
    </div>
  );
}
