"use client";

import { useCallback, useMemo, useState, type FormEvent } from "react";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import type { ColumnDef } from "@tanstack/react-table";
import { AlertTriangle, RefreshCw } from "lucide-react";
import { cn } from "../../lib/cn";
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
import { keepListWarm } from "../../lib/query-cache";
import {
  Alert,
  Badge,
  Button,
  CopyableText,
  DataTable,
  Input,
  PRODUCT_STATUS_BADGE,
  RowContextMenuButton,
  SectionCard,
  SectionCardBody,
  SectionCardHeader,
  SegmentedTabs,
  Select,
  StatusBadge,
  paginationParams,
  type RowContextMenuItem,
  type SegmentedTabItem,
  type SelectOption
} from "../ui/index";
import {
  CompletenessBanner,
  FinanceKpiCard,
  FinanceQueryError,
  FinanceSectionSkeleton,
  PermissionGateNotice
} from "./finance-shared";

type ProductGroupBy = "product" | "type" | "material" | "artisan";
type ProductSortBy = "revenue" | "quantity" | "profit";
type ProductRow = ProductReportView["items"][number];
type SlowStockRow = SlowStockReportView["items"][number];

const GROUP_BY_TABS: readonly SegmentedTabItem[] = [
  { value: "product", label: "Sản phẩm" },
  { value: "type", label: "Loại sản phẩm" },
  { value: "material", label: "Chất liệu" },
  { value: "artisan", label: "Nghệ nhân" }
] as const;

