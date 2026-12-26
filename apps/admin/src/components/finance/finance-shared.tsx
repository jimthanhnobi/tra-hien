"use client";

import type { ReactNode } from "react";
import { AlertTriangle, Info, LockKeyhole, RefreshCw } from "lucide-react";
import { cn } from "../../lib/cn";
import {
  evaluateCompleteness,
  formatCompactVnd,
  formatCount,
  formatVnd,
  type ComparisonBarItem,
  type FinanceCompletenessView,
  type WaterfallBar
} from "../../lib/finance-utils";
import {
  Alert,
  Button,
  FormErrorBanner,
  SectionCard,
  SectionCardBody,
  SectionCardHeader
} from "../ui/index";

const PERMISSION_LABELS: Readonly<Record<string, string>> = {
  "finance.read": "Xem báo cáo tài chính",
  "costs.read": "Xem giá vốn"
};

export function PermissionGateNotice({
  title,
  requiredPermissions,
  detail
}: {
  title: string;
  requiredPermissions: readonly string[];
  detail: string;
}) {
  return (
    <SectionCard aria-label={title} className="min-w-0">
      <SectionCardBody className="flex flex-col gap-3 sm:flex-row sm:items-start">
        <span
          aria-hidden="true"
          className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-[var(--accent)] text-[var(--muted)]"
        >
          <LockKeyhole size={19} />
        </span>
        <div className="min-w-0 flex-1 space-y-2">
          <h3 className="text-[15px] font-semibold leading-5 text-[var(--fg)]">{title}</h3>
          <p className="text-[13px] leading-relaxed text-[var(--muted)]">{detail}</p>
          <div className="flex flex-wrap items-center gap-1.5 pt-0.5 text-xs text-[var(--muted)]">
            <span>Quyền yêu cầu:</span>
            {requiredPermissions.map((perm) => (
              <span
                key={perm}
                className="rounded-[var(--radius-sm)] border border-[var(--border)] bg-[var(--canvas)] px-1.5 py-0.5 text-[11.5px] font-medium text-[var(--fg-2)]"
              >
                {PERMISSION_LABELS[perm] ?? perm}
              </span>
            ))}
          </div>
        </div>
      </SectionCardBody>
    </SectionCard>
  );
}

export function CompletenessBanner({ completeness }: { completeness: FinanceCompletenessView }) {
  const summary = evaluateCompleteness(completeness);
  if (!summary.isIncomplete && summary.unreturnedFailedShipmentsCount === 0) {
    return null;
  }

  return (
    <div className="min-w-0 space-y-2.5">
      {summary.isIncomplete && (
        <div role="region" aria-label="Cảnh báo số liệu chưa đủ" className="min-w-0">
          <Alert
            tone="warn"
            role="alert"
            icon={<AlertTriangle size={18} aria-hidden="true" />}
            title={summary.warningMessage}
          >
            <p className="text-[13px] leading-relaxed">
              Một số dữ liệu giá vốn, phí vận chuyển hoặc đối soát trong kỳ chưa hoàn tất. Số liệu lợi nhuận hiện tại chỉ mang tính tham khảo cho tới khi bổ sung đủ:
            </p>
            {summary.coreItems.length > 0 && (
              <ul className="mt-1.5 list-disc space-y-1 pl-4 text-[12.5px]">
                {summary.coreItems.map((item) => (
                  <li key={item.key}>
                    <strong className="font-semibold tabular-nums">{formatCount(item.count)}</strong>{" "}
                    — {item.label}
                  </li>
                ))}
              </ul>
            )}
          </Alert>
        </div>
      )}

      {summary.unreturnedFailedShipmentsCount > 0 && (
        <aside aria-label="Cảnh báo bổ trợ vận đơn giao thất bại chưa hoàn kho" className="min-w-0">
          <Alert tone="info" icon={<Info size={18} aria-hidden="true" />}>
            <p className="text-[13px] leading-relaxed">
              <strong className="font-semibold">Lưu ý thêm:</strong> Có{" "}
              <strong className="font-semibold tabular-nums">
                {formatCount(summary.unreturnedFailedShipmentsCount)}
              </strong>{" "}
              vận đơn giao thất bại chưa xác nhận nhập hoàn về kho. Hàng vẫn đang ngoài kho cho tới khi xác nhận hoàn. Báo cáo chưa tính giá vốn của số hàng này, nên nếu hàng bị mất hoặc hỏng thì lãi thực tế thấp hơn số đang hiện.
            </p>
          </Alert>
        </aside>
      )}
    </div>
  );
}

