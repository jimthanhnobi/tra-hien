"use client";

import { useEffect, useMemo, useState, type ReactNode } from "react";
import Link from "next/link";
import { keepPreviousData, useMutation, useQuery } from "@tanstack/react-query";
import type { ColumnDef, PaginationState } from "@tanstack/react-table";
import { ChevronRight, Download, Loader2, TriangleAlert, X } from "lucide-react";
import { categoryPath } from "../../lib/catalog-forms";
import { cn } from "../../lib/cn";
import { formatCny } from "../../lib/cny";
import { saveBlob } from "../../lib/download";
import { formatCompactVnd } from "../../lib/finance-utils";
import {
  InventoryApi,
  inventoryReportKey,
  type StockDiscrepancy,
  type StockFigures,
  type StockReport,
  type StockReportFilters,
  type StockReportItem
} from "../../lib/inventory-api";
import {
  formatCostVnd,
  formatInt,
  formatSignedDelta,
  formatVnDateTime,
  type InventoryPermissions
} from "../../lib/inventory-forms";
import { stockReportAddress, useListAddress } from "../../lib/list-address";
import { periodQuery, resolvePeriod } from "../../lib/report-period";
import { changeText, reportFilters, reportSelection, selectionAddress, stepNames } from "../../lib/stock-report";
import { useProductTypes, useTaxonomy } from "../products/product-references";
import { useAdmin } from "../providers";
import { ReportPeriodPicker } from "../reports/period-picker";
import { StepChart } from "../reports/step-chart";
import {
  Alert,
  Button,
  CopyableText,
  DataTable,
  FormErrorBanner,
  Input,
  SectionCard,
  SegmentedTabs,
  Select,
  useToast,
  type SegmentedTabItem
} from "../ui/index";
import { yuanPrice } from "./purchase-history-dialog";

const TABS: readonly SegmentedTabItem[] = [
  { value: "product", label: "Theo sản phẩm" },
  { value: "type", label: "Theo loại" },
  { value: "category", label: "Theo danh mục" },
  { value: "discrepancies", label: "Tồn lệch" }
];
const SHOW_OPTIONS = [
  { value: "", label: "Tất cả hàng" },
  { value: "in_stock", label: "Còn hàng cuối kỳ" },
  { value: "out_of_stock", label: "Hết hàng cuối kỳ" },
  { value: "discrepancy", label: "Có tồn lệch" },
  { value: "missing_cost", label: "Thiếu giá vốn" }
];
const SORT_OPTIONS = [
  { value: "value", label: "Giá trị tồn nhiều nhất" },
  { value: "closing", label: "Tồn nhiều nhất" },
  { value: "received", label: "Nhập nhiều nhất" },
  { value: "sold", label: "Bán nhiều nhất" },
  { value: "discrepancy", label: "Lệch nhiều nhất" },
  { value: "margin", label: "Lãi gộp % cao nhất" },
  { value: "name", label: "Tên A đến Z" }
];
const SEARCH_DEBOUNCE_MS = 450;
const NO_MOVEMENT = <span className="text-[var(--faint)]">0</span>;

type Change = (next: Parameters<ReturnType<typeof useListAddress<keyof typeof stockReportAddress>>[1]>[0]) => void;

function TaxonomyFilters({ type, category, onChange }: { type?: string; category?: string; onChange: Change }) {
  const types = useProductTypes();
  const categories = useTaxonomy("categories");
  const typeOptions = [{ value: "", label: "Tất cả loại" }, ...(types.data ?? []).map(row => ({ value: row.id, label: row.name }))];
  const categoryOptions = [
    { value: "", label: "Tất cả danh mục" },
    { value: "none", label: "Chưa có danh mục" },
    ...(categories.data ?? [])
      .map((row, _, rows) => ({ value: row.id, label: categoryPath(row, rows) }))
      .sort((a, b) => a.label.localeCompare(b.label, "vi"))
  ];
  return (
    <>
      <div className="w-full sm:w-[180px]">
        <Select size="sm" searchable="auto" ariaLabel="Loại sản phẩm" value={type ?? ""} disabled={types.isPending}
          onValueChange={value => onChange({ type: value || undefined })} options={typeOptions} />
      </div>
      <div className="w-full sm:w-[220px]">
        <Select size="sm" searchable="auto" ariaLabel="Danh mục chính" value={category ?? ""} disabled={categories.isPending}
          onValueChange={value => onChange({ category: value || undefined, direct: undefined })} options={categoryOptions} />
      </div>
    </>
  );
}

