"use client";

import { useCallback, useMemo, useState } from "react";
import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { ColumnDef, PaginationState } from "@tanstack/react-table";
import type { components } from "@teapremium/api-client";
import { ArrowRightLeft, Ban, Copy, Loader2, Play } from "lucide-react";
import { useAdmin } from "../providers";
import {
  Badge,
  Button,
  ConfirmDialog,
  CopyableText,
  DataTable,
  FormErrorBanner,
  FormField,
  Input,
  Modal,
  PageHeader,
  RowContextMenuButton,
  SEO_LEVEL_BADGE,
  SegmentedSummaryBar,
  SegmentedTabs,
  Select,
  StatusBadge,
  paginationParams,
  useToast,
  type RowContextMenuItem,
  type SegmentedTabItem,
  type SelectOption,
  type SummarySegment
} from "../ui/index";
import { keepListWarm } from "../../lib/query-cache";

type Schema = components["schemas"];
type SeoAuditReport = Schema["SeoAuditReport"];
type SeoAuditIssue = Schema["SeoAuditIssue"];
type NotFoundLogEntry = Schema["NotFoundLogEntry"];
type NotFoundLogList = Schema["NotFoundLogList"];

/** One page can have the same problem several times, for example near copies of two other products. */
export const seoIssueKey = (item: Pick<SeoAuditIssue, "code" | "entityType" | "path" | "detail">) =>
  `${item.code}-${item.entityType}-${item.path}-${item.detail}`;

const numberFormat = new Intl.NumberFormat("vi-VN");

const entityTypeLabels: Record<string, string> = {
  product: "Sản phẩm",
  category: "Danh mục",
  collection: "Bộ sưu tập",
  landing: "Trang chủ đề",
  material: "Chất liệu",
  artisan: "Nghệ nhân",
  article: "Bài viết",
  author: "Tác giả",
  page: "Trang tĩnh",
  redirect: "Chuyển hướng",
  sitemap: "Sitemap"
};

const LEVEL_OPTIONS: readonly SelectOption[] = [
  { value: "", label: "Tất cả mức độ" },
  { value: "error", label: "Lỗi (error)" },
  { value: "warning", label: "Cảnh báo (warning)" }
];

const ENTITY_TYPE_OPTIONS: readonly SelectOption[] = [
  { value: "", label: "Tất cả loại đối tượng" },
  ...Object.entries(entityTypeLabels).map(([value, label]) => ({ value, label }))
];

function formatDateTime(value?: string | null) {
  if (!value) return "Chưa có";
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime()) ? value : parsed.toLocaleString("vi-VN");
}

function resolveSeoLevelBadge(level: string) {
  return SEO_LEVEL_BADGE[level] ?? { label: level, tone: "neu" as const };
}

export function SeoScreen({ permissions }: { permissions: readonly string[] }) {
  const canManageNotFound = permissions.includes("content.write");
  const [tab, setTab] = useState<"audit" | "not-found">("audit");
  const activeTab = canManageNotFound ? tab : "audit";

  const tabItems = useMemo<SegmentedTabItem[]>(
    () => [
      { value: "audit", label: "SEO Audit" },
      ...(canManageNotFound ? [{ value: "not-found", label: "Lỗi 404" }] : [])
    ],
    [canManageNotFound]
  );

  return (
    <section className="min-w-0 space-y-5">
      <PageHeader
        title="Kiểm tra SEO & Lỗi 404"
        description="Rà soát sức khỏe SEO toàn trang, phát hiện trùng tiêu đề hoặc trang mồ côi và xử lý đường dẫn 404 bằng chuyển hướng 301."
      />

      <SegmentedTabs
        items={tabItems}
        value={activeTab}
        onChange={(next) => setTab(next as "audit" | "not-found")}
        ariaLabel="Khu vực SEO"
      />

      {activeTab === "audit" ? <SeoAuditTab /> : <NotFoundLogsTab />}
    </section>
  );
}