export type FinanceKpiTone = "default" | "highlight" | "warning" | "danger";

const KPI_TONE_CLASSES: Record<FinanceKpiTone, string> = {
  default: "border-[var(--border)] bg-[var(--bg)]",
  highlight: "border-[var(--primary-border)] bg-[var(--primary-soft)]/35",
  warning: "border-[var(--warn)]/60 bg-[var(--warn-bg)]/45",
  danger: "border-[var(--bad)]/45 bg-[var(--bad-bg)]/45"
};

export function FinanceKpiCard({
  label,
  value,
  subtext,
  tone = "default",
  negative = false
}: {
  label: string;
  value: string;
  subtext?: ReactNode;
  tone?: FinanceKpiTone;
  negative?: boolean;
}) {
  return (
    <div
      className={cn(
        "flex min-w-0 flex-col justify-between gap-1.5 rounded-[var(--radius-card)] border p-4 shadow-[var(--shadow-xs)]",
        KPI_TONE_CLASSES[tone]
      )}
    >
      <span className="text-[12px] font-medium leading-4 text-[var(--muted)]">{label}</span>
      <strong
        className={cn(
          "break-words text-[18px] font-semibold leading-tight tracking-[-0.01em] tabular-nums sm:text-[20px]",
          negative ? "text-[var(--bad-fg)]" : "text-[var(--fg)]"
        )}
      >
        {value}
      </strong>
      {subtext && <div className="text-[11.5px] leading-4 text-[var(--muted)]">{subtext}</div>}
    </div>
  );
}

export function FinanceSectionSkeleton({
  kpiCount = 4,
  rows = 5,
  label = "Đang tải báo cáo tài chính…"
}: {
  kpiCount?: number;
  rows?: number;
  label?: string;
}) {
  return (
    <div role="status" aria-busy="true" aria-label={label} className="min-w-0 space-y-4">
      <span className="sr-only">{label}</span>
      <div className="grid min-w-0 grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {Array.from({ length: kpiCount }).map((_, idx) => (
          <div
            key={idx}
            className="min-w-0 space-y-2 rounded-[var(--radius-card)] border border-[var(--border)] bg-[var(--bg)] p-4"
          >
            <div className="h-3 w-28 max-w-full animate-pulse rounded bg-[var(--border-soft)]" />
            <div className="h-6 w-24 animate-pulse rounded bg-[var(--accent)]" />
          </div>
        ))}
      </div>
      <SectionCard className="min-w-0 overflow-hidden">
        <div className="border-b border-[var(--border-soft)] px-4 py-3">
          <div className="h-4 w-48 max-w-full animate-pulse rounded bg-[var(--accent)]" />
        </div>
        <div className="divide-y divide-[var(--border-soft)]">
          {Array.from({ length: rows }).map((_, idx) => (
            <div key={idx} className="flex items-center justify-between gap-4 px-4 py-3">
              <div className="h-4 w-52 max-w-[65%] animate-pulse rounded bg-[var(--accent)]" />
              <div className="h-4 w-24 shrink-0 animate-pulse rounded bg-[var(--border-soft)]" />
            </div>
          ))}
        </div>
      </SectionCard>
    </div>
  );
}

export function FinanceQueryError({
  error,
  onRetry,
  title
}: {
  error: unknown;
  onRetry: () => void;
  title?: string;
}) {
  return (
    <div className="min-w-0 space-y-2.5">
      <FormErrorBanner error={error} title={title} />
      <div>
        <Button variant="outline" size="sm" onClick={onRetry}>
          <RefreshCw size={13} aria-hidden="true" />
          <span>Thử tải lại</span>
        </Button>
      </div>
    </div>
  );
}

