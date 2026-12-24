"use client";

import { useEffect, useMemo, useState } from "react";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import {
  ChevronLeft,
  ChevronRight,
  Loader2,
  PackageSearch,
  Search,
  X
} from "lucide-react";
import {
  InventoryApi,
  cacheVariantLabels,
  inventoryKey,
  toVariantLabel,
  variantLabelCache,
  variantLabelKey,
  type StockRow,
  type VariantNames
} from "../../lib/inventory-api";
import {
  availabilityLabels,
  formatInt,
  isUuid,
  shortVariantId
} from "../../lib/inventory-forms";
import { cn } from "../../lib/cn";
import { useAdmin } from "../providers";
import {
  Alert,
  Badge,
  Button,
  CopyableText,
  EmptyState,
  FormErrorBanner,
  INVENTORY_AVAILABILITY_BADGE,
  Input,
  Modal,
  RowContextMenu,
  RowContextMenuButton,
  StatusBadge,
  useRowContextMenu,
  type RowContextMenuItem
} from "../ui/index";

const SEARCH_DEBOUNCE_MS = 450;

/** Names of one variant opened by its address, wherever it stands in the stock list. */
export function useVariantNames(variantId: string, enabled = true): VariantNames | undefined {
  const { api: admin } = useAdmin();
  const api = useMemo(() => new InventoryApi(admin), [admin]);
  const query = useQuery<VariantNames | null>({
    queryKey: variantLabelKey(variantId),
    queryFn: async ({ signal }) => {
      const found = await api.listStock({ variantId, page: 1, pageSize: 1 }, signal);
      return found.items[0] ? toVariantLabel(found.items[0]) : null;
    },
    enabled: enabled && isUuid(variantId),
    ...variantLabelCache
  });
  return query.data ?? undefined;
}

export function VariantIdentity({
  variantId,
  label,
  compact = false
}: {
  variantId: string;
  label?: VariantNames;
  compact?: boolean;
}) {
  if (label) {
    const fullName = label.variantName
      ? `${label.productName} · ${label.variantName}`
      : label.productName;
    return (
      <div className="min-w-0 space-y-0.5">
        <div className="flex flex-wrap items-center gap-1.5">
          <CopyableText
            variant="code-badge"
            size="xs"
            value={label.sku}
            label="SKU"
          />
        </div>
        <div className="min-w-0">
          <CopyableText
            variant="inline-hover"
            value={fullName}
            label={label.variantName ? "tên biến thể" : "tên sản phẩm"}
            textClassName={cn(
              "text-[var(--fg-2)]",
              compact ? "text-[12.5px] leading-snug" : "text-[13px] leading-snug"
            )}
            displayText={
              <>
                <span className="font-medium text-[var(--fg)]">{label.productName}</span>
                {label.variantName ? (
                  <span className="text-[var(--muted)]"> · {label.variantName}</span>
                ) : null}
              </>
            }
          />
        </div>
      </div>
    );
  }

  return (
    <div className="flex min-w-0 flex-wrap items-center gap-1.5">
      <CopyableText
        variant="code-badge"
        size="xs"
        value={variantId}
        displayText={shortVariantId(variantId)}
        label="mã biến thể"
        tooltipText={`Bấm để sao chép mã biến thể ${variantId}`}
      />
    </div>
  );
}

export interface VariantPickerProps {
  open: boolean;
  mode?: "single" | "multi";
  excludedIds?: readonly string[];
  /** How many more goods the document can still take (multi mode). */
  maxSelectable?: number;
  canWrite: boolean;
  layer?: "base" | "nested";
  onSelect: (items: StockRow[]) => void;
  onClose: () => void;
  title?: string;
}

export function VariantPicker(props: VariantPickerProps) {
  // Unmount dialog state whenever closed so search, pagination, and selections never leak across reopens.
  if (!props.open) return null;
  return <VariantPickerDialog {...props} />;
}

