"use client";

import {
  memo,
  useCallback,
  useEffect,
  useMemo,
  useState,
  type MouseEvent as ReactMouseEvent
} from "react";
import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import {
  ArrowRight,
  ChevronDown,
  ChevronRight,
  ChevronsDownUp,
  ChevronsUpDown,
  CornerDownRight,
  Eye,
  FolderTree,
  Pencil,
  Plus,
  RefreshCw,
  Search,
  SlidersHorizontal,
  Sparkles,
  Trash2,
  X
} from "lucide-react";
import {
  CatalogApi,
  type AttributeRow,
  type CatalogResource,
  type CatalogRow,
  type TypeRow
} from "../../lib/catalog-api";
import { plainText, statuses } from "../../lib/catalog-forms";
import { cn } from "../../lib/cn";
import { useAdmin } from "../providers";
import {
  Badge,
  Button,
  CATALOG_STATUS_BADGE,
  CopyableText,
  EmptyState,
  FormErrorBanner,
  RowContextMenu,
  RowContextMenuButton,
  SectionCard,
  Select,
  StatusBadge,
  useRowContextMenu,
  type RowContextMenuItem
} from "../ui/index";
import { ResourceThumbnail, type CatalogMediaThumb } from "./catalog-media-map";

export interface CategoryTreeNode {
  readonly row: CatalogRow;
  readonly depth: 1 | 2 | 3;
  readonly children: readonly CategoryTreeNode[];
  readonly directCount: number;
  readonly descendantCount: number;
}

export interface FilteredCategoryTreeNode {
  readonly row: CatalogRow;
  readonly depth: 1 | 2 | 3;
  readonly children: readonly FilteredCategoryTreeNode[];
  readonly directCount: number;
  readonly descendantCount: number;
  readonly matchedSelf: boolean;
  readonly matchedDescendant: boolean;
}

interface CategoryNodeMeta {
  readonly row: CatalogRow;
  readonly depth: 1 | 2 | 3;
  readonly breadcrumb: string;
  readonly rootName: string;
}

interface VisibleDirectoryItem {
  readonly node: FilteredCategoryTreeNode;
  readonly hasChildren: boolean;
  readonly isExpanded: boolean;
}

function compareCategoryRows(a: CatalogRow, b: CatalogRow): number {
  const orderDiff = Number(a.sortOrder ?? 0) - Number(b.sortOrder ?? 0);
  if (orderDiff !== 0) return orderDiff;
  return a.name.localeCompare(b.name, "vi");
}

export function normalizeSearchText(value: string): string {
  return value
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[đĐ]/g, "d")
    .toLowerCase()
    .trim();
}

export function buildCategoryTree(rows: readonly CatalogRow[]): CategoryTreeNode[] {
  if (!rows.length) return [];

  const byId = new Map<string, CatalogRow>();
  for (const row of rows) {
    byId.set(row.id, row);
  }

  const childrenByParent = new Map<string, CatalogRow[]>();
  const rootRows: CatalogRow[] = [];

  for (const row of rows) {
    const parentId = row.parentId;
    if (parentId && parentId !== row.id && byId.has(parentId)) {
      const list = childrenByParent.get(parentId);
      if (list) list.push(row);
      else childrenByParent.set(parentId, [row]);
    } else {
      rootRows.push(row);
    }
  }

  rootRows.sort(compareCategoryRows);
  for (const list of childrenByParent.values()) {
    list.sort(compareCategoryRows);
  }

  const visited = new Set<string>();

  const buildNode = (row: CatalogRow, depth: number): CategoryTreeNode => {
    visited.add(row.id);
    const clampedDepth = Math.min(3, Math.max(1, depth)) as 1 | 2 | 3;
    const rawChildren = childrenByParent.get(row.id) ?? [];
    const builtChildren: CategoryTreeNode[] = [];

    for (const child of rawChildren) {
      if (visited.has(child.id)) continue;
      builtChildren.push(buildNode(child, clampedDepth + 1));
    }

    const descendantCount = builtChildren.reduce(
      (sum, child) => sum + 1 + child.descendantCount,
      0
    );

    return {
      row,
      depth: clampedDepth,
      children: builtChildren,
      directCount: builtChildren.length,
      descendantCount
    };
  };

  const roots: CategoryTreeNode[] = [];
  for (const root of rootRows) {
    if (visited.has(root.id)) continue;
    roots.push(buildNode(root, 1));
  }

  // Safeguard: attach any rows trapped in a parent cycle safely at root level.
  const remaining = rows.filter((row) => !visited.has(row.id)).sort(compareCategoryRows);
  for (const orphan of remaining) {
    if (visited.has(orphan.id)) continue;
    roots.push(buildNode(orphan, 1));
  }

  return roots;
}

export function filterCategoryTree(
  roots: readonly CategoryTreeNode[],
  normalizedQuery: string,
  statusFilter: string
): FilteredCategoryTreeNode[] {
  const hasFilter = Boolean(normalizedQuery || statusFilter);

  const visit = (node: CategoryTreeNode): FilteredCategoryTreeNode | null => {
    if (!hasFilter) {
      return {
        ...node,
        children: node.children.map((child) => visit(child)!),
        matchedSelf: true,
        matchedDescendant: false
      };
    }

    const matchesQuery =
      !normalizedQuery ||
      normalizeSearchText(node.row.name).includes(normalizedQuery) ||
      normalizeSearchText(node.row.slug).includes(normalizedQuery);
    const matchesStatus = !statusFilter || node.row.status === statusFilter;
    const matchedSelf = matchesQuery && matchesStatus;

    const filteredChildren: FilteredCategoryTreeNode[] = [];
    for (const child of node.children) {
      const matchedChild = visit(child);
      if (matchedChild) filteredChildren.push(matchedChild);
    }

    const matchedDescendant = filteredChildren.length > 0;
    if (!matchedSelf && !matchedDescendant) return null;

    return {
      ...node,
      children: filteredChildren,
      matchedSelf,
      matchedDescendant
    };
  };

  const result: FilteredCategoryTreeNode[] = [];
  for (const root of roots) {
    const filtered = visit(root);
    if (filtered) result.push(filtered);
  }
  return result;
}

function collectBranchIds(nodes: readonly CategoryTreeNode[], acc: string[] = []): string[] {
  for (const node of nodes) {
    if (node.children.length > 0) {
      acc.push(node.row.id);
      collectBranchIds(node.children, acc);
    }
  }
  return acc;
}

function buildNodeMetaMap(roots: readonly CategoryTreeNode[]): Map<string, CategoryNodeMeta> {
  const map = new Map<string, CategoryNodeMeta>();

  const walk = (
    node: CategoryTreeNode,
    path: readonly string[],
    rootName: string
  ) => {
    const nextPath = [...path, node.row.name];
    map.set(node.row.id, {
      row: node.row,
      depth: node.depth,
      breadcrumb: nextPath.join(" › "),
      rootName
    });
    for (const child of node.children) {
      walk(child, nextPath, rootName);
    }
  };

  for (const root of roots) {
    walk(root, [], root.row.name);
  }

  return map;
}