export function SvgWaterfallChart({
  title,
  bars
}: {
  title: string;
  bars: readonly WaterfallBar[];
}) {
  const width = 760;
  const height = 270;
  const paddingTop = 28;
  const paddingBottom = 56;
  const paddingX = 24;
  const chartHeight = height - paddingTop - paddingBottom;
  const hasNegative = bars.some((bar) => bar.value < 0);
  const baselineY = hasNegative
    ? paddingTop + Math.round(chartHeight * 0.58)
    : paddingTop + chartHeight;
  const maxPosHeight = baselineY - paddingTop;
  const maxNegHeight = paddingTop + chartHeight - baselineY;
  const slotWidth = bars.length > 0 ? (width - paddingX * 2) / bars.length : width;
  const barWidth = Math.min(54, Math.max(24, Math.floor(slotWidth * 0.58)));

  const fillByTone: Record<WaterfallBar["tone"], string> = {
    revenue: "var(--primary)",
    positive: "var(--ok)",
    cost: "var(--tea)",
    negative: "var(--bad)"
  };

  return (
    <SectionCard className="min-w-0 overflow-hidden">
      <figure className="m-0 min-w-0">
        <SectionCardHeader>
          <figcaption className="text-[14px] font-semibold text-[var(--fg)]">{title}</figcaption>
          <div
            className="flex flex-wrap items-center gap-x-3.5 gap-y-1 text-[12px] text-[var(--muted)]"
            aria-hidden="true"
          >
            <span className="inline-flex items-center gap-1.5">
              <span className="h-2.5 w-2.5 rounded-[3px] bg-[var(--primary)]" />
              Doanh thu
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="h-2.5 w-2.5 rounded-[3px] bg-[var(--tea)]" />
              Chi phí / Giá vốn
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="h-2.5 w-2.5 rounded-[3px] bg-[var(--ok)]" />
              Lãi dương
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="h-2.5 w-2.5 rounded-[3px] bg-[var(--bad)]" />
              Lỗ / Âm
            </span>
          </div>
        </SectionCardHeader>
        <SectionCardBody className="p-3 sm:p-4">
          <div className="w-full overflow-x-auto" role="region" aria-label={title} tabIndex={0}>
            <svg
              viewBox={`0 0 ${width} ${height}`}
              role="img"
              aria-label={title}
              className="block h-auto w-full min-w-[540px]"
            >
              <title>{title}</title>
              <line
                x1={paddingX}
                y1={baselineY}
                x2={width - paddingX}
                y2={baselineY}
                stroke="var(--border)"
                strokeWidth="1.5"
              />
              {bars.map((bar, index) => {
                const centerX = paddingX + slotWidth * index + slotWidth / 2;
                const x = centerX - barWidth / 2;
                const isNeg = bar.value < 0;
                const rawHeight = isNeg
                  ? Math.round(bar.heightRatio * Math.max(24, maxNegHeight - 16))
                  : Math.round(bar.heightRatio * Math.max(24, maxPosHeight - 18));
                const barH = bar.value === 0 ? 2 : Math.max(4, rawHeight);
                const y = isNeg ? baselineY : baselineY - barH;
                const labelY = isNeg ? y + barH + 13 : y - 6;

                return (
                  <g key={bar.code}>
                    <rect
                      x={x}
                      y={y}
                      width={barWidth}
                      height={barH}
                      rx="4"
                      fill={fillByTone[bar.tone]}
                    >
                      <title>{`${bar.label} (${bar.code}): ${formatVnd(bar.value)}`}</title>
                    </rect>
                    <text
                      x={centerX}
                      y={labelY}
                      textAnchor="middle"
                      fontSize="11"
                      fontWeight="600"
                      fill={isNeg ? "var(--bad-fg)" : "var(--fg)"}
                    >
                      {formatCompactVnd(bar.value)}
                    </text>
                    <text
                      x={centerX}
                      y={height - 26}
                      textAnchor="middle"
                      fontSize="11"
                      fontWeight="700"
                      fill="var(--primary-ink)"
                    >
                      {bar.code}
                    </text>
                    <text
                      x={centerX}
                      y={height - 10}
                      textAnchor="middle"
                      fontSize="10"
                      fill="var(--muted)"
                    >
                      {bar.label}
                    </text>
                  </g>
                );
              })}
            </svg>
          </div>
        </SectionCardBody>
      </figure>
    </SectionCard>
  );
}

