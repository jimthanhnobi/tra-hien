"use client";

import { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useMutation, useQuery, keepPreviousData } from "@tanstack/react-query";
import { useWatch, type UseFormReturn } from "react-hook-form";
import type { ColumnDef, PaginationState } from "@tanstack/react-table";
import { Eye, Pencil, Plus, Send, Trash2, UserRound, X } from "lucide-react";
import { CatalogApi, type CatalogResource, type CatalogRow } from "../../lib/catalog-api";
import {
  categoryPath,
  defaults,
  materialKinds,
  paragraphHtml,
  plainText,
  statuses,
  taxonomyFields,
  validParent,
  type FormField as CatalogFormField,
  type Values
} from "../../lib/catalog-forms";
import { ApiError, isConcurrencyConflict } from "../../lib/api";
import { resolveStorePublicBaseUrl } from "../../lib/marketing-api";
import { useAdmin } from "../providers";
import {
  Alert,
  Badge,
  Button,
  CATALOG_STATUS_BADGE,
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
  SectionCard,
  SectionCardBody,
  SectionCardHeader,
  SegmentedTabs,
  Select,
  StatusBadge,
  paginationParams,
  useToast,
  type RowContextMenuItem,
  type SegmentedTabItem
} from "../ui/index";
import { CatalogForm } from "./catalog-form";
import { useCatalogHubLayout } from "./catalog-layout";
import {
  CATALOG_MEDIA_MAP_KEY,
  ResourceThumbnail,
  isSafeMediaUrl,
  useCatalogMediaMap,
  type CatalogMediaThumb
} from "./catalog-media-map";
import { CategoryTreeView } from "./category-tree-view";
import { TaxonomyDeleteDialog, type DeletedTaxonomy } from "./taxonomy-delete";
import { MediaPicker, type MediaAsset } from "./media-picker";
import { CollectionProducts, collectionProductsKey, type Relations } from "./collection-products";
import { SeoPageCheckPanel, type SeoPageEntityType } from "../seo/seo-page-check-panel";

interface ResourceMeta {
  readonly singular: string;
  readonly addLabel: string;
  readonly unitLabel: string;
  readonly searchPlaceholder: string;
  readonly emptyMessage: string;
  readonly mediaLabel: string;
  readonly seoType: SeoPageEntityType;
  readonly seoPrefix: string;
  readonly editorial: boolean;
}

interface EditingTarget {
  readonly id: string;
  readonly defaultParentId?: string;
  readonly defaultParentName?: string;
}

interface SaveResultMeta {
  readonly parentId?: string | null;
  readonly pickedMedia?: MediaAsset | null;
}

const RESOURCE_META: Record<CatalogResource, ResourceMeta> = {
  categories: {
    singular: "danh mục",
    addLabel: "Thêm danh mục",
    unitLabel: "danh mục",
    searchPlaceholder: "Tìm theo tên hoặc slug…",
    emptyMessage: "Chưa có danh mục nào phù hợp.",
    mediaLabel: "Ảnh bìa",
    seoType: "category",
    seoPrefix: "/danh-muc/",
    editorial: false
  },
  collections: {
    singular: "bộ sưu tập",
    addLabel: "Thêm bộ sưu tập",
    unitLabel: "bộ sưu tập",
    searchPlaceholder: "Tìm theo tên hoặc slug…",
    emptyMessage: "Chưa có bộ sưu tập nào phù hợp.",
    mediaLabel: "Ảnh bìa",
    seoType: "collection",
    seoPrefix: "/bo-suu-tap/",
    editorial: false
  },
  materials: {
    singular: "chất liệu",
    addLabel: "Thêm chất liệu",
    unitLabel: "chất liệu",
    searchPlaceholder: "Tìm theo tên hoặc slug…",
    emptyMessage: "Chưa có chất liệu nào phù hợp.",
    mediaLabel: "Ảnh bìa",
    seoType: "material",
    seoPrefix: "/chat-lieu/",
    editorial: true
  },
  artisans: {
    singular: "nghệ nhân",
    addLabel: "Thêm nghệ nhân",
    unitLabel: "nghệ nhân",
    searchPlaceholder: "Tìm theo tên hoặc slug…",
    emptyMessage: "Chưa có nghệ nhân nào phù hợp.",
    mediaLabel: "Ảnh chân dung",
    seoType: "artisan",
    seoPrefix: "/nghe-nhan/",
    editorial: true
  }
};

const MATERIAL_KIND_LABELS: Readonly<Record<string, string>> = Object.fromEntries(materialKinds);

interface CatalogHubHeaderProps {
  readonly title: string;
  readonly description?: string;
  readonly tabs?: readonly SegmentedTabItem[];
  readonly resource: CatalogResource;
  readonly addLabel: string;
  readonly writable: boolean;
  readonly onCreate: () => void;
}

const CatalogHubHeader = memo(function CatalogHubHeader({
  title,
  description,
  tabs,
  resource,
  addLabel,
  writable,
  onCreate
}: CatalogHubHeaderProps) {
  return (
    <>
      <PageHeader
        title={title}
        description={description}
        actions={
          writable ? (
            <Button variant="primary" size="md" onClick={onCreate}>
              <Plus size={15} aria-hidden="true" />
              <span>{addLabel}</span>
            </Button>
          ) : undefined
        }
      />

      {tabs && tabs.length > 0 && (
        <SegmentedTabs items={tabs} value={resource} ariaLabel={title} />
      )}
    </>
  );
});

