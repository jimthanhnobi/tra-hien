"use client";

import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { AlertTriangle } from "lucide-react";
import {
  FinanceApi,
  financeQueryKeys,
  type CustomerReportView,
  type ProductReportView,
  type SlowStockReportView
} from "../../lib/finance-api";
import {
  formatCount,
  formatPercent,
  formatVietnamDate,
  formatVietnamDateTime,
  formatVnd,
  type FinancePeriod,
  type FinancePermissions
} from "../../lib/finance-utils";
import { DataTable, paginationParams } from "../data-table";
import { FormError, Pending } from "../ui";
import { CompletenessBanner, PermissionGateNotice } from "./finance-shared";

type ProductGroupBy = "product" | "type" | "material" | "artisan";
type ProductSortBy = "revenue" | "quantity" | "profit";

const GROUP_BY_OPTIONS: readonly { value: ProductGroupBy; label: string }[] = [
  { value: "product", label: "Sản phẩm" },
  { value: "type", label: "Loại sản phẩm" },
  { value: "material", label: "Chất liệu" },
  { value: "artisan", label: "Nghệ nhân" }
];

const SORT_BY_OPTIONS: readonly { value: ProductSortBy; label: string }[] = [
  { value: "revenue", label: "Doanh thu dòng (R1)" },
  { value: "quantity", label: "Số lượng bán" },
  { value: "profit", label: "Lãi gộp cấp dòng" }
];