export function SvgHorizontalBarChart({
  title,
  items,
  primaryLabel,
  secondaryLabel
}: {
  title: string;
  items: readonly ComparisonBarItem[];
  primaryLabel: string;
  secondaryLabel?: string;
}) {
  if (items.length === 0) {
    return null;
  }

  const hasSecondary = secondaryLabel !== undefined;
  const rowHeight = hasSecondary ? 56 : 40;
  const labelColWidth = 148;
  const valueColWidth = 112;
  const barMaxWidth = 420;
  const width = labelColWidth + barMaxWidth + valueColWidth + 24;
  const height = items.length * rowHeight + 24;

  return (
    <SectionCard className="min-w-0 overflow-hidden">
      <figure className="m-0 min-w-0">
        <SectionCardHeader>
          <figcaption className="text-[14px] font-semibold text-[var(--fg)]">{title}</figcaption>
          <div
            className="flex flex-wrap items-center gap-x-3.5 gap-y-1 text-[12px] text-[var(--muted)]"
            aria-hidden="true"
          >
            <span className="inline-flex items-center gap-1.5">
              <span className="h-2.5 w-2.5 rounded-[3px] bg-[var(--primary)]" />
              {primaryLabel}
            </span>
            {secondaryLabel && (
              <>
                <span className="inline-flex items-center gap-1.5">
                  <span className="h-2.5 w-2.5 rounded-[3px] bg-[var(--ok)]" />
                  {secondaryLabel} (dương)
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <span className="h-2.5 w-2.5 rounded-[3px] bg-[var(--bad)]" />
                  {secondaryLabel} (âm)
                </span>
              </>
            )}
          </div>
        </SectionCardHeader>
        <SectionCardBody className="p-3 sm:p-4">
          <div className="w-full overflow-x-auto" role="region" aria-label={title} tabIndex={0}>
            <svg
              viewBox={`0 0 ${width} ${height}`}
              role="img"
              aria-label={title}
              className="block h-auto w-full min-w-[520px]"
            >
              <title>{title}</title>
              {items.map((item, idx) => {
                const top = 12 + idx * rowHeight;
                const primaryW =
                  item.primaryValue === 0
                    ? 3
                    : Math.max(6, Math.round(item.primaryRatio * barMaxWidth));
                const primaryFill = item.primaryValue < 0 ? "var(--bad)" : "var(--primary)";
                const secondaryVal = item.secondaryValue ?? 0;
                const secondaryW =
                  secondaryVal === 0
                    ? 3
                    : Math.max(6, Math.round((item.secondaryRatio ?? 0) * barMaxWidth));
                const secondaryFill = secondaryVal < 0 ? "var(--bad)" : "var(--ok)";

                return (
                  <g key={item.key}>
                    <text
                      x={labelColWidth - 10}
                      y={top + (hasSecondary ? 22 : 17)}
                      textAnchor="end"
                      fontSize="12"
                      fontWeight="600"
                      fill="var(--fg)"
                    >
                      {item.label}
                    </text>
                    <rect
                      x={labelColWidth}
                      y={top + 4}
                      width={primaryW}
                      height={16}
                      rx="3"
                      fill={primaryFill}
                    >
                      <title>{`${item.label} — ${primaryLabel}: ${formatVnd(item.primaryValue)}`}</title>
                    </rect>
                    <text
                      x={labelColWidth + primaryW + 8}
                      y={top + 16}
                      fontSize="11"
                      fontWeight="600"
                      fill={item.primaryValue < 0 ? "var(--bad-fg)" : "var(--fg)"}
                    >
                      {formatCompactVnd(item.primaryValue)}
                    </text>
                    {hasSecondary && (
                      <>
                        <rect
                          x={labelColWidth}
                          y={top + 25}
                          width={secondaryW}
                          height={14}
                          rx="3"
                          fill={secondaryFill}
                        >
                          <title>{`${item.label} — ${secondaryLabel}: ${formatVnd(secondaryVal)}`}</title>
                        </rect>
                        <text
                          x={labelColWidth + secondaryW + 8}
                          y={top + 36}
                          fontSize="11"
                          fontWeight="600"
                          fill={secondaryVal < 0 ? "var(--bad-fg)" : "var(--ok-fg)"}
                        >
                          {formatCompactVnd(secondaryVal)}
                        </text>
                      </>
                    )}
                  </g>
                );
              })}
            </svg>
          </div>
        </SectionCardBody>
      </figure>
    </SectionCard>
  );
}