export function TaxonomyPanel({
  resource,
  title,
  hubTitle,
  hubDescription,
  hubTabs,
  permissions
}: {
  resource: CatalogResource;
  title: string;
  hubTitle?: string;
  hubDescription?: string;
  hubTabs?: readonly SegmentedTabItem[];
  permissions: string[];
}) {
  const runtime = useAdmin();
  const toast = useToast();
  const hubLayout = useCatalogHubLayout();
  const api = useMemo(() => new CatalogApi(runtime.api), [runtime.api]);
  const meta = RESOURCE_META[resource];

  const [pagination, setPagination] = useState<PaginationState>({ pageIndex: 0, pageSize: 20 });
  const [search, setSearch] = useState("");
  const [q, setQ] = useState("");
  const [status, setStatus] = useState("");
  const [editing, setEditing] = useState<EditingTarget | null>(null);
  const [deleting, setDeleting] = useState<CatalogRow | null>(null);
  const [forceExpandedIds, setForceExpandedIds] = useState<ReadonlySet<string>>(() => new Set());

  const writable = permissions.includes("catalog.write");
  const isCategories = resource === "categories";
  const searchPending = !isCategories && search.trim() !== q;

  useEffect(() => {
    if (!searchPending) return;
    const trimmed = search.trim();
    const timer = window.setTimeout(
      () => {
        setQ(trimmed);
        setPagination((prev) => ({ ...prev, pageIndex: 0 }));
      },
      trimmed ? 450 : 0
    );
    return () => window.clearTimeout(timer);
  }, [search, searchPending]);

  const query = useQuery({
    queryKey: ["catalog", resource, pagination, q, status],
    queryFn: ({ signal }) =>
      api.list(
        resource,
        {
          ...paginationParams(pagination),
          q: q || undefined,
          status: status || undefined
        },
        signal
      ),
    enabled: !isCategories,
    placeholderData: keepPreviousData,
    staleTime: 30_000,
    gcTime: 5 * 60_000,
    refetchOnWindowFocus: false
  });

  const tree = useQuery({
    queryKey: ["catalog", "category-tree"],
    queryFn: ({ signal }) => api.categoryTree(signal),
    enabled: isCategories,
    staleTime: 30_000,
    gcTime: 5 * 60_000,
    refetchOnWindowFocus: false
  });

  // Asked for together with the rows, so the pictures do not wait for the list to arrive first.
  const mediaMap = useCatalogMediaMap().data;

  const handleRefresh = useCallback(() => {
    if (isCategories) {
      void tree.refetch();
    } else {
      void query.refetch();
    }
  }, [isCategories, query, tree]);

  const handleRetryTree = useCallback(() => {
    void tree.refetch();
  }, [tree]);

  const openEditor = useCallback((id: string) => {
    setEditing({ id });
  }, []);

  const openCreateRoot = useCallback(() => {
    setEditing({ id: "new" });
  }, []);

  useEffect(() => {
    if (!hubLayout) return;
    return hubLayout.registerCreateHandler(writable ? openCreateRoot : null);
  }, [hubLayout, writable, openCreateRoot]);

  const openAddChild = useCallback((parent: CatalogRow) => {
    setEditing({ id: "new", defaultParentId: parent.id, defaultParentName: parent.name });
  }, []);

  const getRowContextMenu = useCallback(
    (row: CatalogRow): { title: string; items: readonly RowContextMenuItem[] } => ({
      title: row.name,
      items: [
        {
          id: "copy-name",
          label: `Sao chép tên ${meta.singular}`,
          copyValue: row.name,
          copyLabel: `tên ${meta.singular}`
        },
        ...(row.skuCode
          ? [
              {
                id: "copy-sku",
                label: "Sao chép mã SKU",
                hint: row.skuCode,
                copyValue: row.skuCode,
                copyLabel: "mã SKU"
              }
            ]
          : []),
        {
          id: "copy-slug",
          label: "Sao chép slug",
          hint: row.slug,
          copyValue: row.slug,
          copyLabel: `slug ${meta.singular}`
        },
        {
          id: "copy-path",
          label: "Sao chép đường dẫn",
          hint: `${meta.seoPrefix}${row.slug}`,
          copyValue: `${meta.seoPrefix}${row.slug}`,
          copyLabel: `đường dẫn ${meta.singular}`
        },
        {
          id: "copy-id",
          label: "Sao chép mã bản ghi (ID)",
          hint: row.id.slice(0, 8),
          copyValue: row.id,
          copyLabel: `mã ${meta.singular}`
        },
        {
          id: "edit",
          label: writable ? `Chỉnh sửa ${meta.singular}` : `Xem chi tiết ${meta.singular}`,
          icon: writable ? (
            <Pencil size={14} aria-hidden="true" />
          ) : (
            <Eye size={14} aria-hidden="true" />
          ),
          dividerBefore: true,
          onSelect: () => openEditor(row.id)
        },
        ...(writable && resource !== "collections"
          ? [
              {
                id: "delete",
                label: `Xóa ${meta.singular}`,
                icon: <Trash2 size={14} aria-hidden="true" />,
                onSelect: () => setDeleting(row)
              }
            ]
          : [])
      ]
    }),
    [meta.seoPrefix, meta.singular, openEditor, resource, writable]
  );

  const refreshCatalog = useCallback(
    () =>
      Promise.all([
        runtime.queries.invalidateQueries({ queryKey: ["catalog", resource] }),
        ...(isCategories
          ? [runtime.queries.invalidateQueries({ queryKey: ["catalog", "category-tree"] })]
          : []),
        runtime.queries.invalidateQueries({ queryKey: ["product-references", resource] })
      ]),
    [isCategories, resource, runtime.queries]
  );

  async function handleDeleted(result: DeletedTaxonomy) {
    setDeleting(null);
    await Promise.all([
      refreshCatalog(),
      ...(result.movedProducts > 0
        ? [runtime.queries.invalidateQueries({ queryKey: ["catalog", "products"] })]
        : [])
    ]);
    toast.success(
      `Đã xóa ${meta.singular} “${result.name}”`,
      [
        result.movedProducts > 0 && `Đã chuyển ${result.movedProducts} sản phẩm.`,
        result.redirectTo && `Đường dẫn cũ chuyển sang ${result.redirectTo}.`
      ].filter(Boolean).join(" ") || undefined
    );
  }

  const hasFilters = Boolean(q || status);
  const clearFilters = useCallback(() => {
    setSearch("");
    setQ("");
    setStatus("");
    setPagination((prev) => ({ ...prev, pageIndex: 0 }));
  }, []);

  const columns = useMemo<ColumnDef<CatalogRow>[]>(() => {
    const baseCols: ColumnDef<CatalogRow>[] = [
      {
        id: "name",
        accessorKey: "name",
        header: title,
        cell: ({ row: { original: row } }) => {
          const mediaId = resource === "artisans" ? row.portraitMediaId : row.coverMediaId;
          const media = mediaId ? mediaMap?.get(mediaId) : undefined;
          const kindLabel = row.kind ? MATERIAL_KIND_LABELS[row.kind] ?? row.kind : null;

          return (
            <div className="flex min-w-[200px] items-center gap-3">
              <ResourceThumbnail
                resource={resource}
                name={row.name}
                media={media}
                hasMediaId={Boolean(mediaId)}
                size={40}
              />
              <div className="min-w-0 flex-1 space-y-0.5">
                <CopyableText
                  value={row.name}
                  label={`tên ${meta.singular}`}
                  variant="inline-hover"
                  displayText={
                    <button
                      type="button"
                      onClick={() => openEditor(row.id)}
                      className="block max-w-full truncate text-left text-[13.5px] font-semibold leading-5 text-[var(--fg)] transition-colors hover:text-[var(--primary-hover)]"
                    >
                      {row.name}
                    </button>
                  }
                />

                <div className="flex flex-wrap items-center gap-1.5 text-[11.5px] text-[var(--muted)]">
                  {kindLabel && (
                    <span className="rounded bg-[var(--accent)] px-1.5 py-px font-medium text-[var(--fg-2)]">
                      {kindLabel}
                    </span>
                  )}
                  {row.skuCode && (
                    <CopyableText
                      value={row.skuCode}
                      displayText={`SKU: ${row.skuCode}`}
                      label="mã SKU chất liệu"
                      variant="code-badge"
                      tone="tea"
                      size="xs"
                    />
                  )}
                  {resource === "artisans" && row.title && (
                    <span className="truncate">{row.title}</span>
                  )}
                  {row.robotsNoindex && (
                    <span className="rounded bg-[var(--warn-bg)] px-1.5 py-px font-medium text-[var(--warn-fg)]">
                      Noindex
                    </span>
                  )}
                </div>
              </div>
            </div>
          );
        }
      },
      {
        id: "slug",
        accessorKey: "slug",
        header: "Đường dẫn",
        cell: ({ row: { original: row } }) => (
          <CopyableText
            value={row.slug}
            label={`slug ${meta.singular}`}
            variant="code-badge"
            size="xs"
            tooltipText={`Bấm để sao chép slug (${meta.seoPrefix}${row.slug})`}
            className="max-w-[220px]"
          />
        )
      },
      {
        id: "status",
        accessorKey: "status",
        header: "Trạng thái",
        cell: ({ row: { original: row } }) => {
          const badge = CATALOG_STATUS_BADGE[row.status] ?? {
            label: statuses[row.status] ?? row.status,
            tone: "neu" as const
          };
          return <StatusBadge label={badge.label} tone={badge.tone} />;
        }
      }
    ];

    if (resource !== "artisans") {
      baseCols.push({
        id: "sortOrder",
        accessorKey: "sortOrder",
        header: "Thứ tự",
        meta: { align: "right" as const },
        cell: ({ row: { original: row } }) => (
          <span className="text-[13px] font-medium text-[var(--fg-2)] tabular-nums">
            {Number(row.sortOrder ?? 0)}
          </span>
        )
      });
    }

    baseCols.push({
      id: "actions",
      header: "Thao tác",
      meta: { align: "right" as const },
      cell: ({ row: { original: row } }) => (
        <div className="flex items-center justify-end gap-1.5">
        <Button
          variant="outline"
          size="sm"
          aria-label={`${writable ? "Chỉnh sửa" : "Xem"} ${row.name}`}
          onClick={() => openEditor(row.id)}
        >
          {writable ? (
            <Pencil size={13} aria-hidden="true" />
          ) : (
            <Eye size={13} aria-hidden="true" />
          )}
          <span>{writable ? "Chỉnh sửa" : "Xem"}</span>
        </Button>
        {writable && resource !== "collections" && (
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label={`Xóa ${row.name}`}
            title={`Xóa ${meta.singular}`}
            onClick={() => setDeleting(row)}
            className="text-[var(--muted)] hover:text-[var(--bad-fg)]"
          >
            <Trash2 size={14} aria-hidden="true" />
          </Button>
        )}
        </div>
      )
    });

    return baseCols;
  }, [resource, title, mediaMap, writable, openEditor, meta.singular, meta.seoPrefix]);

  const statusOptions = meta.editorial
    ? (["draft", "published", "archived"] as const)
    : (["visible", "hidden"] as const);

  return (
    <div className="w-full min-w-0 space-y-4">
      {!hubLayout && (
        <CatalogHubHeader
          title={hubTitle ?? title}
          description={hubDescription}
          tabs={hubTabs}
          resource={resource}
          addLabel={meta.addLabel}
          writable={writable}
          onCreate={openCreateRoot}
        />
      )}

      {isCategories ? (
        <CategoryTreeView
          rows={tree.data ?? []}
          mediaMap={mediaMap}
          loading={tree.isPending && !tree.data}
          fetching={tree.isFetching}
          error={tree.error}
          writable={writable}
          expandedOverrides={forceExpandedIds}
          onRefresh={handleRefresh}
          onRetry={handleRetryTree}
          onEdit={openEditor}
          onAddChild={openAddChild}
          onDelete={setDeleting}
          onCreateRoot={openCreateRoot}
        />
      ) : (
        <DataTable<CatalogRow>
          caption={title}
          data={query.data?.items ?? []}
          totalItems={Number(query.data?.totalItems ?? 0)}
          pagination={pagination}
          onPaginationChange={setPagination}
          loading={query.isPending && !query.data}
          fetching={query.isFetching || searchPending}
          searchLoading={searchPending}
          error={query.error}
          onRetry={() => {
            void query.refetch();
          }}
          onRefresh={handleRefresh}
          getRowId={(row) => row.id}
          columns={columns}
          showRowNumbers
          getRowContextMenu={getRowContextMenu}
          searchValue={search}
          onSearchChange={(val) => {
            setSearch(val);
            if (!val.trim()) {
              setQ("");
              setPagination((prev) => ({ ...prev, pageIndex: 0 }));
            }
          }}
          searchPlaceholder={meta.searchPlaceholder}
          searchLabel="Tìm theo tên hoặc slug"
          itemUnitLabel={meta.unitLabel}
          emptyMessage={meta.emptyMessage}
          toolbarFilters={
            <>
              <div className="w-full shrink-0 sm:w-[180px]">
                <Select
                  size="sm"
                  searchable={false}
                  ariaLabel="Lọc trạng thái"
                  value={status}
                  options={[
                    { value: "", label: "Tất cả trạng thái" },
                    ...statusOptions.map((itemStatus) => ({
                      value: itemStatus,
                      label: statuses[itemStatus] ?? itemStatus
                    }))
                  ]}
                  onValueChange={(next) => {
                    setStatus(next);
                    setPagination((prev) => ({ ...prev, pageIndex: 0 }));
                  }}
                />
              </div>

              {hasFilters && (
                <Button variant="ghost" size="sm" onClick={clearFilters}>
                  <X size={13} aria-hidden="true" />
                  <span>Xóa lọc</span>
                </Button>
              )}
            </>
          }
          renderMobileCard={(row, cardMeta) => {
            const mediaId = resource === "artisans" ? row.portraitMediaId : row.coverMediaId;
            const media = mediaId ? mediaMap?.get(mediaId) : undefined;
            const badge = CATALOG_STATUS_BADGE[row.status] ?? {
              label: statuses[row.status] ?? row.status,
              tone: "neu" as const
            };
            return (
              <div className="group/row flex items-start gap-3">
                <ResourceThumbnail
                  resource={resource}
                  name={row.name}
                  media={media}
                  hasMediaId={Boolean(mediaId)}
                  size={40}
                />
                <div className="min-w-0 flex-1 space-y-1.5">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <CopyableText
                      value={row.name}
                      label={`tên ${meta.singular}`}
                      variant="inline-hover"
                      className="min-w-0 flex-1"
                      displayText={
                        <button
                          type="button"
                          onClick={() => openEditor(row.id)}
                          className="block max-w-full truncate text-left text-[14px] font-semibold text-[var(--fg)] hover:text-[var(--primary-hover)]"
                        >
                          {row.name}
                        </button>
                      }
                    />
                    <StatusBadge label={badge.label} tone={badge.tone} />
                  </div>

                  <div className="flex flex-wrap items-center gap-2 text-xs text-[var(--muted)]">
                    <CopyableText
                      value={row.slug}
                      label={`slug ${meta.singular}`}
                      variant="code-badge"
                      size="xs"
                    />
                    {row.skuCode && (
                      <CopyableText
                        value={row.skuCode}
                        displayText={`SKU: ${row.skuCode}`}
                        label="mã SKU chất liệu"
                        variant="code-badge"
                        tone="tea"
                        size="xs"
                      />
                    )}
                    {resource !== "artisans" && (
                      <span className="tabular-nums">Thứ tự: {Number(row.sortOrder ?? 0)}</span>
                    )}
                  </div>

                  <div className="flex items-center justify-between gap-2 pt-1">
                    <Button
                      variant="outline"
                      size="sm"
                      aria-label={`${writable ? "Chỉnh sửa" : "Xem"} ${row.name}`}
                      onClick={() => openEditor(row.id)}
                    >
                      {writable ? (
                        <Pencil size={13} aria-hidden="true" />
                      ) : (
                        <Eye size={13} aria-hidden="true" />
                      )}
                      <span>{writable ? "Chỉnh sửa" : "Xem"}</span>
                    </Button>

                    {cardMeta.openContextMenu && (
                      <RowContextMenuButton
                        ariaLabel={`Tùy chọn sao chép và thao tác cho ${row.name}`}
                        onOpen={cardMeta.openContextMenu}
                      />
                    )}
                  </div>
                </div>
              </div>
            );
          }}
        />
      )}

      {deleting && resource !== "collections" && (
        <TaxonomyDeleteDialog
          key={deleting.id}
          resource={resource}
          singular={meta.singular}
          row={deleting}
          tree={tree.data}
          onClose={() => setDeleting(null)}
          onDeleted={(result) => void handleDeleted(result)}
        />
      )}

      {editing && (
        <TaxonomyEditorDrawer
          key={`${resource}-${editing.id}-${editing.defaultParentId ?? "root"}`}
          id={editing.id}
          defaultParentId={editing.defaultParentId}
          defaultParentName={editing.defaultParentName}
          resource={resource}
          permissions={permissions}
          tree={tree.data}
          treeError={tree.error}
          mediaMap={mediaMap}
          reloadTree={() => tree.refetch()}
          onClose={() => setEditing(null)}
          onSaved={async (savedMeta) => {
            const picked = savedMeta?.pickedMedia;
            if (
              picked &&
              picked.purpose !== "evidence" &&
              picked.mimeType.startsWith("image/") &&
              !picked.urlExpiresAt &&
              isSafeMediaUrl(picked.url)
            ) {
              runtime.queries.setQueryData<ReadonlyMap<string, CatalogMediaThumb>>(
                CATALOG_MEDIA_MAP_KEY,
                (prev) => {
                  const next = new Map(prev ?? []);
                  const width = Number(picked.width);
                  const height = Number(picked.height);
                  next.set(picked.id, {
                    id: picked.id,
                    url: picked.url,
                    alt: picked.defaultAlt?.trim() ?? "",
                    ...(Number.isFinite(width) && width > 0 ? { width } : {}),
                    ...(Number.isFinite(height) && height > 0 ? { height } : {})
                  });
                  return next;
                }
              );
            }

            if (isCategories) {
              const targetParent = savedMeta?.parentId ?? editing.defaultParentId;
              if (targetParent) {
                setForceExpandedIds(new Set([targetParent]));
              }
            }

            const isNew = editing.id === "new";
            await refreshCatalog();
            setEditing(null);
            toast.success(
              isNew
                ? `Đã tạo ${meta.singular.toLowerCase()} mới`
                : `Đã lưu cập nhật ${meta.singular.toLowerCase()}`
            );
          }}
        />
      )}
    </div>
  );
}

