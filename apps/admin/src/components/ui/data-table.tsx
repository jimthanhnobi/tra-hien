"use client";

import {
  memo,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode
} from "react";
import * as DropdownMenu from "@radix-ui/react-dropdown-menu";
import {
  flexRender,
  getCoreRowModel,
  getSortedRowModel,
  useReactTable,
  type ColumnDef,
  type HeaderGroup,
  type OnChangeFn,
  type PaginationState,
  type RowSelectionState,
  type SortingState,
  type VisibilityState
} from "@tanstack/react-table";
import {
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  Check,
  ChevronLeft,
  ChevronRight,
  ChevronsLeft,
  ChevronsRight,
  Loader2,
  RefreshCw,
  Search,
  SlidersHorizontal,
  X
} from "lucide-react";
import { cn } from "../../lib/cn";
import { FormErrorBanner } from "./alert";
import { Button } from "./button";
import { SectionCard } from "./card";
import {
  RowContextMenu,
  useRowContextMenu,
  type RowContextMenuItem
} from "./context-menu";
import { Select } from "./select";

// API pages are 1-based; TanStack pageIndex is 0-based. Parent owns server fetching.
export function paginationParams(pagination: PaginationState) {
  return { page: pagination.pageIndex + 1, pageSize: pagination.pageSize };
}

export type DataTableDensity = "compact" | "normal" | "roomy";

/** Cell padding and row height per density; tables that do not ask for one keep the roomy default. */
const DENSITY_CLASSES: Readonly<Record<DataTableDensity, { cell: string; row: string }>> = {
  compact: { cell: "px-1.5 py-1 first:pl-3 last:pr-3", row: "h-[44px]" },
  normal: { cell: "px-2 py-1.5 first:pl-3 last:pr-3", row: "h-[52px]" },
  roomy: { cell: "px-2.5 py-2 first:pl-4 last:pr-4", row: "h-[57px]" }
};

/**
 * A column with `meta: { pinned: "right" }` stays at the right edge while the others scroll under it.
 * The background is solid, or the scrolled cells would show through; the line appears only while something is hidden.
 */
const PINNED_RIGHT = "sticky right-0 z-10 group-data-[more=true]/scroll:shadow-[inset_1px_0_0_var(--border),-8px_0_10px_-8px_rgb(21_39_30/0.18)]";

/** Tells the pinned column whether cells are hidden under it. */
function useHiddenRight() {
  const ref = useRef<HTMLDivElement>(null);
  const [more, setMore] = useState(false);
  useEffect(() => {
    const box = ref.current;
    if (!box) return;
    const measure = () => setMore(box.scrollWidth - box.clientWidth - box.scrollLeft > 1);
    measure();
    box.addEventListener("scroll", measure, { passive: true });
    const observer = typeof ResizeObserver === "function" ? new ResizeObserver(measure) : undefined;
    observer?.observe(box);
    if (box.firstElementChild) observer?.observe(box.firstElementChild);
    return () => {
      box.removeEventListener("scroll", measure);
      observer?.disconnect();
    };
  }, []);
  return { ref, more };
}

/** The scrolling frame of the table; it mounts with the table, so it is measured again after a phone view. */
function TableScroll({ label, busy, children }: { label: string; busy: boolean; children: ReactNode }) {
  const { ref, more } = useHiddenRight();
  return (
    <div
      ref={ref}
      data-more={more || undefined}
      className="group/scroll relative w-full overflow-x-auto"
      role="region"
      aria-label={label}
      aria-busy={busy || undefined}
      tabIndex={0}
    >
      {children}
    </div>
  );
}

interface DataTableHeaderProps<T> {
  headerGroups: HeaderGroup<T>[];
  cellClassName: string;
  enableSorting: boolean;
}