function findDefaultSelectedId(roots: readonly CategoryTreeNode[]): string | null {
  for (const root of roots) {
    if (root.children.length > 0) {
      return root.children[0]!.row.id;
    }
  }
  return roots[0]?.row.id ?? null;
}

function flattenVisibleDirectory(
  nodes: readonly FilteredCategoryTreeNode[],
  collapsedIds: ReadonlySet<string>,
  filtering: boolean,
  acc: VisibleDirectoryItem[] = []
): VisibleDirectoryItem[] {
  for (const node of nodes) {
    const hasChildren = node.children.length > 0;
    const isExpanded = filtering || !collapsedIds.has(node.row.id);
    acc.push({ node, hasChildren, isExpanded });
    if (hasChildren && isExpanded) {
      flattenVisibleDirectory(node.children, collapsedIds, filtering, acc);
    }
  }
  return acc;
}

function resolveStatusBadge(status: string) {
  return (
    CATALOG_STATUS_BADGE[status] ?? {
      label: statuses[status] ?? status,
      tone: "neu" as const
    }
  );
}

function applyExpandedOverrides(
  ids: ReadonlySet<string>,
  expandedOverrides: ReadonlySet<string> | undefined,
  parentById: ReadonlyMap<string, string | null>
): ReadonlySet<string> {
  if (!expandedOverrides || expandedOverrides.size === 0 || ids.size === 0) {
    return ids;
  }

  let changed = false;
  const next = new Set(ids);
  for (const targetId of expandedOverrides) {
    let cursor: string | null | undefined = targetId;
    const seen = new Set<string>();
    while (cursor && !seen.has(cursor)) {
      seen.add(cursor);
      if (next.delete(cursor)) changed = true;
      cursor = parentById.get(cursor);
    }
  }
  return changed ? next : ids;
}

/** The type named like the root category: "Chén" is "Chén/Ly", "Ấm Tử Sa 135" is "Ấm tử sa", but "Trầm" is not "Xông trầm". */
export function matchProductTypeByName<T extends { name: string }>(types: readonly T[], rootName: string): T | null {
  const words = (value: string) => `${normalizeSearchText(value).replace(/[^a-z0-9]+/g, " ").trim()} `;
  const root = words(rootName);
  if (root === " ") return null;
  return (
    types.find((item) => words(item.name) === root) ??
    types.find((item) => root.startsWith(words(item.name)) || words(item.name).startsWith(root)) ??
    null
  );
}

function formatAttributeDataType(attribute: AttributeRow): string {
  const unit = attribute.unit?.trim();
  switch (attribute.dataType) {
    case "number":
      return unit ? `Số · ${unit}` : "Số";
    case "dimensions":
      return unit ? `Kích thước · ${unit}` : "Kích thước";
    case "option":
      return "Lựa chọn";
    case "boolean":
      return "Có / Không";
    case "text":
      return "Văn bản";
    default:
      return attribute.dataType;
  }
}

function formatAttributeFlags(attribute: AttributeRow): string {
  const flags: string[] = [];
  if (attribute.isRequiredForPublish) flags.push("Bắt buộc");
  if (attribute.isVariantAxis) flags.push("Trục biến thể");
  if (attribute.isFilterable) flags.push("Bộ lọc");
  if (flags.length === 0) {
    flags.push(attribute.scope === "variant" ? "Biến thể" : "Sản phẩm");
  }
  return flags.join(" · ");
}

function countHtmlWords(html: string | null | undefined): number {
  if (!html) return 0;
  const text =
    typeof DOMParser !== "undefined"
      ? plainText(html)
      : html.replace(/<[^>]+>/g, " ");
  const words = text.trim().split(/\s+/).filter(Boolean);
  return words.length;
}

const BR_SEO_35_MIN_WORDS = 400;

const STATUS_FILTER_OPTIONS = [
  { value: "", label: "Tất cả trạng thái" },
  { value: "visible", label: statuses.visible ?? "Hiển thị" },
  { value: "hidden", label: statuses.hidden ?? "Ẩn" }
] as const;

interface CategoryDirectoryRowProps {
  readonly node: FilteredCategoryTreeNode;
  readonly hasChildren: boolean;
  readonly isExpanded: boolean;
  readonly isSelected: boolean;
  readonly media?: CatalogMediaThumb;
  readonly writable: boolean;
  readonly filtering: boolean;
  readonly onSelect: (id: string) => void;
  readonly onToggleNode: (id: string) => void;
  readonly onEdit: (id: string) => void;
  readonly onAddChild: (parent: CatalogRow) => void;
  readonly onContextMenu: (
    event: ReactMouseEvent<HTMLDivElement>,
    node: FilteredCategoryTreeNode
  ) => void;
  readonly onOpenMenu: (anchor: HTMLElement, node: FilteredCategoryTreeNode) => void;
}

