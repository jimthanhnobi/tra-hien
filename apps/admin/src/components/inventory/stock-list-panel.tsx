"use client";

import { memo, useCallback, useEffect, useMemo, useState, type ReactNode } from "react";
import Link from "next/link";
import * as DropdownMenu from "@radix-ui/react-dropdown-menu";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import type { ColumnDef, PaginationState } from "@tanstack/react-table";
import {
  BookOpen,
  Copy,
  History,
  MoreHorizontal,
  PackagePlus,
  ScanLine,
  SlidersHorizontal,
  X
} from "lucide-react";
import { cn } from "../../lib/cn";
import { formatCny } from "../../lib/cny";
import {
  InventoryApi,
  cacheVariantLabels,
  inventoryProductTypesKey,
  inventoryStockKey,
  toVariantLabel,
  type StockRow,
  type StockSummaryQuery
} from "../../lib/inventory-api";
import {
  formatCostVnd,
  formatInt,
  shortVariantId,
  stockCostVnd,
  type InventoryPermissions
} from "../../lib/inventory-forms";
import { inventoryQrHref } from "../../lib/inventory-qr";
import { stockAddress, useListAddress } from "../../lib/list-address";
import { keepListWarm } from "../../lib/query-cache";
import { useAdmin } from "../providers";
import {
  Alert,
  Button,
  CopyableText,
  DataTable,
  FormErrorBanner,
  INVENTORY_AVAILABILITY_BADGE,
  RowContextMenuButton,
  SectionCard,
  SegmentedSummaryBar,
  Select,
  StatusBadge,
  buttonClassName,
  copyTextToClipboard,
  paginationParams,
  useToast,
  type RowContextMenuItem,
  type SelectOption,
  type SummarySegment
} from "../ui/index";
import { AlertsPanel } from "./alerts-panel";
import { ChosenStock, useChosenStock } from "./chosen-stock";
import { PurchaseHistoryDialog, yuanPrice } from "./purchase-history-dialog";

const SEARCH_DEBOUNCE_MS = 450;

const STOCK_COLUMN_LABELS: Readonly<Record<string, string>> = {
  variant: "Biến thể",
  type: "Loại sản phẩm",
  availability: "Trạng thái",
  onHand: "Tồn kho",
  reserved: "Đang giữ",
  available: "Khả dụng",
  avgCostVnd: "Giá vốn BQ",
  lastPurchase: "Giá nhập gần nhất",
  actions: "Thao tác"
};

function resolveStockBadge(item: StockRow, canWrite: boolean) {
  if (item.availability === "out_of_stock") {
    return INVENTORY_AVAILABILITY_BADGE.out_of_stock;
  }
  if (canWrite && item.lowStock) {
    return INVENTORY_AVAILABILITY_BADGE.low_stock;
  }
  return INVENTORY_AVAILABILITY_BADGE.in_stock;
}

function availableToneClass(item: StockRow): string {
  if (item.availability === "out_of_stock" || Number(item.available ?? 0) <= 0) {
    return "text-[var(--bad-fg)]";
  }
  if (item.lowStock) {
    return "text-[var(--warn-fg)]";
  }
  return "text-[var(--ok-fg)]";
}