function DataTableHeaderInner<T>({
  headerGroups,
  cellClassName,
  enableSorting
}: DataTableHeaderProps<T>) {
  return (
    <thead>
      {headerGroups.map((group) => (
        <tr
          key={group.id}
          className="h-10 border-b border-[var(--border)] bg-[var(--head)]"
        >
          {group.headers.map((header) => {
            const canSort = enableSorting && header.column.getCanSort();
            const sortState = header.column.getIsSorted();
            const meta = header.column.columnDef.meta as
              | { align?: "left" | "right" | "center"; headerClassName?: string; pinned?: "right" }
              | undefined;
            return (
              <th
                key={header.id}
                scope="col"
                className={cn(
                  "text-[13px] font-medium text-[var(--fg)] whitespace-nowrap",
                  cellClassName,
                  meta?.align === "right" && "text-right",
                  meta?.align === "center" && "text-center",
                  meta?.pinned && cn(PINNED_RIGHT, "bg-[var(--head)]"),
                  meta?.headerClassName
                )}
              >
                {header.isPlaceholder ? null : canSort ? (
                  <button
                    type="button"
                    onClick={header.column.getToggleSortingHandler()}
                    className={cn(
                      "inline-flex items-center gap-1 font-medium text-[var(--fg)] hover:text-[var(--primary-hover)]",
                      meta?.align === "right" && "ml-auto flex-row-reverse"
                    )}
                  >
                    <span>
                      {flexRender(
                        header.column.columnDef.header,
                        header.getContext()
                      )}
                    </span>
                    {sortState === "asc" ? (
                      <ArrowUp size={13} aria-hidden="true" />
                    ) : sortState === "desc" ? (
                      <ArrowDown size={13} aria-hidden="true" />
                    ) : (
                      <ArrowUpDown
                        size={13}
                        aria-hidden="true"
                        className="text-[var(--faint)]"
                      />
                    )}
                  </button>
                ) : (
                  flexRender(
                    header.column.columnDef.header,
                    header.getContext()
                  )
                )}
              </th>
            );
          })}
        </tr>
      ))}
    </thead>
  );
}

const DataTableHeader = memo(DataTableHeaderInner) as typeof DataTableHeaderInner;

export interface DataTableMobileCardMeta {
  selected: boolean;
  toggleSelected: () => void;
  rowNumber: number;
  openContextMenu?: (anchor: HTMLElement) => void;
}

export interface DataTableProps<T> {
  data: T[];
  columns: ColumnDef<T>[];
  totalItems: number;
  pagination: PaginationState;
  onPaginationChange: OnChangeFn<PaginationState>;
  /** Initial blocking load (no data yet -> skeleton rows) */
  loading?: boolean;
  /** Non-blocking background refresh / page or filter transition (keeps existing rows & thead stable) */
  fetching?: boolean;
  /** Debouncing or active search indicator inside search input */
  searchLoading?: boolean;
  error?: unknown;
  onRetry?: () => void;
  onRefresh?: () => void;
  caption: string;
  getRowId: (row: T) => string;

  /** Toolbar & interactive features */
  searchValue?: string;
  onSearchChange?: (value: string) => void;
  searchPlaceholder?: string;
  searchLabel?: string;
  toolbarFilters?: ReactNode;
  toolbarEnd?: ReactNode;
  /** Active filters, on their own line under the toolbar. */
  toolbarChips?: ReactNode;
  /** Many filters: they take a line of their own under the search box until the screen is wide enough for one line. */
  toolbarSplit?: boolean;
  enableColumnVisibility?: boolean;
  initialColumnVisibility?: VisibilityState;
  columnLabels?: Readonly<Record<string, string>>;
  /** Screen-owned layout: replaces the built-in column menu when given. */
  columnVisibility?: VisibilityState;
  columnOrder?: readonly string[];
  density?: DataTableDensity;

  /** Row numbering & row context menu */
  showRowNumbers?: boolean;
  showMobileRowNumber?: boolean;
  rowNumberHeader?: string;
  getRowContextMenu?: (
    row: T
  ) => { title?: string; items: readonly RowContextMenuItem[] } | null;

  /** Row selection */
  /** The screen owns the selection and shows what can be done with it; rows of other pages stay selected. */
  enableRowSelection?: boolean;
  /** What a row is called when its box is read aloud. */
  getRowLabel?: (row: T) => string;
  rowSelection?: RowSelectionState;
  onRowSelectionChange?: OnChangeFn<RowSelectionState>;

  /** Sorting (client-side on current page unless manualSorting is passed) */
  enableSorting?: boolean;

  /** Responsive mobile card renderer (< 768px) */
  renderMobileCard?: (row: T, meta: DataTableMobileCardMeta) => ReactNode;

  /** Page size options */
  pageSizeOptions?: readonly number[];
  pageSizeControl?: "custom" | "native";
  emptyMessage?: string;
  itemUnitLabel?: string;
  className?: string;
}

const DEFAULT_PAGE_SIZES = [10, 20, 50, 100] as const;
const DESKTOP_MEDIA_QUERY = "(min-width: 768px)";

