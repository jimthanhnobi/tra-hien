"use client";

import { useCallback, useMemo, useState } from "react";
import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { ColumnDef, PaginationState } from "@tanstack/react-table";
import type { components } from "@teapremium/api-client";
import { CheckCircle2, Copy, Loader2, Star, XCircle } from "lucide-react";
import { useAdmin } from "../providers";
import {
  Badge,
  Button,
  CopyableText,
  DataTable,
  FormErrorBanner,
  FormField,
  Modal,
  REVIEW_STATUS_BADGE,
  RowContextMenuButton,
  Select,
  StatusBadge,
  Textarea,
  paginationParams,
  useToast,
  type RowContextMenuItem,
  type SelectOption
} from "../ui/index";
import { formatDateTime, required } from "./content-utils";
import { keepListWarm } from "../../lib/query-cache";

type ReviewItem = components["schemas"]["AdminProductReviewItem"];

const REVIEW_FILTER_OPTIONS: readonly SelectOption[] = [
  { value: "pending", label: "Chờ duyệt" },
  { value: "approved", label: "Đã duyệt" },
  { value: "rejected", label: "Từ chối" },
  { value: "", label: "Tất cả trạng thái" }
];

function isSafeImageUrl(url?: string | null): url is string {
  return Boolean(
    url && !url.includes("\\") && (/^https:\/\//i.test(url) || /^\/(?!\/)/.test(url))
  );
}

function resolveReviewBadge(status: string) {
  return REVIEW_STATUS_BADGE[status] ?? { label: status, tone: "neu" as const };
}

export function ReviewsPanel() {
  const { api } = useAdmin();
  const cache = useQueryClient();
  const toast = useToast();
  const [statusFilter, setStatusFilter] = useState<string>("pending");
  const [pagination, setPagination] = useState<PaginationState>({
    pageIndex: 0,
    pageSize: 20
  });
  const [rejectingItem, setRejectingItem] = useState<ReviewItem | null>(null);
  const [rejectReason, setRejectReason] = useState<string>("");

  const query = useQuery({
    queryKey: ["content", "reviews", statusFilter, pagination],
    ...keepListWarm,
    staleTime: 15_000,
    refetchOnWindowFocus: false,
    placeholderData: keepPreviousData,
    queryFn: async ({ signal }) =>
      required(
        (
          await api.client.GET("/api/v1/admin/reviews", {
            params: {
              query: {
                status: statusFilter || undefined,
                ...paginationParams(pagination)
              }
            },
            signal
          })
        ).data
      )
  });

  const refresh = useCallback(
    () => cache.invalidateQueries({ queryKey: ["content", "reviews"] }),
    [cache]
  );

  const approve = useMutation({
    mutationFn: async (reviewId: string) =>
      required(
        (
          await api.client.POST("/api/v1/admin/reviews/{id}/approve", {
            params: { path: { id: reviewId } }
          })
        ).data
      ),
    onSuccess: async () => {
      toast.success("Đã duyệt đánh giá và gửi yêu cầu làm mới trang sản phẩm.");
      setRejectingItem(null);
      await refresh();
    }
  });

  const reject = useMutation({
    mutationFn: async ({ reviewId, reason }: { reviewId: string; reason: string }) =>
      required(
        (
          await api.client.POST("/api/v1/admin/reviews/{id}/reject", {
            params: { path: { id: reviewId } },
            body: { reason }
          })
        ).data
      ),
    onSuccess: async () => {
      toast.success("Đã từ chối đánh giá.");
      setRejectingItem(null);
      setRejectReason("");
      await refresh();
    }
  });

  const busy = approve.isPending || reject.isPending;

  const openRejectModal = useCallback(
    (item: ReviewItem) => {
      reject.reset();
      setRejectingItem(item);
      setRejectReason("");
    },
    [reject]
  );

  const columns = useMemo<ColumnDef<ReviewItem>[]>(
    () => [
      {
        accessorKey: "productName",
        header: "Sản phẩm & Đơn",
        cell: ({ row }) => {
          const item = row.original;
          return (
            <div className="min-w-[180px] max-w-[260px] space-y-1">
              <CopyableText
                value={item.productName}
                label="tên sản phẩm"
                variant="inline-hover"
                textClassName="font-medium text-[var(--fg)]"
              />
              <div className="flex flex-wrap items-center gap-1.5">
                <CopyableText
                  value={item.orderCode}
                  label="mã đơn hàng"
                  variant="code-badge"
                  size="xs"
                />
                <span className="truncate text-xs text-[var(--muted)]">{item.displayName}</span>
              </div>
            </div>
          );
        }
      },
      {
        accessorKey: "rating",
        header: "Đánh giá",
        meta: { align: "center" as const },
        cell: ({ row }) => (
          <Badge tone="tea" className="tabular-nums">
            <Star size={11} aria-hidden="true" className="fill-current" />
            <span>{row.original.rating}/5</span>
          </Badge>
        )
      },
      {
        accessorKey: "content",
        header: "Nội dung & Ảnh",
        cell: ({ row }) => {
          const item = row.original;
          const createdText = formatDateTime(item.createdAt);
          return (
            <div className="min-w-[220px] max-w-[420px] space-y-1.5">
              <p className="break-words text-[13px] leading-snug text-[var(--fg)]">
                {item.content}
              </p>
              {item.rejectReason && (
                <p className="break-words text-xs text-[var(--bad-fg)]">
                  Lý do từ chối: {item.rejectReason}
                </p>
              )}
              {item.media.length > 0 && (
                <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                  {item.media.map((photo) =>
                    isSafeImageUrl(photo.url) ? (
                      <a
                        key={photo.assetId}
                        href={photo.url}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="block h-11 w-11 shrink-0 overflow-hidden rounded-[var(--radius-sm)] border border-[var(--border)] bg-[var(--canvas)] transition-opacity hover:opacity-85"
                      >
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        <img
                          src={photo.url}
                          alt={photo.alt || item.productName}
                          width={44}
                          height={44}
                          style={{ width: 44, height: 44 }}
                          referrerPolicy="no-referrer"
                          className="h-full w-full aspect-square object-cover"
                        />
                      </a>
                    ) : null
                  )}
                </div>
              )}
              {createdText && (
                <p className="text-[11px] text-[var(--faint)] tabular-nums">{createdText}</p>
              )}
            </div>
          );
        }
      },
      {
        accessorKey: "status",
        header: "Trạng thái",
        cell: ({ row }) => {
          const meta = resolveReviewBadge(row.original.status);
          return <StatusBadge label={meta.label} tone={meta.tone} />;
        }
      },
      {
        id: "actions",
        header: "Thao tác",
        meta: { align: "right" as const },
        cell: ({ row }) => {
          const item = row.original;
          return (
            <div className="inline-flex flex-wrap items-center justify-end gap-1.5">
              {item.status !== "approved" && (
                <Button
                  variant="primary"
                  size="sm"
                  disabled={busy}
                  onClick={() => approve.mutate(item.id)}
                >
                  <CheckCircle2 size={13} aria-hidden="true" />
                  <span>Duyệt hiển thị</span>
                </Button>
              )}
              {item.status !== "rejected" && (
                <Button
                  variant="outline"
                  size="sm"
                  disabled={busy}
                  onClick={() => openRejectModal(item)}
                >
                  <XCircle size={13} aria-hidden="true" />
                  <span>Từ chối</span>
                </Button>
              )}
            </div>
          );
        }
      }
    ],
    [approve, busy, openRejectModal]
  );

  const getRowContextMenu = useCallback(
    (item: ReviewItem): { title: string; items: RowContextMenuItem[] } => {
      const items: RowContextMenuItem[] = [
        {
          id: "copy-product",
          label: "Sao chép tên sản phẩm",
          copyValue: item.productName,
          copyLabel: "tên sản phẩm",
          icon: <Copy size={14} />
        },
        {
          id: "copy-order",
          label: "Sao chép mã đơn hàng",
          hint: item.orderCode,
          copyValue: item.orderCode,
          copyLabel: "mã đơn hàng",
          icon: <Copy size={14} />
        },
        {
          id: "copy-content",
          label: "Sao chép nội dung đánh giá",
          copyValue: item.content,
          copyLabel: "nội dung đánh giá",
          icon: <Copy size={14} />
        }
      ];

      if (item.status !== "approved") {
        items.push({
          id: "approve-review",
          label: "Duyệt hiển thị",
          icon: <CheckCircle2 size={14} />,
          dividerBefore: true,
          disabled: busy,
          onSelect: () => approve.mutate(item.id)
        });
      }

      if (item.status !== "rejected") {
        items.push({
          id: "reject-review",
          label: "Từ chối đánh giá",
          icon: <XCircle size={14} />,
          tone: "danger",
          dividerBefore: item.status === "approved",
          disabled: busy,
          onSelect: () => openRejectModal(item)
        });
      }

      return { title: `${item.productName} · ${item.orderCode}`, items };
    },
    [approve, busy, openRejectModal]
  );

  return (
    <section aria-label="Đánh giá sản phẩm" className="min-w-0 space-y-4">
      {approve.isError && <FormErrorBanner error={approve.error} />}
      {reject.isError && !rejectingItem && <FormErrorBanner error={reject.error} />}

      <DataTable<ReviewItem>
        caption="Danh sách đánh giá sản phẩm"
        data={query.data?.items ?? []}
        columns={columns}
        totalItems={Number(query.data?.totalItems ?? 0)}
        pagination={pagination}
        onPaginationChange={setPagination}
        loading={query.isPending && !query.data}
        fetching={query.isFetching && Boolean(query.data)}
        error={query.error}
        onRetry={() => {
          void query.refetch();
        }}
        onRefresh={() => {
          void query.refetch();
        }}
        getRowId={(row) => row.id}
        getRowContextMenu={getRowContextMenu}
        itemUnitLabel="đánh giá"
        emptyMessage="Không có đánh giá nào trong bộ lọc hiện tại."
        toolbarFilters={
          <div className="w-48 max-w-full">
            <Select
              size="sm"
              searchable={false}
              ariaLabel="Lọc trạng thái đánh giá"
              value={statusFilter}
              options={REVIEW_FILTER_OPTIONS}
              onValueChange={(next) => {
                setStatusFilter(next);
                setPagination((prev) => ({ ...prev, pageIndex: 0 }));
              }}
            />
          </div>
        }
        renderMobileCard={(item, meta) => {
          const statusMeta = resolveReviewBadge(item.status);
          return (
            <div className="min-w-0 space-y-2.5">
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0 flex-1 space-y-1">
                  <CopyableText
                    value={item.productName}
                    label="tên sản phẩm"
                    variant="inline-hover"
                    textClassName="text-[13.5px] font-semibold text-[var(--fg)]"
                  />
                  <div className="flex flex-wrap items-center gap-1.5">
                    <CopyableText
                      value={item.orderCode}
                      label="mã đơn hàng"
                      variant="code-badge"
                      size="xs"
                    />
                    <Badge tone="tea" className="tabular-nums">
                      <Star size={11} aria-hidden="true" className="fill-current" />
                      <span>{item.rating}/5</span>
                    </Badge>
                    <StatusBadge label={statusMeta.label} tone={statusMeta.tone} />
                  </div>
                </div>
                {meta.openContextMenu && (
                  <RowContextMenuButton
                    ariaLabel={`Tùy chọn cho đánh giá của ${item.displayName}`}
                    onOpen={meta.openContextMenu}
                  />
                )}
              </div>

              <p className="text-xs text-[var(--muted)]">Khách hàng: {item.displayName}</p>
              <p className="break-words text-[13px] leading-snug text-[var(--fg)]">
                {item.content}
              </p>

              {item.rejectReason && (
                <p className="break-words text-xs text-[var(--bad-fg)]">
                  Lý do từ chối: {item.rejectReason}
                </p>
              )}

              {item.media.length > 0 && (
                <div className="flex flex-wrap items-center gap-1.5">
                  {item.media.map((photo) =>
                    isSafeImageUrl(photo.url) ? (
                      <a
                        key={photo.assetId}
                        href={photo.url}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="block h-12 w-12 shrink-0 overflow-hidden rounded-[var(--radius-sm)] border border-[var(--border)] bg-[var(--canvas)]"
                      >
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        <img
                          src={photo.url}
                          alt={photo.alt || item.productName}
                          width={48}
                          height={48}
                          style={{ width: 48, height: 48 }}
                          referrerPolicy="no-referrer"
                          className="h-full w-full aspect-square object-cover"
                        />
                      </a>
                    ) : null
                  )}
                </div>
              )}

              <div className="flex flex-wrap items-center gap-2 pt-0.5">
                {item.status !== "approved" && (
                  <Button
                    variant="primary"
                    size="sm"
                    disabled={busy}
                    onClick={() => approve.mutate(item.id)}
                  >
                    <CheckCircle2 size={13} aria-hidden="true" />
                    <span>Duyệt hiển thị</span>
                  </Button>
                )}
                {item.status !== "rejected" && (
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={busy}
                    onClick={() => openRejectModal(item)}
                  >
                    <XCircle size={13} aria-hidden="true" />
                    <span>Từ chối</span>
                  </Button>
                )}
              </div>
            </div>
          );
        }}
      />

      <Modal
        open={Boolean(rejectingItem)}
        onOpenChange={(open) => {
          if (!open && !reject.isPending) {
            setRejectingItem(null);
            setRejectReason("");
            reject.reset();
          }
        }}
        size="md"
        title="Từ chối đánh giá sản phẩm"
        subtitle={
          rejectingItem
            ? `${rejectingItem.productName} · Đơn ${rejectingItem.orderCode} (${rejectingItem.displayName})`
            : undefined
        }
        footer={
          <>
            <Button
              variant="outline"
              size="md"
              disabled={reject.isPending}
              onClick={() => {
                setRejectingItem(null);
                setRejectReason("");
                reject.reset();
              }}
            >
              Hủy
            </Button>
            <Button
              type="submit"
              form="review-reject-form"
              variant="danger"
              size="md"
              disabled={reject.isPending || rejectReason.trim().length < 3}
            >
              {reject.isPending && (
                <Loader2 size={14} aria-hidden="true" className="animate-spin" />
              )}
              <span>Xác nhận từ chối</span>
            </Button>
          </>
        }
      >
        <form
          id="review-reject-form"
          className="space-y-4"
          onSubmit={(event) => {
            event.preventDefault();
            const trimmed = rejectReason.trim();
            if (!rejectingItem || trimmed.length < 3) return;
            reject.mutate({ reviewId: rejectingItem.id, reason: trimmed });
          }}
        >
          {reject.isError && <FormErrorBanner error={reject.error} />}

          <FormField
            id="review-reject-reason"
            label="Lý do từ chối (tối thiểu 3 ký tự)"
            required
            hint="Ghi rõ lý do để nội bộ kiểm tra và đối chiếu khi cần."
          >
            <Textarea
              id="review-reject-reason"
              value={rejectReason}
              minLength={3}
              maxLength={500}
              required
              disabled={reject.isPending}
              onChange={(event) => setRejectReason(event.target.value)}
              placeholder="Ví dụ: Spam hoặc chứa số điện thoại cá nhân"
            />
          </FormField>
        </form>
      </Modal>
    </section>
  );
}