const CategoryDirectoryRow = memo(function CategoryDirectoryRow({
  node,
  hasChildren,
  isExpanded,
  isSelected,
  media,
  writable,
  filtering,
  onSelect,
  onToggleNode,
  onEdit,
  onAddChild,
  onContextMenu,
  onOpenMenu
}: CategoryDirectoryRowProps) {
  const { row, depth, descendantCount } = node;
  const badge = resolveStatusBadge(row.status);
  const dimmed = filtering && !node.matchedSelf && node.matchedDescendant;

  const indentClass =
    depth === 1 ? "ml-0" : depth === 2 ? "ml-3 sm:ml-7" : "ml-6 sm:ml-14";
  const thumbSize = depth === 1 ? 28 : depth === 2 ? 26 : 24;
  const nameClass =
    depth === 1
      ? "text-[13.5px] font-semibold text-[var(--fg)]"
      : depth === 2
        ? "text-[13px] font-medium text-[var(--fg)]"
        : "text-[12.5px] font-medium text-[var(--fg-2)]";

  return (
    <div
      onClick={() => onSelect(row.id)}
      onDoubleClick={() => onEdit(row.id)}
      onContextMenu={(event) => onContextMenu(event, node)}
      data-selected={isSelected ? "true" : undefined}
      className={cn(
        "group/row flex min-w-0 cursor-pointer flex-wrap items-center justify-between gap-x-2.5 gap-y-2 rounded-[10px] border px-2.5 py-2 transition-colors sm:flex-nowrap sm:px-3",
        indentClass,
        isSelected
          ? "border-[var(--primary-border)] bg-[var(--primary-soft)]/55 shadow-[0_1px_2px_rgba(32,131,104,0.06)]"
          : "border-[var(--border-soft)] bg-[var(--canvas)]/60 hover:border-[var(--border)] hover:bg-[var(--bg)]",
        dimmed && "opacity-75"
      )}
    >
      <div className="flex w-full min-w-0 items-center gap-2 sm:w-auto sm:flex-1">
        {depth > 1 && (
          <CornerDownRight
            size={depth === 2 ? 14 : 13}
            aria-hidden="true"
            className="shrink-0 text-[var(--faint)]"
          />
        )}

        {hasChildren ? (
          <button
            type="button"
            aria-expanded={isExpanded}
            aria-label={`${isExpanded ? "Thu gọn" : "Mở rộng"} nhánh ${row.name}`}
            disabled={filtering}
            onClick={(event) => {
              event.stopPropagation();
              onToggleNode(row.id);
            }}
            className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-[6px] text-[var(--muted)] transition-colors hover:bg-[var(--accent)] hover:text-[var(--fg)] disabled:cursor-default disabled:opacity-60"
          >
            {isExpanded ? (
              <ChevronDown size={14} aria-hidden="true" />
            ) : (
              <ChevronRight size={14} aria-hidden="true" />
            )}
          </button>
        ) : depth === 1 ? (
          <span
            aria-hidden="true"
            className="inline-flex h-6 w-6 shrink-0 items-center justify-center"
          >
            <span className="h-1.5 w-1.5 rounded-full bg-[var(--border)]" />
          </span>
        ) : null}

        <ResourceThumbnail
          resource="categories"
          name={row.name}
          media={media}
          hasMediaId={Boolean(row.coverMediaId)}
          size={thumbSize}
        />

        <div className="min-w-0 flex-1">
          <div className="flex min-w-0 items-center">
            <CopyableText
              value={row.name}
              label="tên danh mục"
              variant="inline-hover"
              displayText={
                <button
                  type="button"
                  aria-pressed={isSelected}
                  onClick={(event) => {
                    event.stopPropagation();
                    onSelect(row.id);
                  }}
                  onDoubleClick={(event) => {
                    event.stopPropagation();
                    onEdit(row.id);
                  }}
                  className={cn(
                    "block max-w-full truncate text-left leading-5 transition-colors hover:text-[var(--primary)]",
                    nameClass
                  )}
                >
                  {row.name}
                </button>
              }
            />
          </div>

          <div className="mt-0.5 flex min-w-0 flex-wrap items-center gap-x-2 gap-y-0.5">
            <div className="min-w-0 max-w-full leading-[0]">
              <CopyableText
                value={row.slug}
                displayText={`/danh-muc/${row.slug}`}
                label="slug danh mục"
                variant="code-badge"
                size="xs"
                className="min-w-0"
                tooltipText={`Bấm để sao chép slug: ${row.slug}`}
              />
            </div>

            {descendantCount > 0 && (
              <button
                type="button"
                disabled={filtering}
                onClick={(event) => {
                  event.stopPropagation();
                  onToggleNode(row.id);
                }}
                className="inline-flex shrink-0 items-center text-xs font-medium text-[var(--muted)] tabular-nums transition-colors hover:text-[var(--primary)] disabled:cursor-default disabled:hover:text-[var(--muted)]"
              >
                {descendantCount} con
              </button>
            )}

            {row.robotsNoindex && (
              <span className="inline-flex shrink-0 rounded bg-[var(--warn-bg)] px-1.5 py-px text-[10.5px] font-medium text-[var(--warn-fg)]">
                Noindex
              </span>
            )}
          </div>
        </div>
      </div>

      <div className="flex w-full min-w-0 flex-wrap items-center justify-end gap-1.5 sm:w-auto sm:shrink-0 sm:flex-nowrap">
        <StatusBadge label={badge.label} tone={badge.tone} />

        {depth < 3 && writable && (
          <button
            type="button"
            title="Thêm danh mục con"
            aria-label={`Thêm danh mục con cho ${row.name}`}
            onClick={(event) => {
              event.stopPropagation();
              onAddChild(row);
            }}
            className="inline-flex h-7 items-center gap-0.5 rounded-[7px] border border-transparent px-1.5 text-[11.5px] font-medium text-[var(--primary-ink)] transition-colors hover:border-[var(--primary-border)] hover:bg-[var(--primary-soft)] hover:text-[var(--primary)]"
          >
            <Plus size={13} aria-hidden="true" />
            <span className="hidden sm:inline">Con</span>
          </button>
        )}

        <button
          type="button"
          aria-label={`${writable ? "Chỉnh sửa" : "Xem"} ${row.name}`}
          onClick={(event) => {
            event.stopPropagation();
            onEdit(row.id);
          }}
          className="inline-flex h-7 items-center gap-1 rounded-[7px] border border-[var(--border)] bg-[var(--bg)] px-2 text-[11.5px] font-medium text-[var(--fg-2)] transition-colors hover:border-[var(--primary-border)] hover:bg-[var(--primary-soft)]/50 hover:text-[var(--primary-ink)]"
        >
          {writable ? (
            <Pencil size={13} aria-hidden="true" />
          ) : (
            <Eye size={13} aria-hidden="true" />
          )}
          <span className="hidden sm:inline">{writable ? "Sửa" : "Xem"}</span>
        </button>

        <RowContextMenuButton
          ariaLabel={`Tùy chọn sao chép và thao tác cho ${row.name}`}
          onOpen={(anchor) => onOpenMenu(anchor, node)}
        />
      </div>
    </div>
  );
});

interface CategoryContextAttributesCardProps {
  readonly onDelete: (row: CatalogRow) => void;
  readonly selectedMeta: CategoryNodeMeta | null;
  readonly selectedMedia?: CatalogMediaThumb;
  readonly writable: boolean;
  readonly onEdit: (id: string) => void;
  readonly onAddChild: (parent: CatalogRow) => void;
}

