"use client";

import { memo } from "react";
import { useQuery } from "@tanstack/react-query";
import { AlertTriangle, BarChart3, LockKeyhole, RefreshCw } from "lucide-react";
import type { Auth } from "../../lib/api";
import { cn } from "../../lib/cn";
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
import {
  Alert,
  Badge,
  Button,
  FormErrorBanner,
  InlineLoading,
  SectionCard,
  SectionCardBody,
  SectionCardHeader
} from "../ui/index";

const CampaignFunnelSvgChart = memo(function CampaignFunnelSvgChart({
  bars
}: {
  bars: readonly CampaignFunnelBar[];
}) {
  const labelColWidth = 160;
  const barMaxWidth = 390;
  const valueColWidth = 90;
  const rowHeight = 36;
  const width = labelColWidth + barMaxWidth + valueColWidth + 24;
  const height = bars.length * rowHeight + 20;

  const fillByTone: Record<CampaignFunnelBar["tone"], string> = {
    primary: "var(--primary)",
    accent: "var(--tea)",
    success: "var(--ok)"
  };

  return (
    <SectionCard className="min-w-0 overflow-hidden">
      <SectionCardHeader>
        <h5 className="text-[13.5px] font-semibold text-[var(--fg)]">
          Phễu chuyển đổi chiến dịch
        </h5>
        <div
          className="flex flex-wrap items-center gap-3 text-xs text-[var(--muted)]"
          aria-hidden="true"
        >
          <span className="inline-flex items-center gap-1.5">
            <span className="h-2.5 w-2.5 rounded-full bg-[var(--primary)]" />
            Tiếp cận &amp; Gửi
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="h-2.5 w-2.5 rounded-full bg-[var(--tea)]" />
            Click &amp; Đơn gắn
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="h-2.5 w-2.5 rounded-full bg-[var(--ok)]" />
            Đơn đã giao
          </span>
        </div>
      </SectionCardHeader>
      <SectionCardBody className="p-3 sm:p-4">
        <div
          className="w-full overflow-x-auto"
          role="region"
          aria-label="Biểu đồ phễu chuyển đổi chiến dịch"
          tabIndex={0}
        >
          <svg
            viewBox={`0 0 ${width} ${height}`}
            role="img"
            aria-label="Biểu đồ phễu chuyển đổi chiến dịch từ người nhận đến đơn đã giao"
            className="block h-auto w-full min-w-[460px]"
          >
            <title>Phễu chuyển đổi chiến dịch</title>
            {bars.map((bar, idx) => {
              const top = 10 + idx * rowHeight;
              const barWidth =
                bar.count === 0 ? 4 : Math.max(8, Math.round(bar.ratio * barMaxWidth));
              return (
                <g key={bar.key}>
                  <text
                    x={labelColWidth - 10}
                    y={top + 18}
                    textAnchor="end"
                    fontSize="12"
                    fontWeight="600"
                    fill="var(--fg)"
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
                    fill="var(--fg)"
                  >
                    {formatCount(bar.count)}
                  </text>
                </g>
              );
            })}
          </svg>
        </div>
      </SectionCardBody>
    </SectionCard>
  );
});

