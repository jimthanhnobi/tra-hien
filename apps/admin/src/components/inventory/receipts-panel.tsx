"use client";

import { memo, useCallback, useMemo, useState } from "react";
import Link from "next/link";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import type { ColumnDef, PaginationState } from "@tanstack/react-table";
import { ArrowRight, Plus, X } from "lucide-react";
import {
  InventoryApi,
  inventoryReceiptsKey,
  type ReceiptSummary
} from "../../lib/inventory-api";
import {
  formatInt,
  formatVnDateTime,
  receiptStatusLabels,
  shortVariantId
} from "../../lib/inventory-forms";
import { keepListWarm } from "../../lib/query-cache";
import { useAdmin } from "../providers";
import {
  Button,
  CopyableText,
  DataTable,
  RECEIPT_STATUS_BADGE,
  RowContextMenuButton,
  SegmentedSummaryBar,
  Select,
  StatusBadge,
  buttonClassName,
  paginationParams,
  type RowContextMenuItem,
  type SelectOption,
  type SummarySegment
} from "../ui/index";
import { useInventoryLayout } from "./inventory-layout";

const RECEIPT_STATUS_OPTIONS: readonly SelectOption[] = [
  { value: "", label: "Tất cả trạng thái" },
  { value: "draft", label: "Bản nháp" },
  { value: "posted", label: "Đã chốt" },
  { value: "cancelled", label: "Đã hủy" }
];

const ReceiptSummaryBar = memo(function ReceiptSummaryBar({
  activeStatus,
  onSelectStatus
}: {
  activeStatus: string;
  onSelectStatus: (nextStatus: string) => void;
}) {
  const { api: admin } = useAdmin();
  const api = useMemo(() => new InventoryApi(admin), [admin]);

  const summaryQuery = useQuery({
    queryKey: [...inventoryReceiptsKey, "summary"],
    staleTime: 30_000,
    gcTime: 5 * 60_000,
    refetchOnWindowFocus: false,
    queryFn: async ({ signal }) => {
      const [allRes, draftRes, postedRes, cancelledRes] = await Promise.all([
        api.listReceipts({ page: 1, pageSize: 1 }, signal),
        api.listReceipts({ status: "draft", page: 1, pageSize: 1 }, signal),
        api.listReceipts({ status: "posted", page: 1, pageSize: 1 }, signal),
        api.listReceipts({ status: "cancelled", page: 1, pageSize: 1 }, signal)
      ]);
      return {
        all: Number(allRes.totalItems ?? 0),
        draft: Number(draftRes.totalItems ?? 0),
        posted: Number(postedRes.totalItems ?? 0),
        cancelled: Number(cancelledRes.totalItems ?? 0)
      };
    }
  });

  const segments = useMemo<SummarySegment[]>(() => {
    const data = summaryQuery.data;
    const hasFilter = activeStatus !== "";
    return [
      {
        id: "all",
        label: "Tất cả phiếu",
        value: data ? data.all : null,
        tone: "primary",
        active: activeStatus === "",
        title: "Hiển thị tất cả phiếu nhập kho",
        inBar: false,
        onClick: () => onSelectStatus("")
      },
      {
        id: "draft",
        label: "Bản nháp",
        value: data ? data.draft : null,
        tone: "warn",
        active: hasFilter ? activeStatus === "draft" : undefined,
        title: "Lọc phiếu nhập bản nháp",
        onClick: () => onSelectStatus(activeStatus === "draft" ? "" : "draft")
      },
      {
        id: "posted",
        label: "Đã chốt",
        value: data ? data.posted : null,
        tone: "ok",
        active: hasFilter ? activeStatus === "posted" : undefined,
        title: "Lọc phiếu nhập đã chốt vào sổ kho",
        onClick: () => onSelectStatus(activeStatus === "posted" ? "" : "posted")
      },
      {
        id: "cancelled",
        label: "Đã hủy",
        value: data ? data.cancelled : null,
        tone: "neu",
        active: hasFilter ? activeStatus === "cancelled" : undefined,
        title: "Lọc phiếu nhập đã hủy",
        onClick: () => onSelectStatus(activeStatus === "cancelled" ? "" : "cancelled")
      }
    ];
  }, [summaryQuery.data, activeStatus, onSelectStatus]);

  const totalLabel =
    summaryQuery.data?.all != null
      ? `${formatInt(summaryQuery.data.all)} phiếu`
      : "—";

  return (
    <SegmentedSummaryBar
      label="Tổng quan phiếu nhập kho"
      value={totalLabel}
      segments={segments}
      loading={summaryQuery.isPending}
    />
  );
});

