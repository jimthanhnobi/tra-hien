import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { assertFoundOrThrow, getStoreArticle } from "@/lib/server-api";
import { formatDateVn } from "@/lib/format";
import { Breadcrumbs } from "@/components/breadcrumbs";
import { RichHtml } from "@/components/rich-html";

export const dynamic = "force-dynamic";

export async function generateMetadata({
  params
}: {
  params: Promise<{ slug: string }>;
}): Promise<Metadata> {
  const { slug } = await params;
  const res = await getStoreArticle(slug);
  if (!res.data) return { title: "Bài viết không tồn tại" };
  return {
    title: res.data.seoTitle || res.data.article.title,
    description: res.data.seoDescription || res.data.article.excerpt || undefined,
    robots: res.data.robotsNoindex ? { index: false, follow: true } : undefined
  };
}

export default async function ArticleDetailPage({
  params
}: {
  params: Promise<{ slug: string }>;
}) {
  const { slug } = await params;
  const res = await getStoreArticle(slug);
  const data = assertFoundOrThrow(res, `bài viết ${slug}`, notFound);
  const { article } = data;

  return (
    <article className="mx-auto max-w-3xl space-y-6">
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
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={data.coverUrl}
            alt={data.coverAlt || article.title}
            width={960}
            height={540}
            className="w-full object-cover"
          />
        </figure>
      ) : null}

      <div className="space-y-6 rounded-2xl border border-[#DFD6C8] bg-white p-6 sm:p-8">
        {data.parts.map((part, idx) => {
          if (part.html) {
            return <RichHtml key={`html-${idx}`} html={part.html} />;
          }
          if (part.productId) {
            // Product card enrichment arrives in P3-09; keep an accessible callout slot now.
            return (
              <div
                key={`product-${idx}`}
                data-product-card-slot={part.productId}
                className="rounded-xl border border-[#DFD6C8] bg-[#FAF7F2] p-4 text-sm text-[#57534E]"
              >
                <p className="font-semibold text-[#1C1917]">Sản phẩm được nhắc trong bài viết</p>
                <Link
                  href="/tim-kiem"
                  className="mt-1 inline-block font-medium text-[#7C2D12] hover:underline"
                >
                  Khám phá bộ sưu tập trà cụ tại Trà Hiên →
                </Link>
              </div>
            );
          }
          return null;
        })}
      </div>
    </article>
  );
}
