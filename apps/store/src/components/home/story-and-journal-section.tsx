import Link from "next/link";
import { ArrowRight } from "@/components/ui/store-icons";
import { StoreImage } from "@/components/store-image";
import { Container, SectionHeading } from "@/components/ui";
import { ImperialFrameOverlay } from "@/components/ui/imperial-frame-overlay";
import { toNumber } from "@/lib/format";
import type { StoreArticleSummary, StoreTaxonomySummary } from "@/lib/server-api";

const FALLBACK_ARTICLE_IMAGES = [
  "/images/article-featured-gongfu.jpg",
  "/images/article-side-chune.png",
  "/images/article-side-oolong.jpg"
] as const;

export interface EnrichedHomeArticle extends StoreArticleSummary {
  coverUrl?: string | null;
  coverAlt?: string | null;
}

function formatEditorialDate(iso: string | null | undefined): string | null {
  if (!iso) return null;
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return null;
  const parts = new Intl.DateTimeFormat("vi-VN", {
    timeZone: "Asia/Ho_Chi_Minh",
    day: "2-digit",
    month: "numeric",
    year: "numeric"
  }).formatToParts(date);
  const day = parts.find((p) => p.type === "day")?.value;
  const month = parts.find((p) => p.type === "month")?.value;
  const year = parts.find((p) => p.type === "year")?.value;
  if (!day || !month || !year) return null;
  return `${day} Th${Number(month)}, ${year}`;
}

function EditorialArticlePhoto({
  coverUrl,
  fallbackSrc,
  alt,
  sizes
}: {
  coverUrl?: string | null;
  fallbackSrc: string;
  alt: string;
  sizes: string;
}) {
  if (coverUrl) {
    return (
      <StoreImage
        src={coverUrl}
        alt={alt}
        width={640}
        height={420}
        sizes={sizes}
        className="h-full w-full object-cover transition-transform duration-500 group-hover:scale-[1.03]"
      />
    );
  }

  return (
    <StoreImage
      src={fallbackSrc}
      alt={alt}
      width={640}
      height={420}
      sizes={sizes}
      className="h-full w-full object-cover transition-transform duration-500 group-hover:scale-[1.03]"
    />
  );
}

interface DisplayArticleCard {
  key: string;
  href: string;
  categoryLabel: string;
  dateIso?: string;
  dateLabel: string | null;
  title: string;
  excerpt: string | null;
  coverUrl?: string | null;
  coverAlt: string;
  fallbackSrc: string;
}

const SUPPLEMENTAL_GUIDE_CARDS: ReadonlyArray<Omit<DisplayArticleCard, "key">> = [
  {
    href: "/kien-thuc",
    categoryLabel: "Kỹ thuật dưỡng ấm",
    dateLabel: "09 Th12, 2026",
    title: "Cách khai ấm Tử Sa mới mua giữ trọn hương trà",
    excerpt:
      "Hướng dẫn chi tiết 4 bước làm sạch bụi khoáng tự nhiên, đánh thức khí khổng đất Nghi Hưng và dưỡng ấm lên sắc bóng trầm.",
    coverUrl: null,
    coverAlt: "Trà Ô Long rang mộc trên trà tắc gốm thủ công",
    fallbackSrc: FALLBACK_ARTICLE_IMAGES[2]
  },
  {
    href: "/chat-lieu",
    categoryLabel: "Thưởng trà",
    dateLabel: "28 Th11, 2026",
    title: "Chọn dáng ấm Tây Thi hay Thạch Biều cho Ô Long?",
    excerpt:
      "So sánh độ dày thành ấm, khả năng tụ hương và tốc độ rót giữa hai dáng ấm kinh điển của nghệ nhân Nghi Hưng.",
    coverUrl: null,
    coverAlt: "Ấm Tử Sa Tây Thi thủ công trên bàn gỗ tự nhiên",
    fallbackSrc: FALLBACK_ARTICLE_IMAGES[1]
  }
];

export interface StoryAndJournalSectionProps {
  artisans: ReadonlyArray<StoreTaxonomySummary>;
  articles: ReadonlyArray<EnrichedHomeArticle>;
}

