"use client";

import { useCallback, useId, useMemo, useRef, useState } from "react";
import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { ColumnDef, PaginationState } from "@tanstack/react-table";
import type { components } from "@teapremium/api-client";
import { ArrowRightLeft, Copy, Loader2, Pencil, Plus, Save, Trash2 } from "lucide-react";
import { type AdminApi } from "../../lib/api";
import { keepListWarm } from "../../lib/query-cache";
import { useAdmin } from "../providers";
import {
  Badge,
  Button,
  ConfirmDialog,
  CopyableText,
  DataTable,
  FormErrorBanner,
  FormField,
  PanelLoading,
  Input,
  Modal,
  PageHeader,
  RowContextMenuButton,
  SegmentedTabs,
  StatusBadge,
  Textarea,
  paginationParams,
  useToast,
  type RowContextMenuItem,
  type SegmentedTabItem
} from "../ui/index";
import { AuthorPanel } from "./author-form";
import { DocumentForm } from "./document-form";
import { LandingPagePanel } from "./landing-page-form";
import { ReviewsPanel } from "./reviews-panel";
import {
  PAGE_KIND_LABELS,
  formatDateTime,
  required,
  resolveContentStatusBadge
} from "./content-utils";
import {
  EditorialSession,
  EditorialWarning,
  useEditorialReload,
  EditorLeaveContext,
  useUnsavedChanges,
  versionConflict
} from "./editorial-session";

type Schema = components["schemas"];
type CrudSection =
  | "articles"
  | "pages"
  | "landing-pages"
  | "authors"
  | "article-categories"
  | "redirects";
type Section = CrudSection | "reviews";
type Named = Schema["NamedContent"];
type ArticleSummary = Schema["ArticleSummary"];
type ContentPageSummary = Schema["ContentPageSummary"];
type LandingPageSummary = Schema["LandingPageSummary"];
type AdminAuthor = Schema["AdminAuthor"];
type RedirectEntry = Schema["RedirectEntry"];
type ContentRow =
  | ArticleSummary
  | ContentPageSummary
  | LandingPageSummary
  | AdminAuthor
  | Named
  | RedirectEntry;

const numberFormat = new Intl.NumberFormat("vi-VN");

const sections: Record<Section, string> = {
  articles: "Bài viết",
  pages: "Trang tĩnh",
  "landing-pages": "Trang chủ đề",
  authors: "Tác giả",
  "article-categories": "Chuyên mục",
  redirects: "Chuyển hướng",
  reviews: "Đánh giá"
};

const SECTION_TABS: readonly SegmentedTabItem[] = Object.entries(sections).map(
  ([value, label]) => ({ value, label })
);

function isRedirectRow(row: ContentRow): row is RedirectEntry {
  return "sourcePath" in row;
}

function getRowTitle(row: ContentRow): string {
  if (isRedirectRow(row)) return row.sourcePath;
  return "title" in row ? row.title : row.name;
}

function getRowSlug(row: ContentRow): string | null {
  if (isRedirectRow(row)) return null;
  return row.slug ?? null;
}

function getRowStatus(row: ContentRow): string | null {
  if (isRedirectRow(row)) return null;
  return row.status ?? null;
}

export function ContentScreen({ permissions }: { permissions: readonly string[] }) {
  const [section, setSection] = useState<Section>("articles");
  const leaveEditor = useRef<((action: () => void) => void) | null>(null);

  return (
    <EditorLeaveContext.Provider value={leaveEditor}>
    <div className="min-w-0 space-y-5">
      <PageHeader
        title="Nội dung"
        description="Quản lý bài viết kiến thức, trang tĩnh, trang chủ đề SEO, tác giả, chuyên mục, chuyển hướng 301 và kiểm duyệt đánh giá."
      />

      <SegmentedTabs
        items={SECTION_TABS}
        value={section}
        onChange={(next) => {
          const change = () => setSection(next as Section);
          if (leaveEditor.current) leaveEditor.current(change);
          else change();
        }}
        ariaLabel="Quản lý nội dung"
      />

      {section === "reviews" ? (
        <ReviewsPanel />
      ) : (
        <ContentSection
          key={section}
          section={section}
          canPublish={permissions.includes("content.publish")}
          canReadCatalog={permissions.includes("catalog.read")}
          canManageStaff={permissions.includes("staff.manage")}
        />
      )}
    </div>
    </EditorLeaveContext.Provider>
  );
}

