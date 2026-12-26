"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import type { ColumnDef, PaginationState } from "@tanstack/react-table";
import { ExternalLink, Filter, X } from "lucide-react";
import { ApiError } from "../../lib/api";
import {
  AuditApi,
  auditActionLabel,
  auditActorLabel,
  auditEntityHref,
  auditEntityLabel,
  auditEntityLabels,
  auditKey,
  auditQuery,
  auditValue,
  NO_AUDIT_FILTERS,
  ORDER_ENTITY,
  type AuditEntry,
  type AuditFilters
} from "../../lib/audit-api";
import { formatVnDateTime } from "../../lib/inventory-forms";
import { useAdmin } from "../providers";
import { StatusPage } from "../shell/status-page";
import { useWorkspaceAuth } from "../shell/workspace-auth";
import {
  Badge,
  Button,
  CopyableText,
  DataTable,
  DatePicker,
  FormErrorBanner,
  RowContextMenuButton,
  Select,
  type RowContextMenuItem
} from "../ui/index";

// The history of an order is read on the order page, so orders are not offered as a filter here.
const ENTITY_OPTIONS = [
  { value: "", label: "Mọi loại dữ liệu" },
  ...Object.entries(auditEntityLabels)
    .filter(([value]) => value !== ORDER_ENTITY)
    .map(([value, label]) => ({ value, label }))
];
const SHOWN_CHANGES = 4;

export function AuditLogScreen() {
  const { user } = useWorkspaceAuth();
  // Checked before any query, so nobody else causes a request.
  if (!user.permissions.includes("audit.read")) return <StatusPage status={403} embedded />;
  return <AuditLog />;
}

function AuditLog() {
  const { api: admin } = useAdmin();
  const api = useMemo(() => new AuditApi(admin), [admin]);
  const [filters, setFilters] = useState<AuditFilters>(NO_AUDIT_FILTERS);
  // What the actor and record filters stand for, taken from the row they were chosen on.
  const [actorName, setActorName] = useState("");
  const [pagination, setPagination] = useState<PaginationState>({ pageIndex: 0, pageSize: 20 });

  const query = useQuery({
    queryKey: [...auditKey, filters, pagination],
    queryFn: ({ signal }) => api.list(auditQuery(filters, pagination.pageIndex + 1, pagination.pageSize), signal),
    placeholderData: keepPreviousData
  });
  if (query.error instanceof ApiError && query.error.status === 403) return <StatusPage status={403} embedded />;

  const filter = (change: Partial<AuditFilters>) => {
    setFilters(current => ({ ...current, ...change }));
    setPagination(current => ({ ...current, pageIndex: 0 }));
  };
  const filtered = Object.values(filters).some(Boolean);

  const columns: ColumnDef<AuditEntry>[] = [
    {
      id: "occurredAt",
      header: "Lúc",
      cell: ({ row }) => <span className="whitespace-nowrap tabular-nums">{formatVnDateTime(row.original.occurredAt)}</span>
    },
    { id: "actor", header: "Ai làm", cell: ({ row }) => <span className="font-medium">{auditActorLabel(row.original)}</span> },
    { id: "action", header: "Việc", cell: ({ row }) => <Badge tone="neu">{auditActionLabel(row.original.action)}</Badge> },
    { id: "entity", header: "Trên dữ liệu", cell: ({ row }) => <Entity entry={row.original} /> },
    { id: "changes", header: "Thay đổi", cell: ({ row }) => <Changes entry={row.original} /> }
  ];

  const menu = (entry: AuditEntry): { title: string; items: RowContextMenuItem[] } => {
    const href = auditEntityHref(entry);
    const items: RowContextMenuItem[] = [];
    if (href) items.push({ id: "open", label: "Mở dữ liệu này", href, icon: <ExternalLink size={14} aria-hidden="true" /> });
    if (entry.actorType === "staff" && entry.actorId) {
      const actorId = entry.actorId;
      items.push({
        id: "filter-actor",
        label: "Chỉ xem người này",
        icon: <Filter size={14} aria-hidden="true" />,
        onSelect: () => {
          setActorName(auditActorLabel(entry));
          filter({ actorId });
        }
      });
    }
    if (entry.entityId && entry.entityType !== ORDER_ENTITY) {
      const entityId = entry.entityId;
      items.push({
        id: "filter-entity",
        label: "Chỉ xem dữ liệu này",
        icon: <Filter size={14} aria-hidden="true" />,
        onSelect: () => filter({ entityType: entry.entityType, entityId })
      });
    }
    const key = entry.entityId ?? entry.entityKey;
    if (key) items.push({ id: "copy-key", label: "Sao chép mã dữ liệu", copyValue: key, copyLabel: "mã dữ liệu", dividerBefore: items.length > 0 });
    return { title: `${auditActionLabel(entry.action)} · ${auditEntityLabel(entry.entityType)}`, items };
  };

  return (
    <section className="min-w-0 space-y-4" aria-label="Nhật ký thao tác">
      {(filters.actorId || filters.entityId) && (
        <div className="flex flex-wrap items-center gap-2" role="group" aria-label="Bộ lọc theo dòng đang bật">
          {filters.actorId && (
            <Button variant="outline" size="sm" onClick={() => filter({ actorId: "" })} aria-label={`Bỏ lọc người làm: ${actorName}`}>
              <span>Người làm: {actorName}</span>
              <X size={13} aria-hidden="true" />
            </Button>
          )}
          {filters.entityId && (
            <Button
              variant="outline"
              size="sm"
              onClick={() => filter({ entityId: "" })}
              aria-label={`Bỏ lọc một dữ liệu: ${auditEntityLabel(filters.entityType)}`}
            >
              <span>Một dữ liệu: {auditEntityLabel(filters.entityType)}</span>
              <X size={13} aria-hidden="true" />
            </Button>
          )}
        </div>
      )}
      {query.isError && query.data && (
        <FormErrorBanner error={query.error} onReload={() => void query.refetch()} reloadLabel="Tải lại" />
      )}
      <DataTable<AuditEntry>
        caption="Nhật ký thao tác, mới nhất trước"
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
        itemUnitLabel="thao tác"
        emptyMessage={filtered ? "Không có thao tác nào khớp bộ lọc." : "Chưa có thao tác nào được ghi."}
        toolbarFilters={
          <>
            <div className="w-full sm:w-52">
              <Select
                size="sm"
                ariaLabel="Lọc theo loại dữ liệu"
                value={filters.entityType}
                options={ENTITY_OPTIONS}
                onValueChange={entityType => filter({ entityType, entityId: "" })}
              />
            </div>
            <div className="w-full sm:w-[165px]">
              <DatePicker
                size="sm"
                ariaLabel="Từ ngày"
                placeholder="Từ ngày"
                value={filters.from}
                max={filters.to || undefined}
                clearable
                onValueChange={from => filter({ from })}
              />
            </div>
            <div className="w-full sm:w-[165px]">
              <DatePicker
                size="sm"
                ariaLabel="Đến hết ngày"
                placeholder="Đến hết ngày"
                value={filters.to}
                min={filters.from || undefined}
                clearable
                onValueChange={to => filter({ to })}
              />
            </div>
          </>
        }
        getRowContextMenu={menu}
        renderMobileCard={(entry, meta) => (
          <div className="min-w-0 space-y-2">
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0">
                <p className="text-[14px] font-semibold text-[var(--fg)]">{auditActorLabel(entry)}</p>
                <p className="text-xs tabular-nums text-[var(--muted)]">{formatVnDateTime(entry.occurredAt)}</p>
              </div>
              {meta.openContextMenu && (
                <RowContextMenuButton
                  ariaLabel={`Tùy chọn cho thao tác của ${auditActorLabel(entry)}`}
                  onOpen={meta.openContextMenu}
                />
              )}
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <Badge tone="neu">{auditActionLabel(entry.action)}</Badge>
              <Entity entry={entry} />
            </div>
            <Changes entry={entry} />
          </div>
        )}
      />
    </section>
  );
}

