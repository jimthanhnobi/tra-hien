"use client";

import { useQuery } from "@tanstack/react-query";
import { AlertTriangle, BarChart3, LockKeyhole, RefreshCw } from "lucide-react";
import type { Auth } from "../../lib/api";
import {
  formatCompactVnd,
  formatCount,
  formatSignedVnd,
  formatVnd,
  type WaterfallBar
} from "../../lib/finance-utils";
import {
  buildCampaignFinanceWaterfallBars,
  buildCampaignFunnelBars,
  formatAttributionWindow,
  formatCampaignRate,
  formatCampaignRoi,
  formatVietnamDateTime,
  hasCostMetrics,
  MarketingApi,
  marketingQueryKeys,
  type CampaignDetailView,
  type CampaignFunnelBar,
  type CampaignMetricsView
} from "../../lib/marketing-api";
import { FormError, Pending } from "../ui";

function CampaignFunnelSvgChart({ bars }: { bars: readonly CampaignFunnelBar[] }) {
  const labelColWidth = 160;
  const barMaxWidth = 390;
  const valueColWidth = 90;
  const rowHeight = 36;
  const width = labelColWidth + barMaxWidth + valueColWidth + 24;
  const height = bars.length * rowHeight + 20;

  const fillByTone: Record<CampaignFunnelBar["tone"], string> = {
    primary: "#214f40",
    accent: "#406b57",
    success: "#2b6b47"
  };

  return (
    <figure className="finance-chart-card">
      <figcaption className="finance-chart-header">
        <h5>Phễu chuyển đổi chiến dịch</h5>
        <div className="finance-chart-legend" aria-hidden="true">
          <span><i className="legend-dot is-revenue" />Tiếp cận &amp; Gửi</span>
          <span><i className="legend-dot is-positive" />Đơn đã giao</span>
        </div>
      </figcaption>
      <div className="finance-svg-wrap" role="region" aria-label="Biểu đồ phễu chuyển đổi chiến dịch" tabIndex={0}>
        <svg
          viewBox={`0 0 ${width} ${height}`}
          role="img"
          aria-label="Biểu đồ phễu chuyển đổi chiến dịch từ người nhận đến đơn đã giao"
          className="finance-svg-chart"
        >
          <title>Phễu chuyển đổi chiến dịch</title>
          {bars.map((bar, idx) => {
            const top = 10 + idx * rowHeight;
            const barWidth = bar.count === 0 ? 4 : Math.max(8, Math.round(bar.ratio * barMaxWidth));
            return (
              <g key={bar.key}>
                <text
                  x={labelColWidth - 10}
                  y={top + 18}
                  textAnchor="end"
                  fontSize="12"
                  fontWeight="600"
                  fill="#24382f"
                >
                  {bar.label}
                </text>
                <rect
                  x={labelColWidth}
                  y={top + 4}
                  width={barWidth}
                  height={18}
                  rx="4"
                  fill={fillByTone[bar.tone]}
                >
                  <title>{`${bar.label}: ${formatCount(bar.count)}`}</title>
                </rect>
                <text
                  x={labelColWidth + barWidth + 8}
                  y={top + 18}
                  fontSize="12"
                  fontWeight="700"
                  fill="#24382f"
                >
                  {formatCount(bar.count)}
                </text>
              </g>
            );
          })}
        </svg>
      </div>
    </figure>
  );
}