function Tile({ label, value, change, children, tone }: {
  label: string; value: string; change?: string; children?: ReactNode; tone?: "warn";
}) {
  return (
    <div className={cn(
      "min-w-0 rounded-[var(--radius-card)] border p-3.5 shadow-[var(--shadow-xs)]",
      tone === "warn" ? "border-[var(--warn)]/60 bg-[var(--warn-bg)]/45" : "border-[var(--border)] bg-[var(--bg)]"
    )}>
      <dt className="text-[12px] font-medium text-[var(--muted)]">{label}</dt>
      <dd className="m-0 mt-1 space-y-0.5 text-[12px] leading-[17px] text-[var(--muted)]">
        <strong className="block break-words text-[18px] font-semibold leading-6 tracking-[-0.01em] tabular-nums text-[var(--fg)]">{value}</strong>
        {children && <span className="block tabular-nums">{children}</span>}
        {change && <span className="block">{change}</span>}
      </dd>
    </div>
  );
}

function Totals({ report }: { report: StockReport }) {
  const { current: now, previous: then } = report;
  const missing = now.missingCostCount;
  const difference = now.surplusVnd - now.shortageVnd;
  return (
    <dl aria-label="Số tổng của kỳ" className="m-0 grid min-w-0 grid-cols-2 gap-3 lg:grid-cols-4">
      <Tile label="Giá trị tồn cuối kỳ (giá vốn)" value={formatCostVnd(now.closingValueVnd)} change={changeText(now.closingValueVnd, then.closingValueVnd)} />
      <Tile label="Số lượng tồn cuối kỳ" value={`${formatInt(now.closingQuantity)} cái`} change={changeText(now.closingQuantity, then.closingQuantity)}>
        Đầu kỳ {formatInt(now.openingQuantity)} cái
      </Tile>
      <Tile label="Nhập trong kỳ" value={`${formatInt(now.receivedQuantity)} cái`} change={changeText(now.receivedQuantity, then.receivedQuantity)}>
        {formatCostVnd(now.receivedVnd)}
        {now.receivedCny > 0 && <> · {formatCny(now.receivedCny)}</>}
        {now.openingImportQuantity > 0 && <><br />Gồm {formatInt(now.openingImportQuantity)} cái khai tồn đầu kỳ</>}
      </Tile>
      <Tile label="Xuất bán" value={`${formatInt(now.soldQuantity)} cái`} change={changeText(now.soldQuantity, then.soldQuantity)}>
        Giá vốn {formatCostVnd(now.soldCostVnd)}
        {now.replacementQuantity > 0 && <><br />Gồm {formatInt(now.replacementQuantity)} cái gửi đổi cho khách</>}
      </Tile>
      <Tile label="Hàng hoàn về kho" value={`${formatInt(now.returnedQuantity)} cái`} change={changeText(now.returnedQuantity, then.returnedQuantity)}>
        Giá vốn {formatCostVnd(now.returnedVnd)}
      </Tile>
      <Tile label="Vỡ, hỏng" value={`${formatInt(now.damagedQuantity)} cái`} change={changeText(now.damagedQuantity, then.damagedQuantity)}>
        Giá vốn {formatCostVnd(now.damagedVnd)}
      </Tile>
      <Tile label="Tồn lệch (kiểm kê, điều chỉnh)" value={formatCostVnd(difference)}>
        Thừa {formatInt(now.surplusQuantity)} cái, thiếu {formatInt(now.shortageQuantity)} cái (gồm hàng mất)
      </Tile>
      <Tile label="Còn hàng mà thiếu giá vốn" value={`${formatInt(missing)} món`} tone={missing > 0 ? "warn" : undefined}>
        {missing > 0 ? "Đang tính 0 đồng, nên giá trị tồn thấp hơn thật." : "Mọi món còn hàng đều có giá vốn."}
      </Tile>
    </dl>
  );
}

