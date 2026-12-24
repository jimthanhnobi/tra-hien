import Link from "next/link";
import { buildPageItems } from "@/lib/pagination";

const FOCUS =
  "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--tea-btn)]";
const CELL = `inline-flex h-10 min-w-[34px] items-center justify-center rounded-none border px-1.5 text-sm font-semibold sm:min-w-10 sm:px-2 transition-colors ${FOCUS}`;
const IDLE =
  "border-[#CCCCCC] bg-white text-[#0A0A0A] hover:border-[var(--primary)] hover:text-[var(--primary)]";

function Chevron({ left = false }: { left?: boolean }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      className={`h-4 w-4 ${left ? "rotate-180" : ""}`}
    >
      <path d="m9 6 6 6-6 6" />
    </svg>
  );
}

/** Phân trang rút gọn: ‹ Trước · 1 … 6 [7] 8 … 45 · Sau › */
export function Pagination({
  currentPage,
  totalPages,
  hrefFor,
  label = "Phân trang",
  className = ""
}: {
  currentPage: number;
  totalPages: number;
  hrefFor: (page: number) => string;
  label?: string;
  className?: string;
}) {
  if (totalPages <= 1) return null;

  return (
    <nav
      aria-label={label}
      className={`flex items-center justify-center gap-1 sm:gap-1.5 ${className}`.trim()}
    >
      {currentPage > 1 ? (
        <Link
          href={hrefFor(currentPage - 1)}
          rel="prev"
          aria-label="Trang trước"
          className={`${CELL} ${IDLE} sm:gap-1 sm:px-3`}
        >
          <Chevron left />
          <span className="hidden sm:inline">Trước</span>
        </Link>
      ) : null}

      {buildPageItems(currentPage, totalPages).map((item) =>
        item.type === "gap" ? (
          <span
            key={item.key}
            aria-hidden="true"
            className="inline-flex h-10 min-w-5 items-center justify-center text-sm text-[#595959] sm:min-w-7"
          >
            …
          </span>
        ) : (
          <Link
            key={item.page}
            href={hrefFor(item.page)}
            aria-label={`Trang ${item.page}`}
            aria-current={item.page === currentPage ? "page" : undefined}
            className={`${CELL} ${
              item.page === currentPage
                ? "border-[var(--primary)] bg-[var(--primary)] text-white"
                : IDLE
            }`}
          >
            {item.page}
          </Link>
        )
      )}

      {currentPage < totalPages ? (
        <Link
          href={hrefFor(currentPage + 1)}
          rel="next"
          aria-label="Trang sau"
          className={`${CELL} ${IDLE} sm:gap-1 sm:px-3`}
        >
          <span className="hidden sm:inline">Sau</span>
          <Chevron />
        </Link>
      ) : null}
    </nav>
  );
}
