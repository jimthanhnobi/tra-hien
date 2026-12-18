"use client";

import { memo, useCallback, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import type { ColumnDef, PaginationState } from "@tanstack/react-table";
import { ArrowRight, Loader2, Plus } from "lucide-react";
import {
  InventoryApi,
  inventoryStocktakeKey,
  inventoryStocktakesKey,
  type StocktakeSummary
} from "../../lib/inventory-api";
import {
  cleanNullableText,
  createStocktakeSchema,
  formatInt,
  formatVnDateTime,
  shortVariantId,
  stocktakeStatusLabels
} from "../../lib/inventory-forms";
import { useAdmin } from "../providers";
import {
  Button,
  CopyableText,
  DataTable,
  FormErrorBanner,
  FormField,
  Input,
  Modal,
  RowContextMenuButton,
  STOCKTAKE_STATUS_BADGE,
  SegmentedSummaryBar,
  Select,
  StatusBadge,
  buttonClassName,
  paginationParams,
  useToast,
  type RowContextMenuItem,
  type SelectOption,
  type SummarySegment
} from "../ui/index";

const STOCKTAKE_STATUS_OPTIONS: readonly SelectOption[] = [
  { value: "", label: "Tất cả trạng thái" },
  { value: "counting", label: "Đang đếm" },
  { value: "submitted", label: "Chờ duyệt" },
  { value: "approved", label: "Đã duyệt" },
  { value: "cancelled", label: "Đã hủy" }
];

function resolveStocktakeBadge(status: string) {
  return (
    STOCKTAKE_STATUS_BADGE[status] ?? {
      label: stocktakeStatusLabels[status] ?? status,
      tone: "neu" as const
    }
  );
}

const StocktakeSummaryBar = memo(function StocktakeSummaryBar({
  activeStatus,
  onSelectStatus
}: {
  activeStatus: string;
  onSelectStatus: (status: string) => void;
}) {
  const { api: admin } = useAdmin();
  const api = useMemo(() => new InventoryApi(admin), [admin]);

  const summaryQuery = useQuery({
    queryKey: [...inventoryStocktakesKey, "summary"],
    staleTime: 30_000,
    gcTime: 5 * 60_000,
    refetchOnWindowFocus: false,
    queryFn: async ({ signal }) => {
      const [counting, submitted, approved, cancelled] = await Promise.all([
        api.listStocktakes({ status: "counting", page: 1, pageSize: 1 }, signal),
        api.listStocktakes({ status: "submitted", page: 1, pageSize: 1 }, signal),
        api.listStocktakes({ status: "approved", page: 1, pageSize: 1 }, signal),
        api.listStocktakes({ status: "cancelled", page: 1, pageSize: 1 }, signal)
      ]);
      const countingTotal = Number(counting.totalItems ?? 0);
      const submittedTotal = Number(submitted.totalItems ?? 0);
      const approvedTotal = Number(approved.totalItems ?? 0);
      const cancelledTotal = Number(cancelled.totalItems ?? 0);
      return {
        total: countingTotal + submittedTotal + approvedTotal + cancelledTotal,
        counting: countingTotal,
        submitted: submittedTotal,
        approved: approvedTotal,
        cancelled: cancelledTotal
      };
    }
  });

  const segments = useMemo<SummarySegment[]>(() => {
    const data = summaryQuery.data;
    return [
      {
        id: "counting",
        label: "Đang đếm",
        value: data ? data.counting : null,
        tone: "info",
        active: activeStatus ? activeStatus === "counting" : undefined,
        title: "Lọc các phiên đang đếm",
        onClick: () => onSelectStatus(activeStatus === "counting" ? "" : "counting")
      },
      {
        id: "submitted",
        label: "Chờ duyệt",
        value: data ? data.submitted : null,
        tone: "warn",
        active: activeStatus ? activeStatus === "submitted" : undefined,
        title: "Lọc các phiên chờ duyệt",
        onClick: () => onSelectStatus(activeStatus === "submitted" ? "" : "submitted")
      },
      {
        id: "approved",
        label: "Đã duyệt",
        value: data ? data.approved : null,
        tone: "ok",
        active: activeStatus ? activeStatus === "approved" : undefined,
        title: "Lọc các phiên đã duyệt",
        onClick: () => onSelectStatus(activeStatus === "approved" ? "" : "approved")
      },
      {
        id: "cancelled",
        label: "Đã hủy",
        value: data ? data.cancelled : null,
        tone: "neu",
        active: activeStatus ? activeStatus === "cancelled" : undefined,
        title: "Lọc các phiên đã hủy",
        onClick: () => onSelectStatus(activeStatus === "cancelled" ? "" : "cancelled")
      }
    ];
  }, [summaryQuery.data, activeStatus, onSelectStatus]);

  const valueText =
    summaryQuery.data?.total != null
      ? `${formatInt(summaryQuery.data.total)} phiên`
      : "—";

  return (
    <SegmentedSummaryBar
      label="Tất cả phiên"
      value={valueText}
      note={
        activeStatus
          ? "Nhấn lại trạng thái đang chọn để xem tất cả phiên"
          : "Nhấn vào từng trạng thái để lọc nhanh danh sách"
      }
      segments={segments}
      loading={summaryQuery.isPending}
    />
  );
});

export function StocktakesPanel() {
  const { api: admin, queries } = useAdmin();
  const api = useMemo(() => new InventoryApi(admin), [admin]);
  const router = useRouter();
  const toast = useToast();

  const [status, setStatus] = useState("");
  const [pagination, setPagination] = useState<PaginationState>({
    pageIndex: 0,
    pageSize: 20
  });
  const [createOpen, setCreateOpen] = useState(false);
  const [note, setNote] = useState("");
  const [noteError, setNoteError] = useState("");
  const [createError, setCreateError] = useState<unknown>();
  const [creating, setCreating] = useState(false);
  const busy = useRef(false);

  const params = useMemo(
    () => ({ ...paginationParams(pagination), status: status || undefined }),
    [pagination, status]
  );

  const query = useQuery({
    queryKey: [...inventoryStocktakesKey, "list", params],
    queryFn: ({ signal }) => api.listStocktakes(params, signal),
    placeholderData: keepPreviousData,
    staleTime: 15_000,
    gcTime: 5 * 60_000,
    refetchOnWindowFocus: false
  });

  const handleStatusChange = useCallback((nextStatus: string) => {
    setStatus(nextStatus);
    setPagination((prev) => ({ ...prev, pageIndex: 0 }));
  }, []);

  const handleOpenCreateModal = useCallback(() => {
    setNote("");
    setNoteError("");
    setCreateError(undefined);
    setCreateOpen(true);
  }, []);

  const handleCreateModalChange = useCallback(
    (nextOpen: boolean) => {
      if (creating) return;
      setCreateOpen(nextOpen);
      if (!nextOpen) {
        setNoteError("");
        setCreateError(undefined);
      }
    },
    [creating]
  );

  async function handleCreate(event: React.FormEvent) {
    event.preventDefault();
    if (busy.current) return;
    setNoteError("");
    setCreateError(undefined);
    const parsed = createStocktakeSchema.safeParse({ note });
    if (!parsed.success) {
      setNoteError(parsed.error.issues[0]?.message ?? "Ghi chú không hợp lệ.");
      return;
    }
    busy.current = true;
    setCreating(true);
    try {
      const created = await api.createStocktake(cleanNullableText(note));
      queries.setQueryData(inventoryStocktakeKey(created.document.id), created);
      void queries.invalidateQueries({ queryKey: [...inventoryStocktakesKey, "list"] });
      void queries.invalidateQueries({ queryKey: [...inventoryStocktakesKey, "summary"] });
      setCreateOpen(false);
      toast.success("Đã tạo phiên kiểm kê mới", created.document.code);
      router.push(`/inventory/stocktakes/${created.document.id}`);
    } catch (error) {
      setCreateError(error);
      toast.error("Không thể tạo phiên kiểm kê");
    } finally {
      busy.current = false;
      setCreating(false);
    }
  }

  const getRowContextMenu = useCallback(
    (row: StocktakeSummary): { title: string; items: readonly RowContextMenuItem[] } => ({
      title: row.code,
      items: [
        {
          id: "copy-code",
          label: "Sao chép mã phiên kiểm kê",
          hint: row.code,
          copyValue: row.code,
          copyLabel: "mã phiên kiểm kê"
        },
        ...(row.note
          ? [
              {
                id: "copy-note",
                label: "Sao chép ghi chú",
                copyValue: row.note,
                copyLabel: "ghi chú kiểm kê"
              }
            ]
          : []),
        {
          id: "copy-id",
          label: "Sao chép ID phiên kiểm kê",
          hint: shortVariantId(row.id),
          copyValue: row.id,
          copyLabel: "ID phiên kiểm kê"
        },
        {
          id: "open-stocktake",
          label: "Mở phiên kiểm kê",
          href: `/inventory/stocktakes/${row.id}`,
          icon: <ArrowRight size={14} aria-hidden="true" className="opacity-70" />,
          dividerBefore: true
        }
      ]
    }),
    []
  );

  const columns = useMemo<ColumnDef<StocktakeSummary>[]>(
    () => [
      {
        id: "code",
        header: "Mã phiên",
        cell: ({ row }) => (
          <CopyableText
            variant="code-badge"
            size="sm"
            value={row.original.code}
            label="mã phiên kiểm kê"
          />
        )
      },
      {
        id: "status",
        header: "Trạng thái",
        cell: ({ row }) => {
          const badge = resolveStocktakeBadge(row.original.status);
          return <StatusBadge label={badge.label} tone={badge.tone} />;
        }
      },
      {
        id: "note",
        header: "Ghi chú",
        cell: ({ row }) =>
          row.original.note ? (
            <CopyableText
              variant="inline-hover"
              value={row.original.note}
              label="ghi chú kiểm kê"
              className="max-w-[260px]"
              textClassName="text-[13px] text-[var(--fg-2)]"
            />
          ) : (
            <span className="text-xs text-[var(--faint)]">Không có</span>
          )
      },
      {
        id: "createdAt",
        header: "Tạo lúc (VN)",
        cell: ({ row }) => (
          <span className="whitespace-nowrap text-[12.5px] tabular-nums text-[var(--fg-2)]">
            {formatVnDateTime(row.original.createdAt)}
          </span>
        )
      },
      {
        id: "submittedAt",
        header: "Gửi duyệt",
        cell: ({ row }) => (
          <span className="whitespace-nowrap text-[12.5px] tabular-nums text-[var(--muted)]">
            {formatVnDateTime(row.original.submittedAt)}
          </span>
        )
      },
      {
        id: "approvedAt",
        header: "Duyệt lúc",
        cell: ({ row }) => (
          <span className="whitespace-nowrap text-[12.5px] tabular-nums text-[var(--muted)]">
            {formatVnDateTime(row.original.approvedAt)}
          </span>
        )
      },
      {
        id: "actions",
        header: "Thao tác",
        meta: { align: "right" as const },
        cell: ({ row }) => (
          <Link
            href={`/inventory/stocktakes/${row.original.id}`}
            aria-label={`Mở phiên kiểm kê ${row.original.code}`}
            className={buttonClassName({ variant: "outline", size: "sm" })}
          >
            <span>Mở phiên</span>
            <ArrowRight size={13} aria-hidden="true" />
          </Link>
        )
      }
    ],
    []
  );

  const handleRefresh = useCallback(() => {
    void query.refetch();
    void queries.invalidateQueries({ queryKey: [...inventoryStocktakesKey, "summary"] });
  }, [query, queries]);

  return (
    <section className="space-y-4" aria-labelledby="stocktakes-list-heading">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div className="min-w-0">
          <h2
            id="stocktakes-list-heading"
            className="text-[18px] font-semibold leading-6 tracking-[-0.015em] text-[var(--fg)]"
          >
            Danh sách phiên kiểm kê
          </h2>
          <p className="mt-0.5 text-[13px] leading-5 text-[var(--muted)]">
            Đếm số lượng thực tế, gửi duyệt và áp chênh lệch vào tồn kho hiện tại.
          </p>
        </div>

        <Button variant="primary" size="md" onClick={handleOpenCreateModal}>
          <Plus size={15} aria-hidden="true" />
          <span>Tạo phiên kiểm kê</span>
        </Button>
      </div>

      <StocktakeSummaryBar
        activeStatus={status}
        onSelectStatus={handleStatusChange}
      />

      <DataTable<StocktakeSummary>
        caption="Danh sách phiên kiểm kê"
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
        itemUnitLabel="phiên kiểm kê"
        emptyMessage="Chưa có phiên kiểm kê nào phù hợp."
        toolbarFilters={
          <>
            <div className="w-full shrink-0 sm:w-[172px]">
              <Select
                size="sm"
                searchable={false}
                ariaLabel="Trạng thái kiểm kê"
                value={status}
                options={STOCKTAKE_STATUS_OPTIONS}
                onValueChange={handleStatusChange}
              />
            </div>
            {status && (
              <Button
                variant="ghost"
                size="sm"
                onClick={() => handleStatusChange("")}
              >
                Xóa lọc
              </Button>
            )}
          </>
        }
        renderMobileCard={(row, meta) => {
          const badge = resolveStocktakeBadge(row.status);
          return (
            <div className="space-y-2.5">
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0 flex-1 space-y-1">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <CopyableText
                      variant="code-badge"
                      size="xs"
                      value={row.code}
                      label="mã phiên kiểm kê"
                    />
                    <StatusBadge label={badge.label} tone={badge.tone} />
                  </div>
                  {row.note && (
                    <CopyableText
                      variant="inline-hover"
                      value={row.note}
                      label="ghi chú kiểm kê"
                      textClassName="text-[12.5px] text-[var(--fg-2)]"
                    />
                  )}
                </div>
                {meta.openContextMenu && (
                  <RowContextMenuButton
                    ariaLabel={`Tùy chọn sao chép cho phiên kiểm kê ${row.code}`}
                    onOpen={meta.openContextMenu}
                  />
                )}
              </div>

              <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[12px] tabular-nums text-[var(--muted)]">
                <span>Tạo: {formatVnDateTime(row.createdAt)}</span>
                {row.submittedAt && (
                  <span>Gửi duyệt: {formatVnDateTime(row.submittedAt)}</span>
                )}
                {row.approvedAt && (
                  <span>Duyệt: {formatVnDateTime(row.approvedAt)}</span>
                )}
              </div>

              <div className="pt-0.5">
                <Link
                  href={`/inventory/stocktakes/${row.id}`}
                  aria-label={`Mở phiên kiểm kê ${row.code}`}
                  className={buttonClassName({
                    variant: "outline",
                    size: "sm",
                    className: "w-full"
                  })}
                >
                  <span>Mở phiên</span>
                  <ArrowRight size={13} aria-hidden="true" />
                </Link>
              </div>
            </div>
          );
        }}
      />

      <Modal
        open={createOpen}
        onOpenChange={handleCreateModalChange}
        size="md"
        title="Tạo phiên kiểm kê mới"
        subtitle="Mở phiên đếm mới để ghi nhận số lượng thực tế tại kho."
        footer={
          <>
            <Button
              variant="outline"
              size="md"
              disabled={creating}
              onClick={() => handleCreateModalChange(false)}
            >
              Hủy
            </Button>
            <Button
              type="submit"
              form="create-stocktake-form"
              variant="primary"
              size="md"
              disabled={creating}
              aria-busy={creating || undefined}
            >
              {creating && (
                <Loader2 size={14} className="animate-spin" aria-hidden="true" />
              )}
              <span>{creating ? "Đang tạo…" : "Tạo phiên kiểm kê"}</span>
            </Button>
          </>
        }
      >
        <form
          id="create-stocktake-form"
          onSubmit={handleCreate}
          noValidate
          className="space-y-4"
        >
          <FormErrorBanner error={createError} />

          <FormField
            id="stocktake-note"
            label="Ghi chú phiên kiểm kê (tùy chọn)"
            hint="Ghi ngắn gọn khu vực kệ hoặc đợt kiểm kê để dễ đối chiếu."
            error={noteError || undefined}
          >
            <Input
              id="stocktake-note"
              type="text"
              maxLength={2000}
              value={note}
              disabled={creating}
              invalid={Boolean(noteError)}
              onChange={(event) => {
                setNote(event.target.value);
                if (noteError) setNoteError("");
              }}
              placeholder="Ví dụ: Kiểm kê cuối tuần khu kệ ấm tử sa…"
            />
          </FormField>
        </form>
      </Modal>
    </section>
  );
}
