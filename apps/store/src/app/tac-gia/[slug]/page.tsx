import type { Metadata } from "next";
import Link from "next/link";
import { StoreImage } from "@/components/store-image";
import { notFound } from "next/navigation";
import { assertFoundOrThrow, getPublicSettings, getStoreAuthor } from "@/lib/server-api";
import { resolveBrandName, resolveSiteUrl } from "@/lib/seo/config";
import { appendBrandIfFits, buildStoreMetadata, stripHtmlToText } from "@/lib/seo/metadata";
import { buildBreadcrumbJsonLd, buildProfilePageJsonLd } from "@/lib/seo/jsonld";
import { formatDateVn, toNumber } from "@/lib/format";
import { Breadcrumbs } from "@/components/breadcrumbs";
import { JsonLdScript } from "@/components/json-ld";
import { RichHtml } from "@/components/rich-html";

export const dynamic = "force-dynamic";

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
    getStoreAuthor(slug),
    getPublicSettings()
  ]);
  if (!res.data) return { title: "Tác giả không tồn tại", robots: { index: false, follow: false } };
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
  const pageSize = 12;

  const res = await getStoreAuthor(slug, page, pageSize);
  const author = assertFoundOrThrow(res, `tác giả ${slug}`, notFound);
  const articles = author.articles.items;
  const totalItems = toNumber(author.articles.totalItems);
  const totalPages = Math.max(1, Math.ceil(totalItems / pageSize));
  if (page > totalPages) {
    notFound();
  }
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

      <section className="flex flex-col gap-6 rounded-2xl border border-[#DFD6C8] bg-white p-6 sm:flex-row sm:items-start">
        {author.avatar?.url ? (
          <StoreImage
            src={author.avatar.url}
            alt={author.avatar.alt || author.name}
            width={toNumber(author.avatar.width) || 112}
            height={toNumber(author.avatar.height) || 112}
            sizes="96px"
            priority
            className="h-24 w-24 shrink-0 rounded-full object-cover"
          />
        ) : (
          <div className="flex h-24 w-24 shrink-0 items-center justify-center rounded-full bg-[#F3EDE4] text-2xl font-bold text-[#7C2D12]">
            {author.name.slice(0, 1)}
          </div>
        )}
        <div className="space-y-2">
          <p className="text-xs font-semibold uppercase tracking-wider text-[#7C2D12]">
            Tác giả biên tập
          </p>
          <h1 className="text-3xl font-bold text-[#1C1917]">{author.name}</h1>
          {author.jobTitle ? (
            <p className="text-sm font-medium text-[#57534E]">{author.jobTitle}</p>
          ) : null}
          <RichHtml html={author.bioHtml} />
        </div>
      </section>

      <section aria-labelledby="author-articles-heading" className="space-y-4">
        <h2 id="author-articles-heading" className="text-2xl font-bold text-[#1C1917]">
          Bài viết của {author.name}
        </h2>
        {articles.length > 0 ? (
          <div className="grid gap-6 md:grid-cols-2 lg:grid-cols-3">
            {articles.map((article) => (
              <article
                key={article.slug}
                className="flex flex-col rounded-xl border border-[#DFD6C8] bg-white p-5"
              >
                {article.category ? (
                  <Link
                    href={`/kien-thuc/chuyen-muc/${article.category.slug}`}
                    className="text-xs font-semibold uppercase tracking-wider text-[#7C2D12]"
                  >
                    {article.category.name}
                  </Link>
                ) : null}
                <h3 className="mt-2 text-lg font-bold text-[#1C1917]">
                  <Link href={`/kien-thuc/${article.slug}`} className="hover:text-[#7C2D12]">
                    {article.title}
                  </Link>
                </h3>
                {article.excerpt ? (
                  <p className="mt-2 text-sm text-[#57534E]">{article.excerpt}</p>
                ) : null}
                <time
                  dateTime={article.publishedAt}
                  className="mt-auto pt-4 text-xs text-[#57534E]"
                >
                  {formatDateVn(article.publishedAt)}
                </time>
              </article>
            ))}
          </div>
        ) : (
          <p className="text-sm text-[#57534E]">Chưa có bài viết đã xuất bản.</p>
        )}

        {totalPages > 1 ? (
          <nav aria-label="Phân trang bài viết tác giả" className="flex justify-center gap-2 pt-4">
            {Array.from({ length: totalPages }, (_, idx) => idx + 1).map((p) => (
              <Link
                key={p}
                href={p === 1 ? `/tac-gia/${slug}` : `/tac-gia/${slug}?trang=${p}`}
                aria-current={p === page ? "page" : undefined}
                className={`rounded-lg px-3.5 py-2 text-sm font-medium ${
                  p === page
                    ? "bg-[#7C2D12] text-white"
                    : "border border-[#DFD6C8] bg-white text-[#1C1917]"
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