const StockSummaryBar = memo(function StockSummaryBar({
  canWrite,
  activeStatus,
  onSelectStatus
}: {
  canWrite: boolean;
  activeStatus: string;
  onSelectStatus: (nextStatus: string) => void;
}) {
  const { api: admin } = useAdmin();
  const api = useMemo(() => new InventoryApi(admin), [admin]);

  const totalQuery = useQuery({
    queryKey: [...inventoryStockKey, "summary", "total"],
    queryFn: ({ signal }) => api.listStock({ page: 1, pageSize: 1 }, signal),
    ...keepListWarm,
    staleTime: 30_000,
    refetchOnWindowFocus: false
  });

  const inStockQuery = useQuery({
    queryKey: [...inventoryStockKey, "summary", "in"],
    queryFn: ({ signal }) =>
      api.listStock({ page: 1, pageSize: 1, status: "in" }, signal),
    ...keepListWarm,
    staleTime: 30_000,
    refetchOnWindowFocus: false
  });

  const outOfStockQuery = useQuery({
    queryKey: [...inventoryStockKey, "summary", "out"],
    queryFn: ({ signal }) =>
      api.listStock({ page: 1, pageSize: 1, status: "out" }, signal),
    ...keepListWarm,
    staleTime: 30_000,
    refetchOnWindowFocus: false
  });

  const lowStockQuery = useQuery({
    queryKey: [...inventoryStockKey, "summary", "low"],
    queryFn: ({ signal }) =>
      api.listStock({ page: 1, pageSize: 1, status: "low" }, signal),
    enabled: canWrite,
    ...keepListWarm,
    staleTime: 30_000,
    refetchOnWindowFocus: false
  });

  const toggleStatus = useCallback(
    (target: string) => {
      onSelectStatus(activeStatus === target ? "" : target);
    },
    [activeStatus, onSelectStatus]
  );

  const segments = useMemo<SummarySegment[]>(() => {
    const inVal =
      inStockQuery.data != null ? Number(inStockQuery.data.totalItems ?? 0) : null;
    const outVal =
      outOfStockQuery.data != null
        ? Number(outOfStockQuery.data.totalItems ?? 0)
        : null;
    const lowVal =
      canWrite && lowStockQuery.data != null
        ? Number(lowStockQuery.data.totalItems ?? 0)
        : null;

    const list: SummarySegment[] = [
      {
        id: "in",
        label: "Còn hàng",
        value: inVal,
        tone: "ok",
        active: activeStatus ? activeStatus === "in" : undefined,
        title: "Lọc các biến thể còn hàng",
        onClick: () => toggleStatus("in")
      },
      ...(canWrite
        ? [
            {
              id: "low",
              label: "Tồn thấp",
              value: lowVal,
              tone: "warn" as const,
              active: activeStatus ? activeStatus === "low" : undefined,
              title: "Lọc các biến thể dưới ngưỡng tồn thấp",
              onClick: () => toggleStatus("low")
            }
          ]
        : []),
      {
        id: "out",
        label: "Hết hàng",
        value: outVal,
        tone: "bad",
        active: activeStatus ? activeStatus === "out" : undefined,
        title: "Lọc các biến thể hết hàng",
        onClick: () => toggleStatus("out")
      }
    ];
    return list;
  }, [
    inStockQuery.data,
    outOfStockQuery.data,
    lowStockQuery.data,
    canWrite,
    activeStatus,
    toggleStatus
  ]);

  const isLoading =
    totalQuery.isPending ||
    inStockQuery.isPending ||
    outOfStockQuery.isPending ||
    (canWrite && lowStockQuery.isPending);

  const totalText =
    totalQuery.data != null
      ? `${formatInt(totalQuery.data.totalItems)} biến thể`
      : "—";

  return (
    <SegmentedSummaryBar
      label="Tổng quan tồn kho"
      value={totalText}
      note={
        canWrite
          ? "Nhấn vào từng nhóm để lọc nhanh danh sách tồn kho."
          : "Hiển thị trạng thái còn hàng / hết hàng theo quyền được cấp."
      }
      segments={segments}
      loading={isLoading}
    />
  );
});

function StockTotal({
  label,
  value,
  loading,
  children
}: {
  label: string;
  value: string;
  loading: boolean;
  children: ReactNode;
}) {
  return (
    <div className="flex min-w-0 flex-col gap-0.5 px-5 py-4">
      <dt className="text-xs font-medium text-[var(--muted)]">{label}</dt>
      <dd className="m-0 space-y-0.5">
        {loading ? (
          <span className="block h-7 w-32 animate-pulse rounded bg-[var(--accent)]" />
        ) : (
          <>
            <strong className="block break-words text-[20px] font-bold leading-7 tracking-[-0.025em] text-[var(--fg)] tabular-nums">
              {value}
            </strong>
            <span className="block text-[11.5px] leading-4 text-[var(--muted)]">{children}</span>
          </>
        )}
      </dd>
    </div>
  );
}