function Entity({ entry }: { entry: AuditEntry }) {
  const href = auditEntityHref(entry);
  const label = auditEntityLabel(entry.entityType);
  const key = entry.entityKey ?? entry.entityId;
  return (
    <div className="min-w-0 space-y-1">
      {href ? (
        <Link href={href} className="text-[13px] font-medium text-[var(--primary)] underline-offset-2 hover:underline">
          {label}
        </Link>
      ) : (
        <span className="text-[13px] font-medium">{label}</span>
      )}
      {key && (
        <div>
          <CopyableText
            value={key}
            displayText={entry.entityKey ?? `…${key.slice(-8)}`}
            label={`mã ${label.toLowerCase()}`}
            variant="code-badge"
            size="xs"
          />
        </div>
      )}
    </div>
  );
}

function Changes({ entry }: { entry: AuditEntry }) {
  const [all, setAll] = useState(false);
  if (entry.changes.length === 0) return <span className="text-xs text-[var(--muted)]">Không có chi tiết</span>;
  const shown = all ? entry.changes : entry.changes.slice(0, SHOWN_CHANGES);
  const hidden = entry.changes.length - SHOWN_CHANGES;
  return (
    <div className="min-w-0 max-w-[420px] space-y-1">
      <ul className="space-y-0.5 text-xs text-[var(--fg-2)]">
        {shown.map(change => (
          <li key={change.field} className="break-words">
            <code className="font-mono text-[11.5px] text-[var(--muted)]">{change.field}</code>: {auditValue(change.before)} →{" "}
            <strong className="font-semibold text-[var(--fg)]">{auditValue(change.after)}</strong>
          </li>
        ))}
      </ul>
      {hidden > 0 && (
        <Button variant="ghost" size="sm" aria-expanded={all} onClick={() => setAll(value => !value)}>
          {all ? "Thu gọn" : `Xem thêm ${hidden} thay đổi`}
        </Button>
      )}
    </div>
  );
}