function SeoAuditTab() {
  const { api } = useAdmin();
  const queryClient = useQueryClient();
  const toast = useToast();
  const [level, setLevel] = useState<string>("");
  const [type, setType] = useState<string>("");
  const [pagination, setPagination] = useState<PaginationState>({
    pageIndex: 0,
    pageSize: 20
  });

  const auditQuery = useQuery<SeoAuditReport>({
    queryKey: ["seo", "audit", level, type],
    ...keepListWarm,
    staleTime: 30_000,
    refetchOnWindowFocus: false,
    placeholderData: keepPreviousData,
    queryFn: async ({ signal }) => {
      const response = await api.client.GET("/api/v1/admin/seo/audit", {
        params: {
          query: {
            level: level || undefined,
            type: type || undefined
          }
        },
        signal
      });
      if (!response.data) {
        throw new Error("Không tải được báo cáo SEO Audit.");
      }
      return response.data;
    }
  });

  const runMutation = useMutation({
    mutationFn: async () => {
      const response = await api.client.POST("/api/v1/admin/seo/audit/run", {});
      if (!response.data) {
        throw new Error("Không chạy được SEO Audit.");
      }
      return response.data;
    },
    onSuccess: async () => {
      toast.success("Đã chạy kiểm tra SEO Audit mới nhất.");
      await queryClient.invalidateQueries({ queryKey: ["seo", "audit"] });
    },
    onError: () => {
      toast.error("Không chạy được SEO Audit.", "Vui lòng kiểm tra kết nối và thử lại.");
    }
  });

  const report = auditQuery.data;
  const allItems = useMemo(() => report?.items ?? [], [report?.items]);
  const pagedItems = useMemo(() => {
    const start = pagination.pageIndex * pagination.pageSize;
    return allItems.slice(start, start + pagination.pageSize);
  }, [allItems, pagination.pageIndex, pagination.pageSize]);

  const auditedPages = report ? Number(report.summary.auditedPages) : null;
  const totalErrors = report ? Number(report.summary.totalErrors) : null;
  const totalWarnings = report ? Number(report.summary.totalWarnings) : null;

  const summarySegments = useMemo<SummarySegment[]>(
    () => [
      {
        id: "audited",
        label: "Trang đã kiểm tra",
        value: auditedPages,
        tone: "ok",
        active: level === "",
        title: "Hiển thị tất cả mức độ vấn đề",
        onClick: () => {
          setLevel("");
          setPagination((prev) => ({ ...prev, pageIndex: 0 }));
        }
      },
      {
        id: "errors",
        label: "Lỗi",
        value: totalErrors,
        tone: "bad",
        active: level === "error",
        title: "Lọc nhanh các vấn đề mức Lỗi",
        onClick: () => {
          setLevel((current) => (current === "error" ? "" : "error"));
          setPagination((prev) => ({ ...prev, pageIndex: 0 }));
        }
      },
      {
        id: "warnings",
        label: "Cảnh báo",
        value: totalWarnings,
        tone: "warn",
        active: level === "warning",
        title: "Lọc nhanh các vấn đề mức Cảnh báo",
        onClick: () => {
          setLevel((current) => (current === "warning" ? "" : "warning"));
          setPagination((prev) => ({ ...prev, pageIndex: 0 }));
        }
      }
    ],
    [auditedPages, level, totalErrors, totalWarnings]
  );

  const columns = useMemo<ColumnDef<SeoAuditIssue>[]>(
    () => [
      {
        accessorKey: "level",
        header: "Mức độ",
        cell: ({ row }) => {
          const meta = resolveSeoLevelBadge(row.original.level);
          return <StatusBadge label={meta.label} tone={meta.tone} />;
        }
      },
      {
        accessorKey: "entityType",
        header: "Loại",
        cell: ({ row }) => (
          <Badge tone="neu">
            {entityTypeLabels[row.original.entityType] ?? row.original.entityType}
          </Badge>
        )
      },
      {
        accessorKey: "path",
        header: "Đường dẫn",
        cell: ({ row }) => (
          <CopyableText
            value={row.original.path}
            label="đường dẫn"
            variant="code-badge"
            className="max-w-[260px]"
          />
        )
      },
      {
        accessorKey: "title",
        header: "Trang / Đối tượng",
        cell: ({ row }) => (
          <CopyableText
            value={row.original.title}
            label="tiêu đề trang"
            variant="inline-hover"
            className="max-w-[240px]"
            textClassName="font-medium text-[var(--fg)]"
          />
        )
      },
      {
        accessorKey: "message",
        header: "Mô tả vấn đề",
        cell: ({ row }) => (
          <div className="min-w-[220px] max-w-[420px] space-y-0.5">
            <p className="text-[13px] leading-snug text-[var(--fg)]">{row.original.message}</p>
            {row.original.detail && (
              <p className="break-words text-xs leading-relaxed text-[var(--muted)]">
                {row.original.detail}
              </p>
            )}
          </div>
        )
      }
    ],
    []
  );

  const getRowContextMenu = useCallback(
    (item: SeoAuditIssue): { title: string; items: RowContextMenuItem[] } => ({
      title: item.title,
      items: [
        {
          id: "copy-path",
          label: "Sao chép đường dẫn",
          hint: item.path,
          copyValue: item.path,
          copyLabel: "đường dẫn",
          icon: <Copy size={14} />
        },
        {
          id: "copy-title",
          label: "Sao chép tiêu đề trang",
          copyValue: item.title,
          copyLabel: "tiêu đề trang",
          icon: <Copy size={14} />
        },
        {
          id: "copy-code",
          label: "Sao chép mã kiểm tra",
          hint: item.code,
          copyValue: item.code,
          copyLabel: "mã kiểm tra",
          icon: <Copy size={14} />
        }
      ]
    }),
    []
  );

  return (
    <div className="min-w-0 space-y-4" role="tabpanel" aria-label="Báo cáo SEO Audit">
      <SegmentedSummaryBar
        label="Trang đã kiểm tra"
        value={auditedPages !== null ? `${numberFormat.format(auditedPages)} trang` : "0 trang"}
        note={
          report
            ? `Lần chạy gần nhất: ${formatDateTime(report.ranAt)} · ${report.siteIndexable ? "Google được phép tìm thấy web" : "Web đang chặn Google"}`
            : undefined
        }
        segments={summarySegments}
        loading={auditQuery.isPending && !report}
      />

      {runMutation.error && <FormErrorBanner error={runMutation.error} />}

      <DataTable<SeoAuditIssue>
        caption="Danh sách vấn đề SEO Audit"
        data={pagedItems}
        columns={columns}
        totalItems={allItems.length}
        pagination={pagination}
        onPaginationChange={setPagination}
        loading={auditQuery.isPending && !report}
        fetching={auditQuery.isFetching && Boolean(report)}
        error={auditQuery.error}
        onRetry={() => {
          void auditQuery.refetch();
        }}
        onRefresh={() => {
          void auditQuery.refetch();
        }}
        getRowId={seoIssueKey}
        getRowContextMenu={getRowContextMenu}
        itemUnitLabel="vấn đề"
        emptyMessage="Không phát hiện lỗi hay cảnh báo SEO nào trong bộ lọc hiện tại."
        toolbarFilters={
          <>
            <div className="w-44 max-w-full">
              <Select
                size="sm"
                searchable={false}
                ariaLabel="Mức độ"
                value={level}
                options={LEVEL_OPTIONS}
                onValueChange={(next) => {
                  setLevel(next);
                  setPagination((prev) => ({ ...prev, pageIndex: 0 }));
                }}
              />
            </div>
            <div className="w-48 max-w-full">
              <Select
                size="sm"
                ariaLabel="Loại đối tượng"
                value={type}
                options={ENTITY_TYPE_OPTIONS}
                onValueChange={(next) => {
                  setType(next);
                  setPagination((prev) => ({ ...prev, pageIndex: 0 }));
                }}
              />
            </div>
          </>
        }
        toolbarEnd={
          <Button
            variant="primary"
            size="sm"
            disabled={runMutation.isPending}
            onClick={() => runMutation.mutate()}
          >
            {runMutation.isPending ? (
              <Loader2 size={14} aria-hidden="true" className="animate-spin" />
            ) : (
              <Play size={13} aria-hidden="true" />
            )}
            <span>{runMutation.isPending ? "Đang chạy kiểm tra…" : "Chạy kiểm tra ngay"}</span>
          </Button>
        }
        renderMobileCard={(item, meta) => {
          const levelMeta = resolveSeoLevelBadge(item.level);
          return (
            <div className="min-w-0 space-y-2">
              <div className="flex items-start justify-between gap-2">
                <div className="flex min-w-0 flex-wrap items-center gap-1.5">
                  <StatusBadge label={levelMeta.label} tone={levelMeta.tone} />
                  <Badge tone="neu">
                    {entityTypeLabels[item.entityType] ?? item.entityType}
                  </Badge>
                </div>
                {meta.openContextMenu && (
                  <RowContextMenuButton
                    ariaLabel={`Tùy chọn sao chép cho ${item.path}`}
                    onOpen={meta.openContextMenu}
                  />
                )}
              </div>

              <div className="min-w-0 space-y-1">
                <CopyableText
                  value={item.title}
                  label="tiêu đề trang"
                  variant="inline-hover"
                  textClassName="text-[13.5px] font-semibold text-[var(--fg)]"
                />
                <div>
                  <CopyableText
                    value={item.path}
                    label="đường dẫn"
                    variant="code-badge"
                    size="xs"
                  />
                </div>
              </div>

              <div className="space-y-0.5 text-xs">
                <p className="text-[var(--fg-2)]">{item.message}</p>
                {item.detail && (
                  <p className="break-words text-[var(--muted)]">{item.detail}</p>
                )}
              </div>
            </div>
          );
        }}
      />
    </div>
  );
}