function TaxonomyEditorDrawer({
  id,
  defaultParentId,
  defaultParentName,
  resource,
  permissions,
  tree,
  treeError,
  mediaMap,
  reloadTree,
  onClose,
  onSaved
}: {
  id: string;
  defaultParentId?: string;
  defaultParentName?: string;
  resource: CatalogResource;
  permissions: string[];
  tree?: CatalogRow[];
  treeError: unknown;
  mediaMap?: ReadonlyMap<string, CatalogMediaThumb>;
  reloadTree: () => Promise<unknown>;
  onClose: () => void;
  onSaved: (meta?: SaveResultMeta) => Promise<void>;
}) {
  const runtime = useAdmin();
  const toast = useToast();
  const api = useMemo(() => new CatalogApi(runtime.api), [runtime.api]);
  const meta = RESOURCE_META[resource];

  const [warnings, setWarnings] = useState<string[]>([]);
  const [reloadError, setReloadError] = useState<unknown>();
  const [reorderPending, setReorderPending] = useState(false);
  const [productsDirty, setProductsDirty] = useState(false);
  const [formDirty, setFormDirty] = useState(false);
  const [pickedMedia, setPickedMedia] = useState<MediaAsset | null>(null);
  const [publishDialogOpen, setPublishDialogOpen] = useState(false);
  const [publishDialogError, setPublishDialogError] = useState<unknown>();
  const [discardCloseOpen, setDiscardCloseOpen] = useState(false);
  const [reloadConflictOpen, setReloadConflictOpen] = useState(false);
  const [reloadConflictBusy, setReloadConflictBusy] = useState(false);

  const relatedEditing = useRef(false);
  const metadataBusy = useRef(false);
  const conflictFormRef = useRef<UseFormReturn<Values> | null>(null);
  const conflictReloadRef = useRef<(() => Promise<Values>) | null>(null);

  const detailKey = ["catalog", "detail", resource, id];
  const query = useQuery({
    queryKey: detailKey,
    queryFn: ({ signal }) => api.get(resource, id, signal),
    enabled: id !== "new",
    refetchOnWindowFocus: false,
    refetchOnReconnect: false
  });

  const publish = useMutation({
    mutationFn: async (row: CatalogRow) => {
      if (resource !== "materials" && resource !== "artisans") return;
      const result = await api.publish(resource, row.id, row.rowVersion);
      setWarnings(
        result.warnings.map(
          (w) =>
            `Nội dung có ${w.actualWords} từ; khuyến nghị ${w.recommendedWords} từ. Đây là cảnh báo chất lượng, nội dung đã được xuất bản.`
        )
      );
      if (result.warnings.length > 0) {
        toast.warning(
          `Đã xuất bản ${meta.singular.toLowerCase()} với cảnh báo`,
          result.warnings.map((w) => `${w.actualWords}/${w.recommendedWords} từ`).join(" · ")
        );
      } else {
        toast.success(`Đã xuất bản ${meta.singular.toLowerCase()} thành công`);
      }
      runtime.queries.setQueryData(detailKey, {
        ...row,
        status: result.status,
        rowVersion: result.rowVersion
      });
      await Promise.all([
        runtime.queries.invalidateQueries({ queryKey: ["catalog", resource] }),
        runtime.queries.invalidateQueries({ queryKey: ["product-references", resource] })
      ]);
      return result;
    }
  });

  const row = query.data;
  const writable = permissions.includes("catalog.write");

  const requestClose = () => {
    if (reorderPending || publish.isPending || metadataBusy.current || reloadConflictBusy) return;
    if (formDirty || productsDirty || relatedEditing.current) {
      setDiscardCloseOpen(true);
      return;
    }
    onClose();
  };

  const executeConflictReload = async (
    form: UseFormReturn<Values>,
    reloadFn: () => Promise<Values>
  ) => {
    try {
      setReloadConflictBusy(true);
      form.reset(await reloadFn());
      publish.reset();
      setReloadError(undefined);
      setReloadConflictOpen(false);
      toast.info("Đã tải lại phiên bản mới nhất");
    } catch (err) {
      setReloadError(err);
      setReloadConflictOpen(false);
    } finally {
      setReloadConflictBusy(false);
    }
  };

  const statusBadge = row
    ? CATALOG_STATUS_BADGE[row.status] ?? {
        label: statuses[row.status] ?? row.status,
        tone: "neu" as const
      }
    : null;

  const drawerTitle =
    id === "new"
      ? `Thêm ${meta.singular} mới`
      : row?.name || `Chỉnh sửa ${meta.singular}`;
  const drawerSubtitle =
    id === "new"
      ? defaultParentId && defaultParentName
        ? `Tạo danh mục con trong «${defaultParentName}»`
        : `Thiết lập thông tin và cấu hình SEO cho ${meta.singular}.`
      : row?.slug
        ? `${meta.seoPrefix}${row.slug}`
        : undefined;

  const renderBody = () => {
    if (id !== "new" && query.isPending) {
      return <PanelLoading label="Đang tải thông tin…" rows={5} />;
    }

    if (id !== "new" && query.isError && !query.data) {
      return (
        <div className="space-y-3">
          <FormErrorBanner
            error={query.error}
            onReload={() => {
              void query.refetch();
            }}
            reloadLabel="Thử tải lại"
          />
          <Button variant="outline" size="md" onClick={onClose}>
            Đóng
          </Button>
        </div>
      );
    }

    if (resource === "categories" && !tree) {
      return (
        <div className="space-y-3">
          {treeError ? (
            <FormErrorBanner
              error={treeError}
              onReload={() => {
                void reloadTree();
              }}
              reloadLabel="Thử tải cây lại"
            />
          ) : (
            <PanelLoading label="Đang tải cây danh mục đầy đủ…" rows={5} />
          )}
          <Button variant="outline" size="md" onClick={onClose}>
            Đóng
          </Button>
        </div>
      );
    }

    const fields = taxonomyFields(resource, row);
    const initial = taxonomyValues(resource, row);

    if (resource === "categories") {
      const parents: CatalogFormField = {
        name: "parentId",
        label: "Danh mục cha",
        type: "select",
        hint: "Tối đa 3 cấp; không chọn chính mình hoặc nhánh con.",
        options: [
          ["", "Không có (cấp gốc)"],
          ...(tree ?? [])
            .filter((x) => validParent(tree ?? [], row?.id ?? "new", x.id))
            .map((x) => [x.id, categoryPath(x, tree ?? [])] as const)
        ]
      };
      fields.splice(3, 0, parents);
      initial.parentId = row?.parentId ?? defaultParentId ?? "";
    }

    const reload = async () => {
      if (id === "new") return initial;
      const r = await query.refetch();
      if (r.error) throw r.error;
      return taxonomyValues(resource, r.data);
    };

    const canPublish =
      Boolean(row) &&
      (resource === "materials" || resource === "artisans") &&
      permissions.includes("catalog.publish") &&
      row?.status !== "published";

    return (
      <div className="space-y-4">
        {warnings.map((w, index) => (
          <Alert
            key={index}
            tone="warn"
            role="status"
            title="Cảnh báo chất lượng nội dung"
          >
            {w}
          </Alert>
        ))}

        <FormErrorBanner error={query.error} />

        <CatalogForm
          fields={fields}
          initial={initial}
          kind={resource}
          row={row}
          writable={writable}
          relatedDirty={productsDirty}
          locked={reorderPending || publish.isPending}
          isRelatedEditing={() => relatedEditing.current}
          onBusyChange={(busy) => {
            metadataBusy.current = busy;
          }}
          onDirtyChange={setFormDirty}
          lockMessage={
            reorderPending
              ? "Đang lưu danh sách sản phẩm. Vui lòng chờ trước khi sửa thông tin."
              : "Đang xuất bản. Vui lòng chờ trước khi sửa thông tin."
          }
          onCancel={onClose}
          onReload={id === "new" ? undefined : reload}
          onSave={async (values) => {
            const optional = (key: string) => String(values[key] ?? "") || null;
            const body = {
              name: String(values.name),
              ...(values.slug ? { slug: String(values.slug) } : {}),
              rowVersion: row?.rowVersion,
              ...(values.status !== row?.status ? { status: String(values.status) } : {}),
              seoTitle: optional("seoTitle"),
              seoDescription: optional("seoDescription"),
              focusKeyword: optional("focusKeyword"),
              robotsNoindex: Boolean(values.robotsNoindex),
              ...(values.noindexReason ? { noindexReason: String(values.noindexReason) } : {})
            };

            // The picture's description belongs to the image itself, so it is saved first; saving the item refreshes the shop.
            const mediaId = optional("mediaId");
            let picked = pickedMedia;
            if (mediaId && typeof values.mediaAlt === "string") {
              const described = await api.describeMedia(mediaId, values.mediaAlt.trim() || null);
              if (picked?.id === mediaId) picked = { ...picked, defaultAlt: described.defaultAlt };
              runtime.queries.setQueryData<ReadonlyMap<string, CatalogMediaThumb>>(CATALOG_MEDIA_MAP_KEY, (prev) => {
                const current = prev?.get(mediaId);
                return current ? new Map(prev).set(mediaId, { ...current, alt: described.defaultAlt ?? "" }) : prev;
              });
            }

            const changed = String(values.content) !== String(initial.content);
            const bodyChanged = String(values.body) !== String(initial.body);
            let savedParentId: string | null | undefined;

            if (resource === "artisans") {
              const saved = await api.save(
                resource,
                {
                  ...body,
                  title: optional("title"),
                  portraitMediaId: optional("mediaId"),
                  ...(changed ? { bioHtml: paragraphHtml(String(values.content)), bioJson: null } : {})
                },
                row?.id
              );
              runtime.queries.setQueryData(["catalog", "detail", resource, saved.id], saved);
            } else if (resource === "materials") {
              const saved = await api.save(
                resource,
                {
                  ...body,
                  kind: String(values.kind),
                  skuCode: optional("skuCode"),
                  summary: optional("summary"),
                  sortOrder: Number(values.sortOrder),
                  coverMediaId: optional("mediaId"),
                  ...(changed
                    ? { descriptionHtml: paragraphHtml(String(values.content)), descriptionJson: null }
                    : {})
                },
                row?.id
              );
              runtime.queries.setQueryData(["catalog", "detail", resource, saved.id], saved);
            } else {
              const shared = {
                ...body,
                sortOrder: Number(values.sortOrder),
                coverMediaId: optional("mediaId"),
                ...(changed ? { descriptionHtml: paragraphHtml(String(values.content)) } : {}),
                ...(bodyChanged
                  ? { bodyHtml: paragraphHtml(String(values.body)), bodyJson: null }
                  : {})
              };

              if (resource === "categories") {
                const parentId = optional("parentId");
                if (!validParent(tree ?? [], row?.id ?? "new", parentId)) {
                  throw new ApiError(400, {
                    code: "validation_failed",
                    errors: { parentId: ["Danh mục cha tạo vòng hoặc vượt 3 cấp."] }
                  });
                }
                const saved = await api.save(resource, { ...shared, parentId }, row?.id);
                savedParentId = parentId;
                runtime.queries.setQueryData(["catalog", "detail", resource, saved.id], saved);
              } else {
                const saved = await api.save(resource, shared, row?.id);
                runtime.queries.setQueryData(["catalog", "detail", resource, saved.id], saved);
                if (row) {
                  // A successful PATCH proves the previous aggregate version was current.
                  // Only advance a relation snapshot that was read at that same version.
                  runtime.queries.setQueryData<Relations>(collectionProductsKey(row.id), (old) =>
                    old?.rowVersion === row.rowVersion
                      ? { ...old, rowVersion: saved.rowVersion }
                      : old
                  );
                  await Promise.all([
                    runtime.queries.invalidateQueries({ queryKey: ["catalog", resource] }),
                    runtime.queries.invalidateQueries({
                      queryKey: ["product-references", resource]
                    })
                  ]);
                  toast.success(`Đã lưu cập nhật ${meta.singular.toLowerCase()}`);
                  return taxonomyValues(resource, saved);
                }
              }
            }

            await onSaved({ parentId: savedParentId, pickedMedia: picked });
          }}
          seoExtra={(form) => (
            <TaxonomySeoBlock
              form={form}
              resource={resource}
              row={row}
              pickedMedia={pickedMedia}
              mediaMap={mediaMap}
            />
          )}
          footer={(dirty, pending, form) => {
            if (!canPublish && !(row && resource === "collections")) return null;
            return (
              <>
                {canPublish && row && (
                  <>
                    <SectionCard>
                      <SectionCardHeader>
                        <div className="flex items-center gap-2">
                          <UserRound size={15} className="text-[var(--primary)]" aria-hidden="true" />
                          <h3 className="text-[14px] font-semibold text-[var(--fg)]">
                            Xuất bản nội dung
                          </h3>
                        </div>
                        <Button
                          variant="primary"
                          size="sm"
                          disabled={
                            dirty ||
                            pending ||
                            publish.isPending ||
                            isConcurrencyConflict(publish.error)
                          }
                          onClick={() => {
                            setPublishDialogError(undefined);
                            setPublishDialogOpen(true);
                          }}
                        >
                          <Send size={13} aria-hidden="true" />
                          <span>Xuất bản</span>
                        </Button>
                      </SectionCardHeader>
                      <SectionCardBody className="space-y-3">
                        <p className="text-[12.5px] text-[var(--muted)]">
                          Lưu các thay đổi trước khi xuất bản. Nội dung sau khi xuất bản sẽ hiển thị công khai trên website.
                        </p>

                        {isConcurrencyConflict(publish.error) && (
                          <Alert
                            tone="bad"
                            role="alert"
                            action={
                              <Button
                                variant="outline"
                                size="sm"
                                onClick={() => {
                                  if (dirty) {
                                    conflictFormRef.current = form;
                                    conflictReloadRef.current = reload;
                                    setReloadConflictOpen(true);
                                    return;
                                  }
                                  void executeConflictReload(form, reload);
                                }}
                              >
                                Tải bản mới để xuất bản
                              </Button>
                            }
                          >
                            Dữ liệu đã thay đổi; tải bản mới trước khi xuất bản.
                          </Alert>
                        )}

                        <FormErrorBanner error={reloadError} />
                      </SectionCardBody>
                    </SectionCard>

                    <ConfirmDialog
                      open={publishDialogOpen}
                      onOpenChange={(nextOpen) => {
                        if (!publish.isPending) {
                          setPublishDialogOpen(nextOpen);
                          if (!nextOpen) setPublishDialogError(undefined);
                        }
                      }}
                      title="Xuất bản nội dung này?"
                      confirmLabel="Xác nhận xuất bản"
                      cancelLabel="Quay lại"
                      busy={publish.isPending}
                      description={
                        <div className="space-y-3">
                          <p>Nội dung sẽ hiển thị công khai. Cảnh báo số từ không chặn xuất bản.</p>
                          <FormErrorBanner error={publishDialogError} />
                        </div>
                      }
                      onConfirm={async () => {
                        if (isConcurrencyConflict(publish.error)) {
                          setPublishDialogError(publish.error);
                          return;
                        }
                        try {
                          setPublishDialogError(undefined);
                          const result = await publish.mutateAsync(row);
                          if (result) {
                            form.resetField("status", { defaultValue: result.status });
                          }
                          setPublishDialogOpen(false);
                        } catch (err) {
                          setPublishDialogError(err);
                          toast.error(
                            "Không thể xuất bản",
                            "Kiểm tra lại điều kiện xuất bản trong hộp thoại."
                          );
                        }
                      }}
                    />
                  </>
                )}

                {row && resource === "collections" && (
                  <CollectionProducts
                    id={row.id}
                    parentVersion={row.rowVersion}
                    writable={writable}
                    disabled={dirty || pending}
                    disabledReason={
                      dirty
                        ? "Hãy lưu hoặc hủy thay đổi thông tin trước khi sắp xếp sản phẩm."
                        : "Thông tin đang được xử lý. Chưa thể sắp xếp sản phẩm."
                    }
                    isMetadataBusy={() => metadataBusy.current}
                    onDirtyChange={(isEditing) => {
                      relatedEditing.current = isEditing;
                      setProductsDirty(isEditing);
                    }}
                    onPendingChange={setReorderPending}
                    onReloadMetadata={async () => {
                      form.reset(await reload());
                    }}
                    onSaved={(result) => {
                      runtime.queries.setQueryData<CatalogRow>(detailKey, (old) =>
                        old ? { ...old, rowVersion: result.rowVersion } : old
                      );
                    }}
                  />
                )}
              </>
            );
          }}
        >
          {(form) => (
            <FormMediaField
              form={form}
              label={meta.mediaLabel}
              disabled={!writable || reorderPending || publish.isPending || productsDirty}
              pickedMedia={pickedMedia}
              mediaMap={mediaMap}
              onPick={setPickedMedia}
              canMutate={() =>
                !relatedEditing.current && !metadataBusy.current && !reorderPending
              }
            />
          )}
        </CatalogForm>
      </div>
    );
  };

  return (
    <>
      <Modal
        open
        onOpenChange={(nextOpen) => {
          if (!nextOpen) requestClose();
        }}
        size="xl"
        title={drawerTitle}
        subtitle={drawerSubtitle}
        badge={
          statusBadge ? (
            <StatusBadge label={statusBadge.label} tone={statusBadge.tone} />
          ) : undefined
        }
      >
        {renderBody()}
      </Modal>

      <ConfirmDialog
        open={discardCloseOpen}
        onOpenChange={setDiscardCloseOpen}
        title="Bỏ các thay đổi chưa lưu?"
        description="Bạn đang có chỉnh sửa chưa được lưu. Đóng bảng này sẽ hủy các thay đổi đó."
        confirmLabel="Bỏ thay đổi"
        cancelLabel="Tiếp tục sửa"
        tone="danger"
        onConfirm={() => {
          setDiscardCloseOpen(false);
          onClose();
        }}
      />

      <ConfirmDialog
        open={reloadConflictOpen}
        onOpenChange={(nextOpen) => {
          if (!reloadConflictBusy) setReloadConflictOpen(nextOpen);
        }}
        title="Tải bản mới và bỏ thay đổi chưa lưu?"
        description="Dữ liệu trên máy chủ đã thay đổi. Tải bản mới sẽ thay thế các chỉnh sửa chưa lưu hiện tại."
        confirmLabel="Tải bản mới"
        cancelLabel="Quay lại"
        tone="danger"
        busy={reloadConflictBusy}
        onConfirm={async () => {
          if (conflictFormRef.current && conflictReloadRef.current) {
            await executeConflictReload(conflictFormRef.current, conflictReloadRef.current);
          } else {
            setReloadConflictOpen(false);
          }
        }}
      />
    </>
  );
}