const CategoryContextAttributesCard = memo(function CategoryContextAttributesCard({
  selectedMeta,
  selectedMedia,
  writable,
  onEdit,
  onAddChild,
  onDelete
}: CategoryContextAttributesCardProps) {
  const { api: admin } = useAdmin();
  const api = useMemo(() => new CatalogApi(admin), [admin]);

  const typesQuery = useQuery({
    queryKey: ["catalog", "hub-types-preview"],
    queryFn: ({ signal }) => api.references({ kind: "types" }, { page: 1, pageSize: 50 }, signal),
    staleTime: 5 * 60_000,
    gcTime: 10 * 60_000,
    refetchOnWindowFocus: false
  });

  const types = useMemo(
    () => (typesQuery.data?.items ?? []) as TypeRow[],
    [typesQuery.data?.items]
  );

  const selectedId = selectedMeta?.row.id ?? "";
  const usage = useQuery({
    queryKey: ["catalog", "categories", selectedId, "usage"],
    enabled: Boolean(selectedId),
    queryFn: ({ signal }) => api.usage("categories", selectedId, signal),
    staleTime: 30_000,
    refetchOnWindowFocus: false
  }).data?.usage;

  // By name first; otherwise the type that the products in this category really have.
  const matchedType = useMemo(
    () =>
      matchProductTypeByName(types, selectedMeta?.rootName ?? "") ??
      types.find((item) => item.id === usage?.mainProductTypeId) ??
      null,
    [types, selectedMeta?.rootName, usage?.mainProductTypeId]
  );

  const attrsQuery = useQuery({
    queryKey: ["catalog", "hub-type-attrs", matchedType?.id ?? ""],
    enabled: Boolean(matchedType?.id),
    queryFn: ({ signal }) =>
      api.references(
        { kind: "attributes", typeId: matchedType!.id },
        { page: 1, pageSize: 20 },
        signal
      ),
    staleTime: 5 * 60_000,
    gcTime: 10 * 60_000,
    refetchOnWindowFocus: false
  });

  const allAttributes = useMemo(() => {
    const items = (attrsQuery.data?.items ?? []) as AttributeRow[];
    return [...items].sort((a, b) => Number(a.sortOrder ?? 0) - Number(b.sortOrder ?? 0));
  }, [attrsQuery.data?.items]);

  const totalAttributes = Number(attrsQuery.data?.totalItems ?? allAttributes.length);
  const previewAttributes = allAttributes.slice(0, 5);
  const selectedRow = selectedMeta?.row ?? null;

  return (
    <SectionCard aria-label="Thuộc tính loại sản phẩm" className="w-full min-w-0 overflow-hidden">
      <div className="flex min-w-0 items-center justify-between gap-2 border-b border-[var(--border-soft)] px-4 py-3">
        <div className="flex min-w-0 items-center gap-2">
          <SlidersHorizontal
            size={15}
            aria-hidden="true"
            className="shrink-0 text-[var(--primary)]"
          />
          <h2 className="truncate text-[14px] font-semibold text-[var(--fg)]">
            Thuộc tính loại SP
          </h2>
        </div>

        <Link
          href="/catalog/product-types"
          className="shrink-0 text-[12px] font-medium text-[var(--primary)] transition-colors hover:underline"
        >
          + Quản lý
        </Link>
      </div>

      {/* Selected Category Quick Summary */}
      {selectedRow && selectedMeta && (
        <div className="group/row border-b border-[var(--border-soft)] bg-[var(--canvas)]/45 px-4 py-3">
          <div className="flex min-w-0 items-start gap-2.5">
            <ResourceThumbnail
              resource="categories"
              name={selectedRow.name}
              media={selectedMedia}
              hasMediaId={Boolean(selectedRow.coverMediaId)}
              size={40}
            />
            <div className="min-w-0 flex-1">
              <div className="flex min-w-0 items-center gap-1.5">
                <CopyableText
                  value={selectedRow.name}
                  label="tên danh mục"
                  variant="inline-hover"
                  textClassName="text-[13.5px] font-semibold text-[var(--fg)]"
                />
                <span className="shrink-0 rounded bg-[var(--accent)] px-1.5 py-px text-[10.5px] font-medium text-[var(--fg-2)]">
                  Cấp {selectedMeta.depth}
                </span>
                {usage && (
                  <span className="shrink-0 text-[11px] text-[var(--muted)] tabular-nums">
                    {Number(usage.productCount)} sản phẩm
                  </span>
                )}
              </div>
              <p
                title={selectedMeta.breadcrumb}
                className="mt-0.5 truncate text-[11.5px] text-[var(--muted)]"
              >
                {selectedMeta.breadcrumb}
              </p>
              <div className="mt-1.5 flex min-w-0 flex-wrap items-center gap-1.5">
                <div className="min-w-0 max-w-full leading-[0]">
                  <CopyableText
                    value={selectedRow.slug}
                    displayText={`/danh-muc/${selectedRow.slug}`}
                    label="slug danh mục"
                    variant="code-badge"
                    size="xs"
                    className="min-w-0"
                  />
                </div>
                <div className="min-w-0 max-w-full leading-[0]">
                  <CopyableText
                    value={selectedRow.id}
                    displayText={`ID: ${selectedRow.id.slice(0, 8)}`}
                    label="mã danh mục"
                    variant="code-badge"
                    size="xs"
                    className="min-w-0"
                    tooltipText={`Bấm để sao chép mã danh mục: ${selectedRow.id}`}
                  />
                </div>
              </div>
            </div>
          </div>

          <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
            <Button
              variant="outline"
              size="sm"
              onClick={() => onEdit(selectedRow.id)}
            >
              {writable ? (
                <Pencil size={12} aria-hidden="true" />
              ) : (
                <Eye size={12} aria-hidden="true" />
              )}
              <span>{writable ? "Sửa" : "Xem"}</span>
            </Button>

            {selectedMeta.depth < 3 && writable && (
              <Button
                variant="ghost"
                size="sm"
                onClick={() => onAddChild(selectedRow)}
              >
                <Plus size={12} aria-hidden="true" />
                <span>Thêm con</span>
              </Button>
            )}

            {writable && (
              <Button
                variant="ghost"
                size="sm"
                aria-label={`Xóa ${selectedRow.name}`}
                onClick={() => onDelete(selectedRow)}
                className="text-[var(--muted)] hover:text-[var(--bad-fg)]"
              >
                <Trash2 size={12} aria-hidden="true" />
                <span>Xóa</span>
              </Button>
            )}
          </div>
        </div>
      )}

      {/* Matched Product Type Attributes Preview */}
      <div className="space-y-2.5 p-4">
        {typesQuery.isPending && !typesQuery.data ? (
          <div className="space-y-2" aria-busy="true" aria-label="Đang tải thuộc tính loại sản phẩm">
            <div className="h-4 w-40 animate-pulse rounded bg-[var(--accent)]" />
            {[0, 1, 2].map((index) => (
              <div
                key={index}
                className="h-12 animate-pulse rounded-[10px] border border-[var(--border-soft)] bg-[var(--canvas)]/70"
              />
            ))}
          </div>
        ) : typesQuery.isError ? (
          <p className="text-[12.5px] text-[var(--muted)]">
            Không thể tải khung thuộc tính loại sản phẩm.
          </p>
        ) : !matchedType ? (
          <p className="text-[12.5px] text-[var(--muted)]">
            {types.length === 0 ? "Chưa có loại sản phẩm nào." : "Danh mục này chưa có loại sản phẩm tương ứng, nên chưa có bộ thuộc tính riêng."}{" "}
            Tạo mới tại mục{" "}
            <Link href="/catalog/product-types" className="font-medium text-[var(--primary)] hover:underline">
              Loại SP & Thuộc tính
            </Link>
            .
          </p>
        ) : (
          <>
            <div className="flex min-w-0 flex-wrap items-center justify-between gap-2">
              <div className="flex min-w-0 flex-wrap items-center gap-1.5">
                <span className="truncate text-[12.5px] font-semibold text-[var(--fg)]">
                  Thuộc tính: {matchedType.name}
                </span>
                {matchedType.skuPrefix && (
                  <div className="min-w-0 max-w-full leading-[0]">
                    <CopyableText
                      value={matchedType.skuPrefix}
                      displayText={`SKU: ${matchedType.skuPrefix}`}
                      label="tiền tố SKU"
                      variant="code-badge"
                      tone="tea"
                      size="xs"
                      className="min-w-0"
                    />
                  </div>
                )}
              </div>
              <span className="shrink-0 text-[11px] text-[var(--muted)] tabular-nums">
                {totalAttributes} thuộc tính
              </span>
            </div>

            {attrsQuery.isPending && !attrsQuery.data ? (
              <div className="space-y-1.5" aria-busy="true">
                {[0, 1, 2].map((index) => (
                  <div
                    key={index}
                    className="h-11 animate-pulse rounded-[10px] border border-[var(--border-soft)] bg-[var(--canvas)]/70"
                  />
                ))}
              </div>
            ) : attrsQuery.isError ? (
              <p className="text-[12px] text-[var(--muted)]">
                Chưa tải được danh sách thuộc tính cho {matchedType.name}.
              </p>
            ) : previewAttributes.length === 0 ? (
              <p className="rounded-[10px] border border-dashed border-[var(--border)] bg-[var(--canvas)]/40 px-3 py-3 text-[12px] text-[var(--muted)]">
                Chưa có thuộc tính nào cho loại sản phẩm này.
              </p>
            ) : (
              <div className="space-y-1.5">
                {previewAttributes.map((attr) => (
                  <div
                    key={attr.id}
                    className="flex min-w-0 items-center justify-between gap-2 rounded-[10px] border border-[var(--border-soft)] bg-[var(--canvas)]/60 px-3 py-2"
                  >
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-[12.5px] font-medium text-[var(--fg)]">
                        {attr.name}
                        {attr.unit ? (
                          <span className="ml-1 font-normal text-[var(--muted)]">
                            ({attr.unit})
                          </span>
                        ) : null}
                      </p>
                      <p className="truncate text-[11px] text-[var(--muted)]">
                        {formatAttributeFlags(attr)}
                      </p>
                    </div>

                    <span className="max-w-[45%] shrink-0 truncate rounded-md border border-[var(--border-soft)] bg-[var(--bg)] px-2 py-0.5 text-[11px] font-medium text-[var(--fg-2)]">
                      {formatAttributeDataType(attr)}
                    </span>
                  </div>
                ))}

                {totalAttributes > previewAttributes.length && (
                  <Link
                    href="/catalog/product-types"
                    className="inline-flex items-center gap-1 pt-0.5 text-[11.5px] font-medium text-[var(--primary)] hover:underline"
                  >
                    <span>
                      Xem thêm {totalAttributes - previewAttributes.length} thuộc tính khác
                    </span>
                    <ArrowRight size={12} aria-hidden="true" />
                  </Link>
                )}
              </div>
            )}
          </>
        )}
      </div>
    </SectionCard>
  );
});

