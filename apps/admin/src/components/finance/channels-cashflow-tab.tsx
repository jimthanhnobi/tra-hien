"use client";

import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { RefreshCw } from "lucide-react";
import { cn } from "../../lib/cn";
import {
  FinanceApi,
  financeQueryKeys,
  type CashflowReportView,
  type ChannelReportView
} from "../../lib/finance-api";
import {
  buildCashflowChartBars,
  buildChannelChartBars,
  financeChannelLabel,
  formatCount,
  formatVietnamDate,
  formatVnd,
  type FinancePeriod,
  type FinancePermissions
} from "../../lib/finance-utils";
import { keepListWarm } from "../../lib/query-cache";
import {
  Alert,
  Badge,
  Button,
  SectionCard,
  SectionCardBody,
  SectionCardHeader,
  SegmentedTabs,
  type SegmentedTabItem
} from "../ui/index";
import {
  CompletenessBanner,
  FinanceKpiCard,
  FinanceQueryError,
  FinanceSectionSkeleton,
  PermissionGateNotice,
  SvgHorizontalBarChart
} from "./finance-shared";

const DIMENSION_TABS: readonly SegmentedTabItem[] = [
  { value: "sales_channel", label: "Theo kênh bán" },
  { value: "acquisition_source", label: "Theo nguồn khách" }
] as const;