function ContentSection({
  section,
  canPublish,
  canReadCatalog,
  canManageStaff
}: {
  section: CrudSection;
  canPublish: boolean;
  canReadCatalog: boolean;
  canManageStaff: boolean;
}) {
  const { api } = useAdmin();
  const cache = useQueryClient();
  const toast = useToast();
  const [pagination, setPagination] = useState<PaginationState>({
    pageIndex: 0,
    pageSize: 20
  });
  const [selection, setSelection] = useState<{ id: string }>();
  const [redirectModalOpen, setRedirectModalOpen] = useState(false);
  const [deletingRedirect, setDeletingRedirect] = useState<RedirectEntry | null>(null);

  const id = selection?.id;
  const select = useCallback(
    (next: string) =>
      setSelection((current) => (current?.id === next ? current : { id: next })),
    []
  );
  const onCurrentSelection = useCallback(
    (next?: string) =>
      setSelection((current) =>
        current === selection ? (next ? { id: next } : undefined) : current
      ),
    [selection]
  );

  const query = useQuery({
    queryKey: ["content", section, pagination],
    ...keepListWarm,
    staleTime: 15_000,
    refetchOnWindowFocus: false,
    placeholderData: keepPreviousData,
    queryFn: async ({ signal }) =>
      required(
        (
          await api.client.GET(`/api/v1/admin/${section}`, {
            params: { query: paginationParams(pagination) },
            signal
          })
        ).data
      )
  });

  const refresh = useCallback(
    () => cache.invalidateQueries({ queryKey: ["content"] }),
    [cache]
  );

  const deleteRedirect = useMutation({
    mutationFn: async (entry: RedirectEntry) => {
      const path = entry.sourcePath.slice(1);
      await api.client.DELETE("/api/v1/admin/redirects/{sourcePath}", {
        params: { path: { sourcePath: path } },
        pathSerializer: (template) => template.replace("{sourcePath}", path)
      });
    },
    onSuccess: async (_data, entry) => {
      setDeletingRedirect(null);
      toast.success("Đã xóa chuyển hướng 301.", `${entry.sourcePath} → ${entry.targetPath}`);
      await refresh();
    }
  });

  const isWorkspaceSection =
    section === "articles" || section === "pages" || section === "landing-pages";

  const items = useMemo<ContentRow[]>(
    () => (query.data?.items ?? []) as ContentRow[],
    [query.data?.items]
  );

  const columns = useMemo<ColumnDef<ContentRow>[]>(() => {
    if (section === "redirects") {
      return [
        {
          id: "sourcePath",
          header: "Đường dẫn nguồn",
          cell: ({ row }) => {
            const entry = row.original as RedirectEntry;
            return (
              <CopyableText
                value={entry.sourcePath}
                label="đường dẫn nguồn"
                variant="code-badge"
                className="max-w-[280px]"
              />
            );
          }
        },
        {
          id: "targetPath",
          header: "Đường dẫn đích",
          cell: ({ row }) => {
            const entry = row.original as RedirectEntry;
            return (
              <CopyableText
                value={entry.targetPath}
                label="đường dẫn đích"
                variant="code-badge"
                tone="primary"
                className="max-w-[280px]"
              />
            );
          }
        },
        {
          id: "hitCount",
          header: "Lượt chuyển",
          meta: { align: "right" as const, cellClassName: "tabular-nums font-medium text-[var(--fg)]" },
          cell: ({ row }) => numberFormat.format(Number((row.original as RedirectEntry).hitCount))
        },
        {
          id: "createdAt",
          header: "Ngày tạo",
          meta: { cellClassName: "whitespace-nowrap text-xs text-[var(--muted)] tabular-nums" },
          cell: ({ row }) =>
            formatDateTime((row.original as RedirectEntry).createdAt) ?? "Chưa có"
        },
        {
          id: "actions",
          header: "Thao tác",
          meta: { align: "right" as const },
          cell: ({ row }) => {
            const entry = row.original as RedirectEntry;
            return (
              <Button
                variant="ghost"
                size="sm"
                disabled={deleteRedirect.isPending}
                onClick={() => {
                  deleteRedirect.reset();
                  setDeletingRedirect(entry);
                }}
              >
                <Trash2 size={13} aria-hidden="true" className="text-[var(--bad-fg)]" />
                <span className="text-[var(--bad-fg)]">Xóa</span>
              </Button>
            );
          }
        }
      ];
    }

    const cols: ColumnDef<ContentRow>[] = [
      {
        id: "title",
        header:
          section === "authors"
            ? "Tác giả"
            : section === "article-categories"
              ? "Chuyên mục"
              : "Tiêu đề",
        cell: ({ row }) => {
          const item = row.original;
          const title = getRowTitle(item);
          const itemId = !isRedirectRow(item) ? item.id : "";
          return (
            <div className="min-w-[180px] max-w-[360px] space-y-0.5">
              <CopyableText
                value={title}
                label={section === "authors" ? "tên tác giả" : "tiêu đề"}
                variant="inline-hover"
                displayText={
                  <button
                    type="button"
                    onClick={() => select(itemId)}
                    className="max-w-full truncate text-left font-medium text-[var(--fg)] transition-colors hover:text-[var(--primary-hover)] hover:underline"
                  >
                    {title}
                  </button>
                }
              />
              {"jobTitle" in item && item.jobTitle && (
                <p className="truncate text-xs text-[var(--muted)]">{item.jobTitle}</p>
              )}
              {"excerpt" in item && item.excerpt && (
                <p className="line-clamp-1 text-xs text-[var(--muted)]">{item.excerpt}</p>
              )}
              {"description" in item && item.description && (
                <p className="line-clamp-1 text-xs text-[var(--muted)]">{item.description}</p>
              )}
            </div>
          );
        }
      },
      {
        id: "slug",
        header: "Đường dẫn (slug)",
        cell: ({ row }) => {
          const slug = getRowSlug(row.original);
          return slug ? (
            <CopyableText
              value={slug}
              label="slug"
              variant="code-badge"
              className="max-w-[240px]"
            />
          ) : null;
        }
      }
    ];

    if (section === "pages") {
      cols.push({
        id: "kind",
        header: "Loại trang",
        cell: ({ row }) => {
          const page = row.original as ContentPageSummary;
          return <Badge tone="neu">{PAGE_KIND_LABELS[page.kind] ?? page.kind}</Badge>;
        }
      });
    }

    if (section === "article-categories") {
      cols.push({
        id: "sortOrder",
        header: "Thứ tự",
        meta: { align: "right" as const, cellClassName: "tabular-nums text-[var(--muted)]" },
        cell: ({ row }) => String((row.original as Named).sortOrder ?? 0)
      });
    } else {
      cols.push({
        id: "status",
        header: "Trạng thái",
        cell: ({ row }) => {
          const status = getRowStatus(row.original);
          if (!status) return null;
          const meta = resolveContentStatusBadge(status);
          return <StatusBadge label={meta.label} tone={meta.tone} />;
        }
      });
    }

    if (section === "articles" || section === "landing-pages") {
      cols.push({
        id: "publishedAt",
        header: "Xuất bản",
        meta: { cellClassName: "whitespace-nowrap text-xs text-[var(--muted)] tabular-nums" },
        cell: ({ row }) => {
          const publishedAt =
            "publishedAt" in row.original ? formatDateTime(row.original.publishedAt) : null;
          return publishedAt ?? <span className="text-[var(--faint)]">Chưa xuất bản</span>;
        }
      });
    }

    cols.push({
      id: "actions",
      header: "Thao tác",
      meta: { align: "right" as const },
      cell: ({ row }) => {
        const item = row.original;
        const itemId = !isRedirectRow(item) ? item.id : "";
        return (
          <Button variant="outline" size="sm" onClick={() => select(itemId)}>
            <Pencil size={13} aria-hidden="true" />
            <span>Biên tập</span>
          </Button>
        );
      }
    });

    return cols;
  }, [deleteRedirect, section, select]);

  const getRowContextMenu = useCallback(
    (row: ContentRow): { title: string; items: RowContextMenuItem[] } => {
      if (isRedirectRow(row)) {
        return {
          title: row.sourcePath,
          items: [
            {
              id: "copy-source",
              label: "Sao chép đường dẫn nguồn",
              hint: row.sourcePath,
              copyValue: row.sourcePath,
              copyLabel: "đường dẫn nguồn",
              icon: <Copy size={14} />
            },
            {
              id: "copy-target",
              label: "Sao chép đường dẫn đích",
              hint: row.targetPath,
              copyValue: row.targetPath,
              copyLabel: "đường dẫn đích",
              icon: <Copy size={14} />
            },
            {
              id: "delete-redirect",
              label: "Xóa chuyển hướng",
              icon: <Trash2 size={14} />,
              tone: "danger",
              dividerBefore: true,
              disabled: deleteRedirect.isPending,
              onSelect: () => {
                deleteRedirect.reset();
                setDeletingRedirect(row);
              }
            }
          ]
        };
      }

      const title = getRowTitle(row);
      const slug = getRowSlug(row);
      const menuItems: RowContextMenuItem[] = [
        {
          id: "edit",
          label: "Mở trình biên tập",
          icon: <Pencil size={14} />,
          onSelect: () => select(row.id)
        },
        {
          id: "copy-title",
          label: section === "authors" ? "Sao chép tên tác giả" : "Sao chép tiêu đề",
          copyValue: title,
          copyLabel: section === "authors" ? "tên tác giả" : "tiêu đề",
          icon: <Copy size={14} />,
          dividerBefore: true
        }
      ];

      if (slug) {
        menuItems.push({
          id: "copy-slug",
          label: "Sao chép slug",
          hint: slug,
          copyValue: slug,
          copyLabel: "slug",
          icon: <Copy size={14} />
        });
      }

      return { title, items: menuItems };
    },
    [deleteRedirect, section, select]
  );

  // Full Entity Workspace (Mẫu 2) for Articles, Pages, and Landing Pages
  if (id && isWorkspaceSection) {
    return (
      <section key={id} aria-label="Biên tập nội dung" className="min-w-0">
        {section === "articles" || section === "pages" ? (
          <DocumentPanel
            section={section}
            id={id}
            select={onCurrentSelection}
            onClose={() => onCurrentSelection()}
            canPublish={canPublish}
            canReadCatalog={canReadCatalog}
          />
        ) : (
          <LandingPagePanel
            id={id}
            select={onCurrentSelection}
            onClose={() => onCurrentSelection()}
            canPublish={canPublish}
            canReadCatalog={canReadCatalog}
          />
        )}
      </section>
    );
  }

  return (
    <section aria-label={sections[section]} className="min-w-0 space-y-4">
      {deleteRedirect.error && !deletingRedirect && (
        <FormErrorBanner error={deleteRedirect.error} />
      )}

      <DataTable<ContentRow>
        caption={`Danh sách ${sections[section].toLowerCase()}`}
        data={items}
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
        getRowId={(row) => (isRedirectRow(row) ? row.sourcePath : row.id)}
        getRowContextMenu={getRowContextMenu}
        itemUnitLabel={sections[section].toLowerCase()}
        emptyMessage={`Chưa có ${sections[section].toLowerCase()} nào.`}
        toolbarFilters={
          <h2 className="text-[15px] font-semibold text-[var(--fg)]">{sections[section]}</h2>
        }
        toolbarEnd={
          section === "redirects" ? (
            <Button
              variant="primary"
              size="sm"
              onClick={() => setRedirectModalOpen(true)}
            >
              <Plus size={14} aria-hidden="true" />
              <span>Tạo chuyển hướng</span>
            </Button>
          ) : (
            <Button variant="primary" size="sm" onClick={() => select("new")}>
              <Plus size={14} aria-hidden="true" />
              <span>Tạo mới</span>
            </Button>
          )
        }
        renderMobileCard={(row, meta) => {
          if (isRedirectRow(row)) {
            return (
              <div className="min-w-0 space-y-2.5">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0 flex-1 space-y-1.5">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <CopyableText
                        value={row.sourcePath}
                        label="đường dẫn nguồn"
                        variant="code-badge"
                        size="xs"
                      />
                      <span className="text-xs text-[var(--muted)]" aria-hidden="true">
                        →
                      </span>
                      <CopyableText
                        value={row.targetPath}
                        label="đường dẫn đích"
                        variant="code-badge"
                        tone="primary"
                        size="xs"
                      />
                    </div>
                    <p className="text-xs text-[var(--muted)] tabular-nums">
                      {numberFormat.format(Number(row.hitCount))} lượt chuyển ·{" "}
                      {formatDateTime(row.createdAt) ?? "Chưa có"}
                    </p>
                  </div>
                  {meta.openContextMenu && (
                    <RowContextMenuButton
                      ariaLabel={`Tùy chọn cho ${row.sourcePath}`}
                      onOpen={meta.openContextMenu}
                    />
                  )}
                </div>

                <div>
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={deleteRedirect.isPending}
                    onClick={() => {
                      deleteRedirect.reset();
                      setDeletingRedirect(row);
                    }}
                  >
                    <Trash2 size={13} aria-hidden="true" className="text-[var(--bad-fg)]" />
                    <span className="text-[var(--bad-fg)]">Xóa</span>
                  </Button>
                </div>
              </div>
            );
          }

          const title = getRowTitle(row);
          const slug = getRowSlug(row);
          const status = getRowStatus(row);
          const statusMeta = status ? resolveContentStatusBadge(status) : null;

          return (
            <div className="min-w-0 space-y-2">
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0 flex-1 space-y-1">
                  <CopyableText
                    value={title}
                    label={section === "authors" ? "tên tác giả" : "tiêu đề"}
                    variant="inline-hover"
                    displayText={
                      <button
                        type="button"
                        onClick={() => select(row.id)}
                        className="max-w-full truncate text-left text-[13.5px] font-semibold text-[var(--fg)] hover:text-[var(--primary-hover)]"
                      >
                        {title}
                      </button>
                    }
                  />
                  {slug && (
                    <div>
                      <CopyableText value={slug} label="slug" variant="code-badge" size="xs" />
                    </div>
                  )}
                </div>
                {meta.openContextMenu && (
                  <RowContextMenuButton
                    ariaLabel={`Tùy chọn cho ${title}`}
                    onOpen={meta.openContextMenu}
                  />
                )}
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
                <div className="flex flex-wrap items-center gap-1.5">
                  {statusMeta && <StatusBadge label={statusMeta.label} tone={statusMeta.tone} />}
                  {"kind" in row && (
                    <Badge tone="neu">{PAGE_KIND_LABELS[row.kind] ?? row.kind}</Badge>
                  )}
                </div>
                <Button variant="outline" size="sm" onClick={() => select(row.id)}>
                  <Pencil size={13} aria-hidden="true" />
                  <span>Biên tập</span>
                </Button>
              </div>
            </div>
          );
        }}
      />

      {/* Centered Modals for Authors & Categories */}
      {id && section === "authors" && (
        <AuthorPanel
          key={id}
          id={id}
          select={onCurrentSelection}
          onClose={() => onCurrentSelection()}
          canPublish={canPublish}
          canManageStaff={canManageStaff}
          canReadCatalog={canReadCatalog}
        />
      )}

      {id && section === "article-categories" && (
        <CategoryPanel
          key={id}
          id={id}
          onClose={() => onCurrentSelection()}
          refresh={async () => {
            onCurrentSelection();
            await refresh();
          }}
        />
      )}

      {/* Centered Modal for Creating 301 Redirect */}
      {section === "redirects" && (
        <RedirectModal
          open={redirectModalOpen}
          onOpenChange={setRedirectModalOpen}
          refresh={refresh}
        />
      )}

      {/* ConfirmDialog for Deleting 301 Redirect */}
      <ConfirmDialog
        open={Boolean(deletingRedirect)}
        onOpenChange={(open) => {
          if (!open && !deleteRedirect.isPending) setDeletingRedirect(null);
        }}
        title="Xóa chuyển hướng 301 này?"
        description={
          deletingRedirect ? (
            <p>
              Đường dẫn{" "}
              <code className="rounded bg-[var(--canvas)] px-1.5 py-0.5 font-mono text-xs text-[var(--fg)]">
                {deletingRedirect.sourcePath}
              </code>{" "}
              sẽ không còn tự động chuyển hướng sang{" "}
              <code className="rounded bg-[var(--canvas)] px-1.5 py-0.5 font-mono text-xs text-[var(--fg)]">
                {deletingRedirect.targetPath}
              </code>
              .
            </p>
          ) : (
            "Xóa chuyển hướng này?"
          )
        }
        confirmLabel="Xác nhận xóa"
        tone="danger"
        busy={deleteRedirect.isPending}
        onConfirm={() => {
          if (deletingRedirect) deleteRedirect.mutate(deletingRedirect);
        }}
      />
    </section>
  );
}