interface EditorialHealthItem {
  readonly resource: Extract<CatalogResource, "materials" | "artisans">;
  readonly row: CatalogRow;
  readonly href: string;
  readonly mediaId: string | null;
  readonly wordCount: number;
  readonly needsAttention: boolean;
  readonly priority: number;
}

interface EditorialHealthCardProps {
  readonly mediaMap?: ReadonlyMap<string, CatalogMediaThumb>;
}

const EditorialHealthCard = memo(function EditorialHealthCard({
  mediaMap
}: EditorialHealthCardProps) {
  const { api: admin } = useAdmin();
  const api = useMemo(() => new CatalogApi(admin), [admin]);

  const materialsQuery = useQuery({
    queryKey: ["catalog", "hub-editorial-materials"],
    queryFn: ({ signal }) => api.list("materials", { page: 1, pageSize: 20 }, signal),
    staleTime: 60_000,
    gcTime: 5 * 60_000,
    refetchOnWindowFocus: false
  });

  const artisansQuery = useQuery({
    queryKey: ["catalog", "hub-editorial-artisans"],
    queryFn: ({ signal }) => api.list("artisans", { page: 1, pageSize: 20 }, signal),
    staleTime: 60_000,
    gcTime: 5 * 60_000,
    refetchOnWindowFocus: false
  });

  const { items, warningCount, totalCount } = useMemo(() => {
    const materialItems = materialsQuery.data?.items ?? [];
    const artisanItems = artisansQuery.data?.items ?? [];

    const combined: EditorialHealthItem[] = [
      ...materialItems.map((row) => {
        const wordCount = countHtmlWords(row.descriptionHtml || row.summary);
        const isDraft = row.status === "draft";
        const isArchived = row.status === "archived";
        const needsAttention = !isArchived && (isDraft || wordCount < BR_SEO_35_MIN_WORDS);
        const priority = isDraft
          ? 0
          : !isArchived && wordCount < BR_SEO_35_MIN_WORDS
            ? 1
            : row.status === "published"
              ? 2
              : 3;
        return {
          resource: "materials" as const,
          row,
          href: "/catalog/materials",
          mediaId: row.coverMediaId,
          wordCount,
          needsAttention,
          priority
        };
      }),
      ...artisanItems.map((row) => {
        const wordCount = countHtmlWords(row.bioHtml || row.descriptionHtml);
        const isDraft = row.status === "draft";
        const isArchived = row.status === "archived";
        const needsAttention = !isArchived && (isDraft || wordCount < BR_SEO_35_MIN_WORDS);
        const priority = isDraft
          ? 0
          : !isArchived && wordCount < BR_SEO_35_MIN_WORDS
            ? 1
            : row.status === "published"
              ? 2
              : 3;
        return {
          resource: "artisans" as const,
          row,
          href: "/catalog/artisans",
          mediaId: row.portraitMediaId,
          wordCount,
          needsAttention,
          priority
        };
      })
    ];

    combined.sort((a, b) => {
      if (a.priority !== b.priority) return a.priority - b.priority;
      if (a.needsAttention && b.needsAttention && a.wordCount !== b.wordCount) {
        return a.wordCount - b.wordCount;
      }
      return a.row.name.localeCompare(b.row.name, "vi");
    });

    const warnings = combined.filter((item) => item.needsAttention).length;
    const total =
      Number(materialsQuery.data?.totalItems ?? materialItems.length) +
      Number(artisansQuery.data?.totalItems ?? artisanItems.length);

    return {
      items: combined.slice(0, 4),
      warningCount: warnings,
      totalCount: total
    };
  }, [materialsQuery.data, artisansQuery.data]);

  const loading =
    (materialsQuery.isPending && !materialsQuery.data) ||
    (artisansQuery.isPending && !artisansQuery.data);
  const failed =
    materialsQuery.isError &&
    artisansQuery.isError &&
    !materialsQuery.data &&
    !artisansQuery.data;

  return (
    <SectionCard
      aria-label="Trang Nghệ nhân và Chất liệu theo BR-SEO-35"
      className="w-full min-w-0 overflow-hidden"
    >
      <div className="flex min-w-0 items-center justify-between gap-2 border-b border-[var(--border-soft)] px-4 py-3">
        <div className="flex min-w-0 items-center gap-2">
          <Sparkles
            size={14}
            aria-hidden="true"
            className="shrink-0 text-[var(--tea)]"
          />
          <h2 className="truncate text-[13.5px] font-semibold text-[var(--fg)]">
            Nghệ nhân & Chất liệu
          </h2>
        </div>

        {!loading && !failed && (
          <Badge tone={warningCount > 0 ? "warn" : "ok"} className="shrink-0 text-[10.5px]">
            {warningCount > 0 ? `${warningCount} cần xem` : `${totalCount} trang`}
          </Badge>
        )}
      </div>

      <div className="space-y-2 p-4">
        {loading ? (
          <div className="space-y-1.5" aria-busy="true" aria-label="Đang kiểm tra trang biên tập">
            {[0, 1, 2].map((index) => (
              <div
                key={index}
                className="h-12 animate-pulse rounded-[10px] border border-[var(--border-soft)] bg-[var(--canvas)]/70"
              />
            ))}
          </div>
        ) : failed ? (
          <p className="text-[12px] text-[var(--muted)]">
            Chưa tải được trạng thái trang Chất liệu và Nghệ nhân.
          </p>
        ) : items.length === 0 ? (
          <p className="rounded-[10px] border border-dashed border-[var(--border)] bg-[var(--canvas)]/40 px-3 py-3 text-[12px] text-[var(--muted)]">
            Chưa có hồ sơ chất liệu hoặc nghệ nhân nào.
          </p>
        ) : (
          <div className="space-y-1.5">
            {items.map((item) => {
              const media = item.mediaId ? mediaMap?.get(item.mediaId) : undefined;
              const isPublishedHealthy =
                item.row.status === "published" && item.wordCount >= BR_SEO_35_MIN_WORDS;
              const isDraft = item.row.status === "draft";
              const isShortPublished =
                item.row.status === "published" && item.wordCount < BR_SEO_35_MIN_WORDS;

              const statusTone = isPublishedHealthy
                ? "ok"
                : isDraft || isShortPublished
                  ? "warn"
                  : "neu";

              const statusLabel = isPublishedHealthy
                ? "Đã xuất bản"
                : isShortPublished
                  ? `${item.wordCount} từ (< 400)`
                  : isDraft
                    ? item.wordCount < BR_SEO_35_MIN_WORDS
                      ? `Bản nháp · ${item.wordCount} từ`
                      : "Bản nháp"
                    : statuses[item.row.status] ?? item.row.status;

              return (
                <Link
                  key={`${item.resource}-${item.row.id}`}
                  href={item.href}
                  className="flex min-w-0 items-center justify-between gap-2 rounded-[10px] border border-[var(--border-soft)] bg-[var(--canvas)]/60 px-2.5 py-2 transition-colors hover:border-[var(--primary-border)] hover:bg-[var(--bg)]"
                >
                  <div className="flex min-w-0 flex-1 items-center gap-2">
                    <ResourceThumbnail
                      resource={item.resource}
                      name={item.row.name}
                      media={media}
                      hasMediaId={Boolean(item.mediaId)}
                      size={28}
                    />
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-[12.5px] font-medium text-[var(--fg)]">
                        {item.row.name}
                      </p>
                      <code className="block truncate font-mono text-[11px] text-[var(--muted)]">
                        /{item.row.slug}
                      </code>
                    </div>
                  </div>

                  <Badge tone={statusTone} showDot className="shrink-0 text-[10.5px]">
                    {statusLabel}
                  </Badge>
                </Link>
              );
            })}
          </div>
        )}

        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[var(--border-soft)] pt-2.5 text-[11.5px]">
          <Link
            href="/catalog/materials"
            className="font-medium text-[var(--primary)] hover:underline"
          >
            Chất liệu →
          </Link>
          <Link
            href="/catalog/artisans"
            className="font-medium text-[var(--primary)] hover:underline"
          >
            Nghệ nhân →
          </Link>
        </div>
      </div>
    </SectionCard>
  );
});