const SORT_BY_OPTIONS: readonly SelectOption[] = [
  { value: "revenue", label: "Doanh thu dòng (R1)" },
  { value: "quantity", label: "Số lượng bán" },
  { value: "profit", label: "Lãi gộp cấp dòng" }
] as const;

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
      setProductPagination((prev) => ({ ...prev, pageIndex: 0 }));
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
    enabled: permissions.canViewCostReports,
    placeholderData: keepPreviousData,
    ...keepListWarm,
    staleTime: 15_000,
    refetchOnWindowFocus: false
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
    enabled: permissions.canViewCostReports,
    placeholderData: keepPreviousData,
    ...keepListWarm,
    staleTime: 15_000,
    refetchOnWindowFocus: false
  });

  const customersQuery = useQuery<CustomerReportView>({
    queryKey: financeQueryKeys.customers(period.from, period.to, includeBackfilled),
    queryFn: ({ signal }) =>
      api.getCustomers({ from: period.from, to: period.to, includeBackfilled }, signal),
    enabled: permissions.canViewReadReports,
    ...keepListWarm,
    staleTime: 30_000,
    refetchOnWindowFocus: false
  });

  const products = productsQuery.data;
  const slowStock = slowStockQuery.data;
  const customers = customersQuery.data;

  const activeGroupLabel =
    GROUP_BY_TABS.find((item) => item.value === groupBy)?.label ?? "Nhóm";

  const applyDaysFilter = (rawValue: string) => {
    const parsed = Number(rawValue.trim());
    if (!Number.isInteger(parsed) || parsed < 1 || parsed > 3650) {
      setDaysError("Số ngày phải là số nguyên từ 1 đến 3.650.");
      return;
    }
    setDaysError("");
    setDaysFilter(parsed);
    setSlowPagination((prev) => ({ ...prev, pageIndex: 0 }));
  };

  const productColumns = useMemo<ColumnDef<ProductRow>[]>(
    () => [
      {
        accessorKey: "name",
        header: activeGroupLabel,
        cell: ({ row }) => (
          <div className="flex min-w-0 flex-col gap-1">
            <CopyableText
              value={row.original.name}
              label={`tên ${activeGroupLabel.toLowerCase()}`}
              variant="inline-hover"
              textClassName="font-medium text-[var(--fg)]"
            />
            {row.original.code && (
              <div>
                <CopyableText
                  value={row.original.code}
                  label="mã"
                  variant="code-badge"
                  size="xs"
                />
              </div>
            )}
          </div>
        )
      },
      {
        accessorKey: "ordersCount",
        header: "Đơn",
        meta: { align: "right", cellClassName: "tabular-nums whitespace-nowrap" },
        cell: ({ row }) => formatCount(row.original.ordersCount)
      },
      {
        accessorKey: "quantitySold",
        header: "SL bán",
        meta: { align: "right", cellClassName: "tabular-nums whitespace-nowrap" },
        cell: ({ row }) => formatCount(row.original.quantitySold)
      },
      {
        accessorKey: "lineNetRevenueVnd",
        header: "DT dòng (R1)",
        meta: { align: "right", cellClassName: "tabular-nums whitespace-nowrap font-medium" },
        cell: ({ row }) => formatVnd(row.original.lineNetRevenueVnd)
      },
      {
        accessorKey: "soldCogsVnd",
        header: "Giá vốn (C1)",
        meta: { align: "right", cellClassName: "tabular-nums whitespace-nowrap" },
        cell: ({ row }) => formatVnd(row.original.soldCogsVnd)
      },
      {
        accessorKey: "lineGrossProfitVnd",
        header: "Lãi gộp dòng",
        meta: { align: "right", cellClassName: "tabular-nums whitespace-nowrap font-semibold" },
        cell: ({ row }) => (
          <span
            className={
              row.original.lineGrossProfitVnd < 0
                ? "text-[var(--bad-fg)]"
                : "text-[var(--ok-fg)]"
            }
          >
            {formatVnd(row.original.lineGrossProfitVnd)}
          </span>
        )
      }
    ],
    [activeGroupLabel]
  );

  const getProductContextMenu = useCallback(
    (row: ProductRow): { title?: string; items: readonly RowContextMenuItem[] } => {
      const items: RowContextMenuItem[] = [
        {
          id: "copy-name",
          label: `Sao chép tên ${activeGroupLabel.toLowerCase()}`,
          copyValue: row.name,
          copyLabel: `tên ${activeGroupLabel.toLowerCase()}`
        }
      ];
      if (row.code) {
        items.push({
          id: "copy-code",
          label: "Sao chép mã",
          hint: row.code,
          copyValue: row.code,
          copyLabel: "mã"
        });
      }
      items.push(
        {
          id: "copy-revenue",
          label: "Sao chép DT dòng (R1)",
          hint: formatVnd(row.lineNetRevenueVnd),
          copyValue: formatVnd(row.lineNetRevenueVnd),
          copyLabel: "doanh thu dòng (R1)",
          dividerBefore: true
        },
        {
          id: "copy-gp",
          label: "Sao chép lãi gộp dòng",
          hint: formatVnd(row.lineGrossProfitVnd),
          copyValue: formatVnd(row.lineGrossProfitVnd),
          copyLabel: "lãi gộp dòng"
        }
      );
      return { title: row.name, items };
    },
    [activeGroupLabel]
  );

  const slowStockColumns = useMemo<ColumnDef<SlowStockRow>[]>(
    () => [
      {
        accessorKey: "sku",
        header: "SKU / Sản phẩm",
        cell: ({ row }) => {
          const fullName = row.original.variantName
            ? `${row.original.productName} — ${row.original.variantName}`
            : row.original.productName;
          return (
            <div className="flex min-w-0 max-w-[360px] flex-col gap-1">
              <div>
                <CopyableText value={row.original.sku} label="SKU" variant="code-badge" size="xs" />
              </div>
              <CopyableText
                value={fullName}
                label="tên sản phẩm"
                variant="inline-hover"
                textClassName="font-medium text-[var(--fg)]"
              />
              <span className="truncate text-[11.5px] text-[var(--muted)]">
                {row.original.productTypeName} · {row.original.materialName} ·{" "}
                {row.original.artisanName}
              </span>
            </div>
          );
        }
      },
      {
        accessorKey: "variantStatus",
        header: "Trạng thái",
        cell: ({ row }) => {
          const meta =
            row.original.variantStatus === "active"
              ? PRODUCT_STATUS_BADGE.active
              : { label: "Ngừng bán", tone: "neu" as const };
          return <StatusBadge label={meta.label} tone={meta.tone} />;
        }
      },
      {
        accessorKey: "onHand",
        header: "Tồn kho",
        meta: { align: "right", cellClassName: "tabular-nums whitespace-nowrap" },
        cell: ({ row }) => (
          <div className="text-right">
            <div className="font-semibold text-[var(--fg)]">{formatCount(row.original.onHand)}</div>
            <div className="text-[11.5px] text-[var(--muted)]">
              khả dụng {formatCount(row.original.available)}
            </div>
          </div>
        )
      },
      {
        accessorKey: "daysWithoutSale",
        header: "Số ngày tồn",
        meta: { align: "right", cellClassName: "tabular-nums whitespace-nowrap" },
        cell: ({ row }) => (
          <span className="font-medium text-[var(--fg)]">
            {formatCount(row.original.daysWithoutSale)} ngày
          </span>
        )
      },
      {
        accessorKey: "avgCostVnd",
        header: "Giá vốn TB",
        meta: { align: "right", cellClassName: "tabular-nums whitespace-nowrap" },
        cell: ({ row }) =>
          row.original.avgCostVnd != null ? (
            formatVnd(row.original.avgCostVnd)
          ) : (
            <Badge tone="warn">Thiếu giá vốn</Badge>
          )
      },
      {
        accessorKey: "inventoryValueVnd",
        header: "Giá trị tồn",
        meta: { align: "right", cellClassName: "tabular-nums whitespace-nowrap font-medium" },
        cell: ({ row }) =>
          row.original.inventoryValueVnd != null ? (
            formatVnd(row.original.inventoryValueVnd)
          ) : (
            <span className="text-[12px] font-normal text-[var(--muted)]">Chưa định giá</span>
          )
      },
      {
        accessorKey: "lastSaleAtUtc",
        header: "Bán gần nhất",
        meta: { cellClassName: "tabular-nums whitespace-nowrap text-[12.5px] text-[var(--muted)]" },
        cell: ({ row }) =>
          row.original.lastSaleAtUtc
            ? formatVietnamDateTime(row.original.lastSaleAtUtc)
            : "Chưa có đơn"
      }
    ],
    []
  );

  const getSlowStockContextMenu = useCallback(
    (row: SlowStockRow): { title?: string; items: readonly RowContextMenuItem[] } => {
      const fullName = row.variantName
        ? `${row.productName} — ${row.variantName}`
        : row.productName;
      return {
        title: row.sku,
        items: [
          {
            id: "copy-sku",
            label: "Sao chép mã SKU",
            hint: row.sku,
            copyValue: row.sku,
            copyLabel: "mã SKU"
          },
          {
            id: "copy-product",
            label: "Sao chép tên sản phẩm",
            copyValue: fullName,
            copyLabel: "tên sản phẩm"
          },
          {
            id: "copy-taxonomy",
            label: "Sao chép phân loại",
            copyValue: `${row.productTypeName} · ${row.materialName} · ${row.artisanName}`,
            copyLabel: "phân loại sản phẩm"
          }
        ]
      };
    },
    []
  );

  return (
    <div
      className="min-w-0 space-y-6"
      role="tabpanel"
      id="finance-panel-products-customers"
      aria-label="Sản phẩm & Khách hàng"
    >
      {/* 1. Product Profitability */}
      <section className="min-w-0 space-y-4" aria-labelledby="finance-products-heading">
        <div className="min-w-0">
          <h2 id="finance-products-heading" className="text-[16px] font-semibold text-[var(--fg)]">
            Phân tích Sản phẩm / Loại / Chất liệu / Nghệ nhân (BR-FIN-07)
          </h2>
          <p className="mt-0.5 text-[12.5px] text-[var(--muted)]">
            Phân bổ giảm giá đơn theo phương pháp Largest Remainder; tổng 4 chiều khớp 100% P&amp;L.R1
            và P&amp;L.C1.
          </p>
        </div>

        {!permissions.canViewCostReports ? (
          <PermissionGateNotice
            title="Báo cáo Sản phẩm yêu cầu quyền xem giá vốn"
            requiredPermissions={["finance.read", "costs.read"]}
            detail="Báo cáo hiệu quả sản phẩm chứa giá vốn hàng bán (C1) và lãi gộp cấp dòng nên yêu cầu đồng thời finance.read và costs.read (GAP-P4-07)."
          />
        ) : (
          <div className="min-w-0 space-y-4">
            {products && <CompletenessBanner completeness={products.completeness} />}

            {products && (
              <>
                <Alert tone="info">
                  {products.metricDefinitionNote ||
                    "Lãi gộp cấp dòng = Doanh thu dòng (R1) − Giá vốn dòng (C1), chưa trừ phí ship, hoàn tiền, hàng trả kho và chi phí khác."}
                </Alert>
                <div
                  className="grid min-w-0 grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4"
                  aria-label="Tổng hợp phân tích sản phẩm"
                >
                  <FinanceKpiCard
                    label="Tổng SL bán"
                    value={formatCount(products.totals.quantitySold)}
                  />
                  <FinanceKpiCard
                    label="Tổng doanh thu dòng (R1)"
                    value={formatVnd(products.totals.lineNetRevenueVnd)}
                  />
                  <FinanceKpiCard
                    label="Tổng giá vốn dòng (C1)"
                    value={formatVnd(products.totals.soldCogsVnd)}
                  />
                  <FinanceKpiCard
                    label="Tổng lãi gộp cấp dòng"
                    value={formatVnd(products.totals.lineGrossProfitVnd)}
                    tone={products.totals.lineGrossProfitVnd < 0 ? "danger" : "highlight"}
                    negative={products.totals.lineGrossProfitVnd < 0}
                  />
                </div>
              </>
            )}

            <DataTable
              caption={`Hiệu quả theo ${activeGroupLabel}`}
              data={products?.items ?? []}
              columns={productColumns}
              totalItems={products?.totalItems ?? 0}
              pagination={productPagination}
              onPaginationChange={setProductPagination}
              loading={productsQuery.isPending && !products}
              fetching={productsQuery.isFetching && !productsQuery.isPending}
              error={productsQuery.error}
              onRetry={() => {
                void productsQuery.refetch();
              }}
              onRefresh={() => {
                void productsQuery.refetch();
              }}
              getRowId={(row) => row.key}
              getRowContextMenu={getProductContextMenu}
              itemUnitLabel="nhóm"
              emptyMessage="Chưa có dữ liệu sản phẩm bán ra trong kỳ này."
              toolbarFilters={
                <>
                  <div className="min-w-0 max-w-full">
                    <SegmentedTabs
                      items={GROUP_BY_TABS}
                      value={groupBy}
                      onChange={(next) => {
                        setGroupBy(next as ProductGroupBy);
                        setProductPagination((prev) => ({ ...prev, pageIndex: 0 }));
                      }}
                      ariaLabel="Nhóm theo chiều sản phẩm"
                    />
                  </div>
                  <div className="w-full sm:w-[210px]">
                    <Select
                      size="sm"
                      searchable={false}
                      ariaLabel="Sắp xếp theo"
                      value={sortBy}
                      options={SORT_BY_OPTIONS}
                      onValueChange={(next) => {
                        setSortBy(next as ProductSortBy);
                        setProductPagination((prev) => ({ ...prev, pageIndex: 0 }));
                      }}
                    />
                  </div>
                </>
              }
              renderMobileCard={(row, meta) => (
                <div className="min-w-0 space-y-2.5">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0 flex-1 space-y-1">
                      <CopyableText
                        value={row.name}
                        label={`tên ${activeGroupLabel.toLowerCase()}`}
                        variant="inline-hover"
                        textClassName="font-semibold text-[var(--fg)]"
                      />
                      {row.code && (
                        <div>
                          <CopyableText value={row.code} label="mã" variant="code-badge" size="xs" />
                        </div>
                      )}
                    </div>
                    {meta.openContextMenu && (
                      <RowContextMenuButton
                        ariaLabel={`Tùy chọn cho ${row.name}`}
                        onOpen={meta.openContextMenu}
                      />
                    )}
                  </div>
                  <dl className="grid grid-cols-2 gap-x-3 gap-y-2 rounded-[var(--radius)] bg-[var(--canvas)] p-2.5 text-[12px]">
                    <div>
                      <dt className="text-[var(--muted)]">Đơn / SL bán</dt>
                      <dd className="font-semibold tabular-nums text-[var(--fg)]">
                        {formatCount(row.ordersCount)} đơn · {formatCount(row.quantitySold)} SP
                      </dd>
                    </div>
                    <div>
                      <dt className="text-[var(--muted)]">DT dòng (R1)</dt>
                      <dd className="font-semibold tabular-nums text-[var(--fg)]">
                        {formatVnd(row.lineNetRevenueVnd)}
                      </dd>
                    </div>
                    <div>
                      <dt className="text-[var(--muted)]">Giá vốn (C1)</dt>
                      <dd className="font-medium tabular-nums text-[var(--fg-2)]">
                        {formatVnd(row.soldCogsVnd)}
                      </dd>
                    </div>
                    <div>
                      <dt className="text-[var(--muted)]">Lãi gộp dòng</dt>
                      <dd
                        className={cn(
                          "font-semibold tabular-nums",
                          row.lineGrossProfitVnd < 0
                            ? "text-[var(--bad-fg)]"
                            : "text-[var(--ok-fg)]"
                        )}
                      >
                        {formatVnd(row.lineGrossProfitVnd)}
                      </dd>
                    </div>
                  </dl>
                </div>
              )}
            />
          </div>
        )}
      </section>

      {/* 2. Slow-moving stock */}
      <section className="min-w-0 space-y-4" aria-labelledby="finance-slow-stock-heading">
        <div className="min-w-0">
          <h2 id="finance-slow-stock-heading" className="text-[16px] font-semibold text-[var(--fg)]">
            Hàng tồn chậm (BR-FIN-07)
          </h2>
          <p className="mt-0.5 text-[12.5px] text-[var(--muted)]">
            Lọc biến thể còn tồn (on_hand &gt; 0) không bán trong số ngày chọn, bao gồm cả biến thể
            ngừng bán còn giam vốn.
          </p>
        </div>

        {!permissions.canViewCostReports ? (
          <PermissionGateNotice
            title="Báo cáo Hàng tồn chậm yêu cầu quyền xem giá vốn"
            requiredPermissions={["finance.read", "costs.read"]}
            detail="Báo cáo hàng tồn chậm hiển thị giá vốn bình quân và tổng giá trị tồn giam vốn nên yêu cầu finance.read và costs.read."
          />
        ) : (
          <div className="min-w-0 space-y-4">
            <SectionCard className="min-w-0">
              <SectionCardBody className="space-y-3 p-3.5 sm:p-4">
                <form
                  className="flex min-w-0 flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-end"
                  onSubmit={(event: FormEvent) => {
                    event.preventDefault();
                    applyDaysFilter(daysInput);
                  }}
                >
                  <div className="flex min-w-0 flex-col gap-1 sm:w-[210px]">
                    <label
                      htmlFor="slow-stock-days"
                      className="text-[12px] font-medium text-[var(--muted)]"
                    >
                      Ngưỡng ngày không bán (1–3.650)
                    </label>
                    <Input
                      id="slow-stock-days"
                      type="number"
                      size="sm"
                      min={1}
                      max={3650}
                      value={daysInput}
                      onChange={(event) => setDaysInput(event.target.value)}
                    />
                  </div>
                  <div className="shrink-0">
                    <Button type="submit" variant="primary" size="md">
                      Áp dụng
                    </Button>
                  </div>
                  <div
                    className="flex flex-wrap items-center gap-1.5"
                    role="group"
                    aria-label="Mốc ngày nhanh"
                  >
                    {[30, 60, 90, 180].map((preset) => (
                      <Button
                        key={preset}
                        variant={daysFilter === preset ? "primary" : "outline"}
                        size="sm"
                        onClick={() => {
                          setDaysInput(String(preset));
                          applyDaysFilter(String(preset));
                        }}
                      >
                        {preset} ngày
                      </Button>
                    ))}
                  </div>
                </form>

                {daysError && (
                  <Alert tone="bad" role="alert">
                    {daysError}
                  </Alert>
                )}
              </SectionCardBody>
            </SectionCard>

            {slowStock && (
              <>
                <div
                  className="grid min-w-0 grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4"
                  aria-label="Tổng hợp hàng tồn chậm"
                >
                  <FinanceKpiCard
                    label={`Biến thể tồn chậm (≥ ${formatCount(slowStock.daysThreshold)} ngày)`}
                    value={formatCount(slowStock.totalItems)}
                  />
                  <FinanceKpiCard
                    label="Tổng số lượng tồn (on_hand)"
                    value={formatCount(slowStock.totalOnHandQuantity)}
                  />
                  <FinanceKpiCard
                    label="Giá trị tồn kho (inventoryValueVnd)"
                    value={formatVnd(slowStock.inventoryValueVnd)}
                    tone="highlight"
                  />
                  <FinanceKpiCard
                    label="Biến thể thiếu giá vốn TB"
                    value={formatCount(slowStock.missingAvgCostCount)}
                    tone={slowStock.missingAvgCostCount > 0 ? "warning" : "default"}
                  />
                </div>

                {(slowStock.hasIncompleteValuation || slowStock.missingAvgCostCount > 0) && (
                  <Alert
                    tone="warn"
                    role="alert"
                    icon={<AlertTriangle size={18} aria-hidden="true" />}
                    title="Định giá tồn kho chưa đầy đủ"
                  >
                    {slowStock.warningMessage ||
                      `Có ${formatCount(slowStock.missingAvgCostCount)} biến thể chưa có giá vốn bình quân (avg_cost_vnd), nên tổng giá trị tồn kho có thể thấp hơn thực tế.`}
                  </Alert>
                )}
              </>
            )}

            <DataTable
              caption={`Danh sách hàng tồn chậm từ ${daysFilter} ngày`}
              data={slowStock?.items ?? []}
              columns={slowStockColumns}
              totalItems={slowStock?.totalItems ?? 0}
              pagination={slowPagination}
              onPaginationChange={setSlowPagination}
              loading={slowStockQuery.isPending && !slowStock}
              fetching={slowStockQuery.isFetching && !slowStockQuery.isPending}
              error={slowStockQuery.error}
              onRetry={() => {
                void slowStockQuery.refetch();
              }}
              onRefresh={() => {
                void slowStockQuery.refetch();
              }}
              getRowId={(row) => row.variantId}
              getRowContextMenu={getSlowStockContextMenu}
              itemUnitLabel="biến thể"
              emptyMessage={`Không có biến thể nào tồn chậm từ ${daysFilter} ngày trở lên.`}
              renderMobileCard={(row, meta) => {
                const fullName = row.variantName
                  ? `${row.productName} — ${row.variantName}`
                  : row.productName;
                const statusMeta =
                  row.variantStatus === "active"
                    ? PRODUCT_STATUS_BADGE.active
                    : { label: "Ngừng bán", tone: "neu" as const };
                return (
                  <div className="min-w-0 space-y-2.5">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0 flex-1 space-y-1.5">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <CopyableText value={row.sku} label="SKU" variant="code-badge" size="xs" />
                          <StatusBadge label={statusMeta.label} tone={statusMeta.tone} />
                        </div>
                        <CopyableText
                          value={fullName}
                          label="tên sản phẩm"
                          variant="inline-hover"
                          textClassName="font-semibold text-[var(--fg)]"
                        />
                        <p className="truncate text-[11.5px] text-[var(--muted)]">
                          {row.productTypeName} · {row.materialName} · {row.artisanName}
                        </p>
                      </div>
                      {meta.openContextMenu && (
                        <RowContextMenuButton
                          ariaLabel={`Tùy chọn cho ${row.sku}`}
                          onOpen={meta.openContextMenu}
                        />
                      )}
                    </div>

                    <dl className="grid grid-cols-2 gap-x-3 gap-y-2 rounded-[var(--radius)] bg-[var(--canvas)] p-2.5 text-[12px]">
                      <div>
                        <dt className="text-[var(--muted)]">Tồn kho</dt>
                        <dd className="font-semibold tabular-nums text-[var(--fg)]">
                          {formatCount(row.onHand)} (khả dụng {formatCount(row.available)})
                        </dd>
                      </div>
                      <div>
                        <dt className="text-[var(--muted)]">Số ngày tồn</dt>
                        <dd className="font-semibold tabular-nums text-[var(--fg)]">
                          {formatCount(row.daysWithoutSale)} ngày
                        </dd>
                      </div>
                      <div>
                        <dt className="text-[var(--muted)]">Giá vốn TB</dt>
                        <dd className="font-medium tabular-nums text-[var(--fg-2)]">
                          {row.avgCostVnd != null ? formatVnd(row.avgCostVnd) : "Thiếu giá vốn"}
                        </dd>
                      </div>
                      <div>
                        <dt className="text-[var(--muted)]">Giá trị tồn</dt>
                        <dd className="font-semibold tabular-nums text-[var(--fg)]">
                          {row.inventoryValueVnd != null
                            ? formatVnd(row.inventoryValueVnd)
                            : "Chưa định giá"}
                        </dd>
                      </div>
                      <div className="col-span-2">
                        <dt className="text-[var(--muted)]">Bán gần nhất</dt>
                        <dd className="tabular-nums text-[var(--fg-2)]">
                          {row.lastSaleAtUtc
                            ? formatVietnamDateTime(row.lastSaleAtUtc)
                            : "Chưa có đơn"}
                        </dd>
                      </div>
                    </dl>
                  </div>
                );
              }}
            />
          </div>
        )}
      </section>

      {/* 3. Customer Analytics (finance.read ONLY, zero PII) */}
      <section className="min-w-0 space-y-4" aria-labelledby="finance-customers-heading">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <h2
              id="finance-customers-heading"
              className="text-[16px] font-semibold text-[var(--fg)]"
            >
              Phân tích Khách hàng (BR-FIN-06 · 0 PII)
            </h2>
            <p className="mt-0.5 text-[12.5px] text-[var(--muted)]">
              Kỳ {period.label} ({formatVietnamDate(period.from)} –{" "}
              {formatVietnamDate(period.endInclusive)}). Chỉ yêu cầu quyền finance.read, không chứa
              dữ liệu định danh cá nhân hay giá vốn.
            </p>
          </div>

          {permissions.canViewReadReports && (
            <Button
              variant="outline"
              size="sm"
              onClick={() => {
                void customersQuery.refetch();
              }}
              disabled={customersQuery.isFetching}
            >
              <RefreshCw
                size={13}
                aria-hidden="true"
                className={cn(customersQuery.isFetching && "animate-spin text-[var(--primary)]")}
              />
              <span>Làm mới</span>
            </Button>
          )}
        </div>

        {!permissions.canViewReadReports ? (
          <PermissionGateNotice
            title="Báo cáo Khách hàng yêu cầu quyền finance.read"
            requiredPermissions={["finance.read"]}
            detail="Tài khoản hiện tại không có quyền finance.read."
          />
        ) : customersQuery.isPending && !customers ? (
          <FinanceSectionSkeleton kpiCount={4} rows={2} label="Đang tải phân tích khách hàng…" />
        ) : customersQuery.isError ? (
          <FinanceQueryError
            error={customersQuery.error}
            onRetry={() => {
              void customersQuery.refetch();
            }}
          />
        ) : customers ? (
          <div
            className={cn(
              "min-w-0 space-y-4 transition-opacity",
              customersQuery.isFetching && "opacity-75"
            )}
          >
            <div
              className="grid min-w-0 grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-5"
              aria-label="Chỉ số khách hàng"
            >
              <FinanceKpiCard
                label="Khách phát sinh đơn trong kỳ"
                value={formatCount(customers.activeCustomersCount)}
                subtext={`Mới + Quay lại = ${formatCount(
                  customers.newCustomersCount + customers.returningCustomersCount
                )}`}
              />
              <FinanceKpiCard
                label="Khách mới"
                value={formatCount(customers.newCustomersCount)}
                tone="highlight"
                subtext={`${formatCount(customers.newCustomerOrdersCount)} đơn · ${formatVnd(
                  customers.newCustomerGrossMerchandiseVnd
                )}`}
              />
              <FinanceKpiCard
                label="Khách quay lại"
                value={formatCount(customers.returningCustomersCount)}
                tone="highlight"
                subtext={`${formatCount(customers.returningCustomerOrdersCount)} đơn · ${formatVnd(
                  customers.returningCustomerGrossMerchandiseVnd
                )}`}
              />
              <FinanceKpiCard
                label="Tỷ lệ mua lại (toàn lịch sử đến hết kỳ)"
                value={formatPercent(customers.repeatPurchaseRatePercent)}
                subtext={`${formatCount(customers.repeatCustomersCount)} / ${formatCount(
                  customers.customersWithPurchasesCount
                )} khách`}
              />
              <FinanceKpiCard
                label="Giá trị đơn TB (AOV = R1 / đơn)"
                value={formatVnd(customers.averageOrderValueVnd)}
                subtext={`${formatCount(customers.deliveredOrdersCount)} đơn ghi nhận`}
              />
            </div>

            {customers.activeCustomersCount > 0 && (
              <CustomerSplitSvg
                newCount={customers.newCustomersCount}
                returningCount={customers.returningCustomersCount}
              />
            )}
          </div>
        ) : null}
      </section>
    </div>
  );
}