// Totals follow the list's filters, so picking a type or a status answers "how much of this do I hold?".
const StockTotals = memo(function StockTotals({
  filters,
  canReadCosts
}: {
  filters: StockSummaryQuery;
  canReadCosts: boolean;
}) {
  const { api: admin } = useAdmin();
  const api = useMemo(() => new InventoryApi(admin), [admin]);
  const totals = useQuery({
    queryKey: [...inventoryStockKey, "summary", "totals", filters],
    queryFn: ({ signal }) => api.stockSummary(filters, signal),
    placeholderData: keepPreviousData,
    ...keepListWarm,
    staleTime: 15_000,
    refetchOnWindowFocus: false
  });

  if (totals.isError) {
    return (
      <FormErrorBanner
        error={totals.error}
        onReload={() => void totals.refetch()}
        reloadLabel="Tải lại tổng hàng tồn"
      />
    );
  }

  const data = totals.data;
  const loading = !data;
  const filtered = Boolean(filters.q || filters.status || filters.type);
  const missingCost = Number(data?.missingCostVariantCount ?? 0);
  const missingPrice = Number(data?.missingPriceVariantCount ?? 0);

  return (
    <SectionCard
      aria-labelledby="inventory-totals-heading"
      aria-busy={totals.isFetching}
      className={cn("transition-opacity", totals.isPlaceholderData && "opacity-60")}
    >
      <div className="flex flex-wrap items-baseline gap-x-2 border-b border-[var(--border-soft)] px-5 py-2.5">
        <h2 id="inventory-totals-heading" className="text-[13px] font-semibold text-[var(--fg)]">
          Tổng hàng tồn
        </h2>
        <span className="text-xs text-[var(--muted)]">
          {filtered ? "Tính theo bộ lọc đang chọn" : "Tính cho toàn kho"}
        </span>
      </div>
      <dl
        className={cn(
          "m-0 grid grid-cols-1 divide-y divide-[var(--border-soft)]",
          canReadCosts && "md:grid-cols-3 md:divide-x md:divide-y-0"
        )}
      >
        <StockTotal label="Số lượng tồn" value={`${formatInt(data?.onHand)} cái`} loading={loading}>
          {formatInt(data?.stockedVariantCount)} biến thể · đang giữ {formatInt(data?.reserved)} · bán được{" "}
          {formatInt(data?.available)}
        </StockTotal>
        {canReadCosts && (
          <>
            <StockTotal label="Tiền hàng tồn (giá vốn)" value={formatCostVnd(data?.costValueVnd)} loading={loading}>
              {missingCost > 0
                ? `Chưa tính ${formatInt(missingCost)} biến thể có hàng nhưng chưa có giá vốn`
                : "Số lượng tồn × giá vốn bình quân"}
            </StockTotal>
            <StockTotal label="Nếu bán hết (giá niêm yết)" value={formatCostVnd(data?.listValueVnd)} loading={loading}>
              {missingPrice > 0
                ? `Chưa tính ${formatInt(missingPrice)} biến thể có hàng nhưng chưa có giá bán`
                : "Số lượng tồn × giá bán, chưa trừ khuyến mãi"}
            </StockTotal>
          </>
        )}
      </dl>
    </SectionCard>
  );
});

/** The latest price, with the yuan price and rate behind it; opens every purchase of the goods. */
function LastPurchase({ item, onOpen }: { item: StockRow; onOpen: (item: StockRow) => void }) {
  if (!item.lastPurchase) return <span className="text-[13px] text-[var(--muted)]">Chưa nhập</span>;
  const { unitCostCny, exchangeRate } = item.lastPurchase;
  return (
    <button
      type="button"
      aria-label={`Lịch sử giá nhập ${item.sku}`}
      onClick={() => onOpen(item)}
      className="cursor-pointer whitespace-nowrap rounded-[var(--radius-sm)] text-inherit tabular-nums"
    >
      <span className="text-[13px] text-[var(--fg-2)] underline decoration-[var(--border)] underline-offset-4">
        {formatCostVnd(item.lastPurchase.unitCostVnd)}
      </span>
      {unitCostCny !== null && (
        <span className="block text-[11.5px] text-[var(--muted)]" title={yuanPrice(unitCostCny, exchangeRate) ?? undefined}>
          {formatCny(unitCostCny)}
        </span>
      )}
    </button>
  );
}