const NOT_FOUND_FILTER_OPTIONS: readonly SelectOption[] = [
  { value: "unresolved", label: "Chưa xử lý" },
  { value: "resolved", label: "Đã xử lý" }
];

function NotFoundLogsTab() {
  const { api } = useAdmin();
  const queryClient = useQueryClient();
  const toast = useToast();
  const [resolved, setResolved] = useState(false);
  const [pagination, setPagination] = useState<PaginationState>({
    pageIndex: 0,
    pageSize: 20
  });
  const [redirectPath, setRedirectPath] = useState<string | null>(null);
  const [targetPath, setTargetPath] = useState("");
  const [dismissPath, setDismissPath] = useState<string | null>(null);

  const listQuery = useQuery<NotFoundLogList>({
    queryKey: ["seo", "not-found", resolved, pagination],
    ...keepListWarm,
    staleTime: 15_000,
    refetchOnWindowFocus: false,
    placeholderData: keepPreviousData,
    queryFn: async ({ signal }) => {
      const response = await api.client.GET("/api/v1/admin/seo/not-found", {
        params: {
          query: {
            resolved,
            ...paginationParams(pagination)
          }
        },
        signal
      });
      if (!response.data) {
        throw new Error("Không tải được danh sách lỗi 404.");
      }
      return response.data;
    }
  });

  const resolveMutation = useMutation({
    mutationFn: async (input: { path: string; targetPath: string | null }) => {
      const response = await api.client.POST("/api/v1/admin/seo/not-found/resolve", {
        body: input
      });
      if (!response.data) {
        throw new Error("Không xử lý được đường dẫn 404.");
      }
      return response.data;
    },
    onSuccess: async (result) => {
      setRedirectPath(null);
      setTargetPath("");
      setDismissPath(null);
      toast.success(
        result.redirectTargetPath
          ? `Đã tạo chuyển hướng 301 từ ${result.path} sang ${result.redirectTargetPath}.`
          : `Đã đánh dấu bỏ qua đường dẫn ${result.path}.`
      );
      await queryClient.invalidateQueries({ queryKey: ["seo", "not-found"] });
    }
  });

  const openRedirectModal = useCallback(
    (path: string) => {
      resolveMutation.reset();
      setRedirectPath(path);
      setTargetPath("");
    },
    [resolveMutation]
  );

  const openDismissConfirm = useCallback(
    (path: string) => {
      resolveMutation.reset();
      setDismissPath(path);
    },
    [resolveMutation]
  );

  const columns = useMemo<ColumnDef<NotFoundLogEntry>[]>(
    () => [
      {
        accessorKey: "path",
        header: "Đường dẫn",
        cell: ({ row }) => (
          <CopyableText
            value={row.original.path}
            label="đường dẫn 404"
            variant="code-badge"
            className="max-w-[300px]"
          />
        )
      },
      {
        accessorKey: "hits",
        header: "Lượt",
        meta: { align: "right" as const, cellClassName: "tabular-nums font-medium text-[var(--fg)]" },
        cell: ({ row }) => numberFormat.format(Number(row.original.hits))
      },
      {
        accessorKey: "botHits",
        header: "Bot",
        meta: { align: "right" as const, cellClassName: "tabular-nums text-[var(--muted)]" },
        cell: ({ row }) => numberFormat.format(Number(row.original.botHits))
      },
      {
        accessorKey: "lastReferrerHost",
        header: "Nguồn giới thiệu",
        cell: ({ row }) =>
          row.original.lastReferrerHost ? (
            <CopyableText
              value={row.original.lastReferrerHost}
              label="nguồn giới thiệu"
              variant="inline-hover"
              className="max-w-[200px]"
              textClassName="text-[13px] text-[var(--fg-2)]"
            />
          ) : (
            <span className="text-xs text-[var(--faint)]">Trực tiếp</span>
          )
      },
      {
        accessorKey: "lastSeenAt",
        header: "Gần nhất",
        meta: { cellClassName: "whitespace-nowrap text-xs text-[var(--muted)] tabular-nums" },
        cell: ({ row }) => formatDateTime(row.original.lastSeenAt)
      },
      {
        id: "actions",
        header: "Thao tác",
        meta: { align: "right" as const },
        cell: ({ row }) =>
          row.original.resolved ? (
            <StatusBadge label="Đã xử lý" tone="ok" />
          ) : (
            <div className="inline-flex flex-wrap items-center justify-end gap-1.5">
              <Button
                variant="outline"
                size="sm"
                disabled={resolveMutation.isPending}
                onClick={() => openRedirectModal(row.original.path)}
              >
                <ArrowRightLeft size={13} aria-hidden="true" />
                <span>Tạo redirect</span>
              </Button>
              <Button
                variant="ghost"
                size="sm"
                disabled={resolveMutation.isPending}
                onClick={() => openDismissConfirm(row.original.path)}
              >
                <Ban size={13} aria-hidden="true" />
                <span>Bỏ qua</span>
              </Button>
            </div>
          )
      }
    ],
    [openDismissConfirm, openRedirectModal, resolveMutation.isPending]
  );

  const getRowContextMenu = useCallback(
    (row: NotFoundLogEntry): { title: string; items: RowContextMenuItem[] } => {
      const items: RowContextMenuItem[] = [
        {
          id: "copy-path",
          label: "Sao chép đường dẫn 404",
          hint: row.path,
          copyValue: row.path,
          copyLabel: "đường dẫn 404",
          icon: <Copy size={14} />
        }
      ];

      if (row.lastReferrerHost) {
        items.push({
          id: "copy-referrer",
          label: "Sao chép nguồn giới thiệu",
          hint: row.lastReferrerHost,
          copyValue: row.lastReferrerHost,
          copyLabel: "nguồn giới thiệu",
          icon: <Copy size={14} />
        });
      }

      if (!row.resolved) {
        items.push(
          {
            id: "create-redirect",
            label: "Tạo chuyển hướng 301",
            icon: <ArrowRightLeft size={14} />,
            dividerBefore: true,
            onSelect: () => openRedirectModal(row.path)
          },
          {
            id: "dismiss-404",
            label: "Đánh dấu bỏ qua",
            icon: <Ban size={14} />,
            tone: "danger",
            onSelect: () => openDismissConfirm(row.path)
          }
        );
      }

      return { title: row.path, items };
    },
    [openDismissConfirm, openRedirectModal]
  );

  return (
    <div className="min-w-0 space-y-4" role="tabpanel" aria-label="Danh sách lỗi 404">
      {resolveMutation.error && !redirectPath && (
        <FormErrorBanner error={resolveMutation.error} />
      )}

      <DataTable<NotFoundLogEntry>
        caption="Danh sách lỗi 404"
        data={listQuery.data?.items ?? []}
        columns={columns}
        totalItems={Number(listQuery.data?.totalItems ?? 0)}
        pagination={pagination}
        onPaginationChange={setPagination}
        loading={listQuery.isPending && !listQuery.data}
        fetching={listQuery.isFetching && Boolean(listQuery.data)}
        error={listQuery.error}
        onRetry={() => {
          void listQuery.refetch();
        }}
        onRefresh={() => {
          void listQuery.refetch();
        }}
        getRowId={(row) => row.path}
        getRowContextMenu={getRowContextMenu}
        itemUnitLabel="đường dẫn"
        emptyMessage={
          resolved
            ? "Chưa có đường dẫn 404 nào đã xử lý."
            : "Không có đường dẫn 404 nào đang chờ xử lý."
        }
        toolbarFilters={
          <div className="flex flex-wrap items-center gap-2">
            <div className="w-40 max-w-full">
              <Select
                size="sm"
                searchable={false}
                ariaLabel="Trạng thái xử lý lỗi 404"
                value={resolved ? "resolved" : "unresolved"}
                options={NOT_FOUND_FILTER_OPTIONS}
                onValueChange={(next) => {
                  setResolved(next === "resolved");
                  setPagination((prev) => ({ ...prev, pageIndex: 0 }));
                }}
              />
            </div>
            <span className="text-xs text-[var(--muted)]">
              Sắp theo lượt truy cập cao nhất
            </span>
          </div>
        }
        renderMobileCard={(row, meta) => (
          <div className="min-w-0 space-y-2.5">
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0 flex-1">
                <CopyableText
                  value={row.path}
                  label="đường dẫn 404"
                  variant="code-badge"
                  size="xs"
                />
              </div>
              {meta.openContextMenu && (
                <RowContextMenuButton
                  ariaLabel={`Tùy chọn cho ${row.path}`}
                  onOpen={meta.openContextMenu}
                />
              )}
            </div>

            <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-[var(--muted)] tabular-nums">
              <span>
                Lượt: <strong className="text-[var(--fg)]">{numberFormat.format(Number(row.hits))}</strong>
              </span>
              <span>
                Bot: <strong className="text-[var(--fg)]">{numberFormat.format(Number(row.botHits))}</strong>
              </span>
              <span>Nguồn: {row.lastReferrerHost || "Trực tiếp"}</span>
              <span>Gần nhất: {formatDateTime(row.lastSeenAt)}</span>
            </div>

            {row.resolved ? (
              <div>
                <StatusBadge label="Đã xử lý" tone="ok" />
              </div>
            ) : (
              <div className="flex flex-wrap items-center gap-2 pt-0.5">
                <Button
                  variant="outline"
                  size="sm"
                  disabled={resolveMutation.isPending}
                  onClick={() => openRedirectModal(row.path)}
                >
                  <ArrowRightLeft size={13} aria-hidden="true" />
                  <span>Tạo redirect</span>
                </Button>
                <Button
                  variant="ghost"
                  size="sm"
                  disabled={resolveMutation.isPending}
                  onClick={() => openDismissConfirm(row.path)}
                >
                  <Ban size={13} aria-hidden="true" />
                  <span>Bỏ qua</span>
                </Button>
              </div>
            )}
          </div>
        )}
      />

      <Modal
        open={Boolean(redirectPath)}
        onOpenChange={(open) => {
          if (!open && !resolveMutation.isPending) {
            setRedirectPath(null);
            setTargetPath("");
            resolveMutation.reset();
          }
        }}
        size="lg"
        title="Tạo chuyển hướng 301 từ lỗi 404"
        subtitle={redirectPath ? `Đường dẫn nguồn: ${redirectPath}` : undefined}
        footer={
          <>
            <Button
              variant="outline"
              size="md"
              disabled={resolveMutation.isPending}
              onClick={() => {
                setRedirectPath(null);
                setTargetPath("");
                resolveMutation.reset();
              }}
            >
              Hủy
            </Button>
            <Button
              type="submit"
              form="seo-redirect-404-form"
              variant="primary"
              size="md"
              disabled={resolveMutation.isPending || !targetPath.trim()}
            >
              {resolveMutation.isPending ? (
                <Loader2 size={14} aria-hidden="true" className="animate-spin" />
              ) : (
                <ArrowRightLeft size={14} aria-hidden="true" />
              )}
              <span>{resolveMutation.isPending ? "Đang lưu…" : "Xác nhận tạo redirect"}</span>
            </Button>
          </>
        }
      >
        <form
          id="seo-redirect-404-form"
          aria-label="Tạo redirect 301 từ lỗi 404"
          className="space-y-4"
          onSubmit={(event) => {
            event.preventDefault();
            if (!redirectPath || !targetPath.trim()) return;
            resolveMutation.mutate({
              path: redirectPath,
              targetPath: targetPath.trim()
            });
          }}
        >
          {resolveMutation.error && <FormErrorBanner error={resolveMutation.error} />}

          <FormField
            id="seo-redirect-target"
            label="Đích chuyển hướng (path nội bộ, ví dụ /danh-muc/am-tu-sa)"
            required
            hint="Nhập đường dẫn nội bộ bắt đầu bằng ký tự /. Mọi truy cập vào đường dẫn lỗi sẽ được chuyển hướng 301 về đích này."
          >
            <Input
              id="seo-redirect-target"
              name="targetPath"
              value={targetPath}
              onChange={(event) => setTargetPath(event.target.value)}
              placeholder="/danh-muc/am-tu-sa"
              required
              disabled={resolveMutation.isPending}
            />
          </FormField>
        </form>
      </Modal>

      <ConfirmDialog
        open={Boolean(dismissPath)}
        onOpenChange={(open) => {
          if (!open && !resolveMutation.isPending) {
            setDismissPath(null);
          }
        }}
        title="Bỏ qua đường dẫn 404 này?"
        description={
          <div className="space-y-2">
            <p>
              Đường dẫn{" "}
              <code className="rounded bg-[var(--canvas)] px-1.5 py-0.5 font-mono text-xs text-[var(--fg)]">
                {dismissPath}
              </code>{" "}
              sẽ được đánh dấu đã xử lý mà không tạo chuyển hướng 301.
            </p>
            <p>Bạn vẫn có thể xem lại trong danh sách Đã xử lý nếu cần.</p>
          </div>
        }
        confirmLabel="Xác nhận bỏ qua"
        tone="danger"
        busy={resolveMutation.isPending}
        onConfirm={() => {
          if (!dismissPath) return;
          resolveMutation.mutate({ path: dismissPath, targetPath: null });
        }}
      />
    </div>
  );
}