async function listAuthors(api: AdminApi, signal: AbortSignal) {
  const result: Schema["AdminAuthor"][] = [];
  for (let page = 1; page <= 100; page++) {
    const batch = required(
      (
        await api.client.GET("/api/v1/admin/authors", {
          params: { query: { page, pageSize: 100 } },
          signal
        })
      ).data
    );
    result.push(...batch.items);
    if (result.length >= Number(batch.totalItems) || !batch.items.length) break;
  }
  return result;
}

async function listCategories(api: AdminApi, signal: AbortSignal) {
  const result: Named[] = [];
  for (let page = 1; page <= 100; page++) {
    const batch = required(
      (
        await api.client.GET("/api/v1/admin/article-categories", {
          params: { query: { page, pageSize: 100 } },
          signal
        })
      ).data
    );
    result.push(...batch.items);
    if (result.length >= Number(batch.totalItems) || !batch.items.length) break;
  }
  return result;
}

function DocumentPanel({
  section,
  id,
  select,
  onClose,
  canPublish,
  canReadCatalog
}: {
  section: "articles" | "pages";
  id: string;
  select: (id: string) => void;
  onClose: () => void;
  canPublish: boolean;
  canReadCatalog: boolean;
}) {
  const { api } = useAdmin();
  const article = section === "articles";

  const options = useQuery({
    queryKey: ["content", "options"],
    enabled: article,
    staleTime: 5 * 60_000,
    refetchOnWindowFocus: false,
    queryFn: async ({ signal }) => {
      const [authors, categories] = await Promise.all([
        listAuthors(api, signal),
        listCategories(api, signal)
      ]);
      return { authors, categories };
    }
  });

  const query = useQuery({
    queryKey: ["content", section, id],
    enabled: id !== "new",
    queryFn: async ({ signal }) =>
      article
        ? required(
            (
              await api.client.GET("/api/v1/admin/articles/{id}", {
                params: { path: { id } },
                signal
              })
            ).data
          )
        : required(
            (
              await api.client.GET("/api/v1/admin/pages/{id}", {
                params: { path: { id } },
                signal
              })
            ).data
          )
  });

  const item = query.data;
  if ((query.isError && !item) || (options.isError && !options.data)) {
    return (
      <div className="space-y-3">
        <Button variant="outline" size="sm" onClick={onClose}>
          Đóng
        </Button>
        <FormErrorBanner error={query.error ?? options.error} />
      </div>
    );
  }
  if ((id !== "new" && !item) || (article && !options.data)) {
    return <PanelLoading label="Đang tải trình soạn thảo…" rows={6} />;
  }

  return (
    <EditorialSession
      latest={item}
      version={(row) => ("article" in row ? row.article : row.page).rowVersion}
    >
      {(opened, newer, acknowledge) => (
        <DocumentForm
          item={opened}
          article={article}
          authors={options.data?.authors ?? []}
          categories={options.data?.categories ?? []}
          select={select}
          onClose={onClose}
          canPublish={canPublish}
          canReadCatalog={canReadCatalog}
          newer={newer}
          acknowledge={acknowledge}
          loadLatest={async () => {
            const result = await query.refetch({ throwOnError: true });
            if (result.data) acknowledge(result.data);
          }}
        />
      )}
    </EditorialSession>
  );
}