export function ProductsCustomersTab({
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
  const [groupBy, setGroupBy] = useState<ProductGroupBy>("product");
  const [sortBy, setSortBy] = useState<ProductSortBy>("revenue");
  const productScopeKey = `${period.from}|${period.to}|${includeBackfilled}`;
  const [prevProductScopeKey, setPrevProductScopeKey] = useState(productScopeKey);
  const [productPagination, setProductPagination] = useState({ pageIndex: 0, pageSize: 20 });

  if (prevProductScopeKey !== productScopeKey) {
    setPrevProductScopeKey(productScopeKey);
    if (productPagination.pageIndex !== 0) {
      setProductPagination(prev => ({ ...prev, pageIndex: 0 }));
    }
  }

  const [daysInput, setDaysInput] = useState("90");
  const [daysFilter, setDaysFilter] = useState(90);
  const [daysError, setDaysError] = useState("");
  const [slowPagination, setSlowPagination] = useState({ pageIndex: 0, pageSize: 20 });

  const productPageParams = paginationParams(productPagination);
  const slowPageParams = paginationParams(slowPagination);

  const productsQuery = useQuery<ProductReportView>({
    queryKey: financeQueryKeys.products(
      period.from,
      period.to,
      groupBy,
      sortBy,
      includeBackfilled,
      productPageParams.page,
      productPageParams.pageSize
    ),
    queryFn: ({ signal }) =>
      api.getProducts(
        {
          from: period.from,
          to: period.to,
          groupBy,
          sortBy,
          includeBackfilled,
          page: productPageParams.page,
          pageSize: productPageParams.pageSize
        },
        signal
      ),
    enabled: permissions.canViewCostReports
  });

  const slowStockQuery = useQuery<SlowStockReportView>({
    queryKey: financeQueryKeys.slowStock(daysFilter, slowPageParams.page, slowPageParams.pageSize),
    queryFn: ({ signal }) =>
      api.getSlowStock(
        {
          days: daysFilter,
          page: slowPageParams.page,
          pageSize: slowPageParams.pageSize
        },
        signal
      ),
    enabled: permissions.canViewCostReports
  });

  const customersQuery = useQuery<CustomerReportView>({
    queryKey: financeQueryKeys.customers(period.from, period.to, includeBackfilled),
    queryFn: ({ signal }) =>
      api.getCustomers({ from: period.from, to: period.to, includeBackfilled }, signal),
    enabled: permissions.canViewReadReports
  });

  const products = productsQuery.data;
  const slowStock = slowStockQuery.data;
  const customers = customersQuery.data;

  const applyDaysFilter = (rawValue: string) => {
    const parsed = Number(rawValue.trim());
    if (!Number.isInteger(parsed) || parsed < 1 || parsed > 3650) {
      setDaysError("Số ngày phải là số nguyên từ 1 đến 3.650.");
      return;
    }
    setDaysError("");
    setDaysFilter(parsed);
    setSlowPagination(prev => ({ ...prev, pageIndex: 0 }));
  };

  return (
    <div
      className="finance-tab-panel"
      role="tabpanel"
      id="finance-panel-products-customers"
      aria-labelledby="finance-tab-products-customers"
    >
      {/* 1. Product Profitability */}
      <section className="finance-subpanel" aria-labelledby="finance-products-heading">
        <div className="finance-section-head">
          <div>
            <h2 id="finance-products-heading">Phân tích Sản phẩm / Loại / Chất liệu / Nghệ nhân (BR-FIN-07)</h2>
            <p className="hint">
              Phân bổ giảm giá đơn theo phương pháp Largest Remainder; tổng 4 chiều khớp 100% P&amp;L.R1 và P&amp;L.C1.
            </p>
          </div>
        </div>

        {!permissions.canViewCostReports ? (
          <PermissionGateNotice
            title="Báo cáo Sản phẩm yêu cầu quyền xem giá vốn"
            requiredPermissions={["finance.read", "costs.read"]}
            detail="Báo cáo hiệu quả sản phẩm chứa giá vốn hàng bán (C1) và lãi gộp cấp dòng nên yêu cầu đồng thời finance.read và costs.read (GAP-P4-07)."
          />
        ) : (
          <>
            <div className="finance-controls-row">
              <div className="finance-dimension-switch" role="group" aria-label="Nhóm theo chiều sản phẩm">
                {GROUP_BY_OPTIONS.map(option => (
                  <button
                    key={option.value}
                    type="button"
                    className={`customer-segment-button ${groupBy === option.value ? "is-active" : ""}`}
                    aria-pressed={groupBy === option.value}
                    onClick={() => {
                      setGroupBy(option.value);
                      setProductPagination(prev => ({ ...prev, pageIndex: 0 }));
                    }}
                  >
                    {option.label}
                  </button>
                ))}
              </div>

              <label className="finance-inline-field">
                <span>Sắp xếp theo</span>
                <select
                  value={sortBy}
                  onChange={event => {
                    setSortBy(event.target.value as ProductSortBy);
                    setProductPagination(prev => ({ ...prev, pageIndex: 0 }));
                  }}
                >
                  {SORT_BY_OPTIONS.map(option => (
                    <option key={option.value} value={option.value}>
                      {option.label}
                    </option>
                  ))}
                </select>
              </label>
            </div>

            {products && <CompletenessBanner completeness={products.completeness} />}

            {products && (
              <>
                <p className="finance-metric-note">
                  {products.metricDefinitionNote || "Lãi gộp cấp dòng = Doanh thu dòng (R1) − Giá vốn dòng (C1), chưa trừ phí ship, hoàn tiền, hàng trả kho và chi phí khác."}
                </p>
                <div className="finance-kpi-grid" aria-label="Tổng hợp phân tích sản phẩm">
                  <div className="finance-kpi-card">
                    <span>Tổng SL bán</span>
                    <strong>{formatCount(products.totals.quantitySold)}</strong>
                  </div>
                  <div className="finance-kpi-card">
                    <span>Tổng doanh thu dòng (R1)</span>
                    <strong>{formatVnd(products.totals.lineNetRevenueVnd)}</strong>
                  </div>
                  <div className="finance-kpi-card">
                    <span>Tổng giá vốn dòng (C1)</span>
                    <strong>{formatVnd(products.totals.soldCogsVnd)}</strong>
                  </div>
                  <div className="finance-kpi-card is-highlight">
                    <span>Tổng lãi gộp cấp dòng</span>
                    <strong className={products.totals.lineGrossProfitVnd < 0 ? "is-negative" : undefined}>
                      {formatVnd(products.totals.lineGrossProfitVnd)}
                    </strong>
                  </div>
                </div>
              </>
            )}

            <DataTable
              caption={`Hiệu quả theo ${GROUP_BY_OPTIONS.find(x => x.value === groupBy)?.label ?? groupBy}`}
              data={products?.items ?? []}
              totalItems={products?.totalItems ?? 0}
              pagination={productPagination}
              onPaginationChange={setProductPagination}
              loading={productsQuery.isPending && !products}
              error={productsQuery.error}
              onRetry={() => { void productsQuery.refetch(); }}
              getRowId={row => row.key}
              columns={[
                {
                  accessorKey: "name",
                  header: GROUP_BY_OPTIONS.find(x => x.value === groupBy)?.label ?? "Nhóm",
                  cell: ({ row }) => (
                    <div>
                      <strong>{row.original.name}</strong>
                      {row.original.code && <div className="hint">{row.original.code}</div>}
                    </div>
                  )
                },
                {
                  accessorKey: "ordersCount",
                  header: "Đơn",
                  cell: ({ row }) => formatCount(row.original.ordersCount)
                },
                {
                  accessorKey: "quantitySold",
                  header: "SL bán",
                  cell: ({ row }) => formatCount(row.original.quantitySold)
                },
                {
                  accessorKey: "lineNetRevenueVnd",
                  header: "DT dòng (R1)",
                  cell: ({ row }) => formatVnd(row.original.lineNetRevenueVnd)
                },
                {
                  accessorKey: "soldCogsVnd",
                  header: "Giá vốn (C1)",
                  cell: ({ row }) => formatVnd(row.original.soldCogsVnd)
                },
                {
                  accessorKey: "lineGrossProfitVnd",
                  header: "Lãi gộp dòng",
                  cell: ({ row }) => (
                    <span className={row.original.lineGrossProfitVnd < 0 ? "is-negative" : undefined}>
                      {formatVnd(row.original.lineGrossProfitVnd)}
                    </span>
                  )
                }
              ]}
            />
          </>
        )}
      </section>

      {/* 2. Slow-moving stock */}
      <section className="finance-subpanel" aria-labelledby="finance-slow-stock-heading">
        <div className="finance-section-head">
          <div>
            <h2 id="finance-slow-stock-heading">Hàng tồn chậm (BR-FIN-07)</h2>
            <p className="hint">
              Lọc biến thể còn tồn (on_hand &gt; 0) không bán trong số ngày chọn, bao gồm cả biến thể ngừng bán còn giam vốn.
            </p>
          </div>
        </div>

        {!permissions.canViewCostReports ? (
          <PermissionGateNotice
            title="Báo cáo Hàng tồn chậm yêu cầu quyền xem giá vốn"
            requiredPermissions={["finance.read", "costs.read"]}
            detail="Báo cáo hàng tồn chậm hiển thị giá vốn bình quân và tổng giá trị tồn giam vốn nên yêu cầu finance.read và costs.read."
          />
        ) : (
          <>
            <form
              className="finance-slow-filter"
              onSubmit={event => {
                event.preventDefault();
                applyDaysFilter(daysInput);
              }}
            >
              <label className="finance-inline-field" htmlFor="slow-stock-days">
                <span>Ngưỡng số ngày không bán (1–3.650)</span>
                <input
                  id="slow-stock-days"
                  type="number"
                  min={1}
                  max={3650}
                  value={daysInput}
                  onChange={event => setDaysInput(event.target.value)}
                />
              </label>
              <button type="submit" className="button">
                Áp dụng
              </button>
              <div className="finance-preset-days" role="group" aria-label="Mốc ngày nhanh">
                {[30, 60, 90, 180].map(preset => (
                  <button
                    key={preset}
                    type="button"
                    className={`button secondary ${daysFilter === preset ? "is-selected-preset" : ""}`}
                    onClick={() => {
                      setDaysInput(String(preset));
                      applyDaysFilter(String(preset));
                    }}
                  >
                    {preset} ngày
                  </button>
                ))}
              </div>
            </form>
            {daysError && <p className="field-error" role="alert">{daysError}</p>}

            {slowStock && (
              <>
                <div className="finance-kpi-grid" aria-label="Tổng hợp hàng tồn chậm">
                  <div className="finance-kpi-card">
                    <span>Biến thể tồn chậm (&ge; {formatCount(slowStock.daysThreshold)} ngày)</span>
                    <strong>{formatCount(slowStock.totalItems)}</strong>
                  </div>
                  <div className="finance-kpi-card">
                    <span>Tổng số lượng tồn (on_hand)</span>
                    <strong>{formatCount(slowStock.totalOnHandQuantity)}</strong>
                  </div>
                  <div className="finance-kpi-card is-highlight">
                    <span>Giá trị tồn kho (inventoryValueVnd)</span>
                    <strong>{formatVnd(slowStock.inventoryValueVnd)}</strong>
                  </div>
                  <div className={`finance-kpi-card ${slowStock.missingAvgCostCount > 0 ? "is-warning" : ""}`}>
                    <span>Biến thể thiếu giá vốn TB</span>
                    <strong>{formatCount(slowStock.missingAvgCostCount)}</strong>
                  </div>
                </div>

                {(slowStock.hasIncompleteValuation || slowStock.missingAvgCostCount > 0) && (
                  <div className="finance-warning-banner" role="alert">
                    <AlertTriangle size={20} aria-hidden="true" />
                    <div className="finance-warning-body">
                      <h3>Định giá tồn kho chưa đầy đủ</h3>
                      <p>
                        {slowStock.warningMessage || `Có ${formatCount(slowStock.missingAvgCostCount)} biến thể chưa có giá vốn bình quân (avg_cost_vnd), nên tổng giá trị tồn kho có thể thấp hơn thực tế.`}
                      </p>
                    </div>
                  </div>
                )}
              </>
            )}

            <DataTable
              caption={`Danh sách hàng tồn chậm từ ${daysFilter} ngày`}
              data={slowStock?.items ?? []}
              totalItems={slowStock?.totalItems ?? 0}
              pagination={slowPagination}
              onPaginationChange={setSlowPagination}
              loading={slowStockQuery.isPending && !slowStock}
              error={slowStockQuery.error}
              onRetry={() => { void slowStockQuery.refetch(); }}
              getRowId={row => row.variantId}
              columns={[
                {
                  accessorKey: "sku",
                  header: "SKU / Sản phẩm",
                  cell: ({ row }) => (
                    <div>
                      <code>{row.original.sku}</code>
                      <div><strong>{row.original.productName}</strong>{row.original.variantName ? ` — ${row.original.variantName}` : ""}</div>
                      <small className="hint">
                        {row.original.productTypeName} · {row.original.materialName} · {row.original.artisanName}
                      </small>
                    </div>
                  )
                },
                {
                  accessorKey: "variantStatus",
                  header: "Trạng thái",
                  cell: ({ row }) => (
                    <span className={`inventory-badge ${row.original.variantStatus === "active" ? "is-ok" : "is-muted"}`}>
                      {row.original.variantStatus === "active" ? "Đang bán" : "Ngừng bán"}
                    </span>
                  )
                },
                {
                  accessorKey: "onHand",
                  header: "Tồn kho",
                  cell: ({ row }) => `${formatCount(row.original.onHand)} (khả dụng ${formatCount(row.original.available)})`
                },
                {
                  accessorKey: "daysWithoutSale",
                  header: "Số ngày tồn",
                  cell: ({ row }) => `${formatCount(row.original.daysWithoutSale)} ngày`
                },
                {
                  accessorKey: "avgCostVnd",
                  header: "Giá vốn TB",
                  cell: ({ row }) => row.original.avgCostVnd != null ? formatVnd(row.original.avgCostVnd) : "Thiếu giá vốn"
                },
                {
                  accessorKey: "inventoryValueVnd",
                  header: "Giá trị tồn",
                  cell: ({ row }) => row.original.inventoryValueVnd != null ? formatVnd(row.original.inventoryValueVnd) : "—"
                },
                {
                  accessorKey: "lastSaleAtUtc",
                  header: "Bán gần nhất",
                  cell: ({ row }) => formatVietnamDateTime(row.original.lastSaleAtUtc)
                }
              ]}
            />
          </>
        )}
      </section>

      {/* 3. Customer Analytics (finance.read ONLY, zero PII) */}
      <section className="finance-subpanel" aria-labelledby="finance-customers-heading">
        <div className="finance-section-head">
          <div>
            <h2 id="finance-customers-heading">Phân tích Khách hàng (BR-FIN-06 · 0 PII)</h2>
            <p className="hint">
              Kỳ {period.label} ({formatVietnamDate(period.from)} – {formatVietnamDate(period.endInclusive)}). Chỉ yêu cầu quyền finance.read, không chứa dữ liệu định danh cá nhân hay giá vốn.
            </p>
          </div>
        </div>

        {!permissions.canViewReadReports ? (
          <PermissionGateNotice
            title="Báo cáo Khách hàng yêu cầu quyền finance.read"
            requiredPermissions={["finance.read"]}
            detail="Tài khoản hiện tại không có quyền finance.read."
          />
        ) : customersQuery.isPending && !customers ? (
          <Pending>Đang tải phân tích khách hàng…</Pending>
        ) : customersQuery.isError ? (
          <div className="finance-error-box">
            <FormError error={customersQuery.error} />
            <button type="button" className="button secondary" onClick={() => { void customersQuery.refetch(); }}>
              Thử tải lại
            </button>
          </div>
        ) : customers ? (
          <>
            <div className="finance-kpi-grid" aria-label="Chỉ số khách hàng">
              <div className="finance-kpi-card">
                <span>Khách phát sinh đơn trong kỳ</span>
                <strong>{formatCount(customers.activeCustomersCount)}</strong>
                <small>Mới + Quay lại = {formatCount(customers.newCustomersCount + customers.returningCustomersCount)}</small>
              </div>
              <div className="finance-kpi-card is-highlight">
                <span>Khách mới</span>
                <strong>{formatCount(customers.newCustomersCount)}</strong>
                <small>{formatCount(customers.newCustomerOrdersCount)} đơn · {formatVnd(customers.newCustomerGrossMerchandiseVnd)}</small>
              </div>
              <div className="finance-kpi-card is-highlight">
                <span>Khách quay lại</span>
                <strong>{formatCount(customers.returningCustomersCount)}</strong>
                <small>{formatCount(customers.returningCustomerOrdersCount)} đơn · {formatVnd(customers.returningCustomerGrossMerchandiseVnd)}</small>
              </div>
              <div className="finance-kpi-card">
                <span>Tỷ lệ mua lại (toàn lịch sử đến hết kỳ)</span>
                <strong>{formatPercent(customers.repeatPurchaseRatePercent)}</strong>
                <small>{formatCount(customers.repeatCustomersCount)} / {formatCount(customers.customersWithPurchasesCount)} khách</small>
              </div>
              <div className="finance-kpi-card">
                <span>Giá trị đơn TB (AOV = R1 / đơn)</span>
                <strong>{formatVnd(customers.averageOrderValueVnd)}</strong>
                <small>{formatCount(customers.deliveredOrdersCount)} đơn ghi nhận</small>
              </div>
            </div>

            {customers.activeCustomersCount > 0 && (
              <CustomerSplitSvg
                newCount={customers.newCustomersCount}
                returningCount={customers.returningCustomersCount}
              />
            )}
          </>
        ) : null}
      </section>
    </div>
  );
}

function CustomerSplitSvg({ newCount, returningCount }: { newCount: number; returningCount: number }) {
  const total = newCount + returningCount;
  if (total <= 0) return null;
  const width = 640;
  const barW = 560;
  const newW = Math.round((newCount / total) * barW);
  const retW = barW - newW;
  const newPct = (newCount / total) * 100;
  const retPct = (returningCount / total) * 100;

  return (
    <figure className="finance-chart-card">
      <figcaption className="finance-chart-header">
        <h3>Tỷ trọng Khách mới và Khách quay lại trong kỳ</h3>
        <div className="finance-chart-legend" aria-hidden="true">
          <span><i className="legend-dot is-revenue" />Khách mới ({formatPercent(newPct)})</span>
          <span><i className="legend-dot is-cost" />Khách quay lại ({formatPercent(retPct)})</span>
        </div>
      </figcaption>
      <div className="finance-svg-wrap" role="region" aria-label="Tỷ trọng Khách mới và Khách quay lại trong kỳ" tabIndex={0}>
        <svg
          viewBox={`0 0 ${width} 64`}
          role="img"
          aria-label={`Khách mới ${formatCount(newCount)} (${formatPercent(newPct)}), khách quay lại ${formatCount(returningCount)} (${formatPercent(retPct)})`}
          className="finance-svg-chart"
        >
          <title>Tỷ trọng Khách mới và Khách quay lại</title>
          <rect x="40" y="16" width={Math.max(0, newW)} height="28" rx="4" fill="#214f40">
            <title>{`Khách mới: ${formatCount(newCount)} (${formatPercent(newPct)})`}</title>
          </rect>
          <rect x={40 + newW} y="16" width={Math.max(0, retW)} height="28" rx="4" fill="#8a5a19">
            <title>{`Khách quay lại: ${formatCount(returningCount)} (${formatPercent(retPct)})`}</title>
          </rect>
        </svg>
      </div>
    </figure>
  );
}