const CampaignFinanceSvgChart = memo(function CampaignFinanceSvgChart({
  bars
}: {
  bars: readonly WaterfallBar[];
}) {
  const width = 660;
  const height = 250;
  const paddingTop = 26;
  const paddingBottom = 52;
  const paddingX = 24;
  const chartHeight = height - paddingTop - paddingBottom;
  const hasNegative = bars.some((bar) => bar.value < 0);
  const baselineY = hasNegative
    ? paddingTop + Math.round(chartHeight * 0.56)
    : paddingTop + chartHeight;
  const maxPosHeight = baselineY - paddingTop;
  const maxNegHeight = paddingTop + chartHeight - baselineY;
  const slotWidth = bars.length > 0 ? (width - paddingX * 2) / bars.length : width;
  const barWidth = Math.min(54, Math.max(28, Math.floor(slotWidth * 0.54)));

  const fillByTone: Record<WaterfallBar["tone"], string> = {
    revenue: "var(--primary)",
    positive: "var(--ok)",
    cost: "var(--tea)",
    negative: "var(--bad)"
  };

  return (
    <SectionCard className="min-w-0 overflow-hidden">
      <SectionCardHeader>
        <h5 className="text-[13.5px] font-semibold text-[var(--fg)]">
          Cơ cấu Doanh thu thuần → Lãi sau marketing (VND)
        </h5>
        <div
          className="flex flex-wrap items-center gap-3 text-xs text-[var(--muted)]"
          aria-hidden="true"
        >
          <span className="inline-flex items-center gap-1.5">
            <span className="h-2.5 w-2.5 rounded-full bg-[var(--primary)]" />
            Doanh thu
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="h-2.5 w-2.5 rounded-full bg-[var(--tea)]" />
            Giá vốn / Chi phí M
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="h-2.5 w-2.5 rounded-full bg-[var(--ok)]" />
            Lãi dương
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="h-2.5 w-2.5 rounded-full bg-[var(--bad)]" />
            Lỗ / Âm
          </span>
        </div>
      </SectionCardHeader>
      <SectionCardBody className="p-3 sm:p-4">
        <div
          className="w-full overflow-x-auto"
          role="region"
          aria-label="Biểu đồ cơ cấu doanh thu thuần đến lãi sau marketing"
          tabIndex={0}
        >
          <svg
            viewBox={`0 0 ${width} ${height}`}
            role="img"
            aria-label="Biểu đồ cơ cấu doanh thu thuần, giá vốn, lãi gộp, chi phí marketing và lãi sau marketing"
            className="block h-auto w-full min-w-[460px]"
          >
            <title>Cơ cấu Doanh thu thuần đến Lãi sau marketing</title>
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
                    y={height - 24}
                    textAnchor="middle"
                    fontSize="11"
                    fontWeight="700"
                    fill="var(--primary-ink)"
                  >
                    {bar.code}
                  </text>
                  <text
                    x={centerX}
                    y={height - 8}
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
    </SectionCard>
  );
});

interface MetricCardProps {
  label: string;
  value: string;
  subtext: string;
  tone?: "default" | "highlight" | "danger";
}