function CampaignFinanceSvgChart({ bars }: { bars: readonly WaterfallBar[] }) {
  const width = 660;
  const height = 250;
  const paddingTop = 26;
  const paddingBottom = 52;
  const paddingX = 24;
  const chartHeight = height - paddingTop - paddingBottom;
  const hasNegative = bars.some(bar => bar.value < 0);
  const baselineY = hasNegative ? paddingTop + Math.round(chartHeight * 0.56) : paddingTop + chartHeight;
  const maxPosHeight = baselineY - paddingTop;
  const maxNegHeight = paddingTop + chartHeight - baselineY;
  const slotWidth = bars.length > 0 ? (width - paddingX * 2) / bars.length : width;
  const barWidth = Math.min(54, Math.max(28, Math.floor(slotWidth * 0.54)));

  const fillByTone: Record<WaterfallBar["tone"], string> = {
    revenue: "#214f40",
    positive: "#2b6b47",
    cost: "#8a5a19",
    negative: "#9b261c"
  };

  return (
    <figure className="finance-chart-card">
      <figcaption className="finance-chart-header">
        <h5>Cơ cấu Doanh thu thuần → Lãi sau marketing (VND)</h5>
        <div className="finance-chart-legend" aria-hidden="true">
          <span><i className="legend-dot is-revenue" />Doanh thu</span>
          <span><i className="legend-dot is-cost" />Giá vốn / Chi phí M</span>
          <span><i className="legend-dot is-positive" />Lãi dương</span>
          <span><i className="legend-dot is-negative" />Lỗ / Âm</span>
        </div>
      </figcaption>
      <div
        className="finance-svg-wrap"
        role="region"
        aria-label="Biểu đồ cơ cấu doanh thu thuần đến lãi sau marketing"
        tabIndex={0}
      >
        <svg
          viewBox={`0 0 ${width} ${height}`}
          role="img"
          aria-label="Biểu đồ cơ cấu doanh thu thuần, giá vốn, lãi gộp, chi phí marketing và lãi sau marketing"
          className="finance-svg-chart"
        >
          <title>Cơ cấu Doanh thu thuần đến Lãi sau marketing</title>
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
                <rect x={x} y={y} width={barWidth} height={barH} rx="4" fill={fillByTone[bar.tone]}>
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
                  y={height - 24}
                  textAnchor="middle"
                  fontSize="11"
                  fontWeight="700"
                  fill="#214f40"
                >
                  {bar.code}
                </text>
                <text
                  x={centerX}
                  y={height - 8}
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

export function CampaignMetricsPanel({
  campaign,
  user,
  marketingApi
}: {
  campaign: CampaignDetailView;
  user: Auth["user"];
  marketingApi: MarketingApi;
}) {
  const canReadCosts = user.permissions.includes("costs.read");

  const metricsQuery = useQuery<CampaignMetricsView>({
    queryKey: marketingQueryKeys.campaignMetrics(campaign.id),
    queryFn: ({ signal }) => marketingApi.getCampaignMetrics(campaign.id, signal)
  });

  const metrics = metricsQuery.data;
  const showCostSection = Boolean(canReadCosts && metrics && hasCostMetrics(metrics));
  const funnelBars = metrics ? buildCampaignFunnelBars(metrics) : [];
  const financeBars = metrics && showCostSection ? buildCampaignFinanceWaterfallBars(metrics) : [];

  return (
    <section className="inventory-stack finance-subpanel" aria-labelledby="campaign-metrics-heading">
      <div className="inventory-section-header">
        <div>
          <h4 id="campaign-metrics-heading">
            <BarChart3 size={16} aria-hidden="true" /> Hiệu quả chiến dịch (BR-MKT-10)
          </h4>
          <p className="hint">
            Cửa sổ ghi nhận đơn:{" "}
            <strong>
              {formatAttributionWindow(
                metrics?.attributionWindowStartsAt ?? campaign.startsAt,
                metrics?.attributionWindowEndsAtExclusive ?? null
              )}
            </strong>
            {metrics && (
              <>
                {" "}
                · Cập nhật lúc {formatVietnamDateTime(metrics.generatedAtUtc)}
              </>
            )}
          </p>
        </div>
        <div className="finance-actions">
          <button
            type="button"
            className="button secondary small"
            disabled={metricsQuery.isFetching}
            onClick={() => void metricsQuery.refetch()}
          >
            <RefreshCw size={14} aria-hidden="true" />
            <span>{metricsQuery.isFetching ? "Đang tính…" : "Làm mới chỉ số"}</span>
          </button>
        </div>
      </div>

      {metricsQuery.isPending ? (
        <Pending>Đang tính toán chỉ số hiệu quả chiến dịch…</Pending>
      ) : metricsQuery.isError || !metrics ? (
        <FormError error={metricsQuery.error} />
      ) : (
        <div className="inventory-stack">
          {/* Funnel KPIs (visible to all marketing.write users) */}
          <div className="finance-kpi-grid" aria-label="Chỉ số phễu tiếp cận chiến dịch">
            <div className="finance-kpi-card">
              <span>Người nhận / Đã gửi</span>
              <strong>
                {formatCount(metrics.sentRecipientsCount)} / {formatCount(metrics.recipientsCount)}
              </strong>
              <small>
                Chờ gửi: {formatCount(metrics.selectedRecipientsCount)} · Bỏ qua:{" "}
                {formatCount(metrics.skippedRecipientsCount)}
              </small>
            </div>

            <div className="finance-kpi-card">
              <span>Đã click (không bot)</span>
              <strong>{formatCount(metrics.clickedRecipientsCount)}</strong>
              <small>
                Tỉ lệ click/đã gửi: {formatCampaignRate(metrics.clickRatePercent)} · Tổng click:{" "}
                {formatCount(metrics.totalNonBotClicksCount)}
              </small>
            </div>

            <div className="finance-kpi-card">
              <span>Đơn gắn chiến dịch</span>
              <strong>{formatCount(metrics.attributedOrdersCount)}</strong>
              <small>Đặt trong cửa sổ chiến dịch (loại đơn lịch sử)</small>
            </div>

            <div className="finance-kpi-card is-highlight">
              <span>Đơn đã giao</span>
              <strong>{formatCount(metrics.deliveredOrdersCount)}</strong>
              <small>Chuyển đổi từ lượt click: {formatCampaignRate(metrics.conversionRatePercent)}</small>
            </div>
          </div>

          {/* Revenue & Marketing Spend KPIs (visible to all marketing.write users) */}
          <div className="finance-kpi-grid" aria-label="Doanh thu thuần và chi phí chiến dịch">
            <div className={`finance-kpi-card ${metrics.netRevenueVnd < 0 ? "is-danger" : "is-highlight"}`}>
              <span>Doanh thu thuần (NR)</span>
              <strong className={metrics.netRevenueVnd < 0 ? "is-negative" : undefined}>
                {formatVnd(metrics.netRevenueVnd)}
              </strong>
              <small>
                Hàng (R1): {formatVnd(metrics.grossMerchandiseVnd)} · Ship (S):{" "}
                {formatVnd(metrics.shippingFeeRevenueVnd)} · Hoàn (RF): {formatVnd(metrics.refundsVnd)}
              </small>
            </div>

            <div className="finance-kpi-card">
              <span>Chi phí chiến dịch (M)</span>
              <strong>{formatVnd(metrics.marketingExpenseVnd)}</strong>
              <small>
                Ngân sách dự kiến:{" "}
                {metrics.budgetVnd != null ? formatVnd(metrics.budgetVnd) : "Chưa đặt ngân sách"}
              </small>
            </div>
          </div>

          <CampaignFunnelSvgChart bars={funnelBars} />

          {/* Cost / Profit / ROI Section (strictly gated on costs.read) */}
          {showCostSection ? (
            <div className="inventory-stack" aria-label="Chỉ số giá vốn, lãi gộp và ROI">
              {(metrics.missingOrderLineCostCount ?? 0) > 0 && (
                <section
                  className="finance-warning-banner"
                  role="alert"
                  aria-label="Cảnh báo thiếu dữ liệu giá vốn"
                >
                  <AlertTriangle size={20} aria-hidden="true" />
                  <div className="finance-warning-body">
                    <h5>{metrics.profitWarningMessage ?? "Lãi chưa chính xác"}</h5>
                    <p>
                      Có <strong>{formatCount(metrics.missingOrderLineCostCount ?? 0)}</strong> dòng đơn hàng đã
                      giao chưa có giá vốn (<code>unit_cost_vnd</code>). Số liệu lãi gộp và ROI chỉ mang tính tham
                      khảo cho đến khi bổ sung đầy đủ giá vốn.
                    </p>
                  </div>
                </section>
              )}

              <div className="finance-kpi-grid">
                <div className="finance-kpi-card">
                  <span>Giá vốn hàng bán (COGS)</span>
                  <strong>{formatVnd(metrics.cogsVnd!)}</strong>
                  <small>
                    Bán (C1): {formatVnd(metrics.soldCogsVnd ?? 0)} − Nhập hoàn (C2):{" "}
                    {formatVnd(metrics.returnRestockCogsVnd ?? 0)}
                  </small>
                </div>

                <div className={`finance-kpi-card ${metrics.grossProfitVnd! < 0 ? "is-danger" : ""}`}>
                  <span>Lãi gộp (GP = NR − COGS)</span>
                  <strong className={metrics.grossProfitVnd! < 0 ? "is-negative" : undefined}>
                    {formatSignedVnd(metrics.grossProfitVnd!)}
                  </strong>
                  <small>Khớp công thức P&amp;L Phase 4 (Zero-Drift)</small>
                </div>

                <div
                  className={`finance-kpi-card ${
                    metrics.profitAfterMarketingVnd! < 0
                      ? "is-danger"
                      : metrics.profitAfterMarketingVnd! > 0
                        ? "is-highlight"
                        : ""
                  }`}
                >
                  <span>Lãi sau marketing (GP − M)</span>
                  <strong className={metrics.profitAfterMarketingVnd! < 0 ? "is-negative" : undefined}>
                    {formatSignedVnd(metrics.profitAfterMarketingVnd!)}
                  </strong>
                  <small>Chưa trừ chi phí vận hành (F) và cố định/khác (X)</small>
                </div>

                <div
                  className={`finance-kpi-card ${
                    metrics.roiPercent != null && metrics.roiPercent < 0
                      ? "is-danger"
                      : metrics.roiPercent != null && metrics.roiPercent > 0
                        ? "is-highlight"
                        : ""
                  }`}
                >
                  <span>ROI chiến dịch ((GP − M) / M)</span>
                  <strong className={metrics.roiPercent != null && metrics.roiPercent < 0 ? "is-negative" : undefined}>
                    {formatCampaignRoi(metrics.roiPercent)}
                  </strong>
                  <small>
                    {metrics.marketingExpenseVnd > 0
                      ? `Trên chi phí marketing ${formatVnd(metrics.marketingExpenseVnd)}`
                      : "Chưa phát sinh chi phí marketing gắn chiến dịch"}
                  </small>
                </div>
              </div>

              <CampaignFinanceSvgChart bars={financeBars} />

              {metrics.profitDefinitionNote && (
                <p className="finance-metric-note">{metrics.profitDefinitionNote}</p>
              )}
            </div>
          ) : (
            <section
              className="finance-gate-card"
              aria-label="Chỉ số giá vốn, lãi gộp và ROI bị giới hạn quyền"
            >
              <LockKeyhole size={22} aria-hidden="true" />
              <div className="finance-gate-body">
                <h5>Chỉ số giá vốn, lãi gộp &amp; ROI bị giới hạn</h5>
                <p>
                  Tài khoản hiện tại không có quyền xem giá vốn nên các chỉ số COGS, lãi gộp, lãi sau marketing và ROI
                  được ẩn hoàn toàn (không hiển thị số giả).
                </p>
                <p className="finance-gate-perms">
                  Quyền yêu cầu: <code>costs.read</code>
                </p>
              </div>
            </section>
          )}
        </div>
      )}
    </section>
  );
}
