"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import type { ColumnDef, PaginationState } from "@tanstack/react-table";
import { ExternalLink, RotateCcw } from "lucide-react";
import { ApiError } from "../../lib/api";
import { formatVnDateTime } from "../../lib/inventory-forms";
import {
  channelLabels,
  deliveryErrorLabel,
  notificationOrderHref,
  SystemApi,
  systemNotificationsKey,
  templateLabel,
  type NotificationChannel,
  type NotificationStatus,
  type SystemNotification
} from "../../lib/system-api";
import { useAdmin } from "../providers";
import { StatusPage } from "../shell/status-page";
import { useWorkspaceAuth } from "../shell/workspace-auth";
import {
  Badge,
  Button,
  buttonClassName,
  DataTable,
  FormErrorBanner,
  paginationParams,
  RowContextMenuButton,
  Select,
  StatusBadge,
  type RowContextMenuItem,
  type StatusMeta
} from "../ui/index";
import { useResend, type ResendTarget } from "./use-resend";

const STATUS: Readonly<Record<string, StatusMeta>> = {
  queued: { label: "Đang chờ gửi", tone: "warn" },
  sent: { label: "Đã gửi", tone: "ok" },
  failed: { label: "Gửi lỗi", tone: "bad" }
};
const STATUS_OPTIONS = [
  { value: "", label: "Mọi trạng thái" },
  { value: "failed", label: "Gửi lỗi" },
  { value: "queued", label: "Đang chờ gửi" },
  { value: "sent", label: "Đã gửi" }
];
const CHANNEL_OPTIONS = [
  { value: "", label: "Email và Telegram" },
  { value: "email", label: "Chỉ email" },
  { value: "telegram", label: "Chỉ Telegram" }
];

export function NotificationLogScreen() {
  const { user } = useWorkspaceAuth();
  // Checked before any query, so nobody else causes a request.
  if (!user.roles.includes("owner")) return <StatusPage status={403} embedded />;
  return <NotificationLog />;
}

const resendTarget = (row: SystemNotification): ResendTarget | null =>
  row.outboxStatus === "dead" && row.outboxMessageId
    ? {
        messageId: row.outboxMessageId,
        label: templateLabel(row.notification.template),
        isNotification: true,
        error: row.error ?? null
      }
    : null;