function Charts({ report }: { report: StockReport }) {
  const names = stepNames(report.steps);
  const started = report.steps.map(step => step.closingValueVnd !== null);
  const received = report.steps.map((step, index) => (started[index] ? step.receivedQuantity : null));
  const sold = report.steps.map((step, index) => (started[index] ? step.soldQuantity : null));
  const value = report.steps.map(step => (step.closingValueVnd === null ? null : Number(step.closingValueVnd)));
  const scope = report.period === "day" ? "Bảy ngày tính tới ngày đang xem" : "Chỉ vào từng cột để xem số";
  return (
    <section aria-label="Biểu đồ" className="flex min-w-0 flex-col gap-3">
      <div className="grid min-w-0 gap-4 xl:grid-cols-2">
        <StepChart counts title="Nhập và bán (cái)" note={scope} steps={names} format={value => `${formatInt(value)} cái`} formatAxis={value => formatInt(value)}
          series={[{ label: "Nhập", color: "var(--primary)", values: received }, { label: "Bán", color: "var(--tea)", values: sold }]} />
        <StepChart title="Giá trị tồn kho cuối mỗi mốc" note={scope} steps={names} format={value => formatCostVnd(value)} formatAxis={value => formatCompactVnd(value)}
          series={[{ label: "Giá trị tồn", color: "var(--primary)", values: value }]} />
      </div>
      <details className="rounded-[var(--radius)] border border-[var(--border)] bg-[var(--bg)]">
        <summary className="cursor-pointer px-4 py-2.5 text-[13px] font-medium text-[var(--fg-2)]">Xem số của biểu đồ dạng bảng</summary>
        <div className="max-h-[320px] overflow-auto border-t border-[var(--border-soft)]" tabIndex={0} role="region" aria-label="Số của biểu đồ">
          <table className="w-full min-w-[460px] text-[13px] tabular-nums">
            <thead className="bg-[var(--head)] text-left">
              <tr>{["Mốc", "Nhập", "Bán", "Tồn", "Giá trị tồn"].map((name, index) => (
                <th key={name} scope="col" className={cn("px-4 py-2 font-medium", index > 0 && "text-right")}>{name}</th>
              ))}</tr>
            </thead>
            <tbody className="divide-y divide-[var(--border-soft)]">
              {report.steps.map((step, index) => (
                <tr key={step.from}>
                  <th scope="row" className="px-4 py-1.5 text-left font-normal">{names[index].full}</th>
                  {started[index] ? (
                    <>
                      <td className="px-4 py-1.5 text-right">{formatInt(step.receivedQuantity)}</td>
                      <td className="px-4 py-1.5 text-right">{formatInt(step.soldQuantity)}</td>
                      <td className="px-4 py-1.5 text-right">{formatInt(step.closingQuantity)}</td>
                      <td className="px-4 py-1.5 text-right">{formatCostVnd(step.closingValueVnd)}</td>
                    </>
                  ) : <td colSpan={4} className="px-4 py-1.5 text-right text-[var(--muted)]">Chưa tới</td>}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </details>
    </section>
  );
}

const quantity = (value: number) => (value === 0 ? NO_MOVEMENT : formatInt(value));

function Difference({ figures }: { figures: StockFigures }) {
  if (figures.surplusQuantity === 0 && figures.shortageQuantity === 0) return NO_MOVEMENT;
  return (
    <span className="whitespace-nowrap text-[var(--warn-fg)]">
      {figures.surplusQuantity > 0 && `+${formatInt(figures.surplusQuantity)}`}
      {figures.surplusQuantity > 0 && figures.shortageQuantity > 0 && " / "}
      {figures.shortageQuantity > 0 && `-${formatInt(figures.shortageQuantity)}`}
    </span>
  );
}

function Margin({ item }: { item: StockReportItem }) {
  if (item.priceVnd === null) return <span className="text-[var(--muted)]">Chưa có giá bán</span>;
  return (
    <div className="whitespace-nowrap">
      <span className="block text-[var(--fg)]">{formatCostVnd(item.priceVnd)}</span>
      {item.marginVnd !== null && (
        <span className={cn("block text-[11.5px]", Number(item.marginVnd) < 0 ? "text-[var(--bad-fg)]" : "text-[var(--muted)]")}>
          {Number(item.marginVnd) < 0 ? "Lỗ" : "Lãi"} {formatCostVnd(Math.abs(Number(item.marginVnd)))}
          {item.marginPercent !== null && ` (${formatInt(item.marginPercent)}%)`}
        </span>
      )}
    </div>
  );
}

function LastPrice({ item }: { item: StockReportItem }) {
  if (item.lastPurchaseVnd === null) return <span className="text-[var(--muted)]">Chưa nhập</span>;
  const yuan = yuanPrice(item.lastPurchaseCny, item.lastPurchaseRate);
  return (
    <div className="whitespace-nowrap">
      <span className="block">{formatCostVnd(item.lastPurchaseVnd)}</span>
      {yuan && <span className="block text-[11.5px] text-[var(--muted)]">{yuan}</span>}
    </div>
  );
}

function ItemName({ item, onOpen }: { item: StockReportItem; onOpen: (item: StockReportItem) => void }) {
  if (item.sku === null) {
    return (
      <button type="button" onClick={() => onOpen(item)} className="inline-flex cursor-pointer items-center gap-1 text-left font-medium text-[var(--fg)]"
        aria-label={`Xem sản phẩm trong ${item.name}`}>
        <span className="underline decoration-[var(--border)] underline-offset-4">{item.name}</span>
        <ChevronRight size={14} aria-hidden="true" className="shrink-0 text-[var(--muted)]" />
      </button>
    );
  }
  return (
    <div className="flex min-w-[150px] max-w-[260px] flex-col items-start gap-1 md:max-w-[190px] min-[1440px]:max-w-[260px]">
      <CopyableText variant="code-badge" size="xs" value={item.sku} label="SKU" />
      <CopyableText variant="inline-hover" value={item.name} label="tên sản phẩm" textClassName="text-[13px] font-medium leading-snug text-[var(--fg)]" />
      <span className="block text-[11.5px] text-[var(--muted)]">{[item.variantName, item.typeName, item.categoryName].filter(Boolean).join(" · ")}</span>
    </div>
  );
}

function itemColumns(grouped: boolean, onOpen: (item: StockReportItem) => void): ColumnDef<StockReportItem>[] {
  const count = (id: string, header: string, read: (figures: StockFigures) => number): ColumnDef<StockReportItem> => ({
    id,
    header,
    meta: { align: "right" as const },
    cell: ({ row }) => <span className="text-[13px] tabular-nums">{quantity(read(row.original.figures))}</span>
  });
  return [
    { id: "name", header: grouped ? "Nhóm" : "Sản phẩm", enableHiding: false, cell: ({ row }) => <ItemName item={row.original} onOpen={onOpen} /> },
    ...(grouped ? [{
      id: "variantCount", header: "Số món", meta: { align: "right" as const },
      cell: ({ row }: { row: { original: StockReportItem } }) => <span className="text-[13px] tabular-nums">{formatInt(row.original.variantCount)}</span>
    }] : []),
    count("opening", "Tồn đầu", x => x.openingQuantity),
    count("received", "Nhập", x => x.receivedQuantity),
    count("sold", "Bán", x => x.soldQuantity),
    count("returned", "Hoàn", x => x.returnedQuantity),
    count("damaged", "Hỏng", x => x.damagedQuantity),
    { id: "difference", header: "Lệch", meta: { align: "right" as const }, cell: ({ row }) => <span className="text-[13px] tabular-nums"><Difference figures={row.original.figures} /></span> },
    {
      id: "closing", header: "Tồn cuối", meta: { align: "right" as const },
      cell: ({ row }) => <strong className="text-[13px] font-semibold tabular-nums">{formatInt(row.original.figures.closingQuantity)}</strong>
    },
    {
      id: "value", header: "Giá trị tồn", meta: { align: "right" as const },
      cell: ({ row: { original: item } }) => (
        <div className="whitespace-nowrap text-[13px] tabular-nums">
          <span className="block">{formatCostVnd(item.figures.closingValueVnd)}</span>
          <span className={cn("block text-[11.5px]", item.avgCostVnd === null ? "text-[var(--warn-fg)]" : "text-[var(--muted)]")}>
            {item.avgCostVnd === null ? (item.figures.closingQuantity > 0 ? "Thiếu giá vốn" : "Chưa có giá vốn") : `Vốn ${formatCostVnd(item.avgCostVnd)}/cái`}
          </span>
        </div>
      )
    },
    ...(grouped ? [] : [{
      id: "lastPurchase", header: "Nhập gần nhất", meta: { align: "right" as const },
      cell: ({ row }: { row: { original: StockReportItem } }) => <div className="text-[13px] tabular-nums"><LastPrice item={row.original} /></div>
    }]),
    {
      id: "price", header: grouped ? "Giá bán bình quân" : "Giá bán", meta: { align: "right" as const },
      cell: ({ row }) => <div className="text-[13px] tabular-nums"><Margin item={row.original} /></div>
    }
  ];
}

function ItemCard({ item, onOpen }: { item: StockReportItem; onOpen: (item: StockReportItem) => void }) {
  const x = item.figures;
  const cells: [string, ReactNode][] = [
    ["Tồn đầu", formatInt(x.openingQuantity)], ["Nhập", formatInt(x.receivedQuantity)], ["Bán", formatInt(x.soldQuantity)],
    ["Hoàn", formatInt(x.returnedQuantity)], ["Hỏng", formatInt(x.damagedQuantity)], ["Lệch", <Difference key="lech" figures={x} />]
  ];
  return (
    <div className="flex flex-col items-stretch gap-2.5">
      <ItemName item={item} onOpen={onOpen} />
      <dl className="m-0 grid grid-cols-3 gap-2 rounded-[var(--radius)] border border-[var(--border-soft)] bg-[var(--canvas)]/70 px-3 py-2 text-[12px] tabular-nums">
        {cells.map(([label, value]) => (
          <div key={label}><dt className="text-[var(--muted)]">{label}</dt><dd className="m-0 font-medium text-[var(--fg)]">{value}</dd></div>
        ))}
      </dl>
      <dl className="m-0 grid grid-cols-2 gap-2 px-1 text-[12.5px] tabular-nums">
        <div><dt className="text-[var(--muted)]">Tồn cuối</dt><dd className="m-0 font-semibold">{formatInt(x.closingQuantity)} cái</dd></div>
        <div><dt className="text-[var(--muted)]">Giá trị tồn</dt><dd className="m-0 font-semibold">{formatCostVnd(x.closingValueVnd)}</dd></div>
        <div><dt className="text-[var(--muted)]">Giá vốn mỗi cái</dt><dd className="m-0">{item.avgCostVnd === null ? "Chưa có" : formatCostVnd(item.avgCostVnd)}</dd></div>
        {item.sku !== null && <div><dt className="text-[var(--muted)]">Giá nhập gần nhất</dt><dd className="m-0"><LastPrice item={item} /></dd></div>}
        <div><dt className="text-[var(--muted)]">{item.sku === null ? "Giá bán bình quân" : "Giá bán hiện tại"}</dt><dd className="m-0"><Margin item={item} /></dd></div>
      </dl>
    </div>
  );
}

const reasonText = (item: StockDiscrepancy) => item.reason || "Không ghi lý do";

function Counted({ item }: { item: StockDiscrepancy }) {
  return <>{formatInt(item.systemQuantity)} → {formatInt(item.countedQuantity)}</>;
}

function Source({ item }: { item: StockDiscrepancy }) {
  if (item.kind !== "stocktake") return <>Điều chỉnh tay</>;
  return item.stocktakeId
    ? <Link href={`/inventory/stocktakes/${item.stocktakeId}`} className="text-[var(--primary)] underline underline-offset-4">Kiểm kê {item.stocktakeCode}</Link>
    : <>Kiểm kê</>;
}

const discrepancyColumns: ColumnDef<StockDiscrepancy>[] = [
  { id: "at", header: "Thời gian", cell: ({ row }) => <span className="whitespace-nowrap text-[13px] tabular-nums">{formatVnDateTime(row.original.occurredAt)}</span> },
  {
    id: "goods", header: "Sản phẩm", cell: ({ row: { original: item } }) => (
      <div className="flex min-w-[170px] max-w-[240px] flex-col items-start gap-1">
        <CopyableText variant="code-badge" size="xs" value={item.sku} label="SKU" />
        <CopyableText variant="inline-hover" value={item.productName} label="tên sản phẩm" textClassName="text-[13px] leading-snug text-[var(--fg)]" />
      </div>
    )
  },
  { id: "counted", header: "Máy ghi → đếm được", meta: { align: "right" as const }, cell: ({ row }) => <span className="whitespace-nowrap text-[13px] tabular-nums"><Counted item={row.original} /></span> },
  { id: "delta", header: "Chênh", meta: { align: "right" as const }, cell: ({ row }) => <strong className="text-[13px] font-semibold tabular-nums">{formatSignedDelta(row.original.delta)}</strong> },
  {
    id: "value", header: "Giá trị", meta: { align: "right" as const },
    cell: ({ row: { original: item } }) => <span className="whitespace-nowrap text-[13px] tabular-nums">{item.unitCostVnd === null ? "Chưa có giá vốn" : formatCostVnd(item.valueVnd)}</span>
  },
  {
    id: "reason", header: "Lý do", cell: ({ row: { original: item } }) => (
      <div className="min-w-[160px] max-w-[280px] text-[13px]">
        <span className="block break-words">{reasonText(item)}</span>
        <span className="block text-[11.5px] text-[var(--muted)]"><Source item={item} /></span>
      </div>
    )
  },
  { id: "actor", header: "Người làm", cell: ({ row }) => <span className="text-[13px]">{row.original.actorName ?? "Hệ thống"}</span> }
];

/** An old link, or rows that went away, can point past the end: show the last page instead of an empty table. */
function useLastPage(page: { totalItems: number | string } | undefined, pagination: PaginationState, setPagination: (next: PaginationState) => void) {
  const last = page ? Math.max(0, Math.ceil(Number(page.totalItems) / pagination.pageSize) - 1) : null;
  useEffect(() => {
    if (last !== null && pagination.pageIndex > last) setPagination({ ...pagination, pageIndex: last });
  });
}

function DiscrepancyTable({ api, filters, pagination, setPagination }: {
  api: InventoryApi; filters: StockReportFilters; pagination: PaginationState; setPagination: (next: PaginationState) => void;
}) {
  const params = { ...filters, page: pagination.pageIndex + 1, pageSize: pagination.pageSize };
  const rows = useQuery({
    queryKey: [...inventoryReportKey, "discrepancies", params],
    queryFn: ({ signal }) => api.stockDiscrepancies(params, signal),
    placeholderData: keepPreviousData,
    refetchOnWindowFocus: false
  });
  useLastPage(rows.isPlaceholderData ? undefined : rows.data, pagination, setPagination);
  return (
    <DataTable<StockDiscrepancy>
      density="compact"
      caption="Các lần kiểm kê và điều chỉnh làm đổi số tồn trong kỳ"
      data={rows.data?.items ?? []}
      columns={discrepancyColumns}
      totalItems={Number(rows.data?.totalItems ?? 0)}
      pagination={pagination}
      onPaginationChange={next => setPagination(typeof next === "function" ? next(pagination) : next)}
      loading={rows.isPending}
      fetching={rows.isFetching}
      error={rows.error}
      onRetry={() => void rows.refetch()}
      onRefresh={() => void rows.refetch()}
      getRowId={row => row.id}
      itemUnitLabel="lần"
      emptyMessage="Trong kỳ này không có lần kiểm kê hay điều chỉnh nào làm đổi số tồn."
      renderMobileCard={item => (
        <div className="space-y-1.5 text-[13px]">
          <CopyableText variant="code-badge" size="xs" value={item.sku} label="SKU" />
          <p className="m-0 font-medium">{item.productName}</p>
          <p className="m-0 tabular-nums">
            Máy ghi → đếm được: <Counted item={item} /> · <strong>{formatSignedDelta(item.delta)}</strong> · {item.unitCostVnd === null ? "chưa có giá vốn" : formatCostVnd(item.valueVnd)}
          </p>
          <p className="m-0 break-words">{reasonText(item)}</p>
          <p className="m-0 text-[12px] text-[var(--muted)]"><Source item={item} /> · {formatVnDateTime(item.occurredAt)} · {item.actorName ?? "Hệ thống"}</p>
        </div>
      )}
    />
  );
}

function Mismatches({ report }: { report: StockReport }) {
  if (report.mismatchTotal === 0) return null;
  return (
    <Alert tone="bad" role="alert" icon={<TriangleAlert size={18} aria-hidden="true" />}
      title={`${formatInt(report.mismatchTotal)} món có sổ kho không khớp với tồn hệ thống`}>
      <p className="m-0 text-[13px]">Báo cáo tính theo sổ kho. Hãy đếm lại các món này trước khi dùng số liệu của chúng.</p>
      <ul className="m-0 mt-1.5 max-h-[180px] list-disc space-y-0.5 overflow-auto pl-4 text-[12.5px] tabular-nums">
        {report.mismatches.map(item => (
          <li key={item.variantId}>
            {item.sku} · {item.productName}: {item.kind === "cost"
              ? "giá vốn trong tồn khác giá vốn tính từ sổ kho"
              : item.kind === "order"
                ? "số lượng khớp nhưng thứ tự ghi trong sổ kho bị lệch, nên giá vốn các kỳ cũ chỉ là ước tính"
                : `tồn hệ thống ${formatInt(item.onHand)}, cộng sổ kho ${formatInt(item.ledgerQuantity)}`}
          </li>
        ))}
      </ul>
    </Alert>
  );
}

export function StockReportPanel({ perms }: { perms: InventoryPermissions }) {
  const { api: admin } = useAdmin();
  const api = useMemo(() => new InventoryApi(admin), [admin]);
  const toast = useToast();
  const [address, change] = useListAddress(stockReportAddress);

  const [search, setSearch] = useState(address.q ?? "");
  const text = search.trim();
  useEffect(() => {
    if (text === (address.q ?? "")) return;
    const timer = window.setTimeout(() => change({ q: text || undefined }), text ? SEARCH_DEBOUNCE_MS : 0);
    return () => window.clearTimeout(timer);
  }, [text, address.q, change]);

  const selection = reportSelection(address);
  const validPeriod = "period" in resolvePeriod(selection);
  const tab = address.tab ?? "product";
  const grouped = tab === "type" || tab === "category";
  const filters: StockReportFilters = { ...periodQuery(selection), ...reportFilters(address) };
  const pagination: PaginationState = { pageIndex: Number(address.page ?? 1) - 1, pageSize: Number(address.pageSize ?? 20) };
  const setPagination = (next: PaginationState) =>
    change(current => ({ ...current, page: String(next.pageIndex + 1), pageSize: String(next.pageSize) }));

  const sort = (address.sort ?? "value") as NonNullable<Parameters<InventoryApi["stockReport"]>[0]["sort"]>;
  // The totals stay on screen behind the list of differences, so that tab keeps reading the first product page.
  const listed = tab !== "discrepancies";
  const params = {
    ...filters,
    view: (grouped ? tab : "product") as "product" | "type" | "category",
    sort,
    descending: sort !== "name",
    page: listed ? pagination.pageIndex + 1 : 1,
    pageSize: pagination.pageSize
  };
  const report = useQuery({
    queryKey: [...inventoryReportKey, params],
    queryFn: ({ signal }) => api.stockReport(params, signal),
    enabled: validPeriod,
    placeholderData: keepPreviousData,
    refetchOnWindowFocus: false
  });
  const data = report.data;
  useLastPage(listed && !report.isPlaceholderData ? data?.items : undefined, pagination, setPagination);

  const exportFile = useMutation({
    mutationFn: () => api.exportStockReport(filters),
    onSuccess: ({ blob, fileName }) => {
      saveBlob(blob, fileName);
      toast.success("Đã tải báo cáo kho", fileName);
    },
    onError: () => toast.error("Chưa xuất được báo cáo", "Xem thông báo trên màn hình.")
  });

  function openGroup(item: StockReportItem) {
    change({
      tab: "product",
      ...(tab === "type" ? { type: item.id ?? undefined } : { category: item.id ?? "none", direct: item.id ? "1" : undefined })
    });
  }

  const filtered = Boolean(address.q || address.type || address.category || address.show);

  return (
    <div className="flex min-w-0 flex-col gap-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 className="m-0 text-[16px] font-semibold text-[var(--fg)]">Báo cáo kho</h2>
          <p className="m-0 mt-0.5 text-[12.5px] text-[var(--muted)]">Tồn đầu + nhập + hoàn ± lệch − bán − hỏng = tồn cuối. Tiền tính theo giá vốn, giờ Việt Nam.</p>
        </div>
        <Button variant="primary" size="md" disabled={exportFile.isPending || !validPeriod} onClick={() => exportFile.mutate()}>
          {exportFile.isPending ? <Loader2 size={15} aria-hidden="true" className="animate-spin" /> : <Download size={15} aria-hidden="true" />}
          <span>{exportFile.isPending ? "Đang tạo tệp…" : "Xuất Excel"}</span>
        </Button>
      </div>
      {exportFile.error && <FormErrorBanner error={exportFile.error} />}

      <ReportPeriodPicker value={selection} onChange={next => change(selectionAddress(next))} />

      <SectionCard aria-label="Bộ lọc báo cáo" className="min-w-0">
        <div className="flex flex-wrap items-center gap-2 p-3">
          <div className="w-full sm:w-[230px]">
            <Input size="sm" type="search" aria-label="Tìm mã hoặc tên sản phẩm" placeholder="Tìm mã hoặc tên…" value={search} maxLength={200}
              onChange={event => setSearch(event.target.value)} />
          </div>
          {perms.canReadCatalog && <TaxonomyFilters type={address.type} category={address.category} onChange={change} />}
          <div className="w-full sm:w-[170px]">
            <Select size="sm" searchable={false} ariaLabel="Chỉ xem" value={address.show ?? ""} options={SHOW_OPTIONS}
              onValueChange={value => change({ show: value || undefined })} />
          </div>
          {filtered && (
            <Button variant="ghost" size="sm" onClick={() => {
              setSearch("");
              change({ q: undefined, type: undefined, category: undefined, direct: undefined, show: undefined });
            }}>
              <X size={13} aria-hidden="true" /><span>Xóa lọc</span>
            </Button>
          )}
          <span className="text-[12px] text-[var(--muted)]">{!filtered
            ? "Đang tính cho toàn kho"
            : address.category && address.category !== "none"
              ? address.direct ? "Chỉ hàng nằm thẳng trong danh mục này, không gồm danh mục con" : "Gồm cả hàng ở các danh mục con"
              : "Mọi số bên dưới tính theo bộ lọc này"}</span>
        </div>
      </SectionCard>

      {report.isError && <FormErrorBanner error={report.error} onReload={() => void report.refetch()} reloadLabel="Thử tải lại" />}
      {!data && report.isPending && validPeriod && (
        <div role="status" aria-label="Đang tính báo cáo kho" className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          {Array.from({ length: 8 }, (_, index) => <div key={index} className="h-[104px] animate-pulse rounded-[var(--radius-card)] bg-[var(--accent)]" />)}
        </div>
      )}
      {data && (
        <div aria-busy={report.isPlaceholderData} className={cn("flex min-w-0 flex-col gap-4 transition-opacity", report.isPlaceholderData && "opacity-60")}>
          <Mismatches report={data} />
          {data.isOpen && (
            <p className="m-0 text-[12.5px] text-[var(--muted)]">Kỳ này chưa hết nên số còn thay đổi; phần so sánh là với cả kỳ trước.</p>
          )}
          <Totals report={data} />
          <Charts report={data} />
        </div>
      )}

      <section aria-label="Chi tiết" className="flex min-w-0 flex-col gap-3">
        <div className="min-w-0 max-w-full self-start"><SegmentedTabs items={TABS} value={tab} onChange={next => change({ tab: next === "product" ? undefined : next })} ariaLabel="Xem chi tiết theo" /></div>
        <p className="m-0 text-[12.5px] text-[var(--muted)]">
          {tab === "discrepancies"
            ? "Mỗi lần kiểm kê hoặc điều chỉnh làm đổi số tồn. Hàng vỡ, hỏng xem ở cột Hỏng của các mục khác."
            : `${tab === "category" ? "Mỗi sản phẩm chỉ tính một lần, vào danh mục chính của nó. " : ""}Giá bán là giá niêm yết hiện tại, chưa trừ khuyến mãi, kể cả khi xem kỳ cũ. Lãi là giá bán trừ giá vốn bình quân cuối kỳ.`}
        </p>
        {!validPeriod || (listed && report.isError && !data) ? null : listed ? (
          <DataTable<StockReportItem>
            density="compact"
            caption="Nhập, xuất, tồn trong kỳ"
            data={data?.items.items ?? []}
            columns={itemColumns(grouped, openGroup)}
            totalItems={Number(data?.items.totalItems ?? 0)}
            pagination={pagination}
            onPaginationChange={next => setPagination(typeof next === "function" ? next(pagination) : next)}
            loading={report.isPending}
            fetching={report.isFetching}
            onRefresh={() => void report.refetch()}
            getRowId={row => `${row.sku ?? tab}:${row.id ?? "none"}`}
            itemUnitLabel={grouped ? "nhóm" : "sản phẩm"}
            emptyMessage={filtered ? "Không có hàng nào khớp bộ lọc trong kỳ này." : "Kỳ này kho chưa có hàng và chưa có biến động nào."}
            toolbarFilters={
              <div className="w-full sm:w-[200px]">
                <Select size="sm" searchable={false} ariaLabel="Sắp xếp" value={sort} options={SORT_OPTIONS}
                  onValueChange={value => change({ sort: value === "value" ? undefined : value })} />
              </div>
            }
            renderMobileCard={item => <ItemCard item={item} onOpen={openGroup} />}
          />
        ) : (
          <DiscrepancyTable api={api} filters={filters} pagination={pagination} setPagination={setPagination} />
        )}
      </section>
    </div>
  );
}
