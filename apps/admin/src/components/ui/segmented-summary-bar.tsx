import { cn } from "../../lib/cn";
import { SectionCard } from "./card";

export type SegmentTone = "ok" | "tea" | "warn" | "neu" | "info" | "bad" | "primary";

export interface SummarySegment {
  readonly id: string;
  readonly label: string;
  readonly value: number | null;
  readonly tone: SegmentTone;
  readonly active?: boolean;
  readonly title?: string;
  /** False for a segment that already contains the others, such as "all". */
  readonly inBar?: boolean;
  readonly onClick?: () => void;
}

const SEGMENT_COLORS: Record<SegmentTone, string> = {
  ok: "bg-[var(--ok)]",
  tea: "bg-[var(--tea)]",
  warn: "bg-[var(--warn)]",
  neu: "bg-[var(--neu)]",
  info: "bg-[var(--info)]",
  bad: "bg-[var(--bad)]",
  primary: "bg-[var(--primary)]"
};

const numberFormat = new Intl.NumberFormat("vi-VN");

export interface SegmentedSummaryBarProps {
  label: string;
  value: string;
  note?: string;
  segments: readonly SummarySegment[];
  loading?: boolean;
  className?: string;
}

export function SegmentedSummaryBar({
  label,
  value,
  note,
  segments,
  loading = false,
  className
}: SegmentedSummaryBarProps) {
  const numericSegments = segments.filter(
    (segment): segment is SummarySegment & { value: number } =>
      typeof segment.value === "number" && segment.value > 0 && segment.inBar !== false
  );
  const total = numericSegments.reduce((sum, segment) => sum + segment.value, 0);
  const barSummary = segments
    .map((segment) => `${segment.label}: ${segment.value === null ? "chưa có dữ liệu" : numberFormat.format(segment.value)}`)
    .join(", ");

  return (
    <SectionCard
      aria-label={label}
      className={cn(
        "flex flex-col items-stretch overflow-hidden md:flex-row md:items-center",
        className
      )}
    >
      <div className="flex flex-col justify-center gap-0.5 border-b border-[var(--border)] px-5 py-4 md:w-[256px] md:shrink-0 md:border-b-0 md:border-r">
        <span className="text-xs font-medium text-[var(--muted)]">{label}</span>
        {loading ? (
          <span
            role="status"
            aria-label="Đang tải thống kê"
            className="mt-1 inline-block h-6 w-36 animate-pulse rounded bg-[var(--accent)]"
          />
        ) : (
          <strong className="text-[20px] font-bold leading-7 tracking-[-0.025em] text-[var(--fg)] tabular-nums">
            {value}
          </strong>
        )}
        {note && <span className="text-[11px] text-[var(--faint)]">{note}</span>}
      </div>

      <div className="flex min-w-0 flex-1 flex-col justify-center gap-2.5 px-5 py-4 md:px-6">
        <div
          role="img"
          aria-label={`Phân bổ ${label.toLowerCase()}: ${barSummary}`}
          className="flex h-2 w-full items-center gap-1"
        >
          {loading ? (
            <div className="h-full w-full animate-pulse rounded-full bg-[var(--accent)]" />
          ) : total > 0 ? (
            numericSegments.map((segment) => (
              <span
                key={segment.id}
                title={`${segment.label}: ${numberFormat.format(segment.value)}`}
                style={{ flexGrow: segment.value, flexBasis: 0, minWidth: 6 }}
                className={cn(
                  "h-full rounded-full transition-opacity",
                  SEGMENT_COLORS[segment.tone],
                  segment.active === false && "opacity-45"
                )}
              />
            ))
          ) : (
            <span className="h-full w-full rounded-full bg-[var(--border-soft)]" />
          )}
        </div>

        <ul className="m-0 flex list-none flex-wrap items-center gap-x-5 gap-y-1.5 p-0">
          {segments.map((segment) => {
            const content = (
              <>
                <span
                  aria-hidden="true"
                  className={cn("h-3 w-[3px] shrink-0 rounded-full", SEGMENT_COLORS[segment.tone])}
                />
                <span className="text-xs text-[var(--muted)]">{segment.label}</span>
                <span className="text-xs font-bold text-[var(--fg)] tabular-nums">
                  {loading ? "…" : segment.value === null ? "—" : numberFormat.format(segment.value)}
                </span>
              </>
            );

            return (
              <li key={segment.id} className="inline-flex items-center">
                {segment.onClick ? (
                  <button
                    type="button"
                    title={segment.title}
                    aria-pressed={segment.active}
                    onClick={segment.onClick}
                    className={cn(
                      "inline-flex items-center gap-1.5 rounded-md px-1.5 py-0.5 -mx-1.5 transition-colors hover:bg-[var(--accent)]",
                      segment.active && "bg-[var(--accent)] ring-1 ring-[var(--border)]"
                    )}
                  >
                    {content}
                  </button>
                ) : (
                  <span title={segment.title} className="inline-flex items-center gap-1.5">
                    {content}
                  </span>
                )}
              </li>
            );
          })}
        </ul>
      </div>
    </SectionCard>
  );
}