function subscribeIsDesktop(onStoreChange: () => void): () => void {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") {
    return () => {};
  }
  const mediaQuery = window.matchMedia(DESKTOP_MEDIA_QUERY);
  if (typeof mediaQuery.addEventListener === "function") {
    mediaQuery.addEventListener("change", onStoreChange);
    return () => mediaQuery.removeEventListener("change", onStoreChange);
  }
  mediaQuery.addListener(onStoreChange);
  return () => mediaQuery.removeListener(onStoreChange);
}

function getIsDesktopSnapshot(): boolean {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") {
    return true;
  }
  return window.matchMedia(DESKTOP_MEDIA_QUERY).matches;
}

function getIsDesktopServerSnapshot(): boolean {
  return true;
}

function useIsDesktop(): boolean {
  return useSyncExternalStore(
    subscribeIsDesktop,
    getIsDesktopSnapshot,
    getIsDesktopServerSnapshot
  );
}

/** A tick box with room around it, so a finger does not need to hit 16 pixels. */
function SelectBox({ label, text, checked, indeterminate = false, disabled, onChange }: {
  label: string;
  text?: string;
  checked: boolean;
  indeterminate?: boolean;
  disabled?: boolean;
  onChange: () => void;
}) {
  return (
    <label
      className={cn(
        "inline-flex cursor-pointer items-center",
        text ? "min-h-11 gap-2.5 pr-3 text-[13px] font-medium text-[var(--fg)]" : "h-9 w-7 justify-center align-middle"
      )}
    >
      <input
        type="checkbox"
        aria-label={label}
        checked={checked}
        disabled={disabled}
        ref={(el) => {
          if (el) el.indeterminate = indeterminate;
        }}
        onChange={onChange}
        className={cn("cursor-pointer accent-[var(--primary)]", text ? "h-5 w-5" : "h-4 w-4")}
      />
      {text && <span aria-hidden="true">{text}</span>}
    </label>
  );
}

