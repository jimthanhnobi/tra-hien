import { getImageProps } from "next/image";
import Link from "next/link";
import type { StoreProductReviewsView } from "@/lib/server-api";
import { toNumber } from "@/lib/format";

function formatVietnamDate(iso: string): string {
  const parsed = new Date(iso);
  if (Number.isNaN(parsed.getTime())) return iso.slice(0, 10);
  return new Intl.DateTimeFormat("vi-VN", {
    timeZone: "Asia/Ho_Chi_Minh",
    day: "2-digit",
    month: "2-digit",
    year: "numeric"
  }).format(parsed);
}

function renderStarsText(rating: number): string {
  const clamped = Math.max(1, Math.min(5, Math.round(rating)));
  return "★".repeat(clamped) + "☆".repeat(5 - clamped);
}

/**
 * BR-SEO-90/91 & BR-SEO-86 / GAP-P5-11:
 * 100% Server Component (+0 KB client JS on PDP).
 * Renders verified buyer reviews matching JSON-LD AggregateRating / Review,
 * photos lazy with fixed dimensions, straight from R2 (see `unoptimized` below).
 */
export function ProductReviewsSection({
  reviews,
  productSlug,
  currentPage,
  embeddedInTab = false
}: {
  reviews: StoreProductReviewsView | null;
  productSlug: string;
  currentPage: number;
  embeddedInTab?: boolean;
}) {
  const approvedCount = reviews ? toNumber(reviews.aggregate.count) : 0;
  const average =
    reviews && approvedCount >= 1 && reviews.aggregate.average != null
      ? Number(toNumber(reviews.aggregate.average).toFixed(1))
      : null;
  const items = reviews?.items ?? [];
  const totalItems = reviews ? toNumber(reviews.totalItems) : 0;
  const pageSize = reviews ? Math.max(1, toNumber(reviews.pageSize)) : 10;
  const totalPages = Math.max(1, Math.ceil(totalItems / pageSize));

  return (
    <section
      id="danh-gia"
      aria-labelledby="pdp-reviews-heading"
      data-testid="pdp-reviews-section"
      className={
        embeddedInTab
          ? "space-y-6"
          : "space-y-6 rounded-none border border-[#EAEAEA] bg-white p-6"
      }
    >
      <div className="flex flex-wrap items-baseline justify-between gap-4 border-b border-[#EAEAEA] pb-4">
        <div>
          <h2
            id="pdp-reviews-heading"
            className="text-lg font-bold uppercase tracking-wide text-[#3B1F11]"
          >
            Đánh giá từ người mua thật
          </h2>
          <p className="mt-1 text-xs text-[#474747]">
            Chỉ khách hàng đã nhận đơn thành công mới nhận được liên kết đánh giá xác thực.
          </p>
        </div>

        {approvedCount >= 1 && average !== null ? (
          <div
            data-testid="pdp-reviews-summary"
            className="flex items-center gap-2 rounded-none border border-[#EAEAEA] bg-[#FAF6F0] px-4 py-2"
          >
            <span className="text-lg font-bold text-[#3B1F11]">{average.toFixed(1)}/5</span>
            <span
              className="text-base tracking-tight text-[#8A4F00]"
              aria-label={`Điểm trung bình ${average.toFixed(1)} trên 5 sao`}
            >
              {renderStarsText(average)}
            </span>
            <span className="text-sm text-[#474747]">({approvedCount} đánh giá)</span>
          </div>
        ) : null}
      </div>

      {items.length === 0 ? (
        <p data-testid="pdp-reviews-empty" className="text-sm text-[#474747]">
          Chưa có đánh giá nào được duyệt cho sản phẩm này.
        </p>
      ) : (
        <ul className="divide-y divide-[#EAEAEA]">
          {items.map((review) => {
            const rating = toNumber(review.rating);
            return (
              <li
                key={review.id}
                data-testid="pdp-review-item"
                className="space-y-3 py-5 first:pt-0 last:pb-0"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-semibold text-[#0A0A0A]">{review.displayName}</span>
                    {review.verifiedPurchase ? (
                      <span className="rounded-[2px] bg-[#E6F5EF] px-2 py-0.5 text-xs font-semibold text-[#1B6B53]">
                        Đã mua hàng
                      </span>
                    ) : null}
                  </div>
                  <time
                    dateTime={review.createdAt}
                    className="text-xs text-[#474747]"
                  >
                    {formatVietnamDate(review.createdAt)}
                  </time>
                </div>

                <div
                  className="text-sm tracking-tight text-[#8A4F00]"
                  aria-label={`${rating} trên 5 sao`}
                >
                  {renderStarsText(rating)}
                </div>

                <p className="whitespace-pre-line text-sm leading-relaxed text-[#222222]">
                  {review.content}
                </p>

                {review.media.length > 0 ? (
                  <div className="flex flex-wrap gap-3 pt-1">
                    {review.media.map((photo) => {
                      const width = toNumber(photo.width) || 160;
                      const height = toNumber(photo.height) || 160;
                      const { props: imgProps } = getImageProps({
                        src: photo.url,
                        alt: photo.alt || "Ảnh đánh giá sản phẩm",
                        width: Math.min(width, 320),
                        height: Math.min(height, 320),
                        sizes: "120px",
                        loading: "lazy",
                        // A photo erased at the customer's request must be gone everywhere (NFR-12); the resized
                        // copies of /_next/image would outlive it.
                        unoptimized: true,
                        className:
                          "h-24 w-24 rounded-none border border-[#EAEAEA] object-cover"
                      });
                      return (
                        <a
                          key={photo.assetId}
                          href={photo.url}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="block overflow-hidden rounded-none"
                        >
                          {/* eslint-disable-next-line @next/next/no-img-element */}
                          <img {...imgProps} alt={photo.alt || "Ảnh đánh giá sản phẩm"} />
                        </a>
                      );
                    })}
                  </div>
                ) : null}
              </li>
            );
          })}
        </ul>
      )}

      {totalPages > 1 ? (
        <nav
          aria-label="Phân trang đánh giá"
          className="flex items-center justify-between border-t border-[#EAEAEA] pt-4 text-sm"
        >
          {currentPage > 1 ? (
            <Link
              href={`/san-pham/${productSlug}?trang-danh-gia=${currentPage - 1}#danh-gia`}
              className="font-medium text-[#3B1F11] transition-colors hover:text-[#8A4B16]"
            >
              ← Trang trước
            </Link>
          ) : (
            <span />
          )}
          <span className="text-xs text-[#474747]">
            Trang {currentPage} / {totalPages}
          </span>
          {currentPage < totalPages ? (
            <Link
              href={`/san-pham/${productSlug}?trang-danh-gia=${currentPage + 1}#danh-gia`}
              className="font-medium text-[#3B1F11] transition-colors hover:text-[#8A4B16]"
            >
              Trang sau →
            </Link>
          ) : (
            <span />
          )}
        </nav>
      ) : null}
    </section>
  );
}
