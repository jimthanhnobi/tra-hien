"use client";

import { useMemo, useState } from "react";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import type { ColumnDef, PaginationState } from "@tanstack/react-table";
import { RotateCcw } from "lucide-react";
import { ApiError } from "../../lib/api";
import { formatVnDateTime } from "../../lib/inventory-forms";
import {
  channelLabels,
  deliveryErrorLabel,
  messageTypeLabel,
  SystemApi,
  systemOutboxKey,
  templateLabel,
  type OutboxMessage,
  type OutboxStatus
} from "../../lib/system-api";
import { useAdmin } from "../providers";
import { StatusPage } from "../shell/status-page";
import { useWorkspaceAuth } from "../shell/workspace-auth";
import {
  Button,
  DataTable,
  FormErrorBanner,
  paginationParams,
  RowContextMenuButton,
  Select,
  StatusBadge,
  type RowContextMenuItem
} from "../ui/index";
import { useResend, type ResendTarget } from "./use-resend";

const STATUS_OPTIONS = [
  { value: "dead", label: "Đã dừng vì lỗi" },
  { value: "pending", label: "Đang chờ xử lý" }
];

export function OutboxScreen() {
  const { user } = useWorkspaceAuth();
  // Checked before any query, so nobody else causes a request.
  if (!user.roles.includes("owner")) return <StatusPage status={403} embedded />;
  return <Outbox />;
}

const describe = (row: OutboxMessage) =>
  row.notification
    ? `${templateLabel(row.notification.template)} (${channelLabels[row.notification.channel] ?? row.notification.channel})`
    : messageTypeLabel(row.type);

const resendTarget = (row: OutboxMessage): ResendTarget | null =>
  row.status === "dead"
    ? { messageId: row.id, label: describe(row), isNotification: Boolean(row.notification), error: row.lastError ?? null }
    : null;

function Outbox() {
  const { api: admin } = useAdmin();
  const api = useMemo(() => new SystemApi(admin), [admin]);
  const [status, setStatus] = useState<OutboxStatus>("dead");
  const [pagination, setPagination] = useState<PaginationState>({ pageIndex: 0, pageSize: 20 });
  const { ask, dialog, busy } = useResend(api);
  const query = useQuery({
    queryKey: [...systemOutboxKey, status, pagination],
    queryFn: ({ signal }) => api.outbox({ status, ...paginationParams(pagination) }, signal),
    placeholderData: keepPreviousData
  });
  if (query.error instanceof ApiError && query.error.status === 403) return <StatusPage status={403} embedded />;

  const columns: ColumnDef<OutboxMessage>[] = [
    {
      id: "occurredAt",
      header: "Lúc tạo",
      cell: ({ row }) => <span className="whitespace-nowrap tabular-nums">{formatVnDateTime(row.original.occurredAt)}</span>
    },
    { id: "type", header: "Việc", cell: ({ row }) => <span className="font-medium">{describe(row.original)}</span> },
    {
      id: "attempts",
      header: "Số lần thử",
      meta: { align: "right" },
      cell: ({ row }) => <span className="tabular-nums">{Number(row.original.attempts)}</span>
    },
    { id: "state", header: "Trạng thái", cell: ({ row }) => <State row={row.original} /> },
    { id: "actions", header: "Thao tác", cell: ({ row }) => <Retry row={row.original} busy={busy} onRetry={ask} /> }
  ];

  const menu = (row: OutboxMessage): { title: string; items: RowContextMenuItem[] } => {
    const target = resendTarget(row);
    return {
      title: describe(row),
      items: [
        { id: "copy-id", label: "Sao chép mã việc", copyValue: row.id, copyLabel: "mã việc" },
        ...(target
          ? [{
              id: "retry",
              label: target.isNotification ? "Gửi lại" : "Chạy lại",
              icon: <RotateCcw size={14} aria-hidden="true" />,
              dividerBefore: true,
              disabled: busy,
              onSelect: () => ask(target)
            }]
          : [])
      ]
    };
  };

  return (
    <section className="min-w-0 space-y-4" aria-label="Việc bị lỗi">
      {query.isError && query.data && (
        <FormErrorBanner error={query.error} onReload={() => void query.refetch()} reloadLabel="Tải lại" />
      )}
      <DataTable<OutboxMessage>
        caption="Danh sách việc hệ thống chưa làm xong"
        data={query.data?.items ?? []}
        columns={columns}
        totalItems={Number(query.data?.totalItems ?? 0)}
        pagination={pagination}
        onPaginationChange={setPagination}
        loading={query.isPending}
        fetching={query.isFetching && !query.isPending}
        error={query.error}
        onRetry={() => void query.refetch()}
        onRefresh={() => void query.refetch()}
        getRowId={row => row.id}
        showRowNumbers
        itemUnitLabel="việc"
        emptyMessage={status === "dead" ? "Không có việc nào bị lỗi." : "Không có việc nào đang chờ."}
        toolbarFilters={
          <div className="w-full sm:w-48">
            <Select
              size="sm"
              ariaLabel="Lọc theo tình trạng xử lý"
              value={status}
              options={STATUS_OPTIONS}
              onValueChange={next => {
                setStatus(next as OutboxStatus);
                setPagination(current => ({ ...current, pageIndex: 0 }));
              }}
            />
          </div>
        }
        getRowContextMenu={menu}
        renderMobileCard={(row, meta) => (
          <div className="min-w-0 space-y-2">
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0">
                <p className="text-[14px] font-semibold text-[var(--fg)]">{describe(row)}</p>
                <p className="text-xs tabular-nums text-[var(--muted)]">
                  {formatVnDateTime(row.occurredAt)} · thử {Number(row.attempts)} lần
                </p>
              </div>
              {meta.openContextMenu && (
                <RowContextMenuButton ariaLabel={`Tùy chọn cho ${describe(row)}`} onOpen={meta.openContextMenu} />
              )}
            </div>
            <State row={row} />
            <Retry row={row} busy={busy} onRetry={ask} />
          </div>
        )}
      />
      {dialog}
    </section>
  );
}

function State({ row }: { row: OutboxMessage }) {
  const error = deliveryErrorLabel(row.lastError);
  return (
    <div className="max-w-[320px] space-y-1">
      {row.status === "dead" ? <StatusBadge label="Đã dừng vì lỗi" tone="bad" /> : <StatusBadge label="Đang chờ xử lý" tone="warn" />}
      {error && <p className="text-xs leading-snug text-[var(--muted)]">{error}</p>}
      {row.status === "pending" && Number(row.attempts) > 0 && (
        <p className="text-[11.5px] tabular-nums text-[var(--muted)]">Thử lại lúc {formatVnDateTime(row.availableAt)}</p>
      )}
    </div>
  );
}

function Retry({ row, busy, onRetry }: { row: OutboxMessage; busy: boolean; onRetry: (target: ResendTarget) => void }) {
  const target = resendTarget(row);
  if (!target) return null;
  const action = target.isNotification ? "Gửi lại" : "Chạy lại";
  return (
    <Button variant="primary" size="sm" disabled={busy} onClick={() => onRetry(target)} aria-label={`${action}: ${target.label}`}>
      <RotateCcw size={14} aria-hidden="true" />
      <span>{action}</span>
    </Button>
  );
}
