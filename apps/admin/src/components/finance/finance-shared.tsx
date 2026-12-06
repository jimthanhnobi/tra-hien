"use client";

import { AlertTriangle, Info, LockKeyhole } from "lucide-react";
import {
  evaluateCompleteness,
  formatCompactVnd,
  formatCount,
  formatVnd,
  type ComparisonBarItem,
  type FinanceCompletenessView,
  type WaterfallBar
} from "../../lib/finance-utils";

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
    <section className="finance-gate-card" aria-label={title}>
      <LockKeyhole size={24} aria-hidden="true" />
      <div className="finance-gate-body">
        <h3>{title}</h3>
        <p>{detail}</p>
        <p className="finance-gate-perms">
          Quyền yêu cầu:{" "}
          {requiredPermissions.map(perm => (
            <code key={perm}>{perm}</code>
          ))}
        </p>
      </div>
    </section>
  );
}

export function CompletenessBanner({ completeness }: { completeness: FinanceCompletenessView }) {
  const summary = evaluateCompleteness(completeness);
  if (!summary.isIncomplete && summary.unreturnedFailedShipmentsCount === 0) {
    return null;
  }

  return (
    <div className="finance-completeness-stack">
      {summary.isIncomplete && (
        <section
          className="finance-warning-banner"
          role="alert"
          aria-label="Cảnh báo độ đầy đủ dữ liệu BR-FIN-03"
        >
          <AlertTriangle size={22} aria-hidden="true" />
          <div className="finance-warning-body">
            <h3>{summary.warningMessage}</h3>
            <p>
              Một số dữ liệu giá vốn, phí vận chuyển hoặc đối soát trong kỳ chưa hoàn tất (BR-FIN-03). Số liệu lợi nhuận hiện tại chỉ mang tính tham khảo cho tới khi bổ sung đủ:
            </p>
            {summary.coreItems.length > 0 && (
              <ul className="finance-warning-list">
                {summary.coreItems.map(item => (
                  <li key={item.key}>
                    <strong>{formatCount(item.count)}</strong> — {item.label}
                  </li>
                ))}
              </ul>
            )}
          </div>
        </section>
      )}

      {summary.unreturnedFailedShipmentsCount > 0 && (
        <aside
          className="finance-info-banner"
          aria-label="Cảnh báo bổ trợ vận đơn giao thất bại chưa hoàn kho"
        >
          <Info size={19} aria-hidden="true" />
          <div>
            <strong>Cảnh báo bổ trợ (G16):</strong> Có{" "}
            <strong>{formatCount(summary.unreturnedFailedShipmentsCount)}</strong> vận đơn giao thất bại chưa xác nhận nhập hoàn về kho. Hàng vẫn đang ngoài kho cho tới khi xác nhận hoàn.
          </div>
        </aside>
      )}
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
  const hasNegative = bars.some(bar => bar.value < 0);
  const baselineY = hasNegative ? paddingTop + Math.round(chartHeight * 0.58) : paddingTop + chartHeight;
  const maxPosHeight = baselineY - paddingTop;
  const maxNegHeight = paddingTop + chartHeight - baselineY;
  const slotWidth = bars.length > 0 ? (width - paddingX * 2) / bars.length : width;
  const barWidth = Math.min(54, Math.max(24, Math.floor(slotWidth * 0.58)));

  const fillByTone: Record<WaterfallBar["tone"], string> = {
    revenue: "#214f40",
    positive: "#2b6b47",
    cost: "#8a5a19",
    negative: "#9b261c"
  };

  return (
    <figure className="finance-chart-card">
      <figcaption className="finance-chart-header">
        <h3>{title}</h3>
        <div className="finance-chart-legend" aria-hidden="true">
          <span><i className="legend-dot is-revenue" />Doanh thu</span>
          <span><i className="legend-dot is-cost" />Chi phí / Giá vốn</span>
          <span><i className="legend-dot is-positive" />Lãi dương</span>
          <span><i className="legend-dot is-negative" />Lỗ / Âm</span>
        </div>
      </figcaption>
      <div className="finance-svg-wrap" role="region" aria-label={title} tabIndex={0}>
        <svg
          viewBox={`0 0 ${width} ${height}`}
          role="img"
          aria-label={title}
          className="finance-svg-chart"
        >
          <title>{title}</title>
          <line
            x1={paddingX}
            y1={baselineY}
            x2={width - paddingX}
            y2={baselineY}
            stroke="#9fb0a2"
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
                  fill={isNeg ? "#8a2419" : "#24382f"}
                >
                  {formatCompactVnd(bar.value)}
                </text>
                <text
                  x={centerX}
                  y={height - 26}
                  textAnchor="middle"
                  fontSize="11"
                  fontWeight="700"
                  fill="#214f40"
                >
                  {bar.code}
                </text>
                <text
                  x={centerX}
                  y={height - 10}
                  textAnchor="middle"
                  fontSize="10"
                  fill="#526158"
                >
                  {bar.label}
                </text>
              </g>
            );
          })}
        </svg>
      </div>
    </figure>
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
    <figure className="finance-chart-card">
      <figcaption className="finance-chart-header">
        <h3>{title}</h3>
        <div className="finance-chart-legend" aria-hidden="true">
          <span><i className="legend-dot is-revenue" />{primaryLabel}</span>
          {secondaryLabel && (
            <>
              <span><i className="legend-dot is-positive" />{secondaryLabel} (dương)</span>
              <span><i className="legend-dot is-negative" />{secondaryLabel} (âm)</span>
            </>
          )}
        </div>
      </figcaption>
      <div className="finance-svg-wrap" role="region" aria-label={title} tabIndex={0}>
        <svg
          viewBox={`0 0 ${width} ${height}`}
          role="img"
          aria-label={title}
          className="finance-svg-chart"
        >
          <title>{title}</title>
          {items.map((item, idx) => {
            const top = 12 + idx * rowHeight;
            const primaryW = item.primaryValue === 0 ? 3 : Math.max(6, Math.round(item.primaryRatio * barMaxWidth));
            const primaryFill = item.primaryValue < 0 ? "#9b261c" : "#214f40";
            const secondaryVal = item.secondaryValue ?? 0;
            const secondaryW = secondaryVal === 0 ? 3 : Math.max(6, Math.round((item.secondaryRatio ?? 0) * barMaxWidth));
            const secondaryFill = secondaryVal < 0 ? "#9b261c" : "#2b6b47";

            return (
              <g key={item.key}>
                <text
                  x={labelColWidth - 10}
                  y={top + (hasSecondary ? 22 : 17)}
                  textAnchor="end"
                  fontSize="12"
                  fontWeight="600"
                  fill="#24382f"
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
                  fill="#24382f"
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
                      fill={secondaryVal < 0 ? "#8a2419" : "#1c5c33"}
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
    </figure>
  );
}
