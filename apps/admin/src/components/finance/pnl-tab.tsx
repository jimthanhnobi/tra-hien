"use client";

import { useQuery } from "@tanstack/react-query";
import { FinanceApi, financeQueryKeys, type PnlReportView } from "../../lib/finance-api";
import {
  buildPnlWaterfallBars,
  formatCount,
  formatVietnamDate,
  formatVnd,
  type FinancePeriod,
  type FinancePermissions
} from "../../lib/finance-utils";
import { FormError, Pending } from "../ui";
import { CompletenessBanner, PermissionGateNotice, SvgWaterfallChart } from "./finance-shared";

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
  const pnlQuery = useQuery<PnlReportView>({
    queryKey: financeQueryKeys.pnl(period.from, period.to, includeBackfilled),
    queryFn: ({ signal }) => api.getPnl({ from: period.from, to: period.to, includeBackfilled }, signal),
    enabled: permissions.canViewCostReports
  });

  if (!permissions.canViewCostReports) {
    return (
      <div className="finance-tab-panel" role="tabpanel" id="finance-panel-pnl" aria-labelledby="finance-tab-pnl">
        <PermissionGateNotice
          title="Báo cáo Lãi / Lỗ (P&L) yêu cầu quyền xem giá vốn"
          requiredPermissions={["finance.read", "costs.read"]}
          detail="Tài khoản hiện tại thiếu quyền finance.read hoặc costs.read nên hệ thống không tải số liệu giá vốn và lợi nhuận (GAP-P4-07). Bạn vẫn có thể xem Dòng tiền, Khách hàng, Chi phí hoặc Xuất Excel theo quyền được cấp."
        />
      </div>
    );
  }

  const pnl = pnlQuery.data;

  return (
    <div className="finance-tab-panel" role="tabpanel" id="finance-panel-pnl" aria-labelledby="finance-tab-pnl">
      <div className="finance-section-head">
        <div>
          <h2>Báo cáo Lãi / Lỗ (P&amp;L · BR-FIN-01..03)</h2>
          <p className="hint">
            Kỳ {period.label} ({formatVietnamDate(period.from)} – {formatVietnamDate(period.endInclusive)}, giờ Việt Nam)
            {includeBackfilled ? " · Bao gồm đơn lịch sử (backfill)" : " · Không gồm đơn lịch sử"}
          </p>
        </div>
      </div>

      {pnlQuery.isPending && !pnl && <Pending>Đang tải báo cáo Lãi / Lỗ…</Pending>}

      {pnlQuery.isError && (
        <div className="finance-error-box">
          <FormError error={pnlQuery.error} />
          <button type="button" className="button secondary" onClick={() => { void pnlQuery.refetch(); }}>
            Thử tải lại
          </button>
        </div>
      )}

      {pnl && (
        <>
          <CompletenessBanner completeness={pnl.completeness} />

          <div className="finance-kpi-grid" aria-label="Chỉ số tổng hợp P&L">
            <div className="finance-kpi-card">
              <span>Đơn ghi nhận (BR-FIN-01)</span>
              <strong>{formatCount(pnl.deliveredOrdersCount)}</strong>
            </div>
            <div className="finance-kpi-card">
              <span>Doanh thu thuần (NR)</span>
              <strong className={pnl.netRevenueVnd < 0 ? "is-negative" : undefined}>
                {formatVnd(pnl.netRevenueVnd)}
              </strong>
            </div>
            <div className="finance-kpi-card">
              <span>Lãi gộp (GP)</span>
              <strong className={pnl.grossProfitVnd < 0 ? "is-negative" : undefined}>
                {formatVnd(pnl.grossProfitVnd)}
              </strong>
            </div>
            <div className="finance-kpi-card">
              <span>Lãi sau vận hành (CM1)</span>
              <strong className={pnl.contributionMargin1Vnd < 0 ? "is-negative" : undefined}>
                {formatVnd(pnl.contributionMargin1Vnd)}
              </strong>
            </div>
            <div className="finance-kpi-card">
              <span>Lãi sau marketing (CM2)</span>
              <strong className={pnl.contributionMargin2Vnd < 0 ? "is-negative" : undefined}>
                {formatVnd(pnl.contributionMargin2Vnd)}
              </strong>
            </div>
            <div className={`finance-kpi-card ${pnl.netProfitVnd < 0 ? "is-danger" : "is-highlight"}`}>
              <span>Lãi ròng (NP)</span>
              <strong className={pnl.netProfitVnd < 0 ? "is-negative" : undefined}>
                {formatVnd(pnl.netProfitVnd)}
              </strong>
            </div>
          </div>

          <SvgWaterfallChart title="Biểu đồ thác Lãi / Lỗ (NR → NP)" bars={buildPnlWaterfallBars(pnl)} />

          <div className="table-scroll" role="region" aria-label="Bảng thác lãi lỗ chi tiết R1 đến NP" tabIndex={0}>
            <table className="finance-table">
              <caption>Thác lãi / lỗ đầy đủ (R1 → NP, đơn vị: VND nguyên có dấu)</caption>
              <thead>
                <tr>
                  <th scope="col">Mã</th>
                  <th scope="col">Khoản mục</th>
                  <th scope="col">Công thức / Nguồn</th>
                  <th scope="col" className="num">Giá trị (VND)</th>
                </tr>
              </thead>
              <tbody>
                <tr>
                  <td><code>R1</code></td>
                  <th scope="row">Doanh thu hàng</th>
                  <td>Σ (subtotal − discount) đơn ghi nhận</td>
                  <td className="num">{formatVnd(pnl.grossMerchandiseVnd)}</td>
                </tr>
                <tr>
                  <td><code>S</code></td>
                  <th scope="row">Phí vận chuyển thu khách</th>
                  <td>Σ shipping_fee đơn ghi nhận</td>
                  <td className="num">{formatVnd(pnl.shippingFeeRevenueVnd)}</td>
                </tr>
                <tr>
                  <td><code>RF</code></td>
                  <th scope="row">Hoàn tiền thương mại</th>
                  <td>Hoàn tiền loại return / adjustment trong kỳ (O3b)</td>
                  <td className="num">{formatVnd(pnl.refundsVnd)}</td>
                </tr>
                <tr className="finance-row-subtotal">
                  <td><code>NR</code></td>
                  <th scope="row">Doanh thu thuần</th>
                  <td>R1 + S − RF</td>
                  <td className={`num ${pnl.netRevenueVnd < 0 ? "is-negative" : ""}`}>{formatVnd(pnl.netRevenueVnd)}</td>
                </tr>
                <tr>
                  <td><code>C1</code></td>
                  <th scope="row">Giá vốn hàng bán</th>
                  <td>Σ số lượng × giá vốn dòng đơn ghi nhận</td>
                  <td className="num">{formatVnd(pnl.soldCogsVnd)}</td>
                </tr>
                <tr>
                  <td><code>C2</code></td>
                  <th scope="row">Giá vốn hàng trả về kho</th>
                  <td>Movement return_restock (return_receive_goods, GAP-P4-01)</td>
                  <td className="num">{formatVnd(pnl.returnRestockCogsVnd)}</td>
                </tr>
                <tr>
                  <td><code>COGS</code></td>
                  <th scope="row">Tổng giá vốn thuần</th>
                  <td>C1 − C2</td>
                  <td className="num">{formatVnd(pnl.cogsVnd)}</td>
                </tr>
                <tr className="finance-row-subtotal">
                  <td><code>GP</code></td>
                  <th scope="row">Lãi gộp</th>
                  <td>NR − COGS</td>
                  <td className={`num ${pnl.grossProfitVnd < 0 ? "is-negative" : ""}`}>{formatVnd(pnl.grossProfitVnd)}</td>
                </tr>
                <tr>
                  <td><code>F</code></td>
                  <th scope="row">Chi phí vận hành bán hàng</th>
                  <td>Phí ship + phí hoàn + phí COD + kho hư/điều chỉnh/đổi hàng + chi phí vận hành</td>
                  <td className="num">{formatVnd(pnl.operatingCostVnd)}</td>
                </tr>
                <tr className="finance-row-subtotal">
                  <td><code>CM1</code></td>
                  <th scope="row">Lãi sau vận hành</th>
                  <td>GP − F</td>
                  <td className={`num ${pnl.contributionMargin1Vnd < 0 ? "is-negative" : ""}`}>{formatVnd(pnl.contributionMargin1Vnd)}</td>
                </tr>
                <tr>
                  <td><code>M</code></td>
                  <th scope="row">Chi phí marketing</th>
                  <td>Chi phí nhóm marketing phát sinh trong kỳ</td>
                  <td className="num">{formatVnd(pnl.marketingExpenseVnd)}</td>
                </tr>
                <tr className="finance-row-subtotal">
                  <td><code>CM2</code></td>
                  <th scope="row">Lãi sau marketing</th>
                  <td>CM1 − M</td>
                  <td className={`num ${pnl.contributionMargin2Vnd < 0 ? "is-negative" : ""}`}>{formatVnd(pnl.contributionMargin2Vnd)}</td>
                </tr>
                <tr>
                  <td><code>X</code></td>
                  <th scope="row">Chi phí cố định &amp; khác</th>
                  <td>Chi phí nhóm fixed và other phát sinh trong kỳ</td>
                  <td className="num">{formatVnd(pnl.fixedAndOtherExpenseVnd)}</td>
                </tr>
                <tr className="finance-row-total">
                  <td><code>NP</code></td>
                  <th scope="row">Lãi ròng</th>
                  <td>CM2 − X</td>
                  <td className={`num ${pnl.netProfitVnd < 0 ? "is-negative" : ""}`}>{formatVnd(pnl.netProfitVnd)}</td>
                </tr>
              </tbody>
            </table>
          </div>

          <details className="finance-disclosure">
            <summary>Chi tiết cấu phần Chi phí vận hành bán hàng (F = {formatVnd(pnl.operatingCostVnd)})</summary>
            <dl className="finance-breakdown-grid">
              <div>
                <dt>Phí vận chuyển chiều đi</dt>
                <dd>{formatVnd(pnl.operatingCostBreakdown.shipmentShippingCostVnd)}</dd>
              </div>
              <div>
                <dt>Phí vận chuyển hoàn hàng</dt>
                <dd>{formatVnd(pnl.operatingCostBreakdown.shipmentReturnCostVnd)}</dd>
              </div>
              <div>
                <dt>Phí đối soát COD</dt>
                <dd>{formatVnd(pnl.operatingCostBreakdown.codSettlementFeesVnd)}</dd>
              </div>
              <div>
                <dt>Xuất hàng thay thế (replacement_out)</dt>
                <dd>{formatVnd(pnl.operatingCostBreakdown.replacementOutCostVnd)}</dd>
              </div>
              <div>
                <dt>Giảm trừ hàng thay thế hoàn kho (GAP-P4-01)</dt>
                <dd>{formatVnd(-pnl.operatingCostBreakdown.replacementReturnedCostVnd)}</dd>
              </div>
              <div>
                <dt>Hư hỏng trong kho (damage)</dt>
                <dd>{formatVnd(pnl.operatingCostBreakdown.damageMovementCostVnd)}</dd>
              </div>
              <div>
                <dt>Điều chỉnh / kiểm kê ròng</dt>
                <dd>{formatVnd(pnl.operatingCostBreakdown.adjustmentStocktakeNetCostVnd)}</dd>
              </div>
              <div>
                <dt>Chi phí vận hành (đóng gói, ship khác, phí TT, vỡ)</dt>
                <dd>{formatVnd(pnl.operatingCostBreakdown.operatingExpensesVnd)}</dd>
              </div>
            </dl>
          </details>
        </>
      )}
    </div>
  );
}