export function StoryAndJournalSection({
  artisans,
  articles
}: StoryAndJournalSectionProps) {
  if (artisans.length === 0 && articles.length === 0) return null;

  const displayArticles: DisplayArticleCard[] = articles.slice(0, 3).map((article, idx) => ({
    key: article.slug,
    href: `/kien-thuc/${article.slug}`,
    categoryLabel: article.category?.name || "Chuyện trà",
    dateIso: article.publishedAt,
    dateLabel: formatEditorialDate(article.publishedAt),
    title: article.title,
    excerpt: article.excerpt ?? null,
    coverUrl: article.coverUrl,
    coverAlt: article.coverAlt || article.title,
    fallbackSrc: FALLBACK_ARTICLE_IMAGES[idx] ?? FALLBACK_ARTICLE_IMAGES[0]
  }));

  if (displayArticles.length > 0 && displayArticles.length < 3) {
    for (let i = 0; displayArticles.length < 3 && i < SUPPLEMENTAL_GUIDE_CARDS.length; i++) {
      const guide = SUPPLEMENTAL_GUIDE_CARDS[i];
      if (!guide) continue;
      displayArticles.push({
        ...guide,
        key: `guide-fallback-${i}`
      });
    }
  }

  const leadArticle = displayArticles[0] ?? null;
  const sideArticles = displayArticles.slice(1, 3);

  return (
    <div className="bg-[var(--s-paper)] transition-colors duration-300">
      {artisans.length > 0 ? (
        <section aria-labelledby="home-artisans-heading" className="pb-14 pt-7 lg:pb-16 lg:pt-8">
          <Container>
            <SectionHeading
              id="home-artisans-heading"
              title="Nghệ nhân"
              actionHref="/nghe-nhan"
              align="center"
            />
            <div className="mt-6 grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-4">
              {artisans.map((artisan) => (
                <Link
                  key={artisan.slug}
                  href={`/nghe-nhan/${artisan.slug}`}
                  className="store-hover-card group flex flex-col rounded-none border border-[var(--s-line)] bg-white transition-colors duration-200 hover:border-[var(--s-line-strong)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--tea-btn)]"
                >
                  <div className="store-card-shine relative aspect-square w-full overflow-hidden bg-[#F4F2EC]">
                    {artisan.image?.url ? (
                      <StoreImage
                        src={artisan.image.url}
                        alt={artisan.image.alt || artisan.name}
                        width={toNumber(artisan.image.width) || 400}
                        height={toNumber(artisan.image.height) || 400}
                        sizes="(max-width: 640px) 50vw, 25vw"
                        className="h-full w-full object-cover"
                      />
                    ) : (
                      <div
                        aria-hidden="true"
                        className="flex h-full w-full items-center justify-center bg-[#F4F2EC] text-lg font-bold text-[#3B1F11]/40"
                      >
                        {artisan.name.slice(0, 1).toUpperCase()}
                      </div>
                    )}
                    <ImperialFrameOverlay />
                  </div>
                  <div className="px-3 py-3.5 text-center">
                    <h3 className="line-clamp-2 text-[14px] font-semibold text-[#232220] transition-colors group-hover:text-[var(--primary)]">
                      {artisan.name}
                    </h3>
                  </div>
                </Link>
              ))}
            </div>
          </Container>
        </section>
      ) : null}

      {leadArticle ? (
        <section
          aria-labelledby="home-articles-heading"
          className="pb-16 pt-8 lg:pb-24 lg:pt-12"
        >
          <Container>
            <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
              <div>
                <p className="text-[11.5px] font-semibold uppercase tracking-[0.16em] text-[#63605A]">
                  Chuyện trà &amp; Kiến thức
                </p>
                <h2
                  id="home-articles-heading"
                  className="font-serif-store mt-1.5 text-[26px] font-normal leading-[1.25] text-[var(--primary)] transition-colors duration-300 lg:text-[30px]"
                >
                  Bài viết &amp; Kiến thức trà
                </h2>
              </div>

              <Link
                href="/kien-thuc"
                className="inline-flex w-fit items-center gap-2 border-b border-[var(--primary)] pb-1.5 text-[14px] font-medium text-[var(--primary)] transition-opacity hover:opacity-75 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--tea-btn)]"
              >
                <span>Xem tất cả bài viết</span>
                <ArrowRight className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              </Link>
            </div>

            <div className="mt-9 grid grid-cols-1 gap-7 lg:h-[560px] lg:grid-cols-2">
              <article className="group flex flex-col overflow-hidden border border-[var(--s-line)] bg-white transition-colors duration-200 hover:border-[var(--s-line-strong)] lg:h-[560px]">
                <Link
                  href={leadArticle.href}
                  className="relative block h-[240px] w-full shrink-0 overflow-hidden bg-[#ECE9E2] sm:h-[304px]"
                >
                  <EditorialArticlePhoto
                    coverUrl={leadArticle.coverUrl}
                    fallbackSrc={leadArticle.fallbackSrc}
                    alt={leadArticle.coverAlt}
                    sizes="(max-width: 1024px) 100vw, 572px"
                  />
                </Link>

                <div className="flex flex-1 flex-col justify-between p-6 lg:px-7 lg:py-6">
                  <div>
                    <div className="flex flex-wrap items-center gap-2 text-[12px]">
                      <span className="text-[11px] font-semibold uppercase tracking-[0.12em] text-[var(--primary)]">
                        {leadArticle.categoryLabel}
                      </span>
                      {leadArticle.dateLabel ? (
                        <time
                          dateTime={leadArticle.dateIso}
                          className="text-[#63605A]"
                        >
                          · {leadArticle.dateLabel}
                        </time>
                      ) : null}
                    </div>

                    <h3 className="font-serif-store mt-2.5 line-clamp-2 text-[21px] font-normal leading-[1.32] text-[#232220] lg:text-[23px]">
                      <Link
                        href={leadArticle.href}
                        className="transition-colors group-hover:text-[#8A4B16] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--tea-btn)]"
                      >
                        {leadArticle.title}
                      </Link>
                    </h3>

                    {leadArticle.excerpt ? (
                      <p className="mt-2.5 line-clamp-3 text-[14px] leading-[1.6] text-[#5A5853]">
                        {leadArticle.excerpt}
                      </p>
                    ) : null}
                  </div>

                  <Link
                    href={leadArticle.href}
                    className="mt-4 inline-flex w-fit items-center gap-2 text-[13.5px] font-medium text-[#232220] transition-colors group-hover:text-[#8A4B16] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--tea-btn)]"
                  >
                    <span>Đọc bài viết</span>
                    <ArrowRight
                      className="h-3.5 w-3.5 shrink-0 transition-transform duration-200 group-hover:translate-x-0.5"
                      aria-hidden="true"
                    />
                  </Link>
                </div>
              </article>

              {sideArticles.length > 0 ? (
                <div className="flex flex-col gap-6 lg:h-[560px]">
                  {sideArticles.map((article) => (
                    <article
                      key={article.key}
                      className="group flex min-h-0 flex-col overflow-hidden border border-[var(--s-line)] bg-white transition-colors duration-200 hover:border-[var(--s-line-strong)] sm:flex-row lg:flex-1"
                    >
                      <Link
                        href={article.href}
                        className="relative block h-[200px] w-full shrink-0 overflow-hidden bg-[#ECE9E2] sm:h-auto sm:w-[224px]"
                      >
                        <EditorialArticlePhoto
                          coverUrl={article.coverUrl}
                          fallbackSrc={article.fallbackSrc}
                          alt={article.coverAlt}
                          sizes="(max-width: 640px) 100vw, 224px"
                        />
                      </Link>

                      <div className="flex min-w-0 flex-1 flex-col justify-between p-5 lg:px-6 lg:py-[22px]">
                        <div>
                          <div className="flex flex-wrap items-center gap-2 text-[12px]">
                            <span className="text-[11px] font-semibold uppercase tracking-[0.11em] text-[var(--primary)]">
                              {article.categoryLabel}
                            </span>
                            {article.dateLabel ? (
                              <time dateTime={article.dateIso} className="text-[#63605A]">
                                · {article.dateLabel}
                              </time>
                            ) : null}
                          </div>

                          <h3 className="font-serif-store mt-2 line-clamp-2 text-[17.5px] font-normal leading-[1.34] text-[#232220] lg:text-[18.5px]">
                            <Link
                              href={article.href}
                              className="transition-colors group-hover:text-[#8A4B16] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--tea-btn)]"
                            >
                              {article.title}
                            </Link>
                          </h3>

                          {article.excerpt ? (
                            <p className="mt-2 line-clamp-2 text-[13.5px] leading-[1.56] text-[#5A5853] lg:line-clamp-3">
                              {article.excerpt}
                            </p>
                          ) : null}
                        </div>

                        <Link
                          href={article.href}
                          className="mt-3 inline-flex w-fit items-center gap-1.5 text-[13px] font-medium text-[#232220] transition-colors group-hover:text-[#8A4B16] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--tea-btn)]"
                        >
                          <span>Đọc tiếp</span>
                          <ArrowRight
                            className="h-3.5 w-3.5 shrink-0 transition-transform duration-200 group-hover:translate-x-0.5"
                            aria-hidden="true"
                          />
                        </Link>
                      </div>
                    </article>
                  ))}
                </div>
              ) : null}
            </div>
          </Container>
        </section>
      ) : null}
    </div>
  );
}