function CategoryPanel({
  id,
  onClose,
  refresh
}: {
  id: string;
  onClose: () => void;
  refresh: () => Promise<void>;
}) {
  const { api } = useAdmin();
  const query = useQuery({
    queryKey: ["content", "article-categories", id],
    enabled: id !== "new",
    queryFn: async ({ signal }) =>
      required(
        (
          await api.client.GET("/api/v1/admin/article-categories/{id}", {
            params: { path: { id } },
            signal
          })
        ).data
      )
  });

  if (query.isError && !query.data) {
    return (
      <Modal
        open
        onOpenChange={(open) => {
          if (!open) onClose();
        }}
        size="lg"
        title="Chuyên mục bài viết"
        footer={
          <Button variant="outline" size="md" onClick={onClose}>
            Đóng
          </Button>
        }
      >
        <FormErrorBanner error={query.error} />
      </Modal>
    );
  }

  if (id !== "new" && !query.data) {
    return (
      <Modal
        open
        onOpenChange={(open) => {
          if (!open) onClose();
        }}
        size="lg"
        title="Đang tải chuyên mục"
      >
        <PanelLoading label="Đang tải thông tin chuyên mục…" rows={5} />
      </Modal>
    );
  }

  return (
    <EditorialSession latest={query.data} version={(row) => row.rowVersion}>
      {(opened, newer, acknowledge) => (
        <CategoryForm
          row={opened}
          id={id}
          onClose={onClose}
          refresh={refresh}
          newer={newer}
          loadLatest={async () => {
            const result = await query.refetch({ throwOnError: true });
            if (result.data) acknowledge(result.data);
          }}
        />
      )}
    </EditorialSession>
  );
}