function NotificationLog() {
  const { api: admin } = useAdmin();
  const api = useMemo(() => new SystemApi(admin), [admin]);
  const [channel, setChannel] = useState("");
  const [status, setStatus] = useState("");
  const [pagination, setPagination] = useState<PaginationState>({ pageIndex: 0, pageSize: 20 });
  const { ask, dialog, busy } = useResend(api);

  const filters = {
    ...(channel ? { channel: channel as NotificationChannel } : {}),
    ...(status ? { status: status as NotificationStatus } : {})
  };
  const query = useQuery({
    queryKey: [...systemNotificationsKey, filters, pagination],
    queryFn: ({ signal }) => api.notifications({ ...filters, ...paginationParams(pagination) }, signal),
    placeholderData: keepPreviousData
  });
  if (query.error instanceof ApiError && query.error.status === 403) return <StatusPage status={403} embedded />;

  const choose = (change: () => void) => {
    change();
    setPagination(current => ({ ...current, pageIndex: 0 }));
  };

  const columns: ColumnDef<SystemNotification>[] = [
    {
      id: "createdAt",
      header: "Lúc tạo",
      cell: ({ row }) => <span className="whitespace-nowrap tabular-nums">{formatVnDateTime(row.original.createdAt)}</span>
    },
    {
      id: "template",
      header: "Thông báo",
      cell: ({ row }) => <span className="font-medium">{templateLabel(row.original.notification.template)}</span>
    },
    {
      id: "channel",
      header: "Kênh",
      cell: ({ row }) => (
        <Badge tone="neu">{channelLabels[row.original.notification.channel] ?? row.original.notification.channel}</Badge>
      )
    },
    { id: "status", header: "Trạng thái", cell: ({ row }) => <DeliveryState row={row.original} /> },
    {
      id: "actions",
      header: "Thao tác",
      cell: ({ row }) => <Actions row={row.original} busy={busy} onResend={ask} />
    }
  ];

  const menu = (row: SystemNotification): { title: string; items: RowContextMenuItem[] } => {
    const target = resendTarget(row);
    const order = notificationOrderHref(row.notification);
    return {
      title: templateLabel(row.notification.template),
      items: [
        ...(order ? [{ id: "order", label: "Xem đơn hàng", href: order, icon: <ExternalLink size={14} aria-hidden="true" /> }] : []),
        { id: "copy-id", label: "Sao chép mã thông báo", copyValue: row.id, copyLabel: "mã thông báo" },
        ...(target
          ? [{
              id: "resend",
              label: "Gửi lại",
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
    <section className="min-w-0 space-y-4" aria-label="Thông báo đã gửi">
      {query.isError && query.data && (
        <FormErrorBanner error={query.error} onReload={() => void query.refetch()} reloadLabel="Tải lại" />
      )}
      <DataTable<SystemNotification>
        caption="Danh sách email và tin Telegram đã gửi hoặc gửi lỗi"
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
        itemUnitLabel="thông báo"
        emptyMessage={channel || status ? "Không có thông báo nào khớp bộ lọc." : "Chưa có thông báo nào được gửi."}
        toolbarFilters={
          <>
            <div className="w-full sm:w-44">
              <Select
                size="sm"
                ariaLabel="Lọc theo trạng thái gửi"
                value={status}
                options={STATUS_OPTIONS}
                onValueChange={next => choose(() => setStatus(next))}
              />
            </div>
            <div className="w-full sm:w-48">
              <Select
                size="sm"
                ariaLabel="Lọc theo kênh gửi"
                value={channel}
                options={CHANNEL_OPTIONS}
                onValueChange={next => choose(() => setChannel(next))}
              />
            </div>
          </>
        }
        getRowContextMenu={menu}
        renderMobileCard={(row, meta) => (
          <div className="min-w-0 space-y-2">
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0">
                <p className="text-[14px] font-semibold text-[var(--fg)]">{templateLabel(row.notification.template)}</p>
                <p className="text-xs tabular-nums text-[var(--muted)]">
                  {channelLabels[row.notification.channel] ?? row.notification.channel} · {formatVnDateTime(row.createdAt)}
                </p>
              </div>
              {meta.openContextMenu && (
                <RowContextMenuButton
                  ariaLabel={`Tùy chọn cho ${templateLabel(row.notification.template)}`}
                  onOpen={meta.openContextMenu}
                />
              )}
            </div>
            <DeliveryState row={row} />
            <Actions row={row} busy={busy} onResend={ask} />
          </div>
        )}
      />
      {dialog}
    </section>
  );
}

function DeliveryState({ row }: { row: SystemNotification }) {
  // Queued again after a failure: the last error is history, not the current state.
  const waiting = row.status === "failed" && row.outboxStatus === "pending";
  const meta = waiting ? { label: "Đang chờ gửi lại", tone: "warn" as const } : STATUS[row.status] ?? { label: row.status, tone: "neu" as const };
  const error = row.status === "sent" ? null : deliveryErrorLabel(row.error);
  return (
    <div className="max-w-[300px] space-y-1">
      <StatusBadge label={meta.label} tone={meta.tone} />
      {row.sentAt && <p className="text-[11.5px] tabular-nums text-[var(--muted)]">{formatVnDateTime(row.sentAt)}</p>}
      {error && <p className="text-xs leading-snug text-[var(--muted)]">{error}</p>}
    </div>
  );
}

function Actions({ row, busy, onResend }: { row: SystemNotification; busy: boolean; onResend: (target: ResendTarget) => void }) {
  const target = resendTarget(row);
  const order = notificationOrderHref(row.notification);
  if (!target && !order) return null;
  const label = templateLabel(row.notification.template);
  return (
    <div className="flex flex-wrap items-center gap-1.5">
      {order && (
        <Link href={order} className={buttonClassName({ variant: "outline", size: "sm" })} aria-label={`Xem đơn hàng của thông báo ${label}`}>
          Xem đơn
        </Link>
      )}
      {target && (
        <Button variant="primary" size="sm" disabled={busy} onClick={() => onResend(target)} aria-label={`Gửi lại: ${label}`}>
          <RotateCcw size={14} aria-hidden="true" />
          <span>Gửi lại</span>
        </Button>
      )}
    </div>
  );
}
