import Link from "next/link";
import type { StoreRelatedArticle } from "@/lib/server-api";
import { formatDateVn } from "@/lib/format";

export function RelatedArticles({
  articles,
  heading = "Bài viết kiến thức liên quan",
  headingId = "related-articles-heading"
}: {
  articles: StoreRelatedArticle[] | null | undefined;
  heading?: string;
  headingId?: string;
}) {
  if (!articles || articles.length === 0) {
    return null;
  }

  return (
    <section
      aria-labelledby={headingId}
      data-testid="related-articles"
      className="rounded-2xl border border-[#DFD6C8] bg-white p-6"
    >
      <h2 id={headingId} className="text-xl font-bold text-[#1C1917]">
        {heading}
      </h2>
      <div className="mt-4 grid gap-4 md:grid-cols-2 lg:grid-cols-3">
        {articles.map((article) => (
          <article
            key={article.slug}
            className="flex flex-col rounded-xl border border-[#EFE7DB] bg-[#FAF7F2] p-4"
          >
            <h3 className="text-base font-bold text-[#1C1917]">
              <Link
                href={`/kien-thuc/${article.slug}`}
                className="hover:text-[#7C2D12] hover:underline"
              >
                {article.title}
              </Link>
            </h3>
            {article.excerpt ? (
              <p className="mt-2 text-sm leading-relaxed text-[#57534E]">{article.excerpt}</p>
            ) : null}
            <div className="mt-auto pt-3 text-xs text-[#57534E]">
              <time dateTime={article.publishedAt}>{formatDateVn(article.publishedAt)}</time>
            </div>
          </article>
        ))}
      </div>
    </section>
  );
}
