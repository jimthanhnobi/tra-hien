import Link from "next/link";
import { ArrowRight } from "@/components/ui/store-icons";
import { StoreImage } from "@/components/store-image";
import { formatDateVn } from "@/lib/format";

const FALLBACK_ARTICLE_COVERS = [
  "/images/article-featured-gongfu.jpg",
  "/images/article-side-chune.png",
  "/images/article-side-oolong.jpg"
] as const;

export interface EditorialArticleCardItem {
  slug: string;
  title: string;
  excerpt?: string | null;
  publishedAt?: string | null;
  coverUrl?: string | null;
  coverAlt?: string | null;
  category?: { name: string; slug: string } | null;
  author?: { name: string; slug: string } | null;
}

function readNonEmptyString(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

export function extractArticleCoverFromUnknown(raw: unknown): {
  coverUrl: string | null;
  coverAlt: string | null;
} {
  if (!raw || typeof raw !== "object") {
    return { coverUrl: null, coverAlt: null };
  }

  const record = raw as Record<string, unknown>;
  const directUrl = readNonEmptyString(record.coverUrl);
  const directAlt = readNonEmptyString(record.coverAlt);

  let nestedUrl: string | null = null;
  let nestedAlt: string | null = null;
  if (record.cover && typeof record.cover === "object") {
    const coverObj = record.cover as Record<string, unknown>;
    nestedUrl = readNonEmptyString(coverObj.url);
    nestedAlt = readNonEmptyString(coverObj.alt);
  }

  return {
    coverUrl: nestedUrl ?? directUrl,
    coverAlt: nestedAlt ?? directAlt
  };
}

export function extractArticleCategoryFromUnknown(
  raw: unknown
): { name: string; slug: string } | null {
  if (!raw || typeof raw !== "object") {
    return null;
  }

  const record = raw as Record<string, unknown>;
  if (!record.category || typeof record.category !== "object") {
    return null;
  }

  const categoryObj = record.category as Record<string, unknown>;
  const name = readNonEmptyString(categoryObj.name);
  const slug = readNonEmptyString(categoryObj.slug);
  if (!name || !slug) {
    return null;
  }

  return { name, slug };
}

export function formatEditorialDateVn(iso: string | null | undefined): string | null {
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

function ArticleCoverMedia({
  coverUrl,
  fallbackSrc,
  alt,
  sizes,
  priority = false
}: {
  coverUrl?: string | null;
  fallbackSrc: string;
  alt: string;
  sizes: string;
  priority?: boolean;
}) {
  if (coverUrl) {
    return (
      <StoreImage
        src={coverUrl}
        alt={alt}
        width={720}
        height={450}
        sizes={sizes}
        priority={priority}
        className="h-full w-full object-cover transition-transform duration-500 ease-out group-hover:scale-[1.05]"
      />
    );
  }

  return (
    <StoreImage
      src={fallbackSrc}
      alt={alt}
      width={720}
      height={450}
      sizes={sizes}
      priority={priority}
      className="h-full w-full object-cover transition-transform duration-500 ease-out group-hover:scale-[1.05]"
    />
  );
}

export function EditorialArticleCard({
  article,
  variant = "grid",
  headingTag = "h3",
  fallbackIndex = 0,
  priority = false
}: {
  article: EditorialArticleCardItem;
  variant?: "featured" | "grid";
  headingTag?: "h2" | "h3";
  fallbackIndex?: number;
  priority?: boolean;
}) {
  const href = `/kien-thuc/${article.slug}`;
  const dateLabel = formatEditorialDateVn(article.publishedAt);
  const safeIndex = Math.abs(fallbackIndex) % FALLBACK_ARTICLE_COVERS.length;
  const fallbackSrc = FALLBACK_ARTICLE_COVERS[safeIndex] ?? FALLBACK_ARTICLE_COVERS[0];
  const alt = article.coverAlt || article.title;

  if (variant === "featured") {
    return (
      <article className="group grid overflow-hidden border border-[#EAEAEA] bg-white transition-all duration-300 hover:border-[#C5A46D] hover:shadow-[0_14px_32px_-16px_rgba(59,31,17,0.2)] md:grid-cols-[1.15fr_1fr]">
        <Link
          href={href}
          className="relative block aspect-[16/10] w-full overflow-hidden bg-[#F4EFE6] md:aspect-auto md:min-h-[310px]"
        >
          <ArticleCoverMedia
            coverUrl={article.coverUrl}
            fallbackSrc={fallbackSrc}
            alt={alt}
            sizes="(max-width: 768px) 100vw, 560px"
            priority={priority}
          />
          <span className="pointer-events-none absolute left-3.5 top-3.5 bg-[var(--primary)]/92 px-2.5 py-1 text-[10.5px] font-semibold uppercase tracking-[0.12em] text-white">
            Bài viết nổi bật
          </span>
        </Link>

        <div className="flex flex-col justify-between p-5 sm:p-7">
          <div>
            {article.category || dateLabel ? (
              <div className="flex flex-wrap items-center gap-2 text-[12px]">
                {article.category ? (
                  <Link
                    href={`/kien-thuc/chuyen-muc/${article.category.slug}`}
                    className="text-[11px] font-semibold uppercase tracking-[0.12em] text-[#8A4B16] transition-colors hover:text-[var(--primary)]"
                  >
                    {article.category.name}
                  </Link>
                ) : null}
                {dateLabel ? (
                  <time
                    dateTime={article.publishedAt ?? undefined}
                    className="text-[#63605A]"
                  >
                    {article.category ? `· ${dateLabel}` : dateLabel}
                  </time>
                ) : null}
              </div>
            ) : null}

            <h2 className="font-serif-store mt-2.5 text-[21px] font-medium leading-[1.32] text-[#232220] sm:text-[24px]">
              <Link
                href={href}
                className="transition-colors group-hover:text-[#8A4B16] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--tea-btn)]"
              >
                {article.title}
              </Link>
            </h2>

            {article.excerpt ? (
              <p className="mt-3 line-clamp-3 text-[14px] leading-[1.65] text-[#5A5853]">
                {article.excerpt}
              </p>
            ) : null}
          </div>

          <div className="mt-5 flex flex-wrap items-center justify-between gap-3 border-t border-[#F0ECE4] pt-4 text-[13px]">
            {article.author ? (
              <Link
                href={`/tac-gia/${article.author.slug}`}
                className="font-medium text-[#3B1F11] transition-colors hover:text-[#8A4B16]"
              >
                {article.author.name}
              </Link>
            ) : (
              <span />
            )}
            <Link
              href={href}
              className="inline-flex items-center gap-1.5 font-medium text-[#232220] transition-colors group-hover:text-[#8A4B16] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--tea-btn)]"
            >
              <span>Đọc bài viết</span>
              <ArrowRight
                className="h-3.5 w-3.5 shrink-0 transition-transform duration-200 group-hover:translate-x-0.5"
                aria-hidden="true"
              />
            </Link>
          </div>
        </div>
      </article>
    );
  }

  const HeadingTag = headingTag;

  return (
    <article className="group flex flex-col overflow-hidden border border-[#EAEAEA] bg-white transition-all duration-300 hover:border-[#C5A46D] hover:shadow-[0_12px_28px_-14px_rgba(59,31,17,0.18)]">
      <Link
        href={href}
        className="relative block aspect-[16/10] w-full shrink-0 overflow-hidden bg-[#F4EFE6]"
      >
        <ArticleCoverMedia
          coverUrl={article.coverUrl}
          fallbackSrc={fallbackSrc}
          alt={alt}
          sizes="(max-width: 640px) 100vw, (max-width: 1024px) 50vw, 380px"
          priority={priority}
        />
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-x-0 bottom-0 h-14 bg-gradient-to-t from-black/25 to-transparent opacity-0 transition-opacity duration-300 group-hover:opacity-100"
        />
        {dateLabel ? (
          <time
            dateTime={article.publishedAt ?? undefined}
            className="pointer-events-none absolute bottom-3 left-3 bg-white/92 px-2.5 py-1 text-[11px] font-medium tracking-wide text-[#3B1F11] backdrop-blur-[2px]"
          >
            {dateLabel}
          </time>
        ) : null}
      </Link>

      <div className="flex flex-1 flex-col p-4 sm:p-5">
        <div className="pb-4">
          {article.category ? (
            <Link
              href={`/kien-thuc/chuyen-muc/${article.category.slug}`}
              className="w-fit text-[11px] font-semibold uppercase tracking-[0.11em] text-[#8A4B16] transition-colors hover:text-[var(--primary)]"
            >
              {article.category.name}
            </Link>
          ) : null}

          <HeadingTag className="font-serif-store mt-1.5 line-clamp-2 text-[17px] font-medium leading-[1.35] text-[#232220] sm:text-[18px]">
            <Link
              href={href}
              className="transition-colors group-hover:text-[#8A4B16] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--tea-btn)]"
            >
              {article.title}
            </Link>
          </HeadingTag>

          {article.excerpt ? (
            <p className="mt-2.5 line-clamp-3 text-[13.5px] leading-[1.6] text-[#5A5853]">
              {article.excerpt}
            </p>
          ) : null}
        </div>

        <div className="mt-auto flex items-center justify-between gap-2 border-t border-[#F0ECE4] pt-3.5 text-[12.5px] text-[#5A5853]">
          {article.author ? (
            <Link
              href={`/tac-gia/${article.author.slug}`}
              className="truncate font-medium text-[#3B1F11] transition-colors hover:text-[#8A4B16]"
            >
              {article.author.name}
            </Link>
          ) : article.publishedAt ? (
            <time dateTime={article.publishedAt}>{formatDateVn(article.publishedAt)}</time>
          ) : (
            <span />
          )}

          <Link
            href={href}
            className="inline-flex shrink-0 items-center gap-1.5 font-medium text-[#232220] transition-colors group-hover:text-[#8A4B16] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--tea-btn)]"
          >
            <span>Đọc tiếp</span>
            <ArrowRight
              className="h-3.5 w-3.5 shrink-0 transition-transform duration-200 group-hover:translate-x-0.5"
              aria-hidden="true"
            />
          </Link>
        </div>
      </div>
    </article>
  );
}
