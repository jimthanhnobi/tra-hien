"use client";

import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { ChevronDown, RefreshCw } from "lucide-react";
import { cn } from "../../lib/cn";
import { FinanceApi, financeQueryKeys, type PnlReportView } from "../../lib/finance-api";
import {
  buildPnlWaterfallBars,
  formatCount,
  formatVietnamDate,
  formatVnd,
  type FinancePeriod,
  type FinancePermissions
} from "../../lib/finance-utils";
import { keepListWarm } from "../../lib/query-cache";
import {
  Badge,
  Button,
  SectionCard,
  SectionCardBody,
  SectionCardHeader
} from "../ui/index";
import {
  CompletenessBanner,
  FinanceKpiCard,
  FinanceQueryError,
  FinanceSectionSkeleton,
  PermissionGateNotice,
  SvgWaterfallChart
} from "./finance-shared";

export function PnlTab({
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
  const [breakdownOpen, setBreakdownOpen] = useState(false);

  const pnlQuery = useQuery<PnlReportView>({
    queryKey: financeQueryKeys.pnl(period.from, period.to, includeBackfilled),
    queryFn: ({ signal }) =>
      api.getPnl({ from: period.from, to: period.to, includeBackfilled }, signal),
    enabled: permissions.canViewCostReports,
    ...keepListWarm,
    staleTime: 30_000,
    refetchOnWindowFocus: false
  });

  if (!permissions.canViewCostReports) {
    return (
      <div
        className="min-w-0 space-y-4"
        role="tabpanel"
        id="finance-panel-pnl"
        aria-label="Lãi / Lỗ (P&L)"
      >
        <PermissionGateNotice
          title="Báo cáo Lãi / Lỗ (P&L) yêu cầu quyền xem giá vốn"
          requiredPermissions={["finance.read", "costs.read"]}
          detail="Tài khoản hiện tại thiếu quyền finance.read hoặc costs.read nên hệ thống không tải số liệu giá vốn và lợi nhuận (GAP-P4-07). Bạn vẫn có thể xem Dòng tiền, Khách hàng, Chi phí hoặc Xuất Excel theo quyền được cấp."
        />
      </div>
    );
  }

  const pnl = pnlQuery.data;

  const pnlRows: Array<{
    code: string;
    name: string;
    formula: string;
    value: number;
    kind?: "normal" | "subtotal" | "total";
    highlightNegative?: boolean;
  }> = pnl
    ? [
        {
          code: "R1",
          name: "Doanh thu hàng",
          formula: "Σ (subtotal − discount) đơn ghi nhận",
          value: pnl.grossMerchandiseVnd
        },
        {
          code: "S",
          name: "Phí vận chuyển thu khách",
          formula: "Σ shipping_fee đơn ghi nhận",
          value: pnl.shippingFeeRevenueVnd
        },
        {
          code: "RF",
          name: "Hoàn tiền thương mại",
          formula: "Hoàn tiền loại return / adjustment trong kỳ (O3b)",
          value: pnl.refundsVnd
        },
        {
          code: "NR",
          name: "Doanh thu thuần",
          formula: "R1 + S − RF",
          value: pnl.netRevenueVnd,
          kind: "subtotal",
          highlightNegative: true
        },
        {
          code: "C1",
          name: "Giá vốn hàng bán",
          formula: "Σ số lượng × giá vốn dòng đơn ghi nhận",
          value: pnl.soldCogsVnd
        },
        {
          code: "C2",
          name: "Giá vốn hàng trả về kho",
          formula: "Movement return_restock (return_receive_goods, GAP-P4-01)",
          value: pnl.returnRestockCogsVnd
        },
        {
          code: "COGS",
          name: "Tổng giá vốn thuần",
          formula: "C1 − C2",
          value: pnl.cogsVnd
        },
        {
          code: "GP",
          name: "Lãi gộp",
          formula: "NR − COGS",
          value: pnl.grossProfitVnd,
          kind: "subtotal",
          highlightNegative: true
        },
        {
          code: "F",
          name: "Chi phí vận hành bán hàng",
          formula: "Phí ship + phí hoàn + phí COD + kho hư/điều chỉnh/đổi hàng + chi phí vận hành",
          value: pnl.operatingCostVnd
        },
        {
          code: "CM1",
          name: "Lãi sau vận hành",
          formula: "GP − F",
          value: pnl.contributionMargin1Vnd,
          kind: "subtotal",
          highlightNegative: true
        },
        {
          code: "M",
          name: "Chi phí marketing",
          formula: "Chi phí nhóm marketing phát sinh trong kỳ",
          value: pnl.marketingExpenseVnd
        },
        {
          code: "CM2",
          name: "Lãi sau marketing",
          formula: "CM1 − M",
          value: pnl.contributionMargin2Vnd,
          kind: "subtotal",
          highlightNegative: true
        },
        {
          code: "X",
          name: "Chi phí cố định & khác",
          formula: "Chi phí nhóm fixed và other phát sinh trong kỳ",
          value: pnl.fixedAndOtherExpenseVnd
        },
        {
          code: "NP",
          name: "Lãi ròng",
          formula: "CM2 − X",
          value: pnl.netProfitVnd,
          kind: "total",
          highlightNegative: true
        }
      ]
    : [];

  return (
    <div
      className="min-w-0 space-y-4"
      role="tabpanel"
      id="finance-panel-pnl"
      aria-label="Lãi / Lỗ (P&L)"
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 className="text-[16px] font-semibold text-[var(--fg)]">
            Báo cáo Lãi / Lỗ (P&amp;L · BR-FIN-01..03)
          </h2>
          <p className="mt-0.5 text-[12.5px] text-[var(--muted)]">
            Kỳ {period.label} ({formatVietnamDate(period.from)} –{" "}
            {formatVietnamDate(period.endInclusive)}, giờ Việt Nam)
            {includeBackfilled ? " · Bao gồm đơn lịch sử (backfill)" : " · Không gồm đơn lịch sử"}
          </p>
        </div>

        <div className="shrink-0">
          <Button
            variant="outline"
            size="sm"
            onClick={() => {
              void pnlQuery.refetch();
            }}
            disabled={pnlQuery.isFetching}
          >
            <RefreshCw
              size={13}
              aria-hidden="true"
              className={cn(pnlQuery.isFetching && "animate-spin text-[var(--primary)]")}
            />
            <span>Làm mới</span>
          </Button>
        </div>
      </div>

      {pnlQuery.isPending && !pnl && (
        <FinanceSectionSkeleton kpiCount={6} rows={7} label="Đang tải báo cáo Lãi / Lỗ…" />
      )}

      {pnlQuery.isError && (
        <FinanceQueryError
          error={pnlQuery.error}
          onRetry={() => {
            void pnlQuery.refetch();
          }}
        />
      )}

      {pnl && (
        <div className={cn("min-w-0 space-y-4 transition-opacity", pnlQuery.isFetching && "opacity-75")}>
          <CompletenessBanner completeness={pnl.completeness} />

          <div
            className="grid min-w-0 grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-6"
            aria-label="Chỉ số tổng hợp P&L"
          >
            <FinanceKpiCard
              label="Đơn ghi nhận (BR-FIN-01)"
              value={formatCount(pnl.deliveredOrdersCount)}
            />
            <FinanceKpiCard
              label="Doanh thu thuần (NR)"
              value={formatVnd(pnl.netRevenueVnd)}
              negative={pnl.netRevenueVnd < 0}
            />
            <FinanceKpiCard
              label="Lãi gộp (GP)"
              value={formatVnd(pnl.grossProfitVnd)}
              negative={pnl.grossProfitVnd < 0}
            />
            <FinanceKpiCard
              label="Lãi sau vận hành (CM1)"
              value={formatVnd(pnl.contributionMargin1Vnd)}
              negative={pnl.contributionMargin1Vnd < 0}
            />
            <FinanceKpiCard
              label="Lãi sau marketing (CM2)"
              value={formatVnd(pnl.contributionMargin2Vnd)}
              negative={pnl.contributionMargin2Vnd < 0}
            />
            <FinanceKpiCard
              label="Lãi ròng (NP)"
              value={formatVnd(pnl.netProfitVnd)}
              tone={pnl.netProfitVnd < 0 ? "danger" : "highlight"}
              negative={pnl.netProfitVnd < 0}
            />
          </div>

          <SvgWaterfallChart
            title="Biểu đồ thác Lãi / Lỗ (NR → NP)"
            bars={buildPnlWaterfallBars(pnl)}
          />

          <SectionCard className="min-w-0 overflow-hidden">
            <SectionCardHeader>
              <div className="min-w-0">
                <h3 className="text-[14px] font-semibold text-[var(--fg)]">
                  Thác lãi / lỗ chi tiết (R1 → NP)
                </h3>
                <p className="text-[12px] text-[var(--muted)]">
                  Đơn vị: VND nguyên có dấu · hiển thị trung thực số âm nếu phát sinh lỗ.
                </p>
              </div>
              <Badge tone="neu">14 chỉ tiêu</Badge>
            </SectionCardHeader>
            <div
              className="w-full overflow-x-auto"
              role="region"
              aria-label="Bảng thác lãi lỗ chi tiết R1 đến NP"
              tabIndex={0}
            >
              <table className="w-full min-w-[600px] border-collapse text-left text-[13px]">
                <caption className="sr-only">
                  Thác lãi / lỗ đầy đủ (R1 → NP, đơn vị: VND nguyên có dấu)
                </caption>
                <thead>
                  <tr className="h-10 border-b border-[var(--border)] bg-[var(--head)]">
                    <th scope="col" className="w-20 px-4 py-2 font-medium text-[var(--fg)]">
                      Mã
                    </th>
                    <th scope="col" className="px-3 py-2 font-medium text-[var(--fg)]">
                      Khoản mục
                    </th>
                    <th scope="col" className="px-3 py-2 font-medium text-[var(--fg)]">
                      Công thức / Nguồn
                    </th>
                    <th
                      scope="col"
                      className="px-4 py-2 text-right font-medium whitespace-nowrap text-[var(--fg)]"
                    >
                      Giá trị (VND)
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--border-soft)]">
                  {pnlRows.map((row) => {
                    const isNeg = Boolean(row.highlightNegative && row.value < 0);
                    return (
                      <tr
                        key={row.code}
                        className={cn(
                          "transition-colors",
                          row.kind === "total"
                            ? isNeg
                              ? "bg-[var(--bad-bg)]/55 font-semibold"
                              : "bg-[var(--primary-soft)]/55 font-semibold"
                            : row.kind === "subtotal"
                              ? "bg-[var(--canvas)] font-semibold"
                              : "hover:bg-[var(--canvas)]/70"
                        )}
                      >
                        <td className="px-4 py-2.5 align-middle">
                          <code className="rounded-[var(--radius-sm)] border border-[var(--border)] bg-[var(--bg)] px-1.5 py-0.5 font-mono text-[11.5px] font-semibold text-[var(--primary-ink)]">
                            {row.code}
                          </code>
                        </td>
                        <th
                          scope="row"
                          className={cn(
                            "px-3 py-2.5 align-middle text-[var(--fg)]",
                            row.kind === "subtotal" || row.kind === "total"
                              ? "font-semibold"
                              : "font-medium"
                          )}
                        >
                          {row.name}
                        </th>
                        <td className="px-3 py-2.5 align-middle text-[12.5px] text-[var(--muted)]">
                          {row.formula}
                        </td>
                        <td
                          className={cn(
                            "px-4 py-2.5 text-right align-middle whitespace-nowrap tabular-nums",
                            row.kind === "total" || row.kind === "subtotal"
                              ? "font-semibold"
                              : "font-medium",
                            isNeg ? "text-[var(--bad-fg)]" : "text-[var(--fg)]"
                          )}
                        >
                          {formatVnd(row.value)}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </SectionCard>

          <SectionCard className="min-w-0 overflow-hidden">
            <button
              type="button"
              aria-expanded={breakdownOpen}
              aria-controls="pnl-operating-breakdown-body"
              onClick={() => setBreakdownOpen((prev) => !prev)}
              className="flex w-full items-center justify-between gap-3 px-4 py-3 text-left transition-colors hover:bg-[var(--canvas)]"
            >
              <div className="min-w-0 flex-1">
                <span className="block text-[13.5px] font-semibold text-[var(--fg)]">
                  Chi tiết cấu phần Chi phí vận hành bán hàng (F = {formatVnd(pnl.operatingCostVnd)})
                </span>
                <span className="block text-[12px] text-[var(--muted)]">
                  10 cấu phần vận chuyển, đối soát COD, biến động kho và chi phí vận hành
                </span>
              </div>
              <ChevronDown
                size={16}
                aria-hidden="true"
                className={cn(
                  "shrink-0 text-[var(--muted)] transition-transform duration-150",
                  breakdownOpen && "rotate-180"
                )}
              />
            </button>

            {breakdownOpen && (
              <SectionCardBody
                id="pnl-operating-breakdown-body"
                className="border-t border-[var(--border-soft)] bg-[var(--canvas)]/50"
              >
                <dl className="grid min-w-0 grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
                  {[
                    {
                      label: "Phí vận chuyển chiều đi",
                      value: pnl.operatingCostBreakdown.shipmentShippingCostVnd
                    },
                    {
                      label: "Phí vận chuyển hoàn hàng",
                      value: pnl.operatingCostBreakdown.shipmentReturnCostVnd
                    },
                    {
                      label: "Phí đối soát COD",
                      value: pnl.operatingCostBreakdown.codSettlementFeesVnd
                    },
                    {
                      label: "Xuất hàng thay thế (replacement_out)",
                      value: pnl.operatingCostBreakdown.replacementOutCostVnd
                    },
                    {
                      label: "Giảm trừ hàng thay thế hoàn kho (GAP-P4-01)",
                      value: -pnl.operatingCostBreakdown.replacementReturnedCostVnd
                    },
                    {
                      label: "Hư hỏng trong kho (damage)",
                      value: pnl.operatingCostBreakdown.damageMovementCostVnd
                    },
                    {
                      label: "Điều chỉnh / kiểm kê ròng",
                      value: pnl.operatingCostBreakdown.adjustmentStocktakeNetCostVnd
                    },
                    {
                      label: "Hàng mất khi giao (đã trừ hàng tìm lại được)",
                      value: pnl.operatingCostBreakdown.lostShipmentNetCostVnd
                    },
                    {
                      label: "Sửa giá vốn (phần hàng đã xuất kho)",
                      value: pnl.operatingCostBreakdown.costCorrectionNetVnd
                    },
                    {
                      label: "Chi phí vận hành (đóng gói, ship khác, phí TT, vỡ)",
                      value: pnl.operatingCostBreakdown.operatingExpensesVnd
                    }
                  ].map((item) => (
                    <div
                      key={item.label}
                      className="min-w-0 rounded-[var(--radius)] border border-[var(--border-soft)] bg-[var(--bg)] p-3"
                    >
                      <dt className="text-[12px] leading-4 text-[var(--muted)]">{item.label}</dt>
                      <dd
                        className={cn(
                          "mt-1 text-[14px] font-semibold tabular-nums",
                          item.value < 0 ? "text-[var(--ok-fg)]" : "text-[var(--fg)]"
                        )}
                      >
                        {formatVnd(item.value)}
                      </dd>
                    </div>
                  ))}
                </dl>
              </SectionCardBody>
            )}
          </SectionCard>
        </div>
      )}
    </div>
  );
}