function MetricCard({ label, value, subtext, tone = "default" }: MetricCardProps) {
  return (
    <div
      className={cn(
        "min-w-0 rounded-[var(--radius)] border p-3.5 transition-colors",
        tone === "danger"
          ? "border-[var(--bad)]/35 bg-[var(--bad-bg)]/45"
          : tone === "highlight"
            ? "border-[var(--primary-border)] bg-[var(--primary-soft)]/50"
            : "border-[var(--border)] bg-[var(--canvas)]/60"
      )}
    >
      <p className="text-xs font-medium text-[var(--muted)]">{label}</p>
      <p
        className={cn(
          "mt-1 break-words text-lg font-bold tracking-tight tabular-nums",
          tone === "danger"
            ? "text-[var(--bad-fg)]"
            : tone === "highlight"
              ? "text-[var(--primary-ink)]"
              : "text-[var(--fg)]"
        )}
      >
        {value}
      </p>
      <p className="mt-1 text-[11.5px] leading-relaxed text-[var(--muted)]">{subtext}</p>
    </div>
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
    queryFn: ({ signal }) => marketingApi.getCampaignMetrics(campaign.id, signal),
    staleTime: 30_000,
    refetchOnWindowFocus: false
  });

  const metrics = metricsQuery.data;
  const showCostSection = Boolean(canReadCosts && metrics && hasCostMetrics(metrics));
  const funnelBars = metrics ? buildCampaignFunnelBars(metrics) : [];
  const financeBars =
    metrics && showCostSection ? buildCampaignFinanceWaterfallBars(metrics) : [];

  return (
    <SectionCard aria-labelledby="campaign-metrics-heading" className="min-w-0">
      <SectionCardHeader>
        <div className="min-w-0 flex-1 space-y-1">
          <h4
            id="campaign-metrics-heading"
            className="flex items-center gap-2 text-[14.5px] font-semibold text-[var(--fg)]"
          >
            <BarChart3 size={16} aria-hidden="true" className="shrink-0 text-[var(--primary)]" />
            <span>Hiệu quả chiến dịch (BR-MKT-10)</span>
          </h4>
          <p className="text-xs leading-relaxed text-[var(--muted)]">
            Cửa sổ ghi nhận đơn:{" "}
            <strong className="font-semibold text-[var(--fg-2)]">
              {formatAttributionWindow(
                metrics?.attributionWindowStartsAt ?? campaign.startsAt,
                metrics?.attributionWindowEndsAtExclusive ?? null
              )}
            </strong>
            {metrics && <> · Cập nhật lúc {formatVietnamDateTime(metrics.generatedAtUtc)}</>}
          </p>
        </div>
        <div className="shrink-0">
          <Button
            variant="outline"
            size="sm"
            disabled={metricsQuery.isFetching}
            onClick={() => void metricsQuery.refetch()}
          >
            <RefreshCw
              size={14}
              aria-hidden="true"
              className={metricsQuery.isFetching ? "animate-spin" : undefined}
            />
            <span>{metricsQuery.isFetching ? "Đang tính…" : "Làm mới chỉ số"}</span>
          </Button>
        </div>
      </SectionCardHeader>

      <SectionCardBody className="min-w-0 space-y-4">
        {metricsQuery.isPending ? (
          <InlineLoading label="Đang tính toán chỉ số hiệu quả chiến dịch…" />
        ) : metricsQuery.isError || !metrics ? (
          <FormErrorBanner
            error={metricsQuery.error}
            onReload={() => void metricsQuery.refetch()}
            reloadLabel="Thử tính lại"
          />
        ) : (
          <div className="min-w-0 space-y-4">
            {/* Funnel KPIs (visible to all marketing.write users) */}
            <div
              className="grid min-w-0 grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4"
              aria-label="Chỉ số phễu tiếp cận chiến dịch"
            >
              <MetricCard
                label="Người nhận / Đã gửi"
                value={`${formatCount(metrics.sentRecipientsCount)} / ${formatCount(metrics.recipientsCount)}`}
                subtext={`Chờ gửi: ${formatCount(metrics.selectedRecipientsCount)} · Bỏ qua: ${formatCount(metrics.skippedRecipientsCount)}`}
              />
              <MetricCard
                label="Đã click (không bot)"
                value={formatCount(metrics.clickedRecipientsCount)}
                subtext={`Tỉ lệ click/đã gửi: ${formatCampaignRate(metrics.clickRatePercent)} · Tổng click: ${formatCount(metrics.totalNonBotClicksCount)}`}
              />
              <MetricCard
                label="Đơn gắn chiến dịch"
                value={formatCount(metrics.attributedOrdersCount)}
                subtext="Đặt trong cửa sổ chiến dịch (loại đơn lịch sử)"
              />
              <MetricCard
                label="Đơn đã giao"
                value={formatCount(metrics.deliveredOrdersCount)}
                subtext={`Chuyển đổi từ lượt click: ${formatCampaignRate(metrics.conversionRatePercent)}`}
                tone="highlight"
              />
            </div>

            {/* Revenue & Marketing Spend KPIs (visible to all marketing.write users) */}
            <div
              className="grid min-w-0 grid-cols-1 gap-3 md:grid-cols-2"
              aria-label="Doanh thu thuần và chi phí chiến dịch"
            >
              <MetricCard
                label="Doanh thu thuần (NR)"
                value={formatVnd(metrics.netRevenueVnd)}
                subtext={`Hàng (R1): ${formatVnd(metrics.grossMerchandiseVnd)} · Ship (S): ${formatVnd(metrics.shippingFeeRevenueVnd)} · Hoàn (RF): ${formatVnd(metrics.refundsVnd)}`}
                tone={metrics.netRevenueVnd < 0 ? "danger" : "highlight"}
              />
              <MetricCard
                label="Chi phí chiến dịch (M)"
                value={formatVnd(metrics.marketingExpenseVnd)}
                subtext={`Ngân sách dự kiến: ${
                  metrics.budgetVnd != null ? formatVnd(metrics.budgetVnd) : "Chưa đặt ngân sách"
                }`}
              />
            </div>

            <CampaignFunnelSvgChart bars={funnelBars} />

            {/* Cost / Profit / ROI Section (strictly gated on costs.read; negative values preserved without clamping) */}
            {showCostSection ? (
              <div className="min-w-0 space-y-4" aria-label="Chỉ số giá vốn, lãi gộp và ROI">
                {(metrics.missingOrderLineCostCount ?? 0) > 0 && (
                  <Alert
                    tone="warn"
                    role="alert"
                    icon={<AlertTriangle size={18} aria-hidden="true" />}
                    title={metrics.profitWarningMessage ?? "Lãi chưa chính xác"}
                  >
                    <p>
                      Có{" "}
                      <strong className="font-semibold tabular-nums">
                        {formatCount(metrics.missingOrderLineCostCount ?? 0)}
                      </strong>{" "}
                      dòng đơn hàng đã giao chưa có giá vốn (
                      <code className="rounded bg-[var(--bg)]/70 px-1 py-0.5 font-mono text-[11.5px]">
                        unit_cost_vnd
                      </code>
                      ). Số liệu lãi gộp và ROI chỉ mang tính tham khảo cho đến khi bổ sung đầy đủ
                      giá vốn.
                    </p>
                  </Alert>
                )}

                <div className="grid min-w-0 grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
                  <MetricCard
                    label="Giá vốn hàng bán (COGS)"
                    value={formatVnd(metrics.cogsVnd!)}
                    subtext={`Bán (C1): ${formatVnd(metrics.soldCogsVnd ?? 0)} − Nhập hoàn (C2): ${formatVnd(metrics.returnRestockCogsVnd ?? 0)}`}
                  />
                  <MetricCard
                    label="Lãi gộp (GP = NR − COGS)"
                    value={formatSignedVnd(metrics.grossProfitVnd!)}
                    subtext="Khớp công thức P&L Phase 4 (Zero-Drift)"
                    tone={metrics.grossProfitVnd! < 0 ? "danger" : "default"}
                  />
                  <MetricCard
                    label="Lãi sau marketing (GP − M)"
                    value={formatSignedVnd(metrics.profitAfterMarketingVnd!)}
                    subtext="Chưa trừ chi phí vận hành (F) và cố định/khác (X)"
                    tone={
                      metrics.profitAfterMarketingVnd! < 0
                        ? "danger"
                        : metrics.profitAfterMarketingVnd! > 0
                          ? "highlight"
                          : "default"
                    }
                  />
                  <MetricCard
                    label="ROI chiến dịch ((GP − M) / M)"
                    value={formatCampaignRoi(metrics.roiPercent)}
                    subtext={
                      metrics.marketingExpenseVnd > 0
                        ? `Trên chi phí marketing ${formatVnd(metrics.marketingExpenseVnd)}`
                        : "Chưa phát sinh chi phí marketing gắn chiến dịch"
                    }
                    tone={
                      metrics.roiPercent != null && metrics.roiPercent < 0
                        ? "danger"
                        : metrics.roiPercent != null && metrics.roiPercent > 0
                          ? "highlight"
                          : "default"
                    }
                  />
                </div>

                <CampaignFinanceSvgChart bars={financeBars} />

                {metrics.profitDefinitionNote && (
                  <p className="rounded-[var(--radius)] border border-[var(--border-soft)] bg-[var(--canvas)] px-3.5 py-2.5 text-xs leading-relaxed text-[var(--muted)]">
                    {metrics.profitDefinitionNote}
                  </p>
                )}
              </div>
            ) : (
              <div
                className="flex items-start gap-3 rounded-[var(--radius)] border border-[var(--border)] bg-[var(--canvas)] p-4"
                aria-label="Chỉ số giá vốn, lãi gộp và ROI bị giới hạn quyền"
              >
                <span
                  aria-hidden="true"
                  className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-[var(--accent)] text-[var(--muted)]"
                >
                  <LockKeyhole size={18} />
                </span>
                <div className="min-w-0 flex-1 space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <h5 className="text-[13.5px] font-semibold text-[var(--fg)]">
                      Chỉ số giá vốn, lãi gộp &amp; ROI bị giới hạn
                    </h5>
                    <Badge tone="neu" className="font-mono">
                      costs.read
                    </Badge>
                  </div>
                  <p className="text-xs leading-relaxed text-[var(--muted)]">
                    Tài khoản hiện tại không có quyền xem giá vốn nên các chỉ số COGS, lãi gộp, lãi
                    sau marketing và ROI được ẩn hoàn toàn (không hiển thị số giả).
                  </p>
                </div>
              </div>
            )}
          </div>
        )}
      </SectionCardBody>
    </SectionCard>
  );
}