function CustomerSplitSvg({
  newCount,
  returningCount
}: {
  newCount: number;
  returningCount: number;
}) {
  const total = newCount + returningCount;
  if (total <= 0) return null;
  const width = 640;
  const barW = 560;
  const newW = Math.round((newCount / total) * barW);
  const retW = barW - newW;
  const newPct = (newCount / total) * 100;
  const retPct = (returningCount / total) * 100;

  return (
    <SectionCard className="min-w-0 overflow-hidden">
      <figure className="m-0 min-w-0">
        <SectionCardHeader>
          <figcaption className="text-[14px] font-semibold text-[var(--fg)]">
            Tỷ trọng Khách mới và Khách quay lại trong kỳ
          </figcaption>
          <div
            className="flex flex-wrap items-center gap-x-3.5 gap-y-1 text-[12px] text-[var(--muted)]"
            aria-hidden="true"
          >
            <span className="inline-flex items-center gap-1.5">
              <span className="h-2.5 w-2.5 rounded-[3px] bg-[var(--primary)]" />
              Khách mới ({formatPercent(newPct)})
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="h-2.5 w-2.5 rounded-[3px] bg-[var(--tea)]" />
              Khách quay lại ({formatPercent(retPct)})
            </span>
          </div>
        </SectionCardHeader>
        <SectionCardBody className="p-3 sm:p-4">
          <div
            className="w-full overflow-x-auto"
            role="region"
            aria-label="Tỷ trọng Khách mới và Khách quay lại trong kỳ"
            tabIndex={0}
          >
            <svg
              viewBox={`0 0 ${width} 64`}
              role="img"
              aria-label={`Khách mới ${formatCount(newCount)} (${formatPercent(
                newPct
              )}), khách quay lại ${formatCount(returningCount)} (${formatPercent(retPct)})`}
              className="block h-auto w-full min-w-[320px]"
            >
              <title>Tỷ trọng Khách mới và Khách quay lại</title>
              <rect
                x="40"
                y="16"
                width={Math.max(0, newW)}
                height="28"
                rx="4"
                fill="var(--primary)"
              >
                <title>{`Khách mới: ${formatCount(newCount)} (${formatPercent(newPct)})`}</title>
              </rect>
              <rect
                x={40 + newW}
                y="16"
                width={Math.max(0, retW)}
                height="28"
                rx="4"
                fill="var(--tea)"
              >
                <title>{`Khách quay lại: ${formatCount(returningCount)} (${formatPercent(
                  retPct
                )})`}</title>
              </rect>
            </svg>
          </div>
        </SectionCardBody>
      </figure>
    </SectionCard>
  );
}