export function ChannelsCashflowTab({
  api,
  permissions,
  period,
  includeBackfilled
}: {
  api: FinanceApi;
  permissions: FinancePermissions;
  period: FinancePeriod;
  includeBackfilled: boolean;
}) {
  const [dimension, setDimension] = useState<"sales_channel" | "acquisition_source">(
    "sales_channel"
  );

  const channelsQuery = useQuery<ChannelReportView>({
    queryKey: financeQueryKeys.channels(period.from, period.to, dimension, includeBackfilled),
    queryFn: ({ signal }) =>
      api.getChannels({ from: period.from, to: period.to, by: dimension, includeBackfilled }, signal),
    enabled: permissions.canViewCostReports,
    ...keepListWarm,
    staleTime: 30_000,
    refetchOnWindowFocus: false
  });

  const cashflowQuery = useQuery<CashflowReportView>({
    queryKey: financeQueryKeys.cashflow(period.from, period.to),
    queryFn: ({ signal }) => api.getCashflow({ from: period.from, to: period.to }, signal),
    enabled: permissions.canViewReadReports,
    ...keepListWarm,
    staleTime: 30_000,
    refetchOnWindowFocus: false
  });

  const channels = channelsQuery.data;
  const cashflow = cashflowQuery.data;

  return (
    <div
      className="min-w-0 space-y-6"
      role="tabpanel"
      id="finance-panel-channels-cashflow"
      aria-label="Kênh & Dòng tiền"
    >
      {/* 1. Channel / Acquisition Source Performance */}
      <section className="min-w-0 space-y-4" aria-labelledby="finance-channels-heading">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <h2
              id="finance-channels-heading"
              className="text-[16px] font-semibold text-[var(--fg)]"
            >
              Hiệu quả theo Kênh bán / Nguồn khách (BR-FIN-05)
            </h2>
            <p className="mt-0.5 text-[12.5px] text-[var(--muted)]">
              Hai chiều độc lập có cùng tổng doanh thu thuần (NR) — không cộng gộp hai bảng (AC-P4-03).
            </p>
          </div>

          {permissions.canViewCostReports && (
            <div className="flex flex-wrap items-center gap-2">
              <SegmentedTabs
                items={DIMENSION_TABS}
                value={dimension}
                onChange={(next) =>
                  setDimension(next as "sales_channel" | "acquisition_source")
                }
                ariaLabel="Chiều phân tích kênh"
              />
              <Button
                variant="outline"
                size="sm"
                onClick={() => {
                  void channelsQuery.refetch();
                }}
                disabled={channelsQuery.isFetching}
              >
                <RefreshCw
                  size={13}
                  aria-hidden="true"
                  className={cn(channelsQuery.isFetching && "animate-spin text-[var(--primary)]")}
                />
                <span>Làm mới</span>
              </Button>
            </div>
          )}
        </div>

        {!permissions.canViewCostReports ? (
          <PermissionGateNotice
            title="Báo cáo Kênh / Nguồn yêu cầu quyền xem giá vốn"
            requiredPermissions={["finance.read", "costs.read"]}
            detail="Báo cáo hiệu quả theo kênh chứa giá vốn (COGS) và lãi gộp (GP) nên yêu cầu cả finance.read và costs.read (GAP-P4-07). Khối Dòng tiền bên dưới vẫn hoạt động với quyền finance.read."
          />
        ) : channelsQuery.isPending && !channels ? (
          <FinanceSectionSkeleton kpiCount={4} rows={4} label="Đang tải báo cáo kênh / nguồn…" />
        ) : channelsQuery.isError ? (
          <FinanceQueryError
            error={channelsQuery.error}
            onRetry={() => {
              void channelsQuery.refetch();
            }}
          />
        ) : channels ? (
          <div
            className={cn(
              "min-w-0 space-y-4 transition-opacity",
              channelsQuery.isFetching && "opacity-75"
            )}
          >
            <CompletenessBanner completeness={channels.completeness} />

            <Alert tone="info">
              <strong className="font-semibold">Lãi sau marketing (GP − M):</strong>{" "}
              {channels.profitDefinitionNote ||
                "Chưa trừ chi phí vận hành bán hàng (F) và chi phí cố định & khác (X) (GAP-P4-02)."}
            </Alert>

            <SvgHorizontalBarChart
              title={
                dimension === "sales_channel"
                  ? "So sánh Doanh thu thuần & Lãi sau marketing theo Kênh bán"
                  : "So sánh Doanh thu thuần & Lãi sau marketing theo Nguồn khách"
              }
              items={buildChannelChartBars(channels.items)}
              primaryLabel="Doanh thu thuần (NR)"
              secondaryLabel="Lãi sau marketing"
            />

            <SectionCard className="min-w-0 overflow-hidden">
              <SectionCardHeader>
                <div className="min-w-0">
                  <h3 className="text-[14px] font-semibold text-[var(--fg)]">
                    {dimension === "sales_channel"
                      ? "Bảng hiệu quả theo kênh bán (sales_channel)"
                      : "Bảng hiệu quả theo nguồn khách (acquisition_source)"}
                  </h3>
                  <p className="text-[12px] text-[var(--muted)]">Kỳ {period.label}</p>
                </div>
                <Badge tone="neu">{formatCount(channels.items.length)} nhóm</Badge>
              </SectionCardHeader>

              <div
                className="w-full overflow-x-auto"
                role="region"
                aria-label="Bảng hiệu quả kênh và nguồn"
                tabIndex={0}
              >
                <table className="w-full min-w-[740px] border-collapse text-left text-[13px]">
                  <caption className="sr-only">
                    {dimension === "sales_channel"
                      ? "Theo kênh bán (sales_channel)"
                      : "Theo nguồn khách (acquisition_source)"}{" "}
                    · Kỳ {period.label}
                  </caption>
                  <thead>
                    <tr className="h-10 border-b border-[var(--border)] bg-[var(--head)]">
                      <th scope="col" className="px-4 py-2 font-medium text-[var(--fg)]">
                        {dimension === "sales_channel" ? "Kênh bán" : "Nguồn khách"}
                      </th>
                      <th scope="col" className="px-3 py-2 text-right font-medium text-[var(--fg)]">
                        Đơn
                      </th>
                      <th
                        scope="col"
                        className="px-3 py-2 text-right font-medium whitespace-nowrap text-[var(--fg)]"
                      >
                        DT thuần (NR)
                      </th>
                      <th
                        scope="col"
                        className="px-3 py-2 text-right font-medium whitespace-nowrap text-[var(--fg)]"
                      >
                        Giá vốn (COGS)
                      </th>
                      <th
                        scope="col"
                        className="px-3 py-2 text-right font-medium whitespace-nowrap text-[var(--fg)]"
                      >
                        Lãi gộp (GP)
                      </th>
                      <th
                        scope="col"
                        className="px-3 py-2 text-right font-medium whitespace-nowrap text-[var(--fg)]"
                      >
                        Marketing (M)
                      </th>
                      <th
                        scope="col"
                        className="px-4 py-2 text-right font-medium whitespace-nowrap text-[var(--fg)]"
                      >
                        Lãi sau marketing
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[var(--border-soft)]">
                    {channels.items.length === 0 ? (
                      <tr>
                        <td colSpan={7} className="px-4 py-10 text-center text-[var(--muted)]">
                          Chưa có dữ liệu đơn hàng hoặc chi phí marketing trong kỳ này.
                        </td>
                      </tr>
                    ) : (
                      channels.items.map((row) => (
                        <tr
                          key={row.key}
                          className="transition-colors hover:bg-[var(--canvas)]/70"
                        >
                          <th scope="row" className="px-4 py-2.5 font-medium text-[var(--fg)]">
                            <span>{financeChannelLabel(row.key)}</span>{" "}
                            <code className="ml-1 rounded bg-[var(--canvas)] px-1 py-0.5 font-mono text-[11px] font-normal text-[var(--muted)]">
                              {row.key}
                            </code>
                          </th>
                          <td className="px-3 py-2.5 text-right tabular-nums text-[var(--fg)]">
                            {formatCount(row.deliveredOrdersCount)}
                          </td>
                          <td
                            className={cn(
                              "px-3 py-2.5 text-right whitespace-nowrap tabular-nums",
                              row.netRevenueVnd < 0
                                ? "font-semibold text-[var(--bad-fg)]"
                                : "text-[var(--fg)]"
                            )}
                          >
                            {formatVnd(row.netRevenueVnd)}
                          </td>
                          <td className="px-3 py-2.5 text-right whitespace-nowrap tabular-nums text-[var(--fg)]">
                            {formatVnd(row.cogsVnd)}
                          </td>
                          <td
                            className={cn(
                              "px-3 py-2.5 text-right whitespace-nowrap tabular-nums",
                              row.grossProfitVnd < 0
                                ? "font-semibold text-[var(--bad-fg)]"
                                : "text-[var(--fg)]"
                            )}
                          >
                            {formatVnd(row.grossProfitVnd)}
                          </td>
                          <td className="px-3 py-2.5 text-right whitespace-nowrap tabular-nums text-[var(--fg)]">
                            {formatVnd(row.marketingExpenseVnd)}
                          </td>
                          <td
                            className={cn(
                              "px-4 py-2.5 text-right font-semibold whitespace-nowrap tabular-nums",
                              row.profitAfterMarketingVnd < 0
                                ? "text-[var(--bad-fg)]"
                                : "text-[var(--ok-fg)]"
                            )}
                          >
                            {formatVnd(row.profitAfterMarketingVnd)}
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                  <tfoot>
                    <tr className="border-t border-[var(--border)] bg-[var(--primary-soft)]/45 font-semibold">
                      <th scope="row" className="px-4 py-2.5 text-[var(--fg)]">
                        Tổng cộng (đã khớp P&amp;L)
                      </th>
                      <td className="px-3 py-2.5 text-right tabular-nums text-[var(--fg)]">
                        {formatCount(channels.totals.deliveredOrdersCount)}
                      </td>
                      <td
                        className={cn(
                          "px-3 py-2.5 text-right whitespace-nowrap tabular-nums",
                          channels.totals.netRevenueVnd < 0
                            ? "text-[var(--bad-fg)]"
                            : "text-[var(--fg)]"
                        )}
                      >
                        {formatVnd(channels.totals.netRevenueVnd)}
                      </td>
                      <td className="px-3 py-2.5 text-right whitespace-nowrap tabular-nums text-[var(--fg)]">
                        {formatVnd(channels.totals.cogsVnd)}
                      </td>
                      <td
                        className={cn(
                          "px-3 py-2.5 text-right whitespace-nowrap tabular-nums",
                          channels.totals.grossProfitVnd < 0
                            ? "text-[var(--bad-fg)]"
                            : "text-[var(--fg)]"
                        )}
                      >
                        {formatVnd(channels.totals.grossProfitVnd)}
                      </td>
                      <td className="px-3 py-2.5 text-right whitespace-nowrap tabular-nums text-[var(--fg)]">
                        {formatVnd(channels.totals.totalMarketingExpenseVnd)}
                      </td>
                      <td
                        className={cn(
                          "px-4 py-2.5 text-right whitespace-nowrap tabular-nums",
                          channels.totals.profitAfterMarketingVnd < 0
                            ? "text-[var(--bad-fg)]"
                            : "text-[var(--fg)]"
                        )}
                      >
                        {formatVnd(channels.totals.profitAfterMarketingVnd)}
                      </td>
                    </tr>
                  </tfoot>
                </table>
              </div>
            </SectionCard>

            <SectionCard
              aria-label="Chi phí marketing chưa gắn vào chiều đang xem"
              className="min-w-0 bg-[var(--canvas)]/60"
            >
              <SectionCardBody className="space-y-2 p-4">
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <span className="text-[13px] font-semibold text-[var(--fg)]">
                    Marketing chưa phân bổ vào chiều đang xem (unmappedMarketingVnd)
                  </span>
                  <strong className="text-[14px] font-semibold tabular-nums text-[var(--fg)]">
                    {formatVnd(channels.unmappedMarketingVnd)}
                  </strong>
                </div>
                <p className="text-[12.5px] leading-relaxed text-[var(--muted)]">
                  Bảo toàn Σ M đã khớp (
                  <span className="tabular-nums">
                    {formatVnd(channels.totals.mappedMarketingExpenseVnd)}
                  </span>
                  ) + Chưa phân bổ (
                  <span className="tabular-nums">{formatVnd(channels.unmappedMarketingVnd)}</span>) =
                  Tổng M (
                  <span className="tabular-nums">
                    {formatVnd(channels.totals.totalMarketingExpenseVnd)}
                  </span>
                  ).
                </p>
                {channels.unmappedMarketingBreakdown.length > 0 && (
                  <div className="flex flex-wrap gap-2 pt-1">
                    {channels.unmappedMarketingBreakdown.map((item, idx) => (
                      <Badge key={`${item.channel ?? "null"}-${idx}`} tone="neu">
                        <span>{financeChannelLabel(item.channel)}:</span>
                        <strong className="font-semibold tabular-nums">
                          {formatVnd(item.marketingExpenseVnd)}
                        </strong>
                      </Badge>
                    ))}
                  </div>
                )}
              </SectionCardBody>
            </SectionCard>
          </div>
        ) : null}
      </section>

      {/* 2. Cashflow */}
      <section className="min-w-0 space-y-4" aria-labelledby="finance-cashflow-heading">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <h2
              id="finance-cashflow-heading"
              className="text-[16px] font-semibold text-[var(--fg)]"
            >
              Dòng tiền thực thu / thực chi (BR-FIN-04)
            </h2>
            <p className="mt-0.5 text-[12.5px] text-[var(--muted)]">
              Kỳ {period.label} ({formatVietnamDate(period.from)} –{" "}
              {formatVietnamDate(period.endInclusive)}). Chống đếm trùng COD (GAP-P4-11); không trừ
              chi phí vào dòng tiền ròng.
            </p>
          </div>

          {permissions.canViewReadReports && (
            <Button
              variant="outline"
              size="sm"
              onClick={() => {
                void cashflowQuery.refetch();
              }}
              disabled={cashflowQuery.isFetching}
            >
              <RefreshCw
                size={13}
                aria-hidden="true"
                className={cn(cashflowQuery.isFetching && "animate-spin text-[var(--primary)]")}
              />
              <span>Làm mới</span>
            </Button>
          )}
        </div>

        {!permissions.canViewReadReports ? (
          <PermissionGateNotice
            title="Báo cáo Dòng tiền yêu cầu quyền finance.read"
            requiredPermissions={["finance.read"]}
            detail="Tài khoản hiện tại không có quyền finance.read nên không tải báo cáo dòng tiền."
          />
        ) : cashflowQuery.isPending && !cashflow ? (
          <FinanceSectionSkeleton kpiCount={4} rows={4} label="Đang tải báo cáo dòng tiền…" />
        ) : cashflowQuery.isError ? (
          <FinanceQueryError
            error={cashflowQuery.error}
            onRetry={() => {
              void cashflowQuery.refetch();
            }}
          />
        ) : cashflow ? (
          <div
            className={cn(
              "min-w-0 space-y-4 transition-opacity",
              cashflowQuery.isFetching && "opacity-75"
            )}
          >
            <div
              className="grid min-w-0 grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-5"
              aria-label="Chỉ số dòng tiền"
            >
              <FinanceKpiCard
                label="Tổng tiền vào"
                value={formatVnd(cashflow.totalCashInflowVnd)}
                tone="highlight"
              />
              <FinanceKpiCard
                label="Tổng tiền ra (hoàn tiền)"
                value={formatVnd(cashflow.totalCashOutflowVnd)}
              />
              <FinanceKpiCard
                label="Dòng tiền ròng (Vào − Ra)"
                value={formatVnd(cashflow.netCashflowVnd)}
                tone={cashflow.netCashflowVnd < 0 ? "danger" : "highlight"}
                negative={cashflow.netCashflowVnd < 0}
              />
              <FinanceKpiCard
                label={`COD đang treo (${formatCount(cashflow.pendingCodPaymentsCount)} khoản)`}
                value={formatVnd(cashflow.pendingCodAmountVnd)}
                tone={cashflow.pendingCodAmountVnd > 0 ? "warning" : "default"}
              />
              <FinanceKpiCard
                label="Chi phí phát sinh trong kỳ (tham khảo)"
                value={formatVnd(cashflow.expensesInPeriodVnd)}
                subtext="Không trừ vào dòng tiền ròng BR-FIN-04"
              />
            </div>

            <SvgHorizontalBarChart
              title="Tổng quan Dòng tiền trong kỳ"
              items={buildCashflowChartBars(cashflow)}
              primaryLabel="Giá trị (VND)"
            />

            <div className="grid min-w-0 grid-cols-1 gap-4 lg:grid-cols-2">
              <SectionCard className="min-w-0">
                <SectionCardHeader>
                  <h3 className="text-[14px] font-semibold text-[var(--fg)]">Chi tiết Tiền vào</h3>
                </SectionCardHeader>
                <SectionCardBody className="p-0">
                  <dl className="divide-y divide-[var(--border-soft)] text-[13px]">
                    <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-3">
                      <dt className="text-[var(--muted)]">
                        Chuyển khoản xác nhận ({formatCount(cashflow.bankTransferPaymentsCount)}{" "}
                        lượt)
                      </dt>
                      <dd className="font-semibold tabular-nums text-[var(--fg)]">
                        {formatVnd(cashflow.bankTransferInflowVnd)}
                      </dd>
                    </div>
                    <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-3">
                      <dt className="text-[var(--muted)]">
                        Tiền mặt xác nhận ({formatCount(cashflow.cashPaymentsCount)} lượt)
                      </dt>
                      <dd className="font-semibold tabular-nums text-[var(--fg)]">
                        {formatVnd(cashflow.cashInflowVnd)}
                      </dd>
                    </div>
                    <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-3">
                      <dt className="text-[var(--muted)]">
                        Đối soát COD thực nhận ({formatCount(cashflow.codSettlementsCount)} phiên)
                      </dt>
                      <dd className="font-semibold tabular-nums text-[var(--fg)]">
                        {formatVnd(cashflow.codSettlementNetReceivedVnd)}
                      </dd>
                    </div>
                    <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-3">
                      <dt className="text-[var(--muted)]">Tổng COD gộp trước phí / Phí COD</dt>
                      <dd className="font-medium tabular-nums text-[var(--fg-2)]">
                        {formatVnd(cashflow.codSettlementGrossVnd)} / -
                        {formatVnd(cashflow.codSettlementFeeVnd)}
                      </dd>
                    </div>
                  </dl>
                </SectionCardBody>
              </SectionCard>

              <SectionCard className="min-w-0">
                <SectionCardHeader>
                  <h3 className="text-[14px] font-semibold text-[var(--fg)]">
                    Chi tiết Tiền ra — Hoàn tiền (
                    {formatCount(cashflow.refundBreakdown.refundsCount)} lượt)
                  </h3>
                </SectionCardHeader>
                <SectionCardBody className="p-0">
                  <dl className="divide-y divide-[var(--border-soft)] text-[13px]">
                    <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-3">
                      <dt className="text-[var(--muted)]">Hoàn do trả hàng (return)</dt>
                      <dd className="font-semibold tabular-nums text-[var(--fg)]">
                        {formatVnd(cashflow.refundBreakdown.returnVnd)}
                      </dd>
                    </div>
                    <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-3">
                      <dt className="text-[var(--muted)]">Hoàn điều chỉnh (adjustment)</dt>
                      <dd className="font-semibold tabular-nums text-[var(--fg)]">
                        {formatVnd(cashflow.refundBreakdown.adjustmentVnd)}
                      </dd>
                    </div>
                    <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-3">
                      <dt className="text-[var(--muted)]">Hoàn thu thừa (overpayment)</dt>
                      <dd className="font-semibold tabular-nums text-[var(--fg)]">
                        {formatVnd(cashflow.refundBreakdown.overpaymentVnd)}
                      </dd>
                    </div>
                    <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-3">
                      <dt className="text-[var(--muted)]">
                        Hoàn do hủy / giao thất bại (cancellation)
                      </dt>
                      <dd className="font-semibold tabular-nums text-[var(--fg)]">
                        {formatVnd(cashflow.refundBreakdown.cancellationVnd)}
                      </dd>
                    </div>
                    <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-3">
                      <dt className="text-[var(--muted)]">Theo phương thức (CK / Tiền mặt)</dt>
                      <dd className="font-medium tabular-nums text-[var(--fg-2)]">
                        {formatVnd(cashflow.refundBreakdown.bankTransferVnd)} /{" "}
                        {formatVnd(cashflow.refundBreakdown.cashVnd)}
                      </dd>
                    </div>
                  </dl>
                </SectionCardBody>
              </SectionCard>
            </div>
          </div>
        ) : null}
      </section>
    </div>
  );
}