function FormMediaField({
  form,
  label,
  disabled,
  pickedMedia,
  mediaMap,
  onPick,
  canMutate
}: {
  form: UseFormReturn<Values>;
  label: string;
  disabled: boolean;
  pickedMedia: MediaAsset | null;
  mediaMap?: ReadonlyMap<string, CatalogMediaThumb>;
  onPick: (asset: MediaAsset | null) => void;
  canMutate: () => boolean;
}) {
  const mediaId = String(useWatch({ control: form.control, name: "mediaId" }) ?? "");
  const matched = pickedMedia && pickedMedia.id === mediaId ? pickedMedia : null;
  const mapped = !matched && mediaId ? mediaMap?.get(mediaId) : undefined;
  const storedAlt = matched?.defaultAlt ?? mapped?.alt ?? "";
  // Undefined until somebody types, so an untouched description is never written.
  const typedAlt = useWatch({ control: form.control, name: "mediaAlt" });
  const alt = typeof typedAlt === "string" ? typedAlt : storedAlt;

  return (
    <div className="space-y-2.5">
      <MediaPicker
        label={label}
        value={mediaId}
        disabled={disabled}
        selectedUrl={matched?.url ?? mapped?.url}
        selectedLabel={storedAlt || undefined}
        onPick={(asset) => onPick(asset)}
        onChange={(nextId) => {
          if (!nextId) onPick(null);
          if (canMutate()) {
            form.setValue("mediaId", nextId, { shouldDirty: true });
            form.unregister("mediaAlt");
          }
        }}
      />
      {mediaId && (
        <FormField
          id="mediaAlt"
          label="Mô tả ảnh (ALT)"
          hint={`${Array.from(alt).length}/125 ký tự. Tả đúng thứ nhìn thấy trong ảnh, để Google và người khiếm thị hiểu.`}
        >
          <Input
            id="mediaAlt"
            maxLength={125}
            disabled={disabled}
            value={alt}
            placeholder="Ví dụ: Ấm tử sa dáng Tây Thi, đất tử nê, nhìn từ bên trái"
            onChange={(event) => {
              if (canMutate()) form.setValue("mediaAlt", event.target.value, { shouldDirty: true });
            }}
          />
        </FormField>
      )}
    </div>
  );
}