export function DataTable<T>({
  data,
  columns,
  totalItems,
  pagination,
  onPaginationChange,
  loading = false,
  fetching = false,
  searchLoading = false,
  error,
  onRetry,
  onRefresh,
  caption,
  getRowId,
  searchValue,
  onSearchChange,
  searchPlaceholder = "Tìm kiếm…",
  searchLabel = "Tìm kiếm trong bảng",
  toolbarFilters,
  toolbarEnd,
  toolbarChips,
  toolbarSplit = false,
  enableColumnVisibility = false,
  initialColumnVisibility,
  columnLabels,
  columnVisibility: controlledVisibility,
  columnOrder,
  density = "roomy",
  showRowNumbers = true,
  showMobileRowNumber,
  rowNumberHeader = "STT",
  getRowContextMenu,
  enableRowSelection = false,
  getRowLabel,
  rowSelection: controlledSelection,
  onRowSelectionChange,
  enableSorting = false,
  renderMobileCard,
  pageSizeOptions = DEFAULT_PAGE_SIZES,
  pageSizeControl = "custom",
  emptyMessage = "Chưa có dữ liệu để hiển thị.",
  itemUnitLabel = "mục",
  className
}: DataTableProps<T>) {
  const [internalSelection, setInternalSelection] = useState<RowSelectionState>({});
  const [internalVisibility, setColumnVisibility] = useState<VisibilityState>(
    initialColumnVisibility ?? {}
  );
  const columnVisibility = controlledVisibility ?? internalVisibility;
  const spacing = DENSITY_CLASSES[density];
  const [sorting, setSorting] = useState<SortingState>([]);
  const contextMenu = useRowContextMenu<T>();
  const isDesktop = useIsDesktop();
  const showDesktopTable = !renderMobileCard || isDesktop;
  const showMobileCards = Boolean(renderMobileCard) && !isDesktop;

  const rowSelection = controlledSelection ?? internalSelection;
  const handleSelectionChange: OnChangeFn<RowSelectionState> = (updater) => {
    if (onRowSelectionChange) {
      onRowSelectionChange(updater);
    } else {
      setInternalSelection((prev) =>
        typeof updater === "function" ? updater(prev) : updater
      );
    }
  };

  // Detect slow server responses (> 1500ms) so users always get clear feedback & retry option
  const isBusy = loading || fetching;
  const busyKey = isBusy
    ? `${pagination.pageIndex}:${pagination.pageSize}:${searchValue ?? ""}:${totalItems}:${loading ? "1" : "0"}`
    : null;
  const [slowAtKey, setSlowAtKey] = useState<string | null>(null);
  useEffect(() => {
    if (!busyKey) return;
    const timer = window.setTimeout(() => setSlowAtKey(busyKey), 1500);
    return () => window.clearTimeout(timer);
  }, [busyKey]);
  const showSlowNotice = Boolean(busyKey && slowAtKey === busyKey);

  const finalColumns = useMemo<ColumnDef<T>[]>(() => {
    const prefixCols: ColumnDef<T>[] = [];
    if (enableRowSelection) {
      const selectCol: ColumnDef<T> = {
        id: "_select",
        meta: { headerClassName: "w-10 pr-0!", cellClassName: "w-10 pr-0!" },
        enableHiding: false,
        enableSorting: false,
        header: ({ table }) => {
          // Counts this page only: other pages may hold selected rows too.
          const allSelected = table.getIsAllPageRowsSelected();
          const someSelected = table.getIsSomePageRowsSelected();
          return (
            <SelectBox
              label="Chọn tất cả dòng trên trang này"
              checked={allSelected}
              indeterminate={someSelected && !allSelected}
              onChange={() => table.toggleAllPageRowsSelected(!allSelected)}
            />
          );
        },
        cell: ({ row }) => (
          <SelectBox
            label={`Chọn ${getRowLabel?.(row.original) ?? `dòng ${row.id}`}`}
            checked={row.getIsSelected()}
            disabled={!row.getCanSelect()}
            onChange={() => row.toggleSelected()}
          />
        ),
        size: 36
      };
      prefixCols.push(selectCol);
    }

    if (showRowNumbers) {
      const rowNumberCol: ColumnDef<T> = {
        id: "_rowNumber",
        enableHiding: false,
        enableSorting: false,
        header: rowNumberHeader,
        meta: {
          align: "center" as const,
          headerClassName: "w-12",
          cellClassName:
            "w-12 text-center tabular-nums text-[12.5px] font-medium text-[var(--muted)]"
        },
        cell: ({ row, table }) => {
          const { pageIndex, pageSize } = table.getState().pagination;
          const visualIndex = table.getRowModel().rows.indexOf(row);
          const resolvedIndex = visualIndex >= 0 ? visualIndex : row.index;
          return pageIndex * pageSize + resolvedIndex + 1;
        }
      };
      prefixCols.push(rowNumberCol);
    }

    return prefixCols.length > 0 ? [...prefixCols, ...columns] : columns;
  }, [columns, enableRowSelection, getRowLabel, showRowNumbers, rowNumberHeader]);

  // TanStack's API returns callable helpers; no React Compiler optimization here.
  // eslint-disable-next-line react-hooks/incompatible-library
  const table = useReactTable({
    data,
    columns: finalColumns,
    getRowId,
    getCoreRowModel: getCoreRowModel(),
    ...(enableSorting ? { getSortedRowModel: getSortedRowModel() } : {}),
    manualPagination: true,
    enableRowSelection,
    rowCount: totalItems,
    state: {
      pagination,
      columnVisibility,
      ...(columnOrder ? { columnOrder: ["_select", "_rowNumber", ...columnOrder] } : {}),
      rowSelection,
      ...(enableSorting ? { sorting } : {})
    },
    onPaginationChange,
    onColumnVisibilityChange: setColumnVisibility,
    onRowSelectionChange: handleSelectionChange,
    ...(enableSorting ? { onSortingChange: setSorting } : {})
  });

  const hasToolbar = Boolean(
    onSearchChange || toolbarFilters || toolbarEnd || enableColumnVisibility || onRefresh
  );
  const pageCount = Math.max(1, table.getPageCount());
  const currentPage = pagination.pageIndex + 1;
  const visibleRows = table.getRowModel().rows;
  const visibleColumnCount = table.getVisibleLeafColumns().length;
  const selectedCount = Object.values(rowSelection).filter(Boolean).length;
  const hideableColumns = table
    .getAllLeafColumns()
    .filter(
      (column) =>
        column.getCanHide() && column.id !== "_select" && column.id !== "_rowNumber"
    );
  const activeContextMenu =
    contextMenu.state && getRowContextMenu
      ? getRowContextMenu(contextMenu.state.payload)
      : null;
  const isInitialSkeleton = loading && visibleRows.length === 0;
  const isUpdatingInPlace = (fetching || loading) && visibleRows.length > 0;

  if (error && visibleRows.length === 0) {
    return (
      <SectionCard className={cn("p-4", className)}>
        <FormErrorBanner error={error} />
        {onRetry && (
          <Button variant="outline" size="md" onClick={onRetry} className="mt-3">
            Thử tải lại
          </Button>
        )}
      </SectionCard>
    );
  }

  return (
    <SectionCard className={cn(!hasToolbar && "overflow-hidden", className)}>
      {/* With a toolbar on top nothing reaches the rounded corners, and the filter panel must not be cut off by a short list. */}
      {hasToolbar && (
        <div className="flex flex-wrap items-center gap-2 border-b border-[var(--border-soft)] px-4 py-3">
          {onSearchChange && (
            <div className={cn("relative", toolbarSplit ? "min-w-0 flex-1 min-[1360px]:w-64 min-[1360px]:flex-none" : "w-full sm:w-64")}>
              {searchLoading ? (
                <Loader2
                  size={14}
                  aria-hidden="true"
                  className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 animate-spin text-[var(--primary)]"
                />
              ) : (
                <Search
                  size={14}
                  aria-hidden="true"
                  className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-[var(--muted)]"
                />
              )}
              <input
                type="search"
                aria-label={searchLabel}
                placeholder={searchPlaceholder}
                maxLength={200}
                value={searchValue ?? ""}
                onChange={(event) => onSearchChange(event.target.value)}
                className={cn(
                  "h-8 w-full rounded-[var(--radius)] border border-[var(--border)] bg-[var(--bg)] pl-8 text-[13px] text-[var(--fg)] placeholder:text-[var(--muted)] focus:border-[var(--primary)] focus:outline-none",
                  searchValue ? "pr-8" : "pr-3"
                )}
              />
              {searchValue && (
                <button
                  type="button"
                  aria-label="Xóa từ khóa tìm kiếm"
                  onClick={() => onSearchChange("")}
                  className="absolute right-1.5 top-1/2 -translate-y-1/2 rounded p-0.5 text-[var(--muted)] hover:bg-[var(--accent)] hover:text-[var(--fg)]"
                >
                  <X size={13} aria-hidden="true" />
                </button>
              )}
            </div>
          )}

          {toolbarFilters && (
            // Only a split toolbar has a box around its filters. In the others each filter wraps on its own beside the search:
            // one box would be as wide as its widest filter and push the page sideways on a phone.
            <div className={toolbarSplit ? "order-1 flex w-full min-w-0 flex-wrap items-center gap-2 min-[1360px]:order-none min-[1360px]:w-auto" : "contents"}>
              {toolbarFilters}
            </div>
          )}

          <div className="ml-auto flex items-center gap-2">
            {toolbarEnd}

            {onRefresh && (
              <Button
                variant="outline"
                size="md"
                onClick={onRefresh}
                aria-label="Làm mới danh sách"
                title="Làm mới dữ liệu"
              >
                <RefreshCw
                  size={13}
                  aria-hidden="true"
                  className={cn(isBusy && "animate-spin text-[var(--primary)]")}
                />
                <span className="hidden sm:inline">Làm mới</span>
              </Button>
            )}

            {enableColumnVisibility && hideableColumns.length > 0 && (
              <div className={cn(renderMobileCard && "hidden md:block")}>
                <DropdownMenu.Root>
                  <DropdownMenu.Trigger asChild>
                    <Button variant="outline" size="md" aria-label="Cột hiển thị">
                      <SlidersHorizontal size={14} aria-hidden="true" />
                      <span>Cột hiển thị</span>
                    </Button>
                  </DropdownMenu.Trigger>
                  <DropdownMenu.Portal>
                    <DropdownMenu.Content
                      align="end"
                      sideOffset={6}
                      className="z-40 min-w-[190px] rounded-[var(--radius)] border border-[var(--border)] bg-[var(--bg)] p-1 shadow-[var(--shadow-popover)]"
                    >
                      <DropdownMenu.Label className="px-2 py-1.5 text-[11px] font-semibold uppercase tracking-wide text-[var(--faint)]">
                        Chọn cột hiển thị
                      </DropdownMenu.Label>
                      <DropdownMenu.Separator className="my-1 h-px bg-[var(--border-soft)]" />
                      {hideableColumns.map((column) => {
                        const label =
                          columnLabels?.[column.id] ??
                          (typeof column.columnDef.header === "string"
                            ? column.columnDef.header
                            : column.id);
                        return (
                          <DropdownMenu.CheckboxItem
                            key={column.id}
                            checked={column.getIsVisible()}
                            onCheckedChange={(checked) =>
                              column.toggleVisibility(Boolean(checked))
                            }
                            onSelect={(event) => event.preventDefault()}
                            className="flex cursor-pointer items-center gap-2 rounded-[var(--radius-sm)] px-2 py-1.5 text-[13px] text-[var(--fg)] outline-none hover:bg-[var(--accent)] focus:bg-[var(--accent)]"
                          >
                            <span className="flex h-4 w-4 items-center justify-center rounded border border-[var(--border)] bg-[var(--bg)] text-[var(--primary)]">
                              <DropdownMenu.ItemIndicator>
                                <Check size={12} strokeWidth={2.5} aria-hidden="true" />
                              </DropdownMenu.ItemIndicator>
                            </span>
                            <span className="truncate">{label}</span>
                          </DropdownMenu.CheckboxItem>
                        );
                      })}
                    </DropdownMenu.Content>
                  </DropdownMenu.Portal>
                </DropdownMenu.Root>
              </div>
            )}
          </div>

          {toolbarChips && <div className="order-2 flex w-full flex-wrap items-center gap-2">{toolbarChips}</div>}
        </div>
      )}

      {/* Non-blocking error notice when stale rows are still visible */}
      {Boolean(error) && visibleRows.length > 0 && (
        <div className="border-b border-[var(--border)] bg-[var(--bad-bg)] px-4 py-2.5 text-xs text-[var(--bad-fg)] flex flex-wrap items-center justify-between gap-2" role="alert">
          <span>Không thể tải dữ liệu mới. Đang giữ lại kết quả gần nhất.</span>
          {onRetry && (
            <Button variant="outline" size="sm" onClick={onRetry}>
              Thử tải lại
            </Button>
          )}
        </div>
      )}

      {/* Slow-response feedback (> 1500ms lag) */}
      {showSlowNotice && (
        <div
          role="status"
          className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border)] bg-[var(--warn-bg)]/85 px-4 py-2 text-xs text-[var(--warn-fg)]"
        >
          <span className="inline-flex items-center gap-1.5 font-medium">
            <Loader2 size={13} className="animate-spin" aria-hidden="true" />
            Hệ thống đang phản hồi chậm hơn bình thường, vui lòng chờ giây lát…
          </span>
          {(onRefresh || onRetry) && (
            <Button
              variant="outline"
              size="sm"
              onClick={onRefresh ?? onRetry}
            >
              Tải lại ngay
            </Button>
          )}
        </div>
      )}

      {/* Subtle indeterminate top progress bar during background refresh */}
      <div
        aria-hidden="true"
        className="relative h-[2px] w-full overflow-hidden bg-transparent"
      >
        {isBusy && (
          <div className="ui-progress-bar h-full w-1/3 rounded-full bg-[var(--primary)]" />
        )}
      </div>

      {/* Desktop / tablet table view */}
      {showDesktopTable && (
        <TableScroll label={caption} busy={isBusy}>
          <table className="w-full border-collapse text-left text-sm">
            <caption className="sr-only">{caption}</caption>
            <DataTableHeader
              headerGroups={table.getHeaderGroups()}
              cellClassName={spacing.cell}
              enableSorting={enableSorting}
            />
            <tbody
              className={cn(
                "transition-opacity duration-150",
                isUpdatingInPlace && "opacity-55 delay-200"
              )}
            >
              {isInitialSkeleton ? (
                Array.from({ length: Math.min(pagination.pageSize, 6) }).map((_, rowIdx) => (
                  <tr
                    key={`skeleton-${rowIdx}`}
                    className={cn("border-b border-[var(--border-soft)] last:border-b-0", spacing.row)}
                  >
                    {Array.from({ length: visibleColumnCount }).map((__, colIdx) => (
                      <td
                        key={`skeleton-cell-${rowIdx}-${colIdx}`}
                        className={spacing.cell}
                      >
                        <div className="h-4 w-full max-w-[150px] animate-pulse rounded bg-[var(--accent)]" />
                      </td>
                    ))}
                  </tr>
                ))
              ) : visibleRows.length > 0 ? (
                visibleRows.map((row) => (
                  <tr
                    key={row.id}
                    data-selected={row.getIsSelected() ? "true" : undefined}
                    onContextMenu={
                      getRowContextMenu
                        ? (event) => {
                            const menu = getRowContextMenu(row.original);
                            if (!menu || menu.items.length === 0) return;
                            contextMenu.handleContextMenu(event, row.original);
                          }
                        : undefined
                    }
                    className={cn(
                      "group/row border-b border-[var(--border-soft)] last:border-b-0 transition-colors hover:bg-[var(--canvas)]",
                      spacing.row,
                      row.getIsSelected() && "bg-[var(--primary-soft)]/45"
                    )}
                  >
                    {row.getVisibleCells().map((cell) => {
                      const meta = cell.column.columnDef.meta as
                        | { align?: "left" | "right" | "center"; cellClassName?: string; pinned?: "right" }
                        | undefined;
                      return (
                        <td
                          key={cell.id}
                          className={cn(
                            "align-middle",
                            spacing.cell,
                            meta?.align === "right" && "text-right",
                            meta?.align === "center" && "text-center",
                            // The same tints as the row, mixed onto white.
                            meta?.pinned && cn(PINNED_RIGHT, "transition-colors group-hover/row:bg-[var(--canvas)]", row.getIsSelected() ? "bg-[color-mix(in_srgb,var(--primary-soft)_45%,var(--bg))]" : "bg-[var(--bg)]"),
                            meta?.cellClassName
                          )}
                        >
                          {flexRender(cell.column.columnDef.cell, cell.getContext())}
                        </td>
                      );
                    })}
                  </tr>
                ))
              ) : (
                <tr>
                  <td
                    colSpan={Math.max(1, visibleColumnCount)}
                    className="px-4 py-12 text-center text-sm text-[var(--muted)]"
                  >
                    {emptyMessage}
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </TableScroll>
      )}

      {/* Mobile card list (< 768px) */}
      {showMobileCards && renderMobileCard && (
        <div
          aria-busy={isBusy || undefined}
          className={cn(
            "divide-y divide-[var(--border-soft)] transition-opacity duration-150",
            isUpdatingInPlace && "opacity-55 delay-200"
          )}
        >
          {enableRowSelection && visibleRows.length > 0 && (
            <div className="px-3.5">
              <SelectBox
                label="Chọn tất cả dòng trên trang này"
                text="Chọn cả trang này"
                checked={table.getIsAllPageRowsSelected()}
                indeterminate={table.getIsSomePageRowsSelected() && !table.getIsAllPageRowsSelected()}
                onChange={() => table.toggleAllPageRowsSelected(!table.getIsAllPageRowsSelected())}
              />
            </div>
          )}
          {isInitialSkeleton ? (
            Array.from({ length: 4 }).map((_, index) => (
              <div key={`m-skel-${index}`} className="flex items-center gap-3 p-3.5">
                <div className="h-12 w-12 shrink-0 animate-pulse rounded-[var(--radius)] bg-[var(--accent)]" />
                <div className="min-w-0 flex-1 space-y-2">
                  <div className="h-4 w-3/4 animate-pulse rounded bg-[var(--accent)]" />
                  <div className="h-3 w-1/2 animate-pulse rounded bg-[var(--accent)]" />
                </div>
              </div>
            ))
          ) : visibleRows.length > 0 ? (
            visibleRows.map((row, rowIndex) => {
              const rowNumber = pagination.pageIndex * pagination.pageSize + rowIndex + 1;
              const shouldShowMobileRowNumber = showMobileRowNumber ?? showRowNumbers;
              return (
                <div
                  key={row.id}
                  data-selected={row.getIsSelected() ? "true" : undefined}
                  className={cn(
                    "p-3.5",
                    row.getIsSelected() && "bg-[var(--primary-soft)]/45"
                  )}
                  onContextMenu={
                    getRowContextMenu
                      ? (event) => {
                          const menu = getRowContextMenu(row.original);
                          if (!menu || menu.items.length === 0) return;
                          contextMenu.handleContextMenu(event, row.original);
                        }
                      : undefined
                  }
                >
                  {(shouldShowMobileRowNumber || enableRowSelection) && (
                    <div className={cn("flex items-center justify-between gap-2", enableRowSelection ? "-mt-2" : "mb-1.5")}>
                      {enableRowSelection && (
                        <SelectBox
                          label={`Chọn ${getRowLabel?.(row.original) ?? `dòng ${rowNumber}`}`}
                          text="Chọn"
                          checked={row.getIsSelected()}
                          disabled={!row.getCanSelect()}
                          onChange={() => row.toggleSelected()}
                        />
                      )}
                      {shouldShowMobileRowNumber && <span
                        data-mobile-row-number={rowNumber}
                        className="inline-flex items-center rounded-[5px] border border-[var(--border-soft)] bg-[var(--canvas)] px-1.5 py-0.5 font-mono text-[11px] font-medium leading-4 tabular-nums text-[var(--muted)]"
                      >
                        #{rowNumber}
                      </span>}
                    </div>
                  )}
                  {renderMobileCard(row.original, {
                    selected: row.getIsSelected(),
                    toggleSelected: () => row.toggleSelected(),
                    rowNumber,
                    openContextMenu: getRowContextMenu
                      ? (anchor) => contextMenu.openAtElement(anchor, row.original)
                      : undefined
                  })}
                </div>
              );
            })
          ) : (
            <p className="px-4 py-10 text-center text-sm text-[var(--muted)]">
              {emptyMessage}
            </p>
          )}
        </div>
      )}

      {/* Footer / Pagination */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[var(--border)] px-4 py-2.5 text-xs">
        <div className="flex flex-wrap items-center gap-2.5">
          <p role="status" className="text-[var(--muted)]">
            {isInitialSkeleton ? (
              <span className="inline-flex items-center gap-1.5 font-medium text-[var(--primary)]">
                <Loader2 size={13} className="animate-spin" aria-hidden="true" />
                Đang tải danh sách…
              </span>
            ) : (
              <>
                Trang {currentPage} / {pageCount} · {totalItems} {itemUnitLabel}
                {enableRowSelection && selectedCount > 0 && ` · đã chọn ${selectedCount}`}
              </>
            )}
          </p>

          {isUpdatingInPlace && (
            <span
              role="status"
              className="inline-flex items-center gap-1.5 rounded-full bg-[var(--primary-soft)] px-2 py-0.5 text-[11px] font-medium text-[var(--primary-ink)]"
            >
              <Loader2 size={12} className="animate-spin text-[var(--primary)]" aria-hidden="true" />
              <span>Đang cập nhật…</span>
            </span>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-3">
          {pageSizeControl === "native" ? (
            <label className="inline-flex items-center gap-1.5 font-medium text-[var(--fg)]">
              <span>Mỗi trang</span>
              <select
                aria-label="Số mục mỗi trang"
                value={pagination.pageSize}
                onChange={(event) =>
                  table.setPagination({
                    pageIndex: 0,
                    pageSize: Number(event.target.value)
                  })
                }
                className="h-8 rounded-[var(--radius-md)] border border-[var(--border)] bg-[var(--bg)] px-2 text-xs font-medium text-[var(--fg)] focus:border-[var(--primary)] focus:outline-none"
              >
                {pageSizeOptions.map((size) => (
                  <option key={size} value={size}>
                    {size}
                  </option>
                ))}
              </select>
            </label>
          ) : (
            <div className="inline-flex items-center gap-1.5 font-medium text-[var(--fg)]">
              <span className="whitespace-nowrap">Mỗi trang</span>
              <div className="w-[74px] shrink-0">
                <Select
                  size="sm"
                  searchable={false}
                  align="end"
                  ariaLabel="Số mục mỗi trang"
                  value={String(pagination.pageSize)}
                  options={pageSizeOptions.map((size) => ({
                    value: String(size),
                    label: String(size)
                  }))}
                  onValueChange={(next) =>
                    table.setPagination({
                      pageIndex: 0,
                      pageSize: Number(next)
                    })
                  }
                />
              </div>
            </div>
          )}

          <span className="font-semibold text-[var(--fg)] tabular-nums">
            Trang {currentPage} / {pageCount}
          </span>

          <div className="inline-flex items-center gap-1">
            <Button
              variant="outline"
              size="icon"
              aria-label="Trang đầu"
              onClick={() => table.setPageIndex(0)}
              disabled={!table.getCanPreviousPage() || isInitialSkeleton}
            >
              <ChevronsLeft size={15} aria-hidden="true" />
            </Button>
            <Button
              variant="outline"
              size="icon"
              aria-label="Trang trước"
              onClick={() => table.previousPage()}
              disabled={!table.getCanPreviousPage() || isInitialSkeleton}
            >
              <ChevronLeft size={15} aria-hidden="true" />
            </Button>
            <Button
              variant="outline"
              size="icon"
              aria-label="Trang sau"
              onClick={() => table.nextPage()}
              disabled={!table.getCanNextPage() || isInitialSkeleton}
            >
              <ChevronRight size={15} aria-hidden="true" />
            </Button>
            <Button
              variant="outline"
              size="icon"
              aria-label="Trang cuối"
              onClick={() => table.setPageIndex(pageCount - 1)}
              disabled={!table.getCanNextPage() || isInitialSkeleton}
            >
              <ChevronsRight size={15} aria-hidden="true" />
            </Button>
          </div>
        </div>
      </div>
      {contextMenu.state && activeContextMenu && activeContextMenu.items.length > 0 && (
        <RowContextMenu
          open
          position={contextMenu.state.position}
          title={activeContextMenu.title}
          items={activeContextMenu.items}
          onClose={contextMenu.close}
        />
      )}
    </SectionCard>
  );
}