function CategoryForm({
  row,
  id,
  onClose,
  refresh,
  newer,
  loadLatest
}: {
  row?: Named;
  id: string;
  onClose: () => void;
  refresh: () => Promise<void>;
  newer: boolean;
  loadLatest: () => Promise<void>;
}) {
  const { api } = useAdmin();
  const toast = useToast();
  const fieldPrefix = useId();
  const formId = `${fieldPrefix}-category-form`;
  const [name, setName] = useState(row?.name ?? "");
  const [slug, setSlug] = useState(row?.slug ?? "");
  const [description, setDescription] = useState(row?.description ?? "");
  const [sortOrder, setSortOrder] = useState(String(row?.sortOrder ?? 0));
  const [dirty, markDirty] = useState(false);

  const save = useMutation({
    mutationFn: async () => {
      const body = {
        name: name.trim(),
        slug: slug.trim(),
        rowVersion: row?.rowVersion,
        description: description.trim(),
        sortOrder: Number(sortOrder || 0)
      };
      if (id === "new") {
        return required(
          (await api.client.POST("/api/v1/admin/article-categories", { body })).data
        );
      }
      return required(
        (
          await api.client.PATCH("/api/v1/admin/article-categories/{id}", {
            params: { path: { id } },
            body
          })
        ).data
      );
    },
    onSuccess: async () => {
      toast.success(id === "new" ? "Đã tạo chuyên mục mới." : "Đã lưu chuyên mục.");
      await refresh();
    }
  });

  const reload = useEditorialReload(loadLatest, dirty);
  const busy = save.isPending || reload.pending;
  const unsaved = useUnsavedChanges(dirty, busy, onClose);
  const stale = newer || versionConflict(save.error);

  return (
    <Modal
      open
      onOpenChange={(open) => {
        if (!open && !busy) unsaved.close();
      }}
      size="lg"
      title={row?.name ?? "Tạo chuyên mục mới"}
      subtitle="Phân nhóm các bài viết kiến thức trà và trà cụ."
      badge={dirty ? <Badge tone="warn">Chưa lưu</Badge> : undefined}
      footer={
        <>
          <Button variant="outline" size="md" disabled={busy} onClick={unsaved.close}>
            Đóng
          </Button>
          <Button
            type="submit"
            form={formId}
            variant="primary"
            size="md"
            disabled={busy || stale}
          >
            {save.isPending ? (
              <Loader2 size={14} aria-hidden="true" className="animate-spin" />
            ) : (
              <Save size={14} aria-hidden="true" />
            )}
            <span>Lưu</span>
          </Button>
        </>
      }
    >
      <div className="min-w-0 space-y-4">
        {unsaved.dialog}
        {stale && <EditorialWarning reload={reload} busy={busy} />}
        {save.error && <FormErrorBanner error={save.error} />}

        <form
          id={formId}
          className="min-w-0 space-y-4"
          onSubmit={(event) => {
            event.preventDefault();
            if (!busy && !stale) save.mutate();
          }}
        >
          <FormField id={`${fieldPrefix}-name`} label="Tên" required>
            <Input
              id={`${fieldPrefix}-name`}
              name="name"
              value={name}
              disabled={busy}
              required
              maxLength={200}
              onChange={(event) => {
                setName(event.target.value);
                markDirty(true);
              }}
            />
          </FormField>

          <FormField
            id={`${fieldPrefix}-slug`}
            label="Đường dẫn (slug)"
            required
            hint="Chỉ dùng chữ thường không dấu, số và dấu gạch ngang."
          >
            <Input
              id={`${fieldPrefix}-slug`}
              name="slug"
              value={slug}
              disabled={busy}
              required
              maxLength={80}
              pattern="[a-z0-9]+(-[a-z0-9]+)*"
              className="font-mono"
              onChange={(event) => {
                setSlug(event.target.value);
                markDirty(true);
              }}
            />
          </FormField>

          <FormField id={`${fieldPrefix}-desc`} label="Mô tả">
            <Textarea
              id={`${fieldPrefix}-desc`}
              name="description"
              value={description}
              disabled={busy}
              onChange={(event) => {
                setDescription(event.target.value);
                markDirty(true);
              }}
            />
          </FormField>

          <FormField id={`${fieldPrefix}-sortOrder`} label="Thứ tự">
            <Input
              id={`${fieldPrefix}-sortOrder`}
              name="sortOrder"
              type="number"
              value={sortOrder}
              disabled={busy}
              onChange={(event) => {
                setSortOrder(event.target.value);
                markDirty(true);
              }}
            />
          </FormField>
        </form>
      </div>
    </Modal>
  );
}