function resolveAvailabilityKey(row: StockRow, canWrite: boolean): string {
  if (row.availability === "out_of_stock") return "out_of_stock";
  if (canWrite && row.lowStock) return "low_stock";
  return row.availability in INVENTORY_AVAILABILITY_BADGE
    ? row.availability
    : "in_stock";
}

function VariantPickerDialog({
  mode = "single",
  excludedIds = [],
  maxSelectable = Number.POSITIVE_INFINITY,
  canWrite,
  layer = "base",
  onSelect,
  onClose,
  title = "Chọn biến thể"
}: VariantPickerProps) {
  const { api: admin, queries } = useAdmin();
  const api = useMemo(() => new InventoryApi(admin), [admin]);
  const [search, setSearch] = useState("");
  const [q, setQ] = useState("");
  const [page, setPage] = useState(1);
  const [selectedMap, setSelectedMap] = useState<Record<string, StockRow>>({});
  const contextMenu = useRowContextMenu<StockRow>();
  const excluded = useMemo(
    () => new Set(excludedIds.map((id) => id.toLowerCase())),
    [excludedIds]
  );

  function buildPickerContextMenu(item: StockRow): {
    title: string;
    items: readonly RowContextMenuItem[];
  } {
    const fullName = item.variantName
      ? `${item.productName} · ${item.variantName}`
      : item.productName;
    const menuItems: RowContextMenuItem[] = [
      {
        id: "copy-sku",
        label: "Sao chép SKU",
        hint: item.sku,
        copyValue: item.sku,
        copyLabel: "SKU"
      },
      {
        id: "copy-name",
        label: "Sao chép tên sản phẩm",
        copyValue: item.productName,
        copyLabel: "tên sản phẩm"
      },
      ...(item.variantName
        ? [
            {
              id: "copy-full-name",
              label: "Sao chép tên biến thể",
              copyValue: fullName,
              copyLabel: "tên biến thể"
            }
          ]
        : []),
      {
        id: "copy-id",
        label: "Sao chép mã biến thể",
        hint: shortVariantId(item.variantId),
        copyValue: item.variantId,
        copyLabel: "mã biến thể"
      }
    ];
    return { title: item.sku, items: menuItems };
  }

  function resetAndClose() {
    setSelectedMap({});
    setSearch("");
    setQ("");
    setPage(1);
    onClose();
  }

  const trimmedSearch = search.trim();
  const searchPending = trimmedSearch !== q;

  useEffect(() => {
    if (!searchPending) return;
    if (trimmedSearch === "") {
      const immediate = window.setTimeout(() => {
        setQ("");
        setPage(1);
      }, 0);
      return () => window.clearTimeout(immediate);
    }
    const timer = window.setTimeout(() => {
      setQ(trimmedSearch);
      setPage(1);
    }, SEARCH_DEBOUNCE_MS);
    return () => window.clearTimeout(timer);
  }, [trimmedSearch, searchPending]);

  const query = useQuery({
    queryKey: [...inventoryKey, "picker", q, page],
    queryFn: async ({ signal }) => {
      const result = await api.listStock(
        { q: q || undefined, page, pageSize: 20 },
        signal
      );
      if (!signal.aborted) {
        cacheVariantLabels(queries, result.items.map(toVariantLabel));
      }
      return result;
    },
    placeholderData: keepPreviousData,
    staleTime: 15_000,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false
  });

  const chosenList = Object.values(selectedMap).filter(
    (item) => !excluded.has(item.variantId.toLowerCase())
  );
  const selectionFull = mode === "multi" && chosenList.length >= maxSelectable;
  const totalItems = Number(query.data?.totalItems ?? 0);
  const totalPages = Math.max(1, Math.ceil(totalItems / 20));
  const items = query.data?.items ?? [];
  const isInitialLoading = query.isPending && !query.data;
  const isRefreshing = searchPending || (query.isFetching && Boolean(query.data));

  return (
    <Modal
      open
      onOpenChange={(next) => {
        if (!next) resetAndClose();
      }}
      size="xl"
      layer={layer}
      title={title}
      subtitle="Tìm biến thể theo SKU hoặc tên sản phẩm. Không hiển thị giá vốn tại hộp thoại này."
      badge={
        mode === "multi" && chosenList.length > 0 ? (
          <Badge tone="ok">{chosenList.length} đã chọn</Badge>
        ) : undefined
      }
      footer={
        <div className="flex w-full flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-[12px] text-[var(--muted)]">
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={page <= 1 || query.isFetching}
              onClick={() => setPage((p) => Math.max(1, p - 1))}
            >
              <ChevronLeft size={14} aria-hidden="true" />
              <span>Trước</span>
            </Button>
            <span className="tabular-nums">
              Trang <strong className="text-[var(--fg)]">{page}</strong> / {totalPages} ·{" "}
              {formatInt(totalItems)} biến thể
            </span>
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={page * 20 >= totalItems || query.isFetching}
              onClick={() => setPage((p) => p + 1)}
            >
              <span>Sau</span>
              <ChevronRight size={14} aria-hidden="true" />
            </Button>
          </div>

          <div className="flex items-center gap-2">
            <Button type="button" variant="outline" size="md" onClick={resetAndClose}>
              Đóng
            </Button>
            {mode === "multi" && (
              <Button
                type="button"
                variant="primary"
                size="md"
                disabled={chosenList.length === 0}
                onClick={() => {
                  const validItems = chosenList.filter(
                    (item) => !excluded.has(item.variantId.toLowerCase())
                  );
                  if (validItems.length > 0) {
                    cacheVariantLabels(queries, validItems.map(toVariantLabel));
                    onSelect(validItems);
                  }
                  resetAndClose();
                }}
              >
                Thêm {chosenList.length} biến thể
              </Button>
            )}
          </div>
        </div>
      }
    >
      <div className="space-y-3">
        <div className="flex flex-wrap items-center gap-2">
          <div className="min-w-[220px] flex-1">
            <Input
              autoFocus
              type="search"
              maxLength={200}
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              placeholder="Nhập SKU hoặc tên sản phẩm để tìm…"
              aria-label="Tìm theo SKU hoặc tên sản phẩm"
              leadingIcon={
                isRefreshing ? (
                  <Loader2 size={14} className="animate-spin text-[var(--primary)]" />
                ) : (
                  <Search size={14} />
                )
              }
              trailingAddon={
                search ? (
                  <button
                    type="button"
                    aria-label="Xóa từ khóa tìm kiếm"
                    onClick={() => setSearch("")}
                    className="rounded p-0.5 text-[var(--muted)] hover:bg-[var(--accent)] hover:text-[var(--fg)]"
                  >
                    <X size={13} aria-hidden="true" />
                  </button>
                ) : null
              }
            />
          </div>
          {mode === "multi" && (
            <span role="status" className="text-[12.5px] text-[var(--muted)]">
              Đã chọn <strong className="text-[var(--fg)]">{chosenList.length}</strong> biến thể
            </span>
          )}
        </div>

        {selectionFull && (
          <Alert tone="warn" role="status">
            Đã chọn đủ {formatInt(maxSelectable)} dòng còn trống của phiếu. Bỏ bớt lựa chọn hoặc thêm phần còn lại vào phiếu khác.
          </Alert>
        )}

        <div className="relative overflow-hidden rounded-[var(--radius)] border border-[var(--border)] bg-[var(--bg)]">
          {isRefreshing && (
            <div
              aria-hidden="true"
              className="pointer-events-none absolute inset-x-0 top-0 z-10 h-[2px] overflow-hidden bg-[var(--primary-soft)]"
            >
              <div className="ui-progress-bar h-full w-1/3 bg-[var(--primary)]" />
            </div>
          )}

          {query.isError ? (
            <div className="p-4">
              <FormErrorBanner
                error={query.error}
                onReload={() => void query.refetch()}
                reloadLabel="Thử tìm lại"
              />
            </div>
          ) : isInitialLoading ? (
            <div className="space-y-2 p-4">
              {[0, 1, 2, 3, 4].map((idx) => (
                <div
                  key={idx}
                  className="h-12 animate-pulse rounded-[var(--radius-md)] bg-[var(--accent)]"
                />
              ))}
            </div>
          ) : items.length === 0 ? (
            <EmptyState
              icon={<PackageSearch size={24} />}
              title="Không tìm thấy biến thể phù hợp"
              description={
                q
                  ? `Không có biến thể nào khớp từ khóa "${q}". Thử tìm theo mã SKU khác.`
                  : "Chưa có biến thể tồn kho nào để chọn."
              }
              className="border-0 bg-transparent py-10"
            />
          ) : (
            <ul
              className={cn(
                "divide-y divide-[var(--border-soft)] transition-opacity",
                isRefreshing && "opacity-60"
              )}
            >
              {items.map((item, idx) => {
                const rowNumber = (page - 1) * 20 + idx + 1;
                const key = item.variantId.toLowerCase();
                const isExcluded = excluded.has(key);
                const isChecked = Boolean(selectedMap[key]);
                const availKey = resolveAvailabilityKey(item, canWrite);
                const badgeMeta =
                  INVENTORY_AVAILABILITY_BADGE[availKey] ?? {
                    label: availabilityLabels[item.availability] ?? item.availability,
                    tone: "neu" as const
                  };
                const fullName = item.variantName
                  ? `${item.productName} · ${item.variantName}`
                  : item.productName;

                if (mode === "multi") {
                  const checkboxId = `variant-picker-check-${item.variantId}`;
                  return (
                    <li
                      key={item.variantId}
                      onContextMenu={(event) => contextMenu.handleContextMenu(event, item)}
                      className={cn(
                        "group/row flex items-center gap-3 px-3.5 py-2.5 transition-colors hover:bg-[var(--canvas)]",
                        isChecked && "bg-[var(--primary-soft)]/50",
                        isExcluded && "opacity-60"
                      )}
                    >
                      <input
                        id={checkboxId}
                        type="checkbox"
                        aria-label={`Chọn ${item.sku} - ${item.productName}`}
                        checked={isExcluded || isChecked}
                        disabled={isExcluded || (selectionFull && !isChecked)}
                        onChange={(event) => {
                          setSelectedMap((prev) => {
                            const next = { ...prev };
                            if (event.target.checked) next[key] = item;
                            else delete next[key];
                            return next;
                          });
                        }}
                        className="h-4 w-4 shrink-0 cursor-pointer rounded border-[var(--border)] accent-[var(--primary)] disabled:cursor-not-allowed"
                      />
                      <span className="inline-flex min-w-7 shrink-0 items-center justify-center rounded-[5px] border border-[var(--border-soft)] bg-[var(--canvas)] px-1 py-0.5 font-mono text-[11px] font-medium leading-4 tabular-nums text-[var(--muted)]">
                        #{rowNumber}
                      </span>
                      <div className="min-w-0 flex-1 space-y-0.5">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <CopyableText
                            variant="code-badge"
                            size="xs"
                            value={item.sku}
                            label="SKU"
                          />
                          <StatusBadge label={badgeMeta.label} tone={badgeMeta.tone} />
                          {isExcluded && <Badge tone="neu">Đã có trong danh sách</Badge>}
                        </div>
                        <div className="flex min-w-0 items-center gap-1">
                          <label
                            htmlFor={checkboxId}
                            className={cn(
                              "min-w-0 flex-1 truncate text-[13px] text-[var(--fg-2)]",
                              isExcluded ? "cursor-not-allowed" : "cursor-pointer"
                            )}
                          >
                            <span className="font-medium text-[var(--fg)]">
                              {item.productName}
                            </span>
                            {item.variantName ? (
                              <span className="text-[var(--muted)]">
                                {" "}
                                · {item.variantName}
                              </span>
                            ) : null}
                          </label>
                        </div>
                      </div>
                      {canWrite && (
                        <div className="shrink-0 text-right text-[12px] tabular-nums text-[var(--muted)]">
                          <div>
                            Khả dụng:{" "}
                            <strong className="text-[var(--fg)]">
                              {formatInt(item.available)}
                            </strong>
                          </div>
                          <div>Tồn: {formatInt(item.onHand)}</div>
                        </div>
                      )}
                      <RowContextMenuButton
                        ariaLabel={`Tùy chọn sao chép cho ${item.sku}`}
                        onOpen={(anchor) => contextMenu.openAtElement(anchor, item)}
                      />
                    </li>
                  );
                }

                return (
                  <li
                    key={item.variantId}
                    onContextMenu={(event) => contextMenu.handleContextMenu(event, item)}
                    className={cn(
                      "group/row flex items-center justify-between gap-3 px-3.5 py-2.5 transition-colors hover:bg-[var(--canvas)]",
                      isExcluded && "opacity-60"
                    )}
                  >
                    <span className="inline-flex min-w-7 shrink-0 items-center justify-center rounded-[5px] border border-[var(--border-soft)] bg-[var(--canvas)] px-1 py-0.5 font-mono text-[11px] font-medium leading-4 tabular-nums text-[var(--muted)]">
                      #{rowNumber}
                    </span>
                    <div className="min-w-0 flex-1 space-y-0.5">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <CopyableText
                          variant="code-badge"
                          size="xs"
                          value={item.sku}
                          label="SKU"
                        />
                        <StatusBadge label={badgeMeta.label} tone={badgeMeta.tone} />
                      </div>
                      <div className="min-w-0">
                        <CopyableText
                          variant="inline-hover"
                          value={fullName}
                          label={item.variantName ? "tên biến thể" : "tên sản phẩm"}
                          textClassName="text-[13px] text-[var(--fg-2)]"
                          displayText={
                            <>
                              <span className="font-medium text-[var(--fg)]">
                                {item.productName}
                              </span>
                              {item.variantName ? (
                                <span className="text-[var(--muted)]">
                                  {" "}
                                  · {item.variantName}
                                </span>
                              ) : null}
                            </>
                          }
                        />
                      </div>
                      {canWrite && (
                        <p className="text-[12px] tabular-nums text-[var(--muted)]">
                          Tồn: {formatInt(item.onHand)} · Đang giữ: {formatInt(item.reserved)} ·
                          Khả dụng:{" "}
                          <strong className="text-[var(--fg)]">
                            {formatInt(item.available)}
                          </strong>
                        </p>
                      )}
                    </div>
                    <div className="flex shrink-0 items-center gap-1">
                      <RowContextMenuButton
                        ariaLabel={`Tùy chọn sao chép cho ${item.sku}`}
                        onOpen={(anchor) => contextMenu.openAtElement(anchor, item)}
                      />
                      <Button
                        type="button"
                        variant={isExcluded ? "outline" : "primary"}
                        size="sm"
                        disabled={isExcluded}
                        onClick={() => {
                          if (excluded.has(key)) return;
                          cacheVariantLabels(queries, [toVariantLabel(item)]);
                          onSelect([item]);
                          resetAndClose();
                        }}
                      >
                        {isExcluded ? "Đã chọn" : "Chọn"}
                      </Button>
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      </div>

      {(() => {
        const activeMenu = contextMenu.state
          ? buildPickerContextMenu(contextMenu.state.payload)
          : null;
        return (
          <RowContextMenu
            open={Boolean(contextMenu.state && activeMenu)}
            position={contextMenu.state?.position ?? null}
            title={activeMenu?.title}
            items={activeMenu?.items ?? []}
            onClose={contextMenu.close}
          />
        );
      })()}
    </Modal>
  );
}