const StockRowActions = memo(function StockRowActions({
  item,
  canUseReceipts,
  canAdjust,
  onCopySku
}: {
  item: StockRow;
  canUseReceipts: boolean;
  canAdjust: boolean;
  onCopySku: (sku: string) => void;
}) {
  return (
    <div className="inline-flex items-center justify-end gap-1">
      <Link
        href={`/inventory/${item.variantId}/movements`}
        aria-label={`Xem sổ kho ${item.sku}`}
        className={buttonClassName({ variant: "outline", size: "sm" })}
      >
        <BookOpen size={13} aria-hidden="true" />
        <span>Sổ kho</span>
      </Link>

      <DropdownMenu.Root>
        <DropdownMenu.Trigger asChild>
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label={`Thao tác thêm cho ${item.sku}`}
          >
            <MoreHorizontal size={15} aria-hidden="true" />
          </Button>
        </DropdownMenu.Trigger>
        <DropdownMenu.Portal>
          <DropdownMenu.Content
            align="end"
            sideOffset={6}
            className="z-40 min-w-[176px] rounded-[var(--radius)] border border-[var(--border)] bg-[var(--bg)] p-1 shadow-[var(--shadow-popover)]"
          >
            {canAdjust && (
              <DropdownMenu.Item asChild>
                <Link
                  href={inventoryQrHref(item)}
                  className="flex items-center gap-2 rounded-[var(--radius-sm)] px-2.5 py-1.5 text-[13px] text-[var(--fg)] outline-none hover:bg-[var(--accent)] focus:bg-[var(--accent)]"
                >
                  <SlidersHorizontal size={14} aria-hidden="true" className="text-[var(--muted)]" />
                  <span>Điều chỉnh tồn</span>
                </Link>
              </DropdownMenu.Item>
            )}
            {canUseReceipts && (
              <DropdownMenu.Item asChild>
                <Link
                  href={`/inventory/receipts/new?variantId=${item.variantId}`}
                  className="flex items-center gap-2 rounded-[var(--radius-sm)] px-2.5 py-1.5 text-[13px] text-[var(--fg)] outline-none hover:bg-[var(--accent)] focus:bg-[var(--accent)]"
                >
                  <PackagePlus
                    size={14}
                    aria-hidden="true"
                    className="text-[var(--muted)]"
                  />
                  <span>Nhập thêm</span>
                </Link>
              </DropdownMenu.Item>
            )}
            <DropdownMenu.Item
              onSelect={() => onCopySku(item.sku)}
              className="flex cursor-pointer items-center gap-2 rounded-[var(--radius-sm)] px-2.5 py-1.5 text-[13px] text-[var(--fg)] outline-none hover:bg-[var(--accent)] focus:bg-[var(--accent)]"
            >
              <Copy size={14} aria-hidden="true" className="text-[var(--muted)]" />
              <span>Sao chép SKU</span>
            </DropdownMenu.Item>
          </DropdownMenu.Content>
        </DropdownMenu.Portal>
      </DropdownMenu.Root>
    </div>
  );
});