function TaxonomySeoBlock({
  form,
  resource,
  row,
  pickedMedia,
  mediaMap
}: {
  form: UseFormReturn<Values>;
  resource: CatalogResource;
  row?: CatalogRow;
  pickedMedia: MediaAsset | null;
  mediaMap?: ReadonlyMap<string, CatalogMediaThumb>;
}) {
  const meta = RESOURCE_META[resource];
  const [name, slug, seoTitle, seoDescription, robotsNoindex, mediaId] = useWatch({
    control: form.control,
    name: ["name", "slug", "seoTitle", "seoDescription", "robotsNoindex", "mediaId"]
  });

  const liveTitle = String(seoTitle || row?.resolvedSeoTitle || name || "");
  const liveDescription = String(seoDescription || row?.resolvedSeoDescription || "");
  const liveSlug = String(slug || row?.slug || "");
  const livePath = liveSlug ? `${meta.seoPrefix}${liveSlug}` : meta.seoPrefix;
  const currentMediaId = String(mediaId ?? "");
  const matchedMedia = pickedMedia && pickedMedia.id === currentMediaId ? pickedMedia : null;
  const mappedMedia = !matchedMedia && currentMediaId ? mediaMap?.get(currentMediaId) : undefined;

  // Existing items use SeoPageCheckPanel (which provides score, issues, and a single live SERP + OG preview).
  if (row?.id) {
    return (
      <SeoPageCheckPanel
        entityType={meta.seoType}
        entityId={row.id}
        rowVersion={row.rowVersion}
        livePreview={{
          title: liveTitle,
          description: liveDescription,
          path: liveSlug ? livePath : undefined,
          imageUrl: matchedMedia?.url ?? mappedMedia?.url ?? null,
          imageAlt: matchedMedia?.defaultAlt ?? (mappedMedia?.alt || null),
          ogType: "website"
        }}
      />
    );
  }

  // New items display a single crisp live Google SERP preview (zero duplicate preview).
  const titleChars = Array.from(liveTitle).length;
  const descChars = Array.from(liveDescription).length;

  return (
    <section
      aria-label="Xem trước kết quả tìm kiếm Google"
      className="space-y-2.5 rounded-[var(--radius)] border border-[var(--border)] bg-[var(--canvas)]/70 p-3.5"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-[11.5px] font-semibold uppercase tracking-wide text-[var(--muted)]">
          Xem trước Google (SERP)
        </span>
        <div className="flex flex-wrap items-center gap-1.5 text-[11.5px] text-[var(--muted)] tabular-nums">
          <span>Tiêu đề: {titleChars}/60</span>
          <span aria-hidden="true">·</span>
          <span>Mô tả: {descChars}/160</span>
          {Boolean(robotsNoindex) && <Badge tone="warn">Noindex</Badge>}
        </div>
      </div>

      <div className="space-y-1 rounded-[var(--radius-md)] border border-[var(--border-soft)] bg-[var(--bg)] p-3">
        <p className="truncate text-[12px] text-[var(--ok-fg)]">
          {resolveStorePublicBaseUrl()}{livePath}
        </p>
        <p className="line-clamp-2 text-[15.5px] font-medium leading-snug text-[var(--info-fg)]">
          {liveTitle || "Tiêu đề trang sẽ hiển thị tại đây"}
        </p>
        <p className="line-clamp-2 text-[13px] leading-relaxed text-[var(--fg-2)]">
          {liveDescription || "Lưu để xem mô tả mặc định từ hệ thống hoặc nhập mô tả SEO riêng."}
        </p>
      </div>

      <p className="text-[12px] text-[var(--muted)]">
        Lưu bản ghi để hệ thống chấm điểm SEO đầy đủ (BR-SEO-61).
      </p>
    </section>
  );
}

function taxonomyValues(resource: CatalogResource, row?: CatalogRow): Values {
  const initial = defaults(taxonomyFields(resource, row), row);
  initial.content = plainText((resource === "artisans" ? row?.bioHtml : row?.descriptionHtml) ?? null);
  initial.body = plainText(row?.bodyHtml ?? null);
  initial.mediaId = (resource === "artisans" ? row?.portraitMediaId : row?.coverMediaId) ?? "";
  if (resource === "categories") initial.parentId = row?.parentId ?? "";
  return initial;
}
