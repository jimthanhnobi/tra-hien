import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import {
  assertFoundOrThrow,
  getPublicSettings,
  getStoreArticle,
  getStoreArticles,
  getStoreNavigation
} from "@/lib/server-api";
import { isValidSlug, resolveBrandName, resolveSiteUrl } from "@/lib/seo/config";
import { buildMissingMetadata, appendBrandIfFits, buildStoreMetadata } from "@/lib/seo/metadata";
import { buildBreadcrumbJsonLd } from "@/lib/seo/jsonld";
import { toNumber } from "@/lib/format";
import { Breadcrumbs } from "@/components/breadcrumbs";
import {
  EditorialArticleCard,
  extractArticleCoverFromUnknown,
  type EditorialArticleCardItem
} from "@/components/editorial-article-card";
import { JsonLdScript } from "@/components/json-ld";

export const dynamic = "force-dynamic";

const PAGE_SIZE = 12;

const NOT_FOUND_TITLE = "Chuyên mục không tồn tại";
const NOT_FOUND_METADATA: Metadata = {
  title: NOT_FOUND_TITLE,
  robots: { index: false, follow: false }
};

export async function generateMetadata({
  params,
  searchParams
}: {
  params: Promise<{ slug: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}): Promise<Metadata> {
  const { slug } = await params;
  if (!isValidSlug(slug)) {
    return NOT_FOUND_METADATA;
  }
  const raw = await searchParams;
  const rawPage = typeof raw.trang === "string" ? raw.trang : "1";
  const page = /^\d+$/.test(rawPage) && Number(rawPage) > 0 ? Number(rawPage) : 1;
  const [res, settings] = await Promise.all([
    // The same read as the page, so both get the same answer.
    getStoreArticles({ category: slug, page, pageSize: PAGE_SIZE }),
    getPublicSettings()
  ]);
  const category = res.data?.category;
  if (!res.data || !category) {
    return buildMissingMetadata(res, NOT_FOUND_TITLE);
  }
  const brand = resolveBrandName(settings);
  const description =
    category.description?.trim() || `Bài viết thuộc chuyên mục ${category.name} tại ${brand}.`;
  return buildStoreMetadata({
    title: appendBrandIfFits(`Chuyên mục ${category.name}`, brand, 60),
    description,
    canonicalPath: `/kien-thuc/chuyen-muc/${category.slug}`,
    page,
    ogType: "website",
    ogBadge: "Kiến thức trà",
    settings
  });
}

export default async function ArticleCategoryPage({
  params,
  searchParams
}: {
  params: Promise<{ slug: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { slug } = await params;
  if (!isValidSlug(slug)) {
    notFound();
  }
  const raw = await searchParams;
  const rawPage = typeof raw.trang === "string" ? raw.trang : "1";
  const page = /^\d+$/.test(rawPage) && Number(rawPage) > 0 ? Number(rawPage) : 1;

  const [res, allArticlesRes, navigation] = await Promise.all([
    getStoreArticles({ category: slug, page, pageSize: PAGE_SIZE }),
    getStoreArticles({ page: 1, pageSize: 24 }),
    getStoreNavigation()
  ]);
  const list = assertFoundOrThrow(res, `chuyên mục ${slug}`, notFound);
  if (!list.category) {
    notFound();
  }
  const items = list.items;
  const totalItems = toNumber(list.totalItems);
  const totalPages = Math.max(1, Math.ceil(totalItems / PAGE_SIZE));
  if (page > totalPages) {
    notFound();
  }
  const categoryName = list.category.name;
  const categorySlug = list.category.slug;
  const categoryDescription = list.category.description?.trim() || null;

  const enrichedItems: EditorialArticleCardItem[] = await Promise.all(
    items.map(async (article) => {
      const inlineCover = extractArticleCoverFromUnknown(article);
      if (inlineCover.coverUrl) {
        return {
          slug: article.slug,
          title: article.title,
          excerpt: article.excerpt,
          publishedAt: article.publishedAt,
          coverUrl: inlineCover.coverUrl,
          coverAlt: inlineCover.coverAlt ?? article.title,
          category: article.category,
          author: article.author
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
        category: article.category,
        author: article.author
      };
    })
  );

  const categoryMap = new Map<string, { slug: string; name: string }>();
  categoryMap.set(categorySlug, { slug: categorySlug, name: categoryName });
  for (const a of allArticlesRes.data?.items ?? []) {
    if (a.category && !categoryMap.has(a.category.slug)) {
      categoryMap.set(a.category.slug, { slug: a.category.slug, name: a.category.name });
    }
  }
  const sidebarCategories = Array.from(categoryMap.values());
  const productCategories = navigation?.categories?.slice(0, 8) ?? [];

  const breadcrumbJsonLd = buildBreadcrumbJsonLd(resolveSiteUrl(), [
    { name: "Trang chủ", path: "/" },
    { name: "Kiến thức trà", path: "/kien-thuc" },
    { name: categoryName, path: `/kien-thuc/chuyen-muc/${categorySlug}` }
  ]);

  const featuredArticle = enrichedItems[0];
  const isAllActive = false;

  return (
    <div className="space-y-7">
      <JsonLdScript id="jsonld-breadcrumb" data={breadcrumbJsonLd} />
      <div>
        <Breadcrumbs
          items={[
            { label: "Trang chủ", href: "/" },
            { label: "Kiến thức trà", href: "/kien-thuc" },
            { label: categoryName }
          ]}
        />
        <header className="border-b border-[#EAEAEA] pb-5 text-center">
          <p className="text-[11px] font-semibold uppercase tracking-[0.16em] text-[#8A4B16]">
            Tạp chí trà đạo &amp; Trà cụ
          </p>
          <h1 className="font-serif-store mt-1.5 text-2xl font-normal text-[var(--primary)] sm:text-3xl">
            {categoryName}
          </h1>
          {categoryDescription ? (
            <p className="mx-auto mt-2 max-w-2xl text-sm leading-relaxed text-[#5A5853]">
              {categoryDescription}
            </p>
          ) : null}
        </header>
      </div>

      <nav aria-label="Chuyên mục kiến thức" className="flex gap-2 overflow-x-auto pb-1 lg:hidden">
        <Link
          href="/kien-thuc"
          className="shrink-0 border border-[#EAEAEA] bg-white px-3.5 py-1.5 text-[13px] font-medium text-[#232220] transition-colors hover:border-[var(--primary)] hover:text-[var(--primary)]"
        >
          Tất cả bài viết
        </Link>
        {sidebarCategories.map((cat) => {
          const isActive = cat.slug === categorySlug;
          return (
            <Link
              key={cat.slug}
              href={`/kien-thuc/chuyen-muc/${cat.slug}`}
              aria-current={isActive ? "page" : undefined}
              className={`shrink-0 border px-3.5 py-1.5 text-[13px] font-medium transition-colors ${
                isActive
                  ? "border-[var(--primary)] bg-[var(--primary)] text-white"
                  : "border-[#EAEAEA] bg-white text-[#232220] hover:border-[var(--primary)] hover:text-[var(--primary)]"
              }`}
            >
              {cat.name}
            </Link>
          );
        })}
      </nav>

      <div className="grid gap-6 lg:grid-cols-[minmax(0,3fr)_280px] lg:items-start">
        <div className="min-w-0 space-y-6">
          {enrichedItems.length > 0 ? (
            page === 1 && enrichedItems.length >= 2 && featuredArticle ? (
              <>
                <EditorialArticleCard
                  article={featuredArticle}
                  variant="featured"
                  fallbackIndex={0}
                  priority
                />
                <div className="grid gap-5 sm:grid-cols-2">
                  {enrichedItems.slice(1).map((article, idx) => (
                    <EditorialArticleCard
                      key={article.slug}
                      article={article}
                      variant="grid"
                      headingTag="h2"
                      fallbackIndex={idx + 1}
                    />
                  ))}
                </div>
              </>
            ) : enrichedItems.length === 1 && featuredArticle ? (
              <EditorialArticleCard
                article={featuredArticle}
                variant="featured"
                fallbackIndex={0}
                priority
              />
            ) : (
              <div className="grid gap-5 sm:grid-cols-2">
                {enrichedItems.map((article, idx) => (
                  <EditorialArticleCard
                    key={article.slug}
                    article={article}
                    variant="grid"
                    headingTag="h2"
                    fallbackIndex={idx}
                  />
                ))}
              </div>
            )
          ) : (
            <div className="rounded-none border border-[#EAEAEA] bg-white p-8 text-center text-sm text-[#474747]">
              Chưa có bài viết trong chuyên mục này.
            </div>
          )}

          {totalPages > 1 ? (
            <nav aria-label="Phân trang chuyên mục" className="flex flex-wrap justify-center gap-2">
              {Array.from({ length: totalPages }, (_, idx) => idx + 1).map((p) => (
                <Link
                  key={p}
                  href={
                    p === 1
                      ? `/kien-thuc/chuyen-muc/${slug}`
                      : `/kien-thuc/chuyen-muc/${slug}?trang=${p}`
                  }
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
        </div>

        <aside aria-label="Chuyên mục bài viết" className="hidden min-w-0 space-y-5 lg:block">
          <div className="th-sidebar-card">
            <div className="th-sidebar-header store-widget-header px-4 py-3 text-center text-[12.5px] font-bold uppercase tracking-[0.1em]">
              <h2>CHUYÊN MỤC</h2>
            </div>
            <div className="th-sidebar-body">
              <ul className="th-sidebar-list">
                <li>
                  <Link
                    href="/kien-thuc"
                    aria-current={isAllActive ? "page" : undefined}
                    className={`th-sidebar-item ${isAllActive ? "th-sidebar-item-active" : ""}`}
                  >
                    <span className="flex min-w-0 items-center gap-2.5">
                      <span aria-hidden="true" className="th-sidebar-bullet" />
                      <span className="truncate">Tất cả bài viết</span>
                    </span>
                  </Link>
                </li>
                {sidebarCategories.map((cat) => {
                  const isActive = cat.slug === categorySlug;
                  return (
                    <li key={cat.slug}>
                      <Link
                        href={`/kien-thuc/chuyen-muc/${cat.slug}`}
                        aria-current={isActive ? "page" : undefined}
                        className={`th-sidebar-item ${isActive ? "th-sidebar-item-active" : ""}`}
                      >
                        <span className="flex min-w-0 items-center gap-2.5">
                          <span aria-hidden="true" className="th-sidebar-bullet" />
                          <span className="truncate">{cat.name}</span>
                        </span>
                      </Link>
                    </li>
                  );
                })}
              </ul>
            </div>
          </div>

          {productCategories.length > 0 ? (
            <div className="th-sidebar-card">
              <div className="th-sidebar-header store-widget-header px-4 py-3 text-center text-[12.5px] font-bold uppercase tracking-[0.1em]">
                <h2>DANH MỤC SẢN PHẨM</h2>
              </div>
              <div className="th-sidebar-body">
                <ul className="th-sidebar-list">
                  {productCategories.map((cat) => (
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
        </aside>
      </div>
    </div>
  );
}