export function ReceiptsPanel() {
  const inInventoryLayout = useInventoryLayout();
  const { api: admin, queries } = useAdmin();
  const api = useMemo(() => new InventoryApi(admin), [admin]);
  const [status, setStatus] = useState("");
  const [pagination, setPagination] = useState<PaginationState>({
    pageIndex: 0,
    pageSize: 20
  });

  const handleStatusChange = useCallback((nextStatus: string) => {
    setStatus(nextStatus);
    setPagination((prev) => ({ ...prev, pageIndex: 0 }));
  }, []);

  const params = useMemo(
    () => ({ ...paginationParams(pagination), status: status || undefined }),
    [pagination, status]
  );

  const query = useQuery({
    queryKey: [...inventoryReceiptsKey, "list", params],
    queryFn: ({ signal }) => api.listReceipts(params, signal),
    placeholderData: keepPreviousData,
    ...keepListWarm,
    staleTime: 15_000,
    refetchOnWindowFocus: false
  });

  const handleRefresh = useCallback(() => {
    void query.refetch();
    void queries.invalidateQueries({ queryKey: [...inventoryReceiptsKey, "summary"] });
  }, [query, queries]);

  const getRowContextMenu = useCallback(
    (row: ReceiptSummary): { title: string; items: readonly RowContextMenuItem[] } => ({
      title: row.code,
      items: [
        {
          id: "copy-code",
          label: "Sao chép mã phiếu nhập",
          hint: row.code,
          copyValue: row.code,
          copyLabel: "mã phiếu nhập"
        },
        ...(row.supplierName
          ? [
              {
                id: "copy-supplier",
                label: "Sao chép nhà cung cấp",
                copyValue: row.supplierName,
                copyLabel: "nhà cung cấp"
              }
            ]
          : []),
        {
          id: "copy-id",
          label: "Sao chép ID phiếu nhập",
          hint: shortVariantId(row.id),
          copyValue: row.id,
          copyLabel: "ID phiếu nhập"
        },
        {
          id: "open-detail",
          label: "Mở chi tiết phiếu nhập",
          href: `/inventory/receipts/${row.id}`,
          icon: <ArrowRight size={14} aria-hidden="true" className="opacity-70" />,
          dividerBefore: true
        }
      ]
    }),
    []
  );

  const columns = useMemo<ColumnDef<ReceiptSummary>[]>(
    () => [
      {
        id: "code",
        header: "Mã phiếu",
        cell: ({ row }) => (
          <CopyableText
            variant="code-badge"
            size="sm"
            value={row.original.code}
            label="mã phiếu nhập"
          />
        )
      },
      {
        id: "status",
        header: "Trạng thái",
        cell: ({ row }) => {
          const meta = RECEIPT_STATUS_BADGE[row.original.status] ?? {
            label: receiptStatusLabels[row.original.status] ?? row.original.status,
            tone: "neu" as const
          };
          return <StatusBadge label={meta.label} tone={meta.tone} />;
        }
      },
      {
        id: "supplierName",
        header: "Nhà cung cấp",
        cell: ({ row }) =>
          row.original.supplierName ? (
            <CopyableText
              variant="inline-hover"
              value={row.original.supplierName}
              label="nhà cung cấp"
              className="max-w-[240px]"
              textClassName="text-[13px] text-[var(--fg)]"
            />
          ) : (
            <span className="text-[12.5px] italic text-[var(--faint)]">
              Không ghi nhận
            </span>
          )
      },
      {
        id: "receivedAt",
        header: "Ngày nhận (VN)",
        cell: ({ row }) => (
          <span className="whitespace-nowrap text-[13px] tabular-nums text-[var(--fg-2)]">
            {formatVnDateTime(row.original.receivedAt)}
          </span>
        )
      },
      {
        id: "postedAt",
        header: "Ngày chốt (VN)",
        cell: ({ row }) => (
          <span className="whitespace-nowrap text-[13px] tabular-nums text-[var(--fg-2)]">
            {formatVnDateTime(row.original.postedAt)}
          </span>
        )
      },
      {
        id: "actions",
        header: "Thao tác",
        meta: { align: "right" as const },
        cell: ({ row }) => (
          <Link
            href={`/inventory/receipts/${row.original.id}`}
            aria-label={`Chi tiết phiếu nhập ${row.original.code}`}
            className={buttonClassName({ variant: "outline", size: "sm" })}
          >
            Chi tiết
          </Link>
        )
      }
    ],
    []
  );

  return (
    <section className="min-w-0 space-y-4" aria-labelledby="inventory-receipts-heading">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div className="min-w-0">
          <h2
            id="inventory-receipts-heading"
            className="text-[18px] font-semibold tracking-[-0.015em] text-[var(--fg)]"
          >
            Phiếu nhập kho
          </h2>
          <p className="mt-0.5 text-[13px] leading-5 text-[var(--muted)]">
            Tạo phiếu nhập nháp, rà soát dòng hàng và chốt nhập vào sổ kho.
          </p>
        </div>

        {!inInventoryLayout && (
          <Link
            href="/inventory/receipts/new"
            className={buttonClassName({ variant: "primary", size: "md" })}
          >
            <Plus size={15} aria-hidden="true" />
            <span>Tạo phiếu nhập</span>
          </Link>
        )}
      </div>

      <ReceiptSummaryBar activeStatus={status} onSelectStatus={handleStatusChange} />

      <DataTable<ReceiptSummary>
        caption="Danh sách phiếu nhập kho"
        data={query.data?.items ?? []}
        columns={columns}
        totalItems={Number(query.data?.totalItems ?? 0)}
        pagination={pagination}
        onPaginationChange={setPagination}
        loading={query.isPending && !query.data}
        fetching={query.isFetching}
        error={query.error}
        onRetry={() => void query.refetch()}
        onRefresh={handleRefresh}
        getRowId={(row) => row.id}
        showRowNumbers
        getRowContextMenu={getRowContextMenu}
        itemUnitLabel="phiếu nhập"
        emptyMessage={
          status
            ? "Không có phiếu nhập nào khớp trạng thái đã chọn."
            : "Chưa có phiếu nhập kho nào."
        }
        toolbarFilters={
          <>
            <div className="w-full shrink-0 sm:w-[172px]">
              <Select
                size="sm"
                searchable={false}
                ariaLabel="Trạng thái phiếu nhập"
                value={status}
                options={RECEIPT_STATUS_OPTIONS}
                onValueChange={handleStatusChange}
              />
            </div>
            {status && (
              <Button
                variant="ghost"
                size="sm"
                onClick={() => handleStatusChange("")}
              >
                <X size={13} aria-hidden="true" />
                <span>Xóa lọc</span>
              </Button>
            )}
          </>
        }
        renderMobileCard={(row, meta) => {
          const metaBadge = RECEIPT_STATUS_BADGE[row.status] ?? {
            label: receiptStatusLabels[row.status] ?? row.status,
            tone: "neu" as const
          };
          return (
            <div className="space-y-2.5">
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0 flex-1 space-y-1">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <CopyableText
                      variant="code-badge"
                      size="xs"
                      value={row.code}
                      label="mã phiếu nhập"
                    />
                    <StatusBadge label={metaBadge.label} tone={metaBadge.tone} />
                  </div>
                  {row.supplierName ? (
                    <CopyableText
                      variant="inline-hover"
                      value={row.supplierName}
                      label="nhà cung cấp"
                      textClassName="text-[12.5px] text-[var(--fg-2)]"
                    />
                  ) : (
                    <p className="text-[12.5px] italic text-[var(--faint)]">
                      Không ghi nhận
                    </p>
                  )}
                </div>
                {meta.openContextMenu && (
                  <RowContextMenuButton
                    ariaLabel={`Tùy chọn sao chép cho phiếu nhập ${row.code}`}
                    onOpen={meta.openContextMenu}
                  />
                )}
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 text-[12px] text-[var(--muted)]">
                <div className="space-y-0.5 tabular-nums">
                  <div>Nhận: {formatVnDateTime(row.receivedAt)}</div>
                  <div>Chốt: {formatVnDateTime(row.postedAt)}</div>
                </div>
                <Link
                  href={`/inventory/receipts/${row.id}`}
                  aria-label={`Chi tiết phiếu nhập ${row.code}`}
                  className={buttonClassName({ variant: "outline", size: "sm" })}
                >
                  Chi tiết
                </Link>
              </div>
            </div>
          );
        }}
      />
    </section>
  );
}
