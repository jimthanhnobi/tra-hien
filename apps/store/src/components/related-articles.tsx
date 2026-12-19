import Link from "next/link";
import { ArrowRight } from "@/components/ui/store-icons";
import type { StoreRelatedArticle } from "@/lib/server-api";
import {
  EditorialArticleCard,
  extractArticleCategoryFromUnknown,
  extractArticleCoverFromUnknown
} from "@/components/editorial-article-card";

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
      className="border-t border-[#EAEAEA] pt-8 sm:pt-10"
    >
      <div className="flex flex-col gap-3 border-b border-[#EAEAEA] pb-4 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <p className="text-[11px] font-semibold uppercase tracking-[0.16em] text-[#63605A]">
            Chuyện trà &amp; Kiến thức
          </p>
          <h2
            id={headingId}
            className="font-serif-store mt-1 text-[22px] font-normal leading-[1.28] text-[var(--primary)] sm:text-[25px]"
          >
            {heading}
          </h2>
        </div>

        <Link
          href="/kien-thuc"
          className="inline-flex w-fit items-center gap-1.5 border-b border-[var(--primary)] pb-1 text-[13.5px] font-medium text-[var(--primary)] transition-opacity hover:opacity-75"
        >
          <span>Xem tất cả bài viết</span>
          <ArrowRight className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
        </Link>
      </div>

      <div className="mt-6 grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
        {articles.map((article, idx) => {
          const fallbackCover = extractArticleCoverFromUnknown(article);
          return (
            <EditorialArticleCard
              key={article.slug}
              variant="grid"
              headingTag="h3"
              fallbackIndex={idx}
              article={{
                slug: article.slug,
                title: article.title,
                excerpt: article.excerpt,
                publishedAt: article.publishedAt,
                coverUrl: article.cover?.url ?? fallbackCover.coverUrl,
                coverAlt: article.cover?.alt ?? fallbackCover.coverAlt ?? article.title,
                category: extractArticleCategoryFromUnknown(article)
              }}
            />
          );
        })}
      </div>
    </section>
  );
}