export function StockListPanel({ perms }: { perms: InventoryPermissions }) {
  const { api: admin, queries } = useAdmin();
  const api = useMemo(() => new InventoryApi(admin), [admin]);
  const toast = useToast();

  // The adjustment page reads the product name from the catalogue.
  const canAdjust = perms.canAdjust && perms.canReadCatalog;
  const [chosen, setChosen] = useChosenStock();
  const [finding, setFinding] = useState(false);
  const [search, setSearch] = useState("");
  const [q, setQ] = useState("");
  const [typeId, setTypeId] = useState("");
  const [status, setStatus] = useState("");
  const [pagination, setPagination] = useState<PaginationState>({
    pageIndex: 0,
    pageSize: 20
  });

  // Opened from one product ("Xem tồn kho"): only that product's variants.
  const [{ productId }, changeAddress] = useListAddress(stockAddress);
  const [shownProductId, setShownProductId] = useState(productId);
  if (productId !== shownProductId) {
    setShownProductId(productId);
    setPagination((previous) => ({ ...previous, pageIndex: 0 }));
  }

  const trimmedSearch = search.trim();
  const searchPending = trimmedSearch !== q;
  useEffect(() => {
    if (!searchPending) return;
    const timer = window.setTimeout(
      () => {
        setQ(trimmedSearch);
        setPagination((previous) => ({ ...previous, pageIndex: 0 }));
      },
      trimmedSearch ? SEARCH_DEBOUNCE_MS : 0
    );
    return () => window.clearTimeout(timer);
  }, [trimmedSearch, searchPending]);

  // Never send status=low without inventory.write to prevent 403 loops.
  const effectiveStatus = status === "low" && !perms.canWrite ? "" : status;
  const effectiveType = perms.canReadCatalog ? typeId : "";

  const productTypes = useQuery({
    queryKey: inventoryProductTypesKey,
    queryFn: ({ signal }) => api.listProductTypes(signal),
    enabled: perms.canReadCatalog,
    ...keepListWarm,
    staleTime: 5 * 60_000,
    refetchOnWindowFocus: false
  });

  const filters = useMemo(
    () => ({
      q: q || undefined,
      status: effectiveStatus || undefined,
      type: effectiveType || undefined
    }),
    [q, effectiveStatus, effectiveType]
  );
  const params = useMemo(
    () => ({ ...paginationParams(pagination), ...filters, productId }),
    [pagination, filters, productId]
  );

  const stock = useQuery({
    queryKey: [...inventoryStockKey, params],
    placeholderData: keepPreviousData,
    ...keepListWarm,
    staleTime: 15_000,
    refetchOnWindowFocus: false,
    queryFn: async ({ signal }) => {
      const result = await api.listStock(params, signal);
      if (!signal.aborted) {
        cacheVariantLabels(queries, result.items.map(toVariantLabel));
      }
      return result;
    }
  });

  const handleSelectStatus = useCallback((nextStatus: string) => {
    setStatus(nextStatus);
    setPagination((prev) => ({ ...prev, pageIndex: 0 }));
  }, []);

  const handleSelectType = useCallback((nextType: string) => {
    setTypeId(nextType);
    setPagination((prev) => ({ ...prev, pageIndex: 0 }));
  }, []);

  const handleClearFilters = useCallback(() => {
    setSearch("");
    setQ("");
    setTypeId("");
    setStatus("");
    setPagination((prev) => ({ ...prev, pageIndex: 0 }));
    changeAddress({ productId: undefined });
  }, [changeAddress]);

  const [purchasesOf, setPurchasesOf] = useState<StockRow | null>(null);

  const handleCopySku = useCallback(
    (sku: string) => {
      void copyTextToClipboard(sku).then((ok) => {
        if (ok) {
          toast.success("Đã sao chép SKU", sku);
        } else {
          toast.error(
            "Không thể sao chép SKU",
            "Trình duyệt chặn truy cập bộ nhớ tạm."
          );
        }
      });
    },
    [toast]
  );

  const getRowContextMenu = useCallback(
    (item: StockRow): { title: string; items: readonly RowContextMenuItem[] } => {
      const fullName = item.variantName
        ? `${item.productName} · ${item.variantName}`
        : item.productName;
      const navItems: RowContextMenuItem[] = [
        ...(perms.canReadCosts
          ? [
              {
                id: "purchase-history",
                label: "Lịch sử giá nhập",
                onSelect: () => setPurchasesOf(item),
                icon: <History size={14} aria-hidden="true" className="opacity-70" />,
                dividerBefore: true
              }
            ]
          : []),
        ...(perms.canViewMovements
          ? [
              {
                id: "open-movements",
                label: "Xem sổ kho",
                href: `/inventory/${item.variantId}/movements`,
                icon: <BookOpen size={14} aria-hidden="true" className="opacity-70" />,
                dividerBefore: true
              }
            ]
          : []),
        ...(canAdjust
          ? [
              {
                id: "adjust-stock",
                label: "Điều chỉnh tồn",
                href: inventoryQrHref(item),
                icon: <SlidersHorizontal size={14} aria-hidden="true" className="opacity-70" />
              }
            ]
          : []),
        ...(perms.canUseReceipts
          ? [
              {
                id: "create-receipt",
                label: "Nhập thêm hàng",
                href: `/inventory/receipts/new?variantId=${item.variantId}`,
                icon: <PackagePlus size={14} aria-hidden="true" className="opacity-70" />,
                dividerBefore: !perms.canViewMovements
              }
            ]
          : [])
      ];

      return {
        title: item.sku,
        items: [
          {
            id: "copy-sku",
            label: "Sao chép SKU",
            hint: item.sku,
            copyValue: item.sku,
            copyLabel: "SKU"
          },
          {
            id: "copy-product-name",
            label: "Sao chép tên sản phẩm",
            copyValue: item.productName,
            copyLabel: "tên sản phẩm"
          },
          ...(item.variantName
            ? [
                {
                  id: "copy-variant-name",
                  label: "Sao chép tên biến thể",
                  copyValue: fullName,
                  copyLabel: "tên biến thể"
                }
              ]
            : []),
          {
            id: "copy-variant-id",
            label: "Sao chép mã biến thể",
            hint: shortVariantId(item.variantId),
            copyValue: item.variantId,
            copyLabel: "mã biến thể"
          },
          ...navItems
        ]
      };
    },
    [canAdjust, perms.canReadCosts, perms.canUseReceipts, perms.canViewMovements]
  );

  const handleRefresh = useCallback(() => {
    void stock.refetch();
    void queries.invalidateQueries({ queryKey: [...inventoryStockKey, "summary"] });
  }, [stock, queries]);

  const typeMap = useMemo(() => {
    const map = new Map<string, string>();
    for (const item of productTypes.data ?? []) map.set(item.id, item.name);
    return map;
  }, [productTypes.data]);

  const typeOptions = useMemo<SelectOption[]>(
    () => [
      { value: "", label: "Tất cả loại" },
      ...(productTypes.data ?? []).map((item) => ({
        value: item.id,
        label: item.name
      }))
    ],
    [productTypes.data]
  );

  const statusOptions = useMemo<SelectOption[]>(
    () => [
      { value: "", label: "Tất cả trạng thái" },
      { value: "in", label: "Còn hàng" },
      { value: "out", label: "Hết hàng" },
      ...(perms.canWrite ? [{ value: "low", label: "Tồn thấp" }] : [])
    ],
    [perms.canWrite]
  );

  const columns = useMemo<ColumnDef<StockRow>[]>(() => {
    const base: ColumnDef<StockRow>[] = [
      {
        id: "variant",
        header: "Biến thể",
        enableHiding: false,
        cell: ({ row: { original: item } }) => {
          const fullName = item.variantName
            ? `${item.productName} · ${item.variantName}`
            : item.productName;
          return (
            <div className="min-w-[170px] max-w-[210px] min-[1440px]:max-w-[320px] space-y-1">
              <div>
                <CopyableText
                  variant="code-badge"
                  size="xs"
                  value={item.sku}
                  label="SKU"
                />
              </div>
              <div className="min-w-0">
                <CopyableText
                  variant="inline-hover"
                  value={fullName}
                  label={item.variantName ? "tên biến thể" : "tên sản phẩm"}
                  textClassName="text-[13px] leading-snug text-[var(--fg-2)]"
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
            </div>
          );
        }
      }
    ];

    if (perms.canReadCatalog) {
      base.push({
        id: "type",
        header: "Loại sản phẩm",
        cell: ({ row }) => (
          <span className="text-[13px] text-[var(--muted)]">
            {typeMap.get(row.original.productTypeId) ?? "Chưa phân loại"}
          </span>
        )
      });
    }

    base.push({
      id: "availability",
      header: "Trạng thái",
      cell: ({ row: { original: item } }) => {
        const badge = resolveStockBadge(item, perms.canWrite);
        return <StatusBadge label={badge.label} tone={badge.tone} />;
      }
    });

    if (perms.canWrite) {
      base.push(
        {
          id: "onHand",
          header: "Tồn kho",
          meta: { align: "right" as const },
          cell: ({ row }) => (
            <span className="text-[13px] font-medium text-[var(--fg)] tabular-nums">
              {formatInt(row.original.onHand)}
            </span>
          )
        },
        {
          id: "reserved",
          header: "Đang giữ",
          meta: { align: "right" as const },
          cell: ({ row }) => (
            <span className="text-[13px] text-[var(--muted)] tabular-nums">
              {formatInt(row.original.reserved)}
            </span>
          )
        },
        {
          id: "available",
          header: "Khả dụng",
          meta: { align: "right" as const },
          cell: ({ row: { original: item } }) => (
            <span
              className={cn(
                "text-[13px] font-semibold tabular-nums",
                availableToneClass(item)
              )}
            >
              {formatInt(item.available)}
            </span>
          )
        }
      );
    }

    if (perms.canReadCosts) {
      base.push({
        id: "avgCostVnd",
        header: "Giá vốn BQ",
        meta: { align: "right" as const },
        cell: ({ row: { original: item } }) => {
          const stockCost = stockCostVnd(item.onHand, item.avgCostVnd);
          return (
            <div className="whitespace-nowrap tabular-nums">
              <span className="text-[13px] text-[var(--fg-2)]">{formatCostVnd(item.avgCostVnd)}</span>
              {stockCost !== null && stockCost > 0 && (
                <span className="block text-[11.5px] text-[var(--muted)]">Tổng {formatCostVnd(stockCost)}</span>
              )}
            </div>
          );
        }
      });
      base.push({
        id: "lastPurchase",
        header: "Nhập gần nhất",
        meta: { align: "right" as const },
        cell: ({ row: { original: item } }) => <LastPurchase item={item} onOpen={setPurchasesOf} />
      });
    }

    if (perms.canViewMovements) {
      base.push({
        id: "actions",
        header: "Thao tác",
        enableHiding: false,
        meta: { align: "right" as const },
        cell: ({ row: { original: item } }) => (
          <StockRowActions
            item={item}
            canUseReceipts={perms.canUseReceipts}
            canAdjust={canAdjust}
            onCopySku={handleCopySku}
          />
        )
      });
    }

    return base;
  }, [perms, canAdjust, typeMap, handleCopySku]);

  // A product named in the address wins over goods scanned earlier.
  const showChosen = chosen.length > 0 && !productId;
  const finder = finding || showChosen ? (
    <ChosenStock
      ids={productId ? [] : chosen}
      onChange={(ids) => { changeAddress({ productId: undefined }); setChosen(ids); }}
      onClose={() => { setChosen([]); setFinding(false); }}
      perms={perms}
      canAdjust={canAdjust}
    />
  ) : (
    <Button onClick={() => setFinding(true)}>
      <ScanLine size={15} aria-hidden="true" />
      <span>Quét hoặc dán mã để tìm</span>
    </Button>
  );

  const hasActiveFilters = Boolean(q || effectiveType || effectiveStatus || productId);

  // The same component stays in place when the first goods arrive, so its camera and messages do too.
  return (
    <div className="space-y-4">
      {finder}
      {!showChosen && <>
      <StockSummaryBar
        canWrite={perms.canWrite}
        activeStatus={effectiveStatus}
        onSelectStatus={handleSelectStatus}
      />

      {/* The totals cannot be narrowed to one product. */}
      {perms.canWrite && !productId && <StockTotals filters={filters} canReadCosts={perms.canReadCosts} />}

      {perms.canViewAlerts && <AlertsPanel />}

      {perms.canReadCatalog && productTypes.isError && (
        <FormErrorBanner
          error={productTypes.error}
          onReload={() => void productTypes.refetch()}
          reloadLabel="Tải lại loại sản phẩm"
        />
      )}

      <section aria-labelledby="inventory-stock-heading">
        <h2 id="inventory-stock-heading" className="sr-only">
          Danh sách tồn kho
        </h2>

        {productId && (
          <Alert
            tone="info"
            role="status"
            className="mb-3"
            action={
              <Button variant="outline" size="sm" onClick={() => changeAddress({ productId: undefined })}>
                Xem cả kho
              </Button>
            }
          >
            {stock.data && !stock.isPlaceholderData && stock.data.items[0]
              ? `Đang xem tồn kho của: ${stock.data.items[0].productName}`
              : "Đang xem tồn kho của một sản phẩm"}
          </Alert>
        )}

        <DataTable<StockRow>
          density="compact"
          caption="Danh sách tồn kho theo biến thể"
          data={stock.data?.items ?? []}
          columns={columns}
          totalItems={Number(stock.data?.totalItems ?? 0)}
          pagination={pagination}
          onPaginationChange={setPagination}
          loading={stock.isPending && !stock.data}
          fetching={stock.isFetching || searchPending}
          searchLoading={searchPending || (stock.isFetching && Boolean(q))}
          error={stock.error}
          onRetry={() => void stock.refetch()}
          onRefresh={handleRefresh}
          getRowId={(row) => row.variantId}
          showRowNumbers
          getRowContextMenu={getRowContextMenu}
          searchValue={search}
          onSearchChange={setSearch}
          searchPlaceholder="Tìm SKU hoặc tên sản phẩm…"
          searchLabel="Tìm SKU hoặc tên sản phẩm"
          enableColumnVisibility
          columnLabels={STOCK_COLUMN_LABELS}
          itemUnitLabel="biến thể"
          emptyMessage={
            hasActiveFilters
              ? "Không có biến thể nào khớp bộ lọc hiện tại."
              : "Chưa có dữ liệu tồn kho."
          }
          toolbarFilters={
            <>
              {perms.canReadCatalog && (
                <div className="w-full shrink-0 sm:w-[172px]">
                  <Select
                    size="sm"
                    searchable="auto"
                    ariaLabel="Loại sản phẩm"
                    value={effectiveType}
                    onValueChange={handleSelectType}
                    options={typeOptions}
                    disabled={productTypes.isPending}
                  />
                </div>
              )}

              <div className="w-full shrink-0 sm:w-[164px]">
                <Select
                  size="sm"
                  searchable={false}
                  ariaLabel="Trạng thái tồn kho"
                  value={effectiveStatus}
                  onValueChange={handleSelectStatus}
                  options={statusOptions}
                />
              </div>

              {hasActiveFilters && (
                <Button variant="ghost" size="sm" onClick={handleClearFilters}>
                  <X size={13} aria-hidden="true" />
                  <span>Xóa lọc</span>
                </Button>
              )}
            </>
          }
          renderMobileCard={(item, meta) => {
            const badge = resolveStockBadge(item, perms.canWrite);
            const fullName = item.variantName
              ? `${item.productName} · ${item.variantName}`
              : item.productName;
            return (
              <div className="space-y-2.5">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0 flex-1 space-y-1">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <CopyableText
                        variant="code-badge"
                        size="xs"
                        value={item.sku}
                        label="SKU"
                      />
                      <StatusBadge label={badge.label} tone={badge.tone} />
                    </div>
                    <div className="min-w-0">
                      <CopyableText
                        variant="inline-hover"
                        value={fullName}
                        label={item.variantName ? "tên biến thể" : "tên sản phẩm"}
                        textClassName="text-[13.5px] font-medium text-[var(--fg)]"
                        displayText={
                          <>
                            <span>{item.productName}</span>
                            {item.variantName ? (
                              <span className="font-normal text-[var(--muted)]">
                                {" "}
                                · {item.variantName}
                              </span>
                            ) : null}
                          </>
                        }
                      />
                    </div>
                    {perms.canReadCatalog && (
                      <p className="text-xs text-[var(--muted)]">
                        {typeMap.get(item.productTypeId) ?? "Chưa phân loại"}
                      </p>
                    )}
                  </div>

                  {meta.openContextMenu && (
                    <RowContextMenuButton
                      ariaLabel={`Tùy chọn sao chép và thao tác cho ${item.sku}`}
                      onOpen={meta.openContextMenu}
                    />
                  )}
                </div>

                {(perms.canWrite || perms.canReadCosts) && (
                  <div className="grid grid-cols-2 gap-2 rounded-[var(--radius)] border border-[var(--border-soft)] bg-[var(--canvas)]/70 px-3 py-2 text-xs tabular-nums">
                    {perms.canWrite && (
                      <>
                        <div>
                          <span className="text-[var(--muted)]">Tồn kho</span>
                          <p className="font-semibold text-[var(--fg)]">
                            {formatInt(item.onHand)}
                          </p>
                        </div>
                        <div>
                          <span className="text-[var(--muted)]">Đang giữ</span>
                          <p className="font-semibold text-[var(--fg)]">
                            {formatInt(item.reserved)}
                          </p>
                        </div>
                        <div>
                          <span className="text-[var(--muted)]">Khả dụng</span>
                          <p className={cn("font-semibold", availableToneClass(item))}>
                            {formatInt(item.available)}
                          </p>
                        </div>
                      </>
                    )}
                    {perms.canReadCosts && (
                      <div>
                        <span className="text-[var(--muted)]">Giá vốn BQ</span>
                        <p className="font-semibold text-[var(--fg)]">
                          {formatCostVnd(item.avgCostVnd)}
                        </p>
                      </div>
                    )}
                    {perms.canReadCosts && (
                      <div className="col-span-2">
                        <span className="text-[var(--muted)]">Giá nhập gần nhất</span>
                        <div className="[&_button]:text-left">
                          <LastPurchase item={item} onOpen={setPurchasesOf} />
                        </div>
                      </div>
                    )}
                    {perms.canWrite && perms.canReadCosts && (
                      <div className="col-span-2">
                        <span className="text-[var(--muted)]">Tiền hàng tồn</span>
                        <p className="font-semibold text-[var(--fg)]">
                          {formatCostVnd(stockCostVnd(item.onHand, item.avgCostVnd))}
                        </p>
                      </div>
                    )}
                  </div>
                )}

                {perms.canViewMovements && (
                  <div className="flex flex-wrap items-center gap-1.5">
                    <Link
                      href={`/inventory/${item.variantId}/movements`}
                      aria-label={`Xem sổ kho ${item.sku}`}
                      className={buttonClassName({ variant: "outline", size: "sm" })}
                    >
                      <BookOpen size={13} aria-hidden="true" />
                      <span>Sổ kho</span>
                    </Link>
                    {perms.canUseReceipts && (
                      <Link
                        href={`/inventory/receipts/new?variantId=${item.variantId}`}
                        className={buttonClassName({ variant: "outline", size: "sm" })}
                      >
                        <PackagePlus size={13} aria-hidden="true" />
                        <span>Nhập thêm</span>
                      </Link>
                    )}
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={() => handleCopySku(item.sku)}
                    >
                      <Copy size={13} aria-hidden="true" />
                      <span>Sao chép SKU</span>
                    </Button>
                  </div>
                )}
              </div>
            );
          }}
        />
      </section>
      </>}

      {purchasesOf && (
        <PurchaseHistoryDialog
          key={purchasesOf.variantId}
          variantId={purchasesOf.variantId}
          title={`${purchasesOf.sku} · ${purchasesOf.productName}`}
          onClose={() => setPurchasesOf(null)}
        />
      )}
    </div>
  );
}