function RedirectModal({
  open,
  onOpenChange,
  refresh
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  refresh: () => Promise<unknown>;
}) {
  const { api } = useAdmin();
  const toast = useToast();
  const fieldPrefix = useId();
  const formId = `${fieldPrefix}-redirect-form`;
  const [sourcePath, setSourcePath] = useState("");
  const [targetPath, setTargetPath] = useState("");

  const mutation = useMutation({
    mutationFn: async () => {
      const nextSource = sourcePath.trim();
      const nextTarget = targetPath.trim();
      const result = required(
        (
          await api.client.POST("/api/v1/admin/redirects", {
            body: { sourcePath: nextSource, targetPath: nextTarget }
          })
        ).data
      );
      return { result, nextSource, nextTarget };
    },
    onSuccess: async ({ nextSource, nextTarget }) => {
      setSourcePath("");
      setTargetPath("");
      onOpenChange(false);
      toast.success("Đã tạo chuyển hướng 301.", `${nextSource} → ${nextTarget}`);
      await refresh();
    }
  });

  return (
    <Modal
      open={open}
      onOpenChange={(nextOpen) => {
        if (!nextOpen && !mutation.isPending) {
          mutation.reset();
          onOpenChange(false);
        }
      }}
      size="lg"
      title="Tạo chuyển hướng 301"
      subtitle="Chuyển hướng vĩnh viễn đường dẫn cũ sang đường dẫn mới để giữ thứ hạng SEO."
      footer={
        <>
          <Button
            variant="outline"
            size="md"
            disabled={mutation.isPending}
            onClick={() => {
              mutation.reset();
              onOpenChange(false);
            }}
          >
            Hủy
          </Button>
          <Button
            type="submit"
            form={formId}
            variant="primary"
            size="md"
            disabled={mutation.isPending || !sourcePath.trim() || !targetPath.trim()}
          >
            {mutation.isPending ? (
              <Loader2 size={14} aria-hidden="true" className="animate-spin" />
            ) : (
              <ArrowRightLeft size={14} aria-hidden="true" />
            )}
            <span>Tạo chuyển hướng</span>
          </Button>
        </>
      }
    >
      <form
        id={formId}
        className="space-y-4"
        onSubmit={(event) => {
          event.preventDefault();
          if (!sourcePath.trim() || !targetPath.trim()) return;
          mutation.mutate();
        }}
      >
        {mutation.error && <FormErrorBanner error={mutation.error} />}

        <FormField
          id={`${fieldPrefix}-sourcePath`}
          label="Đường dẫn nguồn"
          required
          hint="Bắt đầu bằng /, ví dụ /kien-thuc/bai-cu"
        >
          <Input
            id={`${fieldPrefix}-sourcePath`}
            name="sourcePath"
            required
            maxLength={240}
            disabled={mutation.isPending}
            value={sourcePath}
            placeholder="/kien-thuc/bai-cu"
            className="font-mono"
            onChange={(event) => setSourcePath(event.target.value)}
          />
        </FormField>

        <FormField
          id={`${fieldPrefix}-targetPath`}
          label="Đường dẫn đích"
          required
          hint="Đường dẫn nội bộ đích, ví dụ /kien-thuc"
        >
          <Input
            id={`${fieldPrefix}-targetPath`}
            name="targetPath"
            required
            maxLength={240}
            disabled={mutation.isPending}
            value={targetPath}
            placeholder="/kien-thuc"
            className="font-mono"
            onChange={(event) => setTargetPath(event.target.value)}
          />
        </FormField>
      </form>
    </Modal>
  );
}
