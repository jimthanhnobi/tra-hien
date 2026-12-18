import type { ReactNode } from "react";

type PdpTabKey = "description" | "reviews";

/**
 * Keeps both Description and Verified Buyer Reviews visibly rendered in SSR HTML
 * (required for BR-SEO-90/91 JSON-LD AggregateRating/Review visibility parity and +0 KB client JS),
 * while preserving the editorial section navigation header bar.
 */
export function PdpContentTabs({
  descriptionSlot,
  reviewsSlot,
  reviewCount,
  defaultTab = "description"
}: {
  descriptionSlot: ReactNode;
  reviewsSlot: ReactNode;
  reviewCount: number;
  defaultTab?: PdpTabKey;
}) {
  return (
    <div
      data-testid="pdp-content-tabs"
      className="rounded-none border border-[var(--s-line)] bg-white"
    >
      <nav
        aria-label="Thông tin chi tiết sản phẩm"
        className="flex flex-wrap border-b border-[var(--s-line)] bg-[var(--s-surface-warm)]"
      >
        <a
          id="pdp-tab-btn-description"
          href="#pdp-panel-description"
          data-testid="pdp-tab-description"
          className={`relative -mb-px border-b-2 px-6 py-3.5 text-sm font-bold uppercase tracking-[0.06em] transition-colors ${
            defaultTab === "description"
              ? "border-[var(--primary)] bg-white text-[var(--primary)]"
              : "border-transparent text-[var(--s-muted)] hover:bg-white/60 hover:text-[var(--s-ink)]"
          }`}
        >
          Mô tả chi tiết
        </a>

        <a
          id="pdp-tab-btn-reviews"
          href="#danh-gia"
          data-testid="pdp-tab-reviews"
          className={`relative -mb-px inline-flex items-center gap-1.5 border-b-2 px-6 py-3.5 text-sm font-bold uppercase tracking-[0.06em] transition-colors ${
            defaultTab === "reviews"
              ? "border-[var(--primary)] bg-white text-[var(--primary)]"
              : "border-transparent text-[var(--s-muted)] hover:bg-white/60 hover:text-[var(--s-ink)]"
          }`}
        >
          <span>Đánh giá</span>
          <span
            className={`text-xs font-semibold ${
              defaultTab === "reviews" ? "text-[#8A4B16]" : "text-[var(--s-muted)]"
            }`}
          >
            ({reviewCount})
          </span>
        </a>
      </nav>

      <div
        id="pdp-panel-description"
        data-testid="pdp-panel-description"
        className="p-6"
      >
        {descriptionSlot}
      </div>

      <div
        id="pdp-panel-reviews"
        data-testid="pdp-panel-reviews"
        className="border-t border-[var(--s-line)] p-6"
      >
        {reviewsSlot}
      </div>
    </div>
  );
}