export interface CategoryTreeViewProps {
  readonly rows: readonly CatalogRow[];
  readonly mediaMap?: ReadonlyMap<string, CatalogMediaThumb>;
  readonly loading: boolean;
  readonly fetching: boolean;
  readonly error: unknown;
  readonly writable: boolean;
  readonly expandedOverrides?: ReadonlySet<string>;
  readonly onRefresh: () => void;
  readonly onRetry: () => void;
  readonly onEdit: (id: string) => void;
  readonly onAddChild: (parent: CatalogRow) => void;
  readonly onDelete: (row: CatalogRow) => void;
  readonly onCreateRoot: () => void;
}

export function CategoryTreeView({
  rows,
  mediaMap,
  loading,
  fetching,
  error,
  writable,
  expandedOverrides,
  onRefresh,
  onRetry,
  onEdit,
  onAddChild,
  onDelete,
  onCreateRoot
}: CategoryTreeViewProps) {
  const [searchInput, setSearchInput] = useState("");
  const [searchQuery, setSearchQuery] = useState("");
  const [statusFilter, setStatusFilter] = useState("");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [collapseState, setCollapseState] = useState<{
    readonly ids: ReadonlySet<string>;
    readonly appliedOverride?: ReadonlySet<string>;
  }>(() => ({ ids: new Set() }));
  const contextMenu = useRowContextMenu<FilteredCategoryTreeNode>();

  const contextMenuItems = useMemo<readonly RowContextMenuItem[]>(() => {
    const activeNode = contextMenu.state?.payload;
    if (!activeNode) return [];
    const { row, depth } = activeNode;
    const canAddChild = depth < 3 && writable;

    return [
      {
        id: "copy-name",
        label: "Sao chép tên danh mục",
        copyValue: row.name,
        copyLabel: "tên danh mục"
      },
      {
        id: "copy-slug",
        label: "Sao chép slug",
        hint: row.slug,
        copyValue: row.slug,
        copyLabel: "slug danh mục"
      },
      {
        id: "copy-path",
        label: "Sao chép đường dẫn",
        hint: `/danh-muc/${row.slug}`,
        copyValue: `/danh-muc/${row.slug}`,
        copyLabel: "đường dẫn danh mục"
      },
      {
        id: "copy-id",
        label: "Sao chép mã danh mục (ID)",
        hint: row.id.slice(0, 8),
        copyValue: row.id,
        copyLabel: "mã danh mục"
      },
      ...(canAddChild
        ? [
            {
              id: "add-child",
              label: "Thêm danh mục con",
              icon: <Plus size={14} aria-hidden="true" />,
              dividerBefore: true,
              onSelect: () => onAddChild(row)
            }
          ]
        : []),
      {
        id: "edit",
        label: writable ? "Chỉnh sửa danh mục" : "Xem chi tiết danh mục",
        icon: writable ? (
          <Pencil size={14} aria-hidden="true" />
        ) : (
          <Eye size={14} aria-hidden="true" />
        ),
        dividerBefore: !canAddChild,
        onSelect: () => onEdit(row.id)
      },
      ...(writable
        ? [
            {
              id: "delete",
              label: "Xóa danh mục",
              icon: <Trash2 size={14} aria-hidden="true" />,
              onSelect: () => onDelete(row)
            }
          ]
        : [])
    ];
  }, [contextMenu.state, writable, onAddChild, onEdit, onDelete]);

  useEffect(() => {
    const trimmed = searchInput.trim();
    if (trimmed === searchQuery) return;
    const timer = window.setTimeout(
      () => {
        setSearchQuery(trimmed);
      },
      trimmed ? 300 : 0
    );
    return () => window.clearTimeout(timer);
  }, [searchInput, searchQuery]);

  const parentById = useMemo(() => {
    const map = new Map<string, string | null>();
    for (const row of rows) {
      map.set(row.id, row.parentId ?? null);
    }
    return map;
  }, [rows]);

  const collapsedIds = useMemo<ReadonlySet<string>>(() => {
    if (collapseState.appliedOverride === expandedOverrides) {
      return collapseState.ids;
    }
    return applyExpandedOverrides(collapseState.ids, expandedOverrides, parentById);
  }, [collapseState, expandedOverrides, parentById]);

  const tree = useMemo(() => buildCategoryTree(rows), [rows]);
  const nodeMetaById = useMemo(() => buildNodeMetaMap(tree), [tree]);
  const defaultSelectedId = useMemo(() => findDefaultSelectedId(tree), [tree]);
  const branchIds = useMemo(() => collectBranchIds(tree), [tree]);

  const stats = useMemo(() => {
    const rootCount = tree.length;
    return {
      total: rows.length,
      rootCount,
      childCount: Math.max(0, rows.length - rootCount)
    };
  }, [rows.length, tree.length]);

  const normalizedQuery = useMemo(() => normalizeSearchText(searchQuery), [searchQuery]);
  const filtering = Boolean(normalizedQuery || statusFilter);

  const filteredRoots = useMemo(
    () => filterCategoryTree(tree, normalizedQuery, statusFilter),
    [tree, normalizedQuery, statusFilter]
  );

  const visibleItems = useMemo(
    () => flattenVisibleDirectory(filteredRoots, collapsedIds, filtering),
    [filteredRoots, collapsedIds, filtering]
  );

  const activeSelectedId =
    selectedId && nodeMetaById.has(selectedId) ? selectedId : defaultSelectedId;
  const selectedMeta = activeSelectedId ? nodeMetaById.get(activeSelectedId) ?? null : null;
  const selectedMedia = selectedMeta?.row.coverMediaId
    ? mediaMap?.get(selectedMeta.row.coverMediaId)
    : undefined;

  const allExpanded = useMemo(
    () => branchIds.length === 0 || branchIds.every((id) => !collapsedIds.has(id)),
    [branchIds, collapsedIds]
  );

  const allCollapsed = useMemo(
    () => branchIds.length > 0 && branchIds.every((id) => collapsedIds.has(id)),
    [branchIds, collapsedIds]
  );

  const handleSelectNode = useCallback((id: string) => {
    setSelectedId(id);
  }, []);

  const handleToggleNode = useCallback(
    (id: string) => {
      setCollapseState((prev) => {
        const base =
          prev.appliedOverride === expandedOverrides
            ? prev.ids
            : applyExpandedOverrides(prev.ids, expandedOverrides, parentById);
        const next = new Set(base);
        if (next.has(id)) next.delete(id);
        else next.add(id);
        return { ids: next, appliedOverride: expandedOverrides };
      });
    },
    [expandedOverrides, parentById]
  );

  const handleExpandAll = useCallback(() => {
    setCollapseState({ ids: new Set(), appliedOverride: expandedOverrides });
  }, [expandedOverrides]);

  const handleCollapseAll = useCallback(() => {
    setCollapseState({ ids: new Set(branchIds), appliedOverride: expandedOverrides });
  }, [branchIds, expandedOverrides]);

  const handleClearFilters = useCallback(() => {
    setSearchInput("");
    setSearchQuery("");
    setStatusFilter("");
  }, []);

  return (
    <div className="grid w-full min-w-0 grid-cols-1 items-start gap-5 xl:grid-cols-[minmax(0,1fr)_350px]">
      {/* Left Column — Single Compact Directory-Tree Card */}
      <SectionCard aria-label="Cây danh mục 3 cấp" className="w-full min-w-0 overflow-hidden">
        {/* Card Header */}
        <div className="flex min-w-0 flex-wrap items-center justify-between gap-2 border-b border-[var(--border-soft)] px-4 py-3">
          <div className="flex min-w-0 flex-wrap items-center gap-2">
            <h2 className="text-[15px] font-semibold text-[var(--fg)]">
              Cây danh mục 3 cấp
            </h2>
            <Badge tone="neu" className="tabular-nums">
              {stats.total} DM
            </Badge>
            <span className="text-[12px] text-[var(--muted)] tabular-nums">
              {stats.rootCount} gốc · {stats.childCount} nhánh con
            </span>
          </div>

          <span className="text-[11.5px] text-[var(--muted)]">
            Đổi slug danh mục đã công khai tự tạo Redirect 301
          </span>
        </div>

        {/* Single-Row Compact Toolbar */}
        <div className="relative flex min-w-0 flex-wrap items-center gap-2 border-b border-[var(--border-soft)] bg-[var(--canvas)]/35 px-3 py-2.5 sm:px-4">
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-x-0 top-0 h-[2px] overflow-hidden"
          >
            {(fetching || loading) && (
              <div className="ui-progress-bar h-full w-1/3 rounded-full bg-[var(--primary)]" />
            )}
          </div>

          <div className="relative w-full min-w-0 sm:w-[196px]">
            <Search
              size={14}
              aria-hidden="true"
              className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-[var(--muted)]"
            />
            <input
              type="search"
              aria-label="Tìm danh mục theo tên hoặc slug"
              placeholder="Tìm danh mục, slug…"
              maxLength={200}
              value={searchInput}
              onChange={(event) => {
                const value = event.target.value;
                setSearchInput(value);
                if (!value.trim()) setSearchQuery("");
              }}
              className={cn(
                "h-8 w-full rounded-[var(--radius)] border border-[var(--border)] bg-[var(--bg)] pl-8 text-[13px] text-[var(--fg)] placeholder:text-[var(--muted)] focus:border-[var(--primary)] focus:outline-none",
                searchInput ? "pr-8" : "pr-3"
              )}
            />
            {searchInput && (
              <button
                type="button"
                aria-label="Xóa từ khóa tìm kiếm"
                onClick={() => {
                  setSearchInput("");
                  setSearchQuery("");
                }}
                className="absolute right-1.5 top-1/2 -translate-y-1/2 rounded p-0.5 text-[var(--muted)] hover:bg-[var(--accent)] hover:text-[var(--fg)]"
              >
                <X size={13} aria-hidden="true" />
              </button>
            )}
          </div>

          <div className="w-full min-w-0 shrink-0 sm:w-[148px]">
            <Select
              size="sm"
              searchable={false}
              ariaLabel="Lọc trạng thái danh mục"
              value={statusFilter}
              options={STATUS_FILTER_OPTIONS}
              onValueChange={setStatusFilter}
            />
          </div>

          {filtering && (
            <Button variant="ghost" size="sm" onClick={handleClearFilters}>
              <X size={13} aria-hidden="true" />
              <span>Xóa lọc</span>
            </Button>
          )}

          <div className="ml-auto flex max-w-full flex-wrap items-center justify-end gap-1.5">
            <Button
              variant="outline"
              size="sm"
              disabled={allExpanded || filtering}
              onClick={handleExpandAll}
            >
              <ChevronsUpDown size={13} aria-hidden="true" />
              <span>Mở tất cả</span>
            </Button>

            <Button
              variant="outline"
              size="sm"
              disabled={allCollapsed || filtering}
              onClick={handleCollapseAll}
            >
              <ChevronsDownUp size={13} aria-hidden="true" />
              <span>Thu gọn</span>
            </Button>

            <Button
              variant="outline"
              size="icon-sm"
              onClick={onRefresh}
              aria-label="Làm mới cây danh mục"
              title="Làm mới dữ liệu"
            >
              <RefreshCw
                size={13}
                aria-hidden="true"
                className={cn((fetching || loading) && "animate-spin text-[var(--primary)]")}
              />
            </Button>
          </div>
        </div>

        {/* Non-blocking Refresh Error Banner */}
        {Boolean(error) && rows.length > 0 && (
          <div
            role="alert"
            className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border-soft)] bg-[var(--bad-bg)] px-4 py-2.5 text-xs text-[var(--bad-fg)]"
          >
            <span>Không thể cập nhật cây danh mục mới. Đang giữ lại dữ liệu gần nhất.</span>
            <Button variant="outline" size="sm" onClick={onRetry}>
              Thử tải lại
            </Button>
          </div>
        )}

        {/* Directory Body */}
        {Boolean(error) && rows.length === 0 ? (
          <div className="p-4">
            <FormErrorBanner
              error={error}
              onReload={onRetry}
              reloadLabel="Thử tải lại cây danh mục"
            />
          </div>
        ) : loading && rows.length === 0 ? (
          <div className="space-y-1.5 p-2.5 sm:p-3" aria-busy="true" aria-label="Đang tải cây danh mục">
            {[0, 1, 2, 3, 4].map((index) => (
              <div
                key={index}
                className={cn(
                  "flex min-w-0 items-center justify-between gap-3 rounded-[10px] border border-[var(--border-soft)] bg-[var(--canvas)]/60 px-3 py-2.5",
                  index % 2 === 1 && "ml-3 sm:ml-6"
                )}
              >
                <div className="flex min-w-0 flex-1 items-center gap-2.5">
                  <span className="h-7 w-7 shrink-0 animate-pulse rounded-lg bg-[var(--accent)]" />
                  <span className="h-4 w-full max-w-[176px] animate-pulse rounded bg-[var(--accent)]" />
                </div>
                <span className="h-6 w-16 shrink-0 animate-pulse rounded-md bg-[var(--accent)] sm:w-20" />
              </div>
            ))}
          </div>
        ) : rows.length === 0 ? (
          <EmptyState
            icon={<FolderTree size={22} strokeWidth={1.6} aria-hidden="true" />}
            title="Chưa có danh mục nào"
            description="Tạo danh mục gốc đầu tiên để phân cấp sản phẩm theo tối đa 3 tầng."
            action={
              writable ? (
                <Button variant="primary" size="md" onClick={onCreateRoot}>
                  <Plus size={15} aria-hidden="true" />
                  <span>Thêm danh mục</span>
                </Button>
              ) : undefined
            }
          />
        ) : visibleItems.length === 0 ? (
          <EmptyState
            icon={<Search size={20} strokeWidth={1.7} aria-hidden="true" />}
            title="Không tìm thấy danh mục phù hợp"
            description="Thử từ khóa khác hoặc xóa bộ lọc để xem toàn bộ cây danh mục."
            action={
              <Button variant="outline" size="md" onClick={handleClearFilters}>
                Xóa bộ lọc
              </Button>
            }
          />
        ) : (
          <div
            aria-busy={fetching || undefined}
            className={cn(
              "space-y-1.5 p-2.5 transition-opacity duration-150 sm:p-3",
              fetching && "opacity-65"
            )}
          >
            {visibleItems.map(({ node, hasChildren, isExpanded }) => (
              <CategoryDirectoryRow
                key={node.row.id}
                node={node}
                hasChildren={hasChildren}
                isExpanded={isExpanded}
                isSelected={node.row.id === activeSelectedId}
                media={node.row.coverMediaId ? mediaMap?.get(node.row.coverMediaId) : undefined}
                writable={writable}
                filtering={filtering}
                onSelect={handleSelectNode}
                onToggleNode={handleToggleNode}
                onEdit={onEdit}
                onAddChild={onAddChild}
                onContextMenu={contextMenu.handleContextMenu}
                onOpenMenu={contextMenu.openAtElement}
              />
            ))}
          </div>
        )}
      </SectionCard>

      {/* Right Column — 2-Card Contextual Rail (memo-isolated from search/collapse) */}
      <aside className="w-full min-w-0 space-y-4 xl:sticky xl:top-20">
        <CategoryContextAttributesCard
          selectedMeta={selectedMeta}
          selectedMedia={selectedMedia}
          writable={writable}
          onEdit={onEdit}
          onAddChild={onAddChild}
          onDelete={onDelete}
        />

        <EditorialHealthCard mediaMap={mediaMap} />
      </aside>

      <RowContextMenu
        open={Boolean(contextMenu.state)}
        position={contextMenu.state?.position ?? null}
        title={contextMenu.state?.payload.row.name}
        items={contextMenuItems}
        onClose={contextMenu.close}
      />
    </div>
  );
}
