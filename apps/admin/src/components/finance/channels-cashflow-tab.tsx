"use client";

import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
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
import { FormError, Pending } from "../ui";
import { CompletenessBanner, PermissionGateNotice, SvgHorizontalBarChart } from "./finance-shared";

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
  const [dimension, setDimension] = useState<"sales_channel" | "acquisition_source">("sales_channel");

  const channelsQuery = useQuery<ChannelReportView>({
    queryKey: financeQueryKeys.channels(period.from, period.to, dimension, includeBackfilled),
    queryFn: ({ signal }) =>
      api.getChannels({ from: period.from, to: period.to, by: dimension, includeBackfilled }, signal),
    enabled: permissions.canViewCostReports
  });

  const cashflowQuery = useQuery<CashflowReportView>({
    queryKey: financeQueryKeys.cashflow(period.from, period.to),
    queryFn: ({ signal }) => api.getCashflow({ from: period.from, to: period.to }, signal),
    enabled: permissions.canViewReadReports
  });

  const channels = channelsQuery.data;
  const cashflow = cashflowQuery.data;

  return (
    <div
      className="finance-tab-panel"
      role="tabpanel"
      id="finance-panel-channels-cashflow"
      aria-labelledby="finance-tab-channels-cashflow"
    >
      <section className="finance-subpanel" aria-labelledby="finance-channels-heading">
        <div className="finance-section-head">
          <div>
            <h2 id="finance-channels-heading">Hiệu quả theo Kênh bán / Nguồn khách (BR-FIN-05)</h2>
            <p className="hint">
              Hai chiều độc lập có cùng tổng doanh thu thuần (NR) — không cộng gộp hai bảng (AC-P4-03).
            </p>
          </div>
          {permissions.canViewCostReports && (
            <div className="finance-dimension-switch" role="group" aria-label="Chiều phân tích kênh">
              <button
                type="button"
                className={`customer-segment-button ${dimension === "sales_channel" ? "is-active" : ""}`}
                aria-pressed={dimension === "sales_channel"}
                onClick={() => setDimension("sales_channel")}
              >
                Theo kênh bán
              </button>
              <button
                type="button"
                className={`customer-segment-button ${dimension === "acquisition_source" ? "is-active" : ""}`}
                aria-pressed={dimension === "acquisition_source"}
                onClick={() => setDimension("acquisition_source")}
              >
                Theo nguồn khách
              </button>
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
          <Pending>Đang tải báo cáo kênh / nguồn…</Pending>
        ) : channelsQuery.isError ? (
          <div className="finance-error-box">
            <FormError error={channelsQuery.error} />
            <button type="button" className="button secondary" onClick={() => { void channelsQuery.refetch(); }}>
              Thử tải lại
            </button>
          </div>
        ) : channels ? (
          <>
            <CompletenessBanner completeness={channels.completeness} />

            <p className="finance-metric-note">
              <strong>Lãi sau marketing (GP − M):</strong>{" "}
              {channels.profitDefinitionNote || "Chưa trừ chi phí vận hành bán hàng (F) và chi phí cố định & khác (X) (GAP-P4-02)."}
            </p>

            <SvgHorizontalBarChart
              title={dimension === "sales_channel" ? "So sánh Doanh thu thuần & Lãi sau marketing theo Kênh bán" : "So sánh Doanh thu thuần & Lãi sau marketing theo Nguồn khách"}
              items={buildChannelChartBars(channels.items)}
              primaryLabel="Doanh thu thuần (NR)"
              secondaryLabel="Lãi sau marketing"
            />

            <div className="table-scroll" role="region" aria-label="Bảng hiệu quả kênh và nguồn" tabIndex={0}>
              <table className="finance-table">
                <caption>
                  {dimension === "sales_channel" ? "Theo kênh bán (sales_channel)" : "Theo nguồn khách (acquisition_source)"} · Kỳ {period.label}
                </caption>
                <thead>
                  <tr>
                    <th scope="col">{dimension === "sales_channel" ? "Kênh bán" : "Nguồn khách"}</th>
                    <th scope="col" className="num">Đơn</th>
                    <th scope="col" className="num">DT thuần (NR)</th>
                    <th scope="col" className="num">Giá vốn (COGS)</th>
                    <th scope="col" className="num">Lãi gộp (GP)</th>
                    <th scope="col" className="num">Marketing (M)</th>
                    <th scope="col" className="num">Lãi sau marketing</th>
                  </tr>
                </thead>
                <tbody>
                  {channels.items.length === 0 ? (
                    <tr>
                      <td colSpan={7} className="table-empty">
                        Chưa có dữ liệu đơn hàng hoặc chi phí marketing trong kỳ này.
                      </td>
                    </tr>
                  ) : (
                    channels.items.map(row => (
                      <tr key={row.key}>
                        <th scope="row">
                          {financeChannelLabel(row.key)} <small className="finance-code-hint">({row.key})</small>
                        </th>
                        <td className="num">{formatCount(row.deliveredOrdersCount)}</td>
                        <td className={`num ${row.netRevenueVnd < 0 ? "is-negative" : ""}`}>{formatVnd(row.netRevenueVnd)}</td>
                        <td className="num">{formatVnd(row.cogsVnd)}</td>
                        <td className={`num ${row.grossProfitVnd < 0 ? "is-negative" : ""}`}>{formatVnd(row.grossProfitVnd)}</td>
                        <td className="num">{formatVnd(row.marketingExpenseVnd)}</td>
                        <td className={`num ${row.profitAfterMarketingVnd < 0 ? "is-negative" : ""}`}>
                          {formatVnd(row.profitAfterMarketingVnd)}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
                <tfoot>
                  <tr className="finance-row-total">
                    <th scope="row">Tổng cộng (đã khớp P&amp;L)</th>
                    <td className="num">{formatCount(channels.totals.deliveredOrdersCount)}</td>
                    <td className={`num ${channels.totals.netRevenueVnd < 0 ? "is-negative" : ""}`}>
                      {formatVnd(channels.totals.netRevenueVnd)}
                    </td>
                    <td className="num">{formatVnd(channels.totals.cogsVnd)}</td>
                    <td className={`num ${channels.totals.grossProfitVnd < 0 ? "is-negative" : ""}`}>
                      {formatVnd(channels.totals.grossProfitVnd)}
                    </td>
                    <td className="num">{formatVnd(channels.totals.totalMarketingExpenseVnd)}</td>
                    <td className={`num ${channels.totals.profitAfterMarketingVnd < 0 ? "is-negative" : ""}`}>
                      {formatVnd(channels.totals.profitAfterMarketingVnd)}
                    </td>
                  </tr>
                </tfoot>
              </table>
            </div>

            <div className="finance-unmapped-box" aria-label="Chi phí marketing chưa gắn vào chiều đang xem">
              <div>
                <strong>Marketing chưa phân bổ vào chiều đang xem (unmappedMarketingVnd):</strong>{" "}
                <span>{formatVnd(channels.unmappedMarketingVnd)}</span>
              </div>
              <p className="hint">
                Bảo toàn Σ M đã khớp ({formatVnd(channels.totals.mappedMarketingExpenseVnd)}) + Chưa phân bổ ({formatVnd(channels.unmappedMarketingVnd)}) = Tổng M ({formatVnd(channels.totals.totalMarketingExpenseVnd)}).
              </p>
              {channels.unmappedMarketingBreakdown.length > 0 && (
                <ul className="finance-inline-list">
                  {channels.unmappedMarketingBreakdown.map((item, idx) => (
                    <li key={`${item.channel ?? "null"}-${idx}`}>
                      {financeChannelLabel(item.channel)}: <strong>{formatVnd(item.marketingExpenseVnd)}</strong>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </>
        ) : null}
      </section>

      <section className="finance-subpanel" aria-labelledby="finance-cashflow-heading">
        <div className="finance-section-head">
          <div>
            <h2 id="finance-cashflow-heading">Dòng tiền thực thu / thực chi (BR-FIN-04)</h2>
            <p className="hint">
              Kỳ {period.label} ({formatVietnamDate(period.from)} – {formatVietnamDate(period.endInclusive)}). Chống đếm trùng COD (GAP-P4-11); không trừ chi phí vào dòng tiền ròng.
            </p>
          </div>
        </div>

        {!permissions.canViewReadReports ? (
          <PermissionGateNotice
            title="Báo cáo Dòng tiền yêu cầu quyền finance.read"
            requiredPermissions={["finance.read"]}
            detail="Tài khoản hiện tại không có quyền finance.read nên không tải báo cáo dòng tiền."
          />
        ) : cashflowQuery.isPending && !cashflow ? (
          <Pending>Đang tải báo cáo dòng tiền…</Pending>
        ) : cashflowQuery.isError ? (
          <div className="finance-error-box">
            <FormError error={cashflowQuery.error} />
            <button type="button" className="button secondary" onClick={() => { void cashflowQuery.refetch(); }}>
              Thử tải lại
            </button>
          </div>
        ) : cashflow ? (
          <>
            <div className="finance-kpi-grid" aria-label="Chỉ số dòng tiền">
              <div className="finance-kpi-card is-highlight">
                <span>Tổng tiền vào</span>
                <strong>{formatVnd(cashflow.totalCashInflowVnd)}</strong>
              </div>
              <div className="finance-kpi-card">
                <span>Tổng tiền ra (hoàn tiền)</span>
                <strong>{formatVnd(cashflow.totalCashOutflowVnd)}</strong>
              </div>
              <div className={`finance-kpi-card ${cashflow.netCashflowVnd < 0 ? "is-danger" : "is-highlight"}`}>
                <span>Dòng tiền ròng (Vào − Ra)</span>
                <strong className={cashflow.netCashflowVnd < 0 ? "is-negative" : undefined}>
                  {formatVnd(cashflow.netCashflowVnd)}
                </strong>
              </div>
              <div className={`finance-kpi-card ${cashflow.pendingCodAmountVnd > 0 ? "is-warning" : ""}`}>
                <span>COD đang treo ({formatCount(cashflow.pendingCodPaymentsCount)} khoản)</span>
                <strong>{formatVnd(cashflow.pendingCodAmountVnd)}</strong>
              </div>
              <div className="finance-kpi-card">
                <span>Chi phí phát sinh trong kỳ (tham khảo)</span>
                <strong>{formatVnd(cashflow.expensesInPeriodVnd)}</strong>
                <small>Không trừ vào dòng tiền ròng BR-FIN-04</small>
              </div>
            </div>

            <SvgHorizontalBarChart
              title="Tổng quan Dòng tiền trong kỳ"
              items={buildCashflowChartBars(cashflow)}
              primaryLabel="Giá trị (VND)"
            />

            <div className="finance-two-col">
              <div className="finance-detail-card">
                <h3>Chi tiết Tiền vào</h3>
                <dl className="finance-kv-list">
                  <div>
                    <dt>Chuyển khoản xác nhận ({formatCount(cashflow.bankTransferPaymentsCount)} lượt)</dt>
                    <dd>{formatVnd(cashflow.bankTransferInflowVnd)}</dd>
                  </div>
                  <div>
                    <dt>Tiền mặt xác nhận ({formatCount(cashflow.cashPaymentsCount)} lượt)</dt>
                    <dd>{formatVnd(cashflow.cashInflowVnd)}</dd>
                  </div>
                  <div>
                    <dt>Đối soát COD thực nhận ({formatCount(cashflow.codSettlementsCount)} phiên)</dt>
                    <dd>{formatVnd(cashflow.codSettlementNetReceivedVnd)}</dd>
                  </div>
                  <div>
                    <dt>Tổng COD gộp trước phí / Phí COD</dt>
                    <dd>
                      {formatVnd(cashflow.codSettlementGrossVnd)} / -{formatVnd(cashflow.codSettlementFeeVnd)}
                    </dd>
                  </div>
                </dl>
              </div>

              <div className="finance-detail-card">
                <h3>Chi tiết Tiền ra — Hoàn tiền ({formatCount(cashflow.refundBreakdown.refundsCount)} lượt)</h3>
                <dl className="finance-kv-list">
                  <div>
                    <dt>Hoàn do trả hàng (return)</dt>
                    <dd>{formatVnd(cashflow.refundBreakdown.returnVnd)}</dd>
                  </div>
                  <div>
                    <dt>Hoàn điều chỉnh (adjustment)</dt>
                    <dd>{formatVnd(cashflow.refundBreakdown.adjustmentVnd)}</dd>
                  </div>
                  <div>
                    <dt>Hoàn thu thừa (overpayment)</dt>
                    <dd>{formatVnd(cashflow.refundBreakdown.overpaymentVnd)}</dd>
                  </div>
                  <div>
                    <dt>Hoàn do hủy / giao thất bại (cancellation)</dt>
                    <dd>{formatVnd(cashflow.refundBreakdown.cancellationVnd)}</dd>
                  </div>
                  <div>
                    <dt>Theo phương thức (CK / Tiền mặt)</dt>
                    <dd>
                      {formatVnd(cashflow.refundBreakdown.bankTransferVnd)} / {formatVnd(cashflow.refundBreakdown.cashVnd)}
                    </dd>
                  </div>
                </dl>
              </div>
            </div>
          </>
        ) : null}
      </section>
    </div>
  );
}
