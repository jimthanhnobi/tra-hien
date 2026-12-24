"use client";

import { ProductQrButton } from "./product-qr";
import { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import dynamic from "next/dynamic";
import Link from "next/link";
import { useRouter } from "next/navigation";
import * as DropdownMenu from "@radix-ui/react-dropdown-menu";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import type { ColumnDef, PaginationState, RowSelectionState, VisibilityState } from "@tanstack/react-table";
import {
  Check,
  ChevronDown,
  ChevronUp,
  Copy,
  Download,
  ExternalLink,
  Filter,
  Loader2,
  MoreHorizontal,
  Pencil,
  Plus,
  PlusCircle,
  Upload,
  Warehouse,
  X
} from "lucide-react";
import { ApiError, type Auth } from "../../lib/api";
import { cn } from "../../lib/cn";
import { nullable, parseVnd } from "../../lib/product-forms";
import {
  ProductsApi,
  editorKey,
  productIdPattern,
  productRoute,
  productsKey,
  type ProductListRow,
  type ProductQuery
} from "../../lib/products-api";
import { ProductInsightsApi, productInsightsKey } from "../../lib/product-insights";
import {
  Alert,
  Badge,
  Button,
  CopyableText,
  DataTable,
  FormErrorBanner,
  FormField,
  InlineLoading,
  Input,
  PageHeader,
  Popover,
  RowContextMenuButton,
  SectionCard,
  SectionCardBody,
  SectionCardHeader,
  SegmentedSummaryBar,
  Select,
  StatusBadge as UiStatusBadge,
  SwitchField,
  Textarea,
  buttonClassName,
  copyTextToClipboard,
  paginationParams,
  useToast,
  type RowContextMenuItem,
  type SummarySegment
} from "../ui/index";
import { useAdmin } from "../providers";
import { StatusPage } from "../shell/status-page";
import { ProductImportPanel } from "./product-import-panel";
import {
  ReferenceSelect,
  useProductTypes,
  useTaxonomy
} from "./product-references";
import { useProductNavigationGuard } from "./product-navigation";
import { fieldMessage, inputError, ProductThumbnail } from "./product-fields";
import { ProductRichText } from "./product-rich-text";
import {
  PRODUCT_TABLE_COLUMN_LABELS,
  STATUS_FILTER_OPTIONS,
  STOCK_FILTER_OPTIONS,
  formatCategoryName,
  formatMaterialArtisan,
  formatProductPrice,
  formatShortDate,
  formatStockDisplay,
  resolveProductSeoReadiness,
  resolveProductStatusBadge,
  toProductStock
} from "./product-list-helpers";

export type ProductsPage = "list" | "new" | "import" | { id: string };
export type ProductUser = Auth["user"];
type SummarySegmentId = "active-in" | "active-out" | "draft" | "archived";

const countFormat = new Intl.NumberFormat("vi-VN");
const ProductEditor = dynamic(
  () => import("./product-editor").then((module) => module.ProductEditor),
  { loading: () => <InlineLoading label="Đang tải trình chỉnh sửa…" className="py-16" /> }
);

export function ProductsScreen({ page, user }: { page: ProductsPage; user: ProductUser }) {
  const canWrite = user.permissions.includes("catalog.write");
  const canReadInventory = user.permissions.includes("inventory.read");

  if (page === "list") {
    return (
      <div className="min-w-0">
        <ProductList canWrite={canWrite} canReadInventory={canReadInventory} />
      </div>
    );
  }

  if (page === "import") {
    return (
      <div className="min-w-0">
        {canWrite ? <ProductImportPanel user={user} /> : <StatusPage status={403} embedded />}
      </div>
    );
  }

  return (
    <div className="min-w-0">
      {page === "new" ? (
        canWrite ? (
          <CreateProduct user={user} />
        ) : (
          <SectionCard className="mx-auto max-w-lg">
            <SectionCardBody className="space-y-4 py-8 text-center">
              <h1 className="text-xl font-semibold text-[var(--fg)]">
                Bạn chưa có quyền tạo sản phẩm
              </h1>
              <p className="text-[13px] text-[var(--muted)]">
                Liên hệ quản trị viên để được cấp quyền quản lý danh mục (catalog.write).
              </p>
              <div className="pt-1">
                <Link
                  href={productRoute}
                  className={buttonClassName({ variant: "outline", size: "md" })}
                >
                  Về danh sách sản phẩm
                </Link>
              </div>
            </SectionCardBody>
          </SectionCard>
        )
      ) : (
        <ProductEditor key={page.id} id={page.id} user={user} />
      )}
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* Zone 1: Static Page Header (never re-renders on table filter/page/search)  */
/* -------------------------------------------------------------------------- */
const ProductPageHeader = memo(function ProductPageHeader({
  canWrite
}: {
  canWrite: boolean;
}) {
  return (
    <header className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
      <div className="min-w-0">
        <h1 className="text-2xl font-bold leading-8 tracking-[-0.025em] text-[var(--fg)]">
          Sản phẩm
        </h1>
        <p className="mt-0.5 text-[13px] leading-5 text-[var(--muted)]">
          Quản lý catalog, biến thể, giá bán, tồn kho và mức sẵn sàng SEO.
        </p>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        {canWrite && (
          <Link
            href={`${productRoute}/import`}
            className={buttonClassName({ variant: "outline", size: "md" })}
          >
            <Upload size={15} aria-hidden="true" />
            <span>Import Excel</span>
          </Link>
        )}
        <Button
          variant="outline"
          size="md"
          disabled
          title="API xuất danh sách sản phẩm hiện chưa được đặc tả — đang chờ Owner chốt phạm vi."
        >
          <Download size={15} aria-hidden="true" />
          <span>Xuất file</span>
        </Button>
        {canWrite && (
          <Link
            href={`${productRoute}/new`}
            className={buttonClassName({ variant: "primary", size: "md" })}
          >
            <Plus size={15} aria-hidden="true" />
            <span>Thêm sản phẩm</span>
          </Link>
        )}
      </div>
    </header>
  );
});

/* -------------------------------------------------------------------------- */
/* Zone 2: Catalog Overview Bar (owns summaryQuery, isolated from table)      */
/* -------------------------------------------------------------------------- */
const ProductSummarySection = memo(function ProductSummarySection({
  activeSegment,
  onSelectSegment
}: {
  activeSegment: SummarySegmentId | null;
  onSelectSegment: (segment: SummarySegmentId) => void;
}) {
  const { api: admin } = useAdmin();
  const api = useMemo(() => new ProductsApi(admin), [admin]);

  const summaryQuery = useQuery({
    queryKey: [...productsKey, "summary"],
    staleTime: 60_000,
    gcTime: 5 * 60_000,
    refetchOnWindowFocus: false,
    queryFn: async ({ signal }) => {
      const [activeAll, activeInStock, draftAll, archivedAll] = await Promise.all([
        api.list({ status: "active", page: 1, pageSize: 1 }, signal),
        api.list({ status: "active", stock: "in", page: 1, pageSize: 1 }, signal),
        api.list({ status: "draft", page: 1, pageSize: 1 }, signal),
        api.list({ status: "archived", page: 1, pageSize: 1 }, signal)
      ]);
      const activeTotal = Number(activeAll.totalItems ?? 0);
      const inStock = Math.min(activeTotal, Number(activeInStock.totalItems ?? 0));
      const outOrSold = Math.max(0, activeTotal - inStock);
      const draft = Number(draftAll.totalItems ?? 0);
      const archived = Number(archivedAll.totalItems ?? 0);
      return {
        total: activeTotal + draft + archived,
        inStock,
        outOrSold,
        draft,
        archived
      };
    }
  });

  const segments = useMemo<SummarySegment[]>(() => {
    const data = summaryQuery.data;
    return [
      {
        id: "active-in",
        label: "Đang bán · còn hàng",
        value: data ? data.inStock : null,
        tone: "ok",
        active: activeSegment ? activeSegment === "active-in" : undefined,
        title: "Lọc sản phẩm đang bán còn hàng",
        onClick: () => onSelectSegment("active-in")
      },
      {
        id: "active-out",
        label: "Hết hàng / độc bản đã bán",
        value: data ? data.outOrSold : null,
        tone: "tea",
        active: activeSegment ? activeSegment === "active-out" : undefined,
        title: "Lọc sản phẩm đang bán nhưng hết hàng hoặc độc bản đã bán",
        onClick: () => onSelectSegment("active-out")
      },
      {
        id: "draft",
        label: "Bản nháp",
        value: data ? data.draft : null,
        tone: "warn",
        active: activeSegment ? activeSegment === "draft" : undefined,
        title: "Lọc sản phẩm bản nháp",
        onClick: () => onSelectSegment("draft")
      },
      {
        id: "archived",
        label: "Lưu trữ (301)",
        value: data ? data.archived : null,
        tone: "neu",
        active: activeSegment ? activeSegment === "archived" : undefined,
        title: "Lọc sản phẩm đã lưu trữ",
        onClick: () => onSelectSegment("archived")
      }
    ];
  }, [summaryQuery.data, activeSegment, onSelectSegment]);

  const valueText =
    summaryQuery.data?.total != null
      ? `${countFormat.format(summaryQuery.data.total)} SP`
      : "—";

  return (
    <SegmentedSummaryBar
      label="Tổng sản phẩm trong catalog"
      value={valueText}
      segments={segments}
      loading={summaryQuery.isPending}
    />
  );
});

interface FilterOption {
  readonly value: string;
  readonly label: string;
}

const FacetedDropdownFilter = memo(function FacetedDropdownFilter({
  label,
  value,
  options,
  onChange,
  disabled = false
}: {
  label: string;
  value: string;
  options: readonly FilterOption[];
  onChange: (value: string) => void;
  disabled?: boolean;
}) {
  const selectedLabel = options.find((opt) => opt.value === value && opt.value !== "")?.label;
  return (
    <DropdownMenu.Root>
      <DropdownMenu.Trigger asChild>
        <Button
          variant="outline"
          size="sm"
          disabled={disabled}
          className={cn(
            selectedLabel &&
              "border-[var(--primary-border)] bg-[var(--primary-soft)]/60 text-[var(--primary-ink)]"
          )}
        >
          <PlusCircle size={13} aria-hidden="true" />
          <span>{label}</span>
          {selectedLabel && (
            <>
              <span aria-hidden="true" className="mx-0.5 h-3.5 w-px bg-[var(--primary-border)]" />
              <span className="max-w-[110px] truncate font-semibold text-[var(--primary)]">
                {selectedLabel}
              </span>
            </>
          )}
        </Button>
      </DropdownMenu.Trigger>
      <DropdownMenu.Portal>
        <DropdownMenu.Content
          align="start"
          sideOffset={6}
          className="z-40 max-h-[280px] min-w-[200px] overflow-y-auto rounded-[var(--radius)] border border-[var(--border)] bg-[var(--bg)] p-1 shadow-[var(--shadow-popover)]"
        >
          {options.map((opt) => {
            const isSelected = value === opt.value;
            return (
              <DropdownMenu.Item
                key={opt.value || "_all"}
                onSelect={() => onChange(opt.value)}
                className={cn(
                  "flex cursor-pointer items-center justify-between gap-2 rounded-[var(--radius-sm)] px-2.5 py-1.5 text-[13px] outline-none hover:bg-[var(--accent)] focus:bg-[var(--accent)]",
                  isSelected ? "font-semibold text-[var(--fg)]" : "text-[var(--fg-2)]"
                )}
              >
                <span className="truncate">{opt.label}</span>
                {isSelected && (
                  <Check size={14} className="shrink-0 text-[var(--primary)]" aria-hidden="true" />
                )}
              </DropdownMenu.Item>
            );
          })}
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  );
});

const ProductRowActions = memo(function ProductRowActions({
  row,
  canWrite,
  canReadInventory,
  onCopy
}: {
  row: ProductListRow;
  canWrite: boolean;
  canReadInventory: boolean;
  onCopy: (label: string, value: string) => void;
}) {
  const validId = Boolean(row.id && productIdPattern.test(row.id));
  return (
    <DropdownMenu.Root>
      <DropdownMenu.Trigger asChild>
        <Button
          variant="ghost"
          size="icon-sm"
          aria-label={`Thao tác cho ${row.name ?? "sản phẩm"}`}
          className="text-[var(--fg)]"
        >
          <MoreHorizontal size={16} aria-hidden="true" />
        </Button>
      </DropdownMenu.Trigger>
      <DropdownMenu.Portal>
        <DropdownMenu.Content
          align="end"
          sideOffset={6}
          className="z-40 min-w-[205px] rounded-[var(--radius)] border border-[var(--border)] bg-[var(--bg)] p-1 shadow-[var(--shadow-popover)]"
        >
          {validId && (
            <DropdownMenu.Item asChild>
              <Link
                href={`${productRoute}/${row.id}`}
                className="flex items-center gap-2 rounded-[var(--radius-sm)] px-2.5 py-1.5 text-[13px] text-[var(--fg)] outline-none hover:bg-[var(--accent)] focus:bg-[var(--accent)]"
              >
                {canWrite ? (
                  <Pencil size={14} aria-hidden="true" className="text-[var(--muted)]" />
                ) : (
                  <ExternalLink size={14} aria-hidden="true" className="text-[var(--muted)]" />
                )}
                <span>{canWrite ? "Chỉnh sửa sản phẩm" : "Xem chi tiết"}</span>
              </Link>
            </DropdownMenu.Item>
          )}
          {row.name && (
            <DropdownMenu.Item
              onSelect={() => onCopy("tên sản phẩm", row.name!)}
              className="flex cursor-pointer items-center gap-2 rounded-[var(--radius-sm)] px-2.5 py-1.5 text-[13px] text-[var(--fg)] outline-none hover:bg-[var(--accent)] focus:bg-[var(--accent)]"
            >
              <Copy size={14} aria-hidden="true" className="text-[var(--muted)]" />
              <span>Sao chép tên sản phẩm</span>
            </DropdownMenu.Item>
          )}
          {row.skuBase && (
            <DropdownMenu.Item
              onSelect={() => onCopy("SKU", row.skuBase!)}
              className="flex cursor-pointer items-center gap-2 rounded-[var(--radius-sm)] px-2.5 py-1.5 text-[13px] text-[var(--fg)] outline-none hover:bg-[var(--accent)] focus:bg-[var(--accent)]"
            >
              <Copy size={14} aria-hidden="true" className="text-[var(--muted)]" />
              <span className="truncate">Sao chép SKU ({row.skuBase})</span>
            </DropdownMenu.Item>
          )}
          {row.slug && (
            <DropdownMenu.Item
              onSelect={() => onCopy("đường dẫn slug", `/san-pham/${row.slug}`)}
              className="flex cursor-pointer items-center gap-2 rounded-[var(--radius-sm)] px-2.5 py-1.5 text-[13px] text-[var(--fg)] outline-none hover:bg-[var(--accent)] focus:bg-[var(--accent)]"
            >
              <Copy size={14} aria-hidden="true" className="text-[var(--muted)]" />
              <span>Sao chép đường dẫn slug</span>
            </DropdownMenu.Item>
          )}
          {canReadInventory && (
            <DropdownMenu.Item asChild>
              <Link
                href="/inventory"
                className="flex items-center gap-2 rounded-[var(--radius-sm)] px-2.5 py-1.5 text-[13px] text-[var(--fg)] outline-none hover:bg-[var(--accent)] focus:bg-[var(--accent)]"
              >
                <Warehouse size={14} aria-hidden="true" className="text-[var(--muted)]" />
                <span>Xem tồn kho</span>
              </Link>
            </DropdownMenu.Item>
          )}
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  );
});

/* -------------------------------------------------------------------------- */
/* Zone 3: Products Table & Filters                                           */
/* -------------------------------------------------------------------------- */
function ProductList({
  canWrite,
  canReadInventory
}: {
  canWrite: boolean;
  canReadInventory: boolean;
}) {
  const { api: admin, queries } = useAdmin();
  const api = useMemo(() => new ProductsApi(admin), [admin]);
  const toast = useToast();
  const types = useProductTypes();
  const categories = useTaxonomy("categories");
  const materials = useTaxonomy("materials");
  const artisans = useTaxonomy("artisans");
  const insightsApi = useMemo(() => new ProductInsightsApi(admin), [admin]);

  const [search, setSearch] = useState("");
  const [q, setQ] = useState("");
  const [filters, setFilters] = useState<ProductQuery>({});
  const [pagination, setPagination] = useState<PaginationState>({
    pageIndex: 0,
    pageSize: 10
  });
  const [rowSelection, setRowSelection] = useState<RowSelectionState>({});

  const searchPending = search.trim() !== q;
  useEffect(() => {
    if (!searchPending) return;
    const trimmed = search.trim();
    const timer = window.setTimeout(
      () => {
        setQ(trimmed);
        setPagination((previous) => ({ ...previous, pageIndex: 0 }));
      },
      trimmed ? 450 : 0
    );
    return () => window.clearTimeout(timer);
  }, [search, searchPending]);

  const params = useMemo(
    () => ({ ...paginationParams(pagination), ...filters, q: q || undefined }),
    [pagination, filters, q]
  );

  const products = useQuery({
    queryKey: [...productsKey, "list", params],
    queryFn: ({ signal }) => api.list(params, signal),
    placeholderData: keepPreviousData,
    staleTime: 15_000,
    gcTime: 5 * 60_000,
    refetchOnWindowFocus: false
  });

  // Stock of the rows on screen, asked by id, so it does not depend on the size of the catalog.
  const rowIds = useMemo(
    () => (products.data?.items ?? []).flatMap((row) => (row.id && productIdPattern.test(row.id) ? [row.id] : [])),
    [products.data]
  );
  const insights = useQuery({
    queryKey: [...productInsightsKey, rowIds],
    queryFn: ({ signal }) => insightsApi.read(rowIds, signal),
    enabled: canReadInventory && rowIds.length > 0,
    placeholderData: keepPreviousData,
    staleTime: 15_000,
    gcTime: 5 * 60_000,
    refetchOnWindowFocus: false
  });

  const setFilter = useCallback((key: keyof ProductQuery, value: string) => {
    setFilters((previous) => ({ ...previous, [key]: value || undefined }));
    setPagination((previous) => ({ ...previous, pageIndex: 0 }));
    setRowSelection({});
  }, []);

  const clearAllFilters = useCallback(() => {
    setSearch("");
    setQ("");
    setFilters({});
    setPagination((previous) => ({ ...previous, pageIndex: 0 }));
    setRowSelection({});
  }, []);

  const clearExtraFilters = useCallback(() => {
    setFilters((previous) => ({
      ...previous,
      stock: undefined,
      type: undefined,
      material: undefined,
      artisan: undefined
    }));
    setPagination((previous) => ({ ...previous, pageIndex: 0 }));
    setRowSelection({});
  }, []);

  const handleSelectSegment = useCallback((segment: SummarySegmentId) => {
    setFilters((prev) => {
      const current: SummarySegmentId | null =
        prev.status === "active" && prev.stock === "in"
          ? "active-in"
          : prev.status === "active" && prev.stock === "out"
            ? "active-out"
            : prev.status === "draft" && !prev.stock
              ? "draft"
              : prev.status === "archived" && !prev.stock
                ? "archived"
                : null;
      if (current === segment) {
        return { ...prev, status: undefined, stock: undefined };
      }
      if (segment === "active-in") return { ...prev, status: "active", stock: "in" };
      if (segment === "active-out") return { ...prev, status: "active", stock: "out" };
      if (segment === "draft") return { ...prev, status: "draft", stock: undefined };
      return { ...prev, status: "archived", stock: undefined };
    });
    setPagination((prev) => ({ ...prev, pageIndex: 0 }));
    setRowSelection({});
  }, []);

  const handleCopyText = useCallback(
    (label: string, value: string) => {
      void copyTextToClipboard(value).then((ok) => {
        if (ok) {
          toast.success(`Đã sao chép ${label}`, value);
        } else {
          toast.error(
            `Không thể sao chép ${label}`,
            "Trình duyệt chặn truy cập bộ nhớ tạm."
          );
        }
      });
    },
    [toast]
  );

  const getProductContextMenu = useCallback(
    (row: ProductListRow): { title?: string; items: readonly RowContextMenuItem[] } => {
      const validId = Boolean(row.id && productIdPattern.test(row.id));
      const items: RowContextMenuItem[] = [];
      if (row.name) {
        items.push({
          id: "copy-name",
          label: "Sao chép tên sản phẩm",
          copyValue: row.name,
          copyLabel: "tên sản phẩm"
        });
      }
      if (row.skuBase) {
        items.push({
          id: "copy-sku",
          label: "Sao chép SKU",
          copyValue: row.skuBase,
          copyLabel: "SKU",
          hint: row.skuBase
        });
      }
      if (row.slug) {
        items.push({
          id: "copy-slug",
          label: "Sao chép đường dẫn slug",
          copyValue: `/san-pham/${row.slug}`,
          copyLabel: "đường dẫn slug",
          hint: row.slug
        });
      }
      if (validId) {
        items.push({
          id: "open-product",
          dividerBefore: items.length > 0,
          label: canWrite ? "Chỉnh sửa sản phẩm" : "Xem chi tiết",
          href: `${productRoute}/${row.id}`,
          icon: canWrite ? (
            <Pencil size={14} aria-hidden="true" />
          ) : (
            <ExternalLink size={14} aria-hidden="true" />
          )
        });
      }
      if (canReadInventory) {
        items.push({
          id: "open-inventory",
          dividerBefore: !validId && items.length > 0,
          label: "Xem tồn kho",
          href: "/inventory",
          icon: <Warehouse size={14} aria-hidden="true" />
        });
      }
      return {
        title: row.name || row.skuBase || "Sản phẩm",
        items
      };
    },
    [canReadInventory, canWrite]
  );

  const handleRefresh = useCallback(() => {
    void products.refetch();
    if (canReadInventory) void insights.refetch();
    void queries.invalidateQueries({ queryKey: [...productsKey, "summary"] });
  }, [products, insights, canReadInventory, queries]);

  const activeSegment: SummarySegmentId | null =
    filters.status === "active" && filters.stock === "in"
      ? "active-in"
      : filters.status === "active" && filters.stock === "out"
        ? "active-out"
        : filters.status === "draft" && !filters.stock
          ? "draft"
          : filters.status === "archived" && !filters.stock
            ? "archived"
            : null;

  const categoryNames = useMemo(
    () => new Map((categories.data ?? []).map((row) => [row.id, row.name])),
    [categories.data]
  );
  const materialNames = useMemo(
    () => new Map((materials.data ?? []).map((row) => [row.id, row.name])),
    [materials.data]
  );
  const artisanNames = useMemo(
    () => new Map((artisans.data ?? []).map((row) => [row.id, row.name])),
    [artisans.data]
  );

  const categoryOptions = useMemo<FilterOption[]>(
    () => [
      { value: "", label: "Tất cả danh mục" },
      ...(categories.data ?? []).map((row) => ({ value: row.id, label: row.name }))
    ],
    [categories.data]
  );
  const typeOptions = useMemo<FilterOption[]>(
    () => [
      { value: "", label: "Tất cả loại sản phẩm" },
      ...(types.data ?? []).map((row) => ({ value: row.id, label: row.name }))
    ],
    [types.data]
  );
  const materialOptions = useMemo<FilterOption[]>(
    () => [
      { value: "", label: "Tất cả chất liệu" },
      ...(materials.data ?? []).map((row) => ({ value: row.id, label: row.name }))
    ],
    [materials.data]
  );
  const artisanOptions = useMemo<FilterOption[]>(
    () => [
      { value: "", label: "Tất cả nghệ nhân" },
      ...(artisans.data ?? []).map((row) => ({ value: row.id, label: row.name }))
    ],
    [artisans.data]
  );

  const hasActiveFilters = Boolean(
    q ||
      filters.status ||
      filters.stock ||
      filters.category ||
      filters.type ||
      filters.material ||
      filters.artisan
  );

  const extraFilterCount = [
    filters.stock,
    filters.type,
    filters.material,
    filters.artisan
  ].filter(Boolean).length;

  const initialColumnVisibility = useMemo<VisibilityState>(
    () => ({
      updatedAt: false,
      ...(canReadInventory ? {} : { stock: false })
    }),
    [canReadInventory]
  );

  const stockMap = useMemo(
    () => new Map((insights.data?.items ?? []).map((item) => [item.productId, toProductStock(item.stock)])),
    [insights.data]
  );
  const stockLoading = insights.isPending || insights.isPlaceholderData;

  const columns = useMemo<ColumnDef<ProductListRow>[]>(
    () => [
      {
        id: "name",
        accessorKey: "name",
        header: "Sản phẩm",
        enableHiding: false,
        cell: ({ row: { original: row } }) => {
          const validId = Boolean(row.id && productIdPattern.test(row.id));
          return (
            <div className="flex w-[244px] max-w-[244px] items-center gap-2.5">
              <ProductThumbnail
                url={row.cover?.url}
                alt={row.cover?.altText || row.name || ""}
                size={40}
              />
              <div className="min-w-0 flex-1 space-y-0.5">
                <CopyableText
                  value={row.name ?? ""}
                  label="tên sản phẩm"
                  variant="inline-hover"
                  className="w-full"
                  displayText={
                    validId ? (
                      <Link
                        href={`${productRoute}/${row.id}`}
                        title={row.name}
                        className="block truncate text-[13.5px] font-semibold leading-5 text-[var(--fg)] transition-colors hover:text-[var(--primary-hover)]"
                      >
                        {row.name}
                      </Link>
                    ) : (
                      <span
                        title={row.name}
                        className="block truncate text-[13.5px] font-semibold leading-5 text-[var(--fg)]"
                      >
                        {row.name}
                      </span>
                    )
                  }
                />
                <div className="flex flex-wrap items-center gap-1.5 text-xs leading-4 text-[var(--muted)]">
                  {row.skuBase ? (
                    <CopyableText
                      value={row.skuBase}
                      label="SKU"
                      variant="code-badge"
                      size="xs"
                    />
                  ) : (
                    <span className="text-[11.5px] text-[var(--faint)]">Chưa có SKU</span>
                  )}
                  {row.isUniquePiece && (
                    <span className="shrink-0 rounded bg-[var(--tea-soft)] px-1 py-px text-[10px] font-semibold text-[var(--tea)]">
                      Độc bản
                    </span>
                  )}
                  {row.variantsCount > 1 && (
                    <span className="shrink-0 text-[11px] text-[var(--faint)]">
                      · {row.variantsCount} BT
                    </span>
                  )}
                </div>
              </div>
            </div>
          );
        }
      },
      {
        id: "category",
        header: "Danh mục",
        cell: ({ row: { original: row } }) => {
          const label = formatCategoryName(row, categoryNames);
          return (
            <span
              title={label !== "—" ? label : undefined}
              className="block max-w-[100px] truncate text-[13px] text-[var(--muted)]"
            >
              {label}
            </span>
          );
        }
      },
      {
        id: "materialArtisan",
        header: "Chất liệu · Nghệ nhân",
        cell: ({ row: { original: row } }) => {
          const label = formatMaterialArtisan(row, materialNames, artisanNames);
          return (
            <span
              title={label !== "—" ? label : undefined}
              className="block max-w-[140px] truncate text-[13px] text-[var(--muted)]"
            >
              {label}
            </span>
          );
        }
      },
      {
        id: "price",
        header: "Giá bán",
        meta: { align: "right" as const },
        cell: ({ row: { original: row } }) => {
          const formatted = formatProductPrice(row);
          const isMissing = formatted === "Chưa định giá";
          return (
            <span
              className={cn(
                "whitespace-nowrap tabular-nums",
                isMissing
                  ? "text-xs italic text-[var(--faint)]"
                  : "text-[13px] font-semibold text-[var(--fg)]"
              )}
            >
              {formatted}
            </span>
          );
        }
      },
      {
        id: "stock",
        header: "Tồn kho",
        meta: { align: "right" as const },
        cell: ({ row: { original: row } }) => {
          const stock = row.id ? stockMap.get(row.id) : undefined;
          const display = formatStockDisplay(row, stock, {
            canReadInventory,
            stockLoading
          });
          if (display.loading) {
            return (
              <span
                title={display.tooltip}
                className="inline-flex items-center justify-end text-[var(--faint)]"
              >
                <Loader2 size={13} className="animate-spin" aria-hidden="true" />
              </span>
            );
          }
          return (
            <span
              title={display.tooltip}
              className={cn(
                "whitespace-nowrap text-[13px] font-semibold tabular-nums",
                display.tone === "bad" && "text-[var(--bad-fg)]",
                display.tone === "warn" && "text-[var(--warn-fg)]",
                display.tone === "normal" && "text-[var(--fg-2)]",
                display.tone === "muted" && "font-medium text-[var(--faint)]"
              )}
            >
              {display.text}
            </span>
          );
        }
      },
      {
        id: "status",
        header: "Trạng thái",
        cell: ({ row: { original: row } }) => {
          const badge = resolveProductStatusBadge(row);
          return <UiStatusBadge label={badge.label} tone={badge.tone} />;
        }
      },
      {
        id: "seo",
        header: "SEO",
        meta: { align: "center" as const },
        cell: ({ row: { original: row } }) => {
          const seo = resolveProductSeoReadiness(row);
          return (
            <Badge
              tone={seo.tone}
              title={seo.tooltip}
              className="px-2 py-0.5 text-[11px]"
            >
              {seo.label}
            </Badge>
          );
        }
      },
      {
        id: "updatedAt",
        header: "Cập nhật",
        cell: ({ row: { original: row } }) => (
          <span className="whitespace-nowrap text-xs text-[var(--muted)] tabular-nums">
            {formatShortDate(row.updatedAt)}
          </span>
        )
      },
      {
        id: "actions",
        header: "",
        enableHiding: false,
        meta: { align: "right" as const, cellClassName: "w-[44px]" },
        cell: ({ row: { original: row } }) => (
          <div className="flex items-center justify-end gap-1">
            {row.id && productIdPattern.test(row.id) && <ProductQrButton productId={row.id} productName={row.name} />}
            <ProductRowActions row={row} canWrite={canWrite} canReadInventory={canReadInventory} onCopy={handleCopyText} />
          </div>
        )
      }
    ],
    [
      categoryNames,
      materialNames,
      artisanNames,
      stockMap,
      stockLoading,
      canWrite,
      canReadInventory,
      handleCopyText
    ]
  );

  const readError = [types, categories, materials, artisans].find((query) => query.isError);
  const isInitialLoading = products.isPending && !products.data;
  const isBackgroundFetching = products.isFetching || searchPending;

  return (
    <div className="space-y-4">
      <ProductPageHeader canWrite={canWrite} />

      <ProductSummarySection
        activeSegment={activeSegment}
        onSelectSegment={handleSelectSegment}
      />

      {readError && (
        <FormErrorBanner
          error={readError.error}
          onReload={() => {
            void readError.refetch();
          }}
          reloadLabel="Tải lại bộ lọc"
        />
      )}

      <DataTable<ProductListRow>
        caption="Danh sách sản phẩm"
        data={products.data?.items ?? []}
        totalItems={Number(products.data?.totalItems ?? 0)}
        getRowId={(row) => row.id!}
        pagination={pagination}
        onPaginationChange={setPagination}
        loading={isInitialLoading}
        fetching={isBackgroundFetching}
        searchLoading={searchPending || (products.isFetching && Boolean(q))}
        error={products.error}
        onRetry={() => void products.refetch()}
        onRefresh={handleRefresh}
        columns={columns}
        showRowNumbers
        getRowContextMenu={getProductContextMenu}
        enableRowSelection
        rowSelection={rowSelection}
        onRowSelectionChange={setRowSelection}
        enableColumnVisibility
        initialColumnVisibility={initialColumnVisibility}
        columnLabels={PRODUCT_TABLE_COLUMN_LABELS}
        searchValue={search}
        onSearchChange={setSearch}
        searchPlaceholder="Tìm tên, SKU, slug…"
        searchLabel="Tìm tên sản phẩm, SKU hoặc slug"
        itemUnitLabel="sản phẩm"
        emptyMessage={
          hasActiveFilters
            ? "Không có sản phẩm nào khớp bộ lọc hiện tại."
            : "Chưa có sản phẩm nào trong catalog."
        }
        toolbarFilters={
          <>
            <FacetedDropdownFilter
              label="Trạng thái"
              value={filters.status ?? ""}
              options={STATUS_FILTER_OPTIONS}
              onChange={(value) => setFilter("status", value)}
            />
            <FacetedDropdownFilter
              label="Danh mục"
              value={filters.category ?? ""}
              options={categoryOptions}
              onChange={(value) => setFilter("category", value)}
              disabled={categories.isPending}
            />

            <Popover
              align="start"
              ariaLabel="Bộ lọc nâng cao"
              className="w-[288px] p-3.5"
              trigger={
                <Button
                  variant="outline"
                  size="sm"
                  className={cn(
                    extraFilterCount > 0 &&
                      "border-[var(--primary-border)] bg-[var(--primary-soft)]/60 text-[var(--primary-ink)]"
                  )}
                >
                  <Filter size={13} aria-hidden="true" />
                  <span>Lọc thêm</span>
                  {extraFilterCount > 0 && (
                    <span className="inline-flex h-4 min-w-4 items-center justify-center rounded-full bg-[var(--primary)] px-1 text-[10px] font-bold text-white">
                      {extraFilterCount}
                    </span>
                  )}
                </Button>
              }
            >
              <div className="space-y-3">
                <div className="flex items-center justify-between gap-2 border-b border-[var(--border-soft)] pb-2">
                  <span className="text-xs font-semibold text-[var(--fg)]">
                    Bộ lọc nâng cao
                  </span>
                  {extraFilterCount > 0 && (
                    <button
                      type="button"
                      onClick={clearExtraFilters}
                      className="inline-flex h-6 items-center rounded-[var(--radius-sm)] px-1.5 text-[11px] font-medium text-[var(--muted)] transition-colors hover:bg-[var(--accent)] hover:text-[var(--fg)]"
                    >
                      Xóa bộ lọc
                    </button>
                  )}
                </div>

                <div className="space-y-1">
                  <label
                    htmlFor="filter-stock"
                    className="block text-xs font-medium text-[var(--muted)]"
                  >
                    Tồn kho
                  </label>
                  <Select
                    id="filter-stock"
                    size="sm"
                    searchable={false}
                    ariaLabel="Tồn kho"
                    value={filters.stock ?? ""}
                    onValueChange={(next) => setFilter("stock", next)}
                    options={STOCK_FILTER_OPTIONS}
                  />
                </div>

                <div className="space-y-1">
                  <label
                    htmlFor="filter-type"
                    className="block text-xs font-medium text-[var(--muted)]"
                  >
                    Loại sản phẩm
                  </label>
                  <Select
                    id="filter-type"
                    size="sm"
                    searchable="auto"
                    ariaLabel="Loại sản phẩm"
                    value={filters.type ?? ""}
                    onValueChange={(next) => setFilter("type", next)}
                    options={typeOptions}
                  />
                </div>

                <div className="space-y-1">
                  <label
                    htmlFor="filter-material"
                    className="block text-xs font-medium text-[var(--muted)]"
                  >
                    Chất liệu
                  </label>
                  <Select
                    id="filter-material"
                    size="sm"
                    searchable="auto"
                    ariaLabel="Chất liệu"
                    value={filters.material ?? ""}
                    onValueChange={(next) => setFilter("material", next)}
                    options={materialOptions}
                  />
                </div>

                <div className="space-y-1">
                  <label
                    htmlFor="filter-artisan"
                    className="block text-xs font-medium text-[var(--muted)]"
                  >
                    Nghệ nhân
                  </label>
                  <Select
                    id="filter-artisan"
                    size="sm"
                    searchable="auto"
                    ariaLabel="Nghệ nhân"
                    value={filters.artisan ?? ""}
                    onValueChange={(next) => setFilter("artisan", next)}
                    options={artisanOptions}
                  />
                </div>
              </div>
            </Popover>

            {hasActiveFilters && (
              <Button variant="ghost" size="sm" onClick={clearAllFilters}>
                <X size={13} aria-hidden="true" />
                <span>Xóa lọc</span>
              </Button>
            )}
          </>
        }
        renderMobileCard={(row, meta) => {
          const validId = Boolean(row.id && productIdPattern.test(row.id));
          const badge = resolveProductStatusBadge(row);
          const categoryLabel = formatCategoryName(row, categoryNames);
          const priceLabel = formatProductPrice(row);
          const stock = row.id ? stockMap.get(row.id) : undefined;
          const stockDisplay = formatStockDisplay(row, stock, {
            canReadInventory,
            stockLoading
          });

          return (
            <div className="flex items-start gap-3">
              <ProductThumbnail
                url={row.cover?.url}
                alt={row.cover?.altText || row.name || ""}
                size={48}
              />
              <div className="min-w-0 flex-1 space-y-1.5">
                <div className="flex items-start justify-between gap-2">
                  <CopyableText
                    value={row.name ?? ""}
                    label="tên sản phẩm"
                    variant="inline-hover"
                    className="min-w-0 flex-1"
                    displayText={
                      validId ? (
                        <Link
                          href={`${productRoute}/${row.id}`}
                          className="line-clamp-2 text-sm font-semibold leading-snug text-[var(--fg)] hover:text-[var(--primary-hover)]"
                        >
                          {row.name}
                        </Link>
                      ) : (
                        <span className="line-clamp-2 text-sm font-semibold leading-snug text-[var(--fg)]">
                          {row.name}
                        </span>
                      )
                    }
                  />
                  {meta.openContextMenu ? (
                    <RowContextMenuButton
                      ariaLabel={`Tùy chọn sao chép và thao tác cho ${row.name ?? "sản phẩm"}`}
                      onOpen={meta.openContextMenu}
                    />
                  ) : (
                    <ProductRowActions
                      row={row}
                      canWrite={canWrite}
                      canReadInventory={canReadInventory}
                      onCopy={handleCopyText}
                    />
                  )}
                </div>

                <div className="flex flex-wrap items-center gap-x-1.5 gap-y-1 text-xs text-[var(--muted)]">
                  {row.skuBase ? (
                    <CopyableText
                      value={row.skuBase}
                      label="SKU"
                      variant="code-badge"
                      size="xs"
                    />
                  ) : (
                    <span className="text-[11.5px] text-[var(--faint)]">Chưa có SKU</span>
                  )}
                  {categoryLabel !== "—" && <span>· {categoryLabel}</span>}
                  {!stockDisplay.loading && stockDisplay.text !== "—" && (
                    <span
                      className={cn(
                        "font-semibold",
                        stockDisplay.tone === "bad" && "text-[var(--bad-fg)]",
                        stockDisplay.tone === "warn" && "text-[var(--warn-fg)]"
                      )}
                    >
                      · Tồn {stockDisplay.text}
                    </span>
                  )}
                  {row.isUniquePiece && (
                    <span className="rounded bg-[var(--tea-soft)] px-1 py-px text-[10px] font-semibold text-[var(--tea)]">
                      Độc bản
                    </span>
                  )}
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
                  <span
                    className={cn(
                      "whitespace-nowrap text-sm tabular-nums",
                      priceLabel === "Chưa định giá"
                        ? "text-xs italic text-[var(--faint)]"
                        : "font-bold text-[var(--fg)]"
                    )}
                  >
                    {priceLabel}
                  </span>
                  <UiStatusBadge label={badge.label} tone={badge.tone} />
                  {row.id && validId && <ProductQrButton productId={row.id} productName={row.name} />}
                </div>
              </div>
            </div>
          );
        }}
      />
    </div>
  );
}

function CreateProduct({ user }: { user: ProductUser }) {
  const { api: admin, queries } = useAdmin();
  const api = useMemo(() => new ProductsApi(admin), [admin]);
  const router = useRouter();
  const toast = useToast();
  const canPrice = user.permissions.includes("pricing.write");
  const isOwner = user.roles.includes("owner");

  const types = useProductTypes();
  const categories = useTaxonomy("categories");
  const materials = useTaxonomy("materials");
  const artisans = useTaxonomy("artisans");

  // Basic information
  const [name, setName] = useState("");
  const [slug, setSlug] = useState("");
  const [subtitle, setSubtitle] = useState("");
  const [originNote, setOriginNote] = useState("");
  const [shortDescription, setShortDescription] = useState("");
  const [descriptionHtml, setDescriptionHtml] = useState<string | null>(null);

  // Default variant
  const [priceRaw, setPriceRaw] = useState("");
  const [skuRaw, setSkuRaw] = useState("");
  const [weightRaw, setWeightRaw] = useState("");
  const [isUniquePiece, setIsUniquePiece] = useState(false);

  // Classification & origin
  const [typeId, setTypeId] = useState("");
  const [primaryCategoryId, setPrimaryCategoryId] = useState("");
  const [materialId, setMaterialId] = useState("");
  const [artisanId, setArtisanId] = useState("");
  const [isFeatured, setIsFeatured] = useState(false);

  // Optional SEO
  const [seoOpen, setSeoOpen] = useState(false);
  const [seoTitle, setSeoTitle] = useState("");
  const [seoDescription, setSeoDescription] = useState("");
  const [focusKeyword, setFocusKeyword] = useState("");

  const [error, setError] = useState<unknown>();
  const [pending, setPending] = useState(false);
  const busy = useRef(false);

  const isDirty = Boolean(
    typeId ||
      name ||
      slug ||
      subtitle ||
      originNote ||
      shortDescription ||
      descriptionHtml ||
      priceRaw ||
      skuRaw ||
      weightRaw ||
      isUniquePiece ||
      primaryCategoryId ||
      materialId ||
      artisanId ||
      isFeatured ||
      seoTitle ||
      seoDescription ||
      focusKeyword
  );

  useProductNavigationGuard(isDirty, pending);

  const formId = "create-product-form";
  const failedRefs = [types, categories, materials, artisans].filter(
    (query) => query.isError
  );
  const canSubmit = !pending && Boolean(typeId) && name.trim().length >= 2;

  async function handleSubmit(event: React.FormEvent) {
    event.preventDefault();
    if (busy.current) return;
    setError(undefined);

    if (!typeId) {
      setError(inputError("productTypeId", "Vui lòng chọn loại sản phẩm."));
      return;
    }
    if (name.trim().length < 2) {
      setError(inputError("name", "Tên sản phẩm cần ít nhất 2 ký tự."));
      return;
    }

    let defaultVariant:
      | {
          priceVnd?: number | null;
          sku?: string;
          weightG?: number | null;
          isUniquePiece?: boolean;
        }
      | undefined;

    try {
      const variantDraft: {
        priceVnd?: number | null;
        sku?: string;
        weightG?: number | null;
        isUniquePiece?: boolean;
      } = {};

      if (canPrice && priceRaw.trim()) {
        try {
          const parsedPrice = parseVnd(priceRaw);
          if (parsedPrice != null) variantDraft.priceVnd = parsedPrice;
        } catch (err) {
          throw inputError("priceVnd", (err as Error).message);
        }
      }

      if (isOwner && skuRaw.trim()) {
        const cleanSku = skuRaw.trim();
        if (!/^[A-Z0-9][A-Z0-9-]{1,39}$/.test(cleanSku)) {
          throw inputError(
            "sku",
            "SKU cần 2–40 ký tự in hoa, số hoặc dấu gạch nối."
          );
        }
        variantDraft.sku = cleanSku;
      }

      if (weightRaw.trim()) {
        const weight = Number(weightRaw.trim());
        if (
          !/^\d+$/.test(weightRaw.trim()) ||
          !Number.isSafeInteger(weight) ||
          weight < 1 ||
          weight > 2_147_483_647
        ) {
          throw inputError(
            "weightG",
            "Khối lượng cần là số nguyên từ 1 đến 2.147.483.647 gram."
          );
        }
        variantDraft.weightG = weight;
      }

      if (isUniquePiece) {
        variantDraft.isUniquePiece = true;
      }

      if (Object.keys(variantDraft).length > 0) {
        defaultVariant = variantDraft;
      }
    } catch (validationFailure) {
      setError(validationFailure);
      return;
    }

    busy.current = true;
    setPending(true);
    try {
      const product = await api.create({
        productTypeId: typeId,
        name: name.trim(),
        ...(slug.trim() && { slug: slug.trim() }),
        ...(nullable(subtitle) && { subtitle }),
        ...(nullable(originNote) && { originNote }),
        ...(nullable(shortDescription) && { shortDescription }),
        ...(descriptionHtml && { descriptionHtml }),
        ...(primaryCategoryId && {
          primaryCategoryId,
          categoryIds: [primaryCategoryId]
        }),
        ...(materialId && { materialId }),
        ...(artisanId && { artisanId }),
        ...(isFeatured && { isFeatured: true }),
        ...(nullable(seoTitle) && { seoTitle }),
        ...(nullable(seoDescription) && { seoDescription }),
        ...(nullable(focusKeyword) && { focusKeyword }),
        ...(defaultVariant && { defaultVariant })
      });

      if (!product.id || !productIdPattern.test(product.id) || !product.rowVersion) {
        throw new ApiError(502, {});
      }

      queries.setQueryData(editorKey(product.id), product);
      void queries.invalidateQueries({ queryKey: [...productsKey, "list"] });
      void queries.invalidateQueries({ queryKey: [...productsKey, "summary"] });
      toast.success("Đã tạo bản nháp sản phẩm", product.name);
      router.replace(`${productRoute}/${product.id}`);
    } catch (failure) {
      setError(failure);
      toast.error(
        "Không thể tạo sản phẩm",
        "Kiểm tra lại các trường báo lỗi bên dưới."
      );
      busy.current = false;
      setPending(false);
    }
  }

  return (
    <div className="space-y-4 pb-10">
      <PageHeader
        backHref={productRoute}
        backLabel="Danh sách sản phẩm"
        title="Thêm sản phẩm mới"
        description="Tạo bản nháp sản phẩm với thông tin cơ bản, phân loại và giá biến thể mặc định."
        actions={
          <>
            <Link
              href={productRoute}
              className={buttonClassName({ variant: "outline", size: "md" })}
            >
              Hủy
            </Link>
            <Button
              type="submit"
              form={formId}
              variant="primary"
              size="md"
              disabled={!canSubmit}
            >
              {pending && (
                <Loader2 size={14} className="animate-spin" aria-hidden="true" />
              )}
              <span>{pending ? "Đang tạo…" : "Tạo bản nháp"}</span>
            </Button>
          </>
        }
      />

      {failedRefs.length > 0 && (
        <FormErrorBanner
          error={failedRefs[0].error}
          title="Không tải được một số dữ liệu tham chiếu"
          onReload={() => {
            for (const query of failedRefs) void query.refetch();
          }}
          reloadLabel="Tải lại dữ liệu tham chiếu"
        />
      )}

      {Boolean(error) && <FormErrorBanner error={error} />}

      <form
        id={formId}
        onSubmit={(event) => void handleSubmit(event)}
        className="grid items-start gap-5 xl:grid-cols-[minmax(0,1fr)_340px]"
      >
        <div className="min-w-0 space-y-5">
          <SectionCard>
            <SectionCardHeader>
              <h2 className="text-[15px] font-semibold text-[var(--fg)]">
                Thông tin cơ bản
              </h2>
            </SectionCardHeader>
            <SectionCardBody className="space-y-5">
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <FormField
                  id="create-name"
                  label="Tên sản phẩm"
                  required
                  error={fieldMessage(error, "name")}
                >
                  <Input
                    id="create-name"
                    name="name"
                    value={name}
                    required
                    minLength={2}
                    maxLength={200}
                    disabled={pending}
                    placeholder="VD: Ấm Tử Sa Tây Thi Chu Nê 180ml"
                    invalid={Boolean(fieldMessage(error, "name"))}
                    onChange={(event) => setName(event.target.value)}
                  />
                </FormField>

                <FormField
                  id="create-slug"
                  label="Slug"
                  hint="Để trống để hệ thống tự tạo từ tên sản phẩm."
                  error={fieldMessage(error, "slug")}
                >
                  <Input
                    id="create-slug"
                    name="slug"
                    value={slug}
                    maxLength={80}
                    disabled={pending}
                    className="font-mono text-[13px]"
                    leadingIcon={
                      <span className="font-mono text-xs text-[var(--faint)]">
                        /san-pham/
                      </span>
                    }
                    invalid={Boolean(fieldMessage(error, "slug"))}
                    onChange={(event) => setSlug(event.target.value)}
                  />
                </FormField>

                <FormField
                  id="create-subtitle"
                  label="Tên phụ"
                  error={fieldMessage(error, "subtitle")}
                >
                  <Input
                    id="create-subtitle"
                    name="subtitle"
                    value={subtitle}
                    disabled={pending}
                    placeholder="VD: Đất tử sa nguyên khoáng Nghi Hưng"
                    onChange={(event) => setSubtitle(event.target.value)}
                  />
                </FormField>

                <FormField
                  id="create-originNote"
                  label="Ghi chú xuất xứ"
                  error={fieldMessage(error, "originNote")}
                >
                  <Input
                    id="create-originNote"
                    name="originNote"
                    value={originNote}
                    disabled={pending}
                    placeholder="VD: Chế tác thủ công tại Nghi Hưng"
                    onChange={(event) => setOriginNote(event.target.value)}
                  />
                </FormField>
              </div>

              <FormField
                id="create-shortDescription"
                label="Mô tả ngắn"
                error={fieldMessage(error, "shortDescription")}
              >
                <Textarea
                  id="create-shortDescription"
                  name="shortDescription"
                  rows={3}
                  value={shortDescription}
                  disabled={pending}
                  placeholder="Tóm tắt ngắn gọn đặc điểm nổi bật của sản phẩm…"
                  onChange={(event) => setShortDescription(event.target.value)}
                />
              </FormField>

              <ProductRichText
                id="create-descriptionHtml"
                label="Mô tả chi tiết"
                initialHtml={null}
                showWordCount
                minWords={150}
                disabled={pending}
                error={fieldMessage(error, "descriptionHtml")}
                onChange={(value) => {
                  if (value && "html" in value) setDescriptionHtml(value.html);
                  else setDescriptionHtml(null);
                }}
              />
            </SectionCardBody>
          </SectionCard>

          <SectionCard>
            <SectionCardHeader>
              <div>
                <h2 className="text-[15px] font-semibold text-[var(--fg)]">
                  Giá &amp; Biến thể mặc định
                </h2>
                <p className="mt-0.5 text-xs text-[var(--muted)]">
                  Tùy chọn thiết lập nhanh cho biến thể đầu tiên. Bỏ trống nếu muốn cấu hình sau.
                </p>
              </div>
            </SectionCardHeader>
            <SectionCardBody className="space-y-4">
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                {canPrice && (
                  <FormField
                    id="create-priceVnd"
                    label="Giá niêm yết (VND)"
                    hint="Nhập số nguyên (VD: 1.850.000) hoặc để trống."
                    error={fieldMessage(error, "priceVnd")}
                  >
                    <Input
                      id="create-priceVnd"
                      inputMode="numeric"
                      value={priceRaw}
                      disabled={pending}
                      trailingAddon="₫"
                      placeholder="VD: 1.850.000"
                      invalid={Boolean(fieldMessage(error, "priceVnd"))}
                      onChange={(event) => setPriceRaw(event.target.value)}
                    />
                  </FormField>
                )}

                {isOwner && (
                  <FormField
                    id="create-sku"
                    label="SKU mặc định"
                    hint="2–40 ký tự in hoa, số hoặc gạch nối. Để trống để hệ thống tự sinh."
                    error={fieldMessage(error, "sku")}
                  >
                    <Input
                      id="create-sku"
                      value={skuRaw}
                      maxLength={40}
                      disabled={pending}
                      className="font-mono text-[13px]"
                      placeholder="VD: AM-CN-0001"
                      invalid={Boolean(fieldMessage(error, "sku"))}
                      onChange={(event) => setSkuRaw(event.target.value)}
                    />
                  </FormField>
                )}

                <FormField
                  id="create-weightG"
                  label="Khối lượng (g)"
                  error={fieldMessage(error, "weightG")}
                >
                  <Input
                    id="create-weightG"
                    inputMode="numeric"
                    value={weightRaw}
                    disabled={pending}
                    trailingAddon="g"
                    placeholder="VD: 220"
                    invalid={Boolean(fieldMessage(error, "weightG"))}
                    onChange={(event) => setWeightRaw(event.target.value)}
                  />
                </FormField>
              </div>

              <div className="rounded-[var(--radius)] border border-[var(--border-soft)] bg-[var(--canvas)]/60 p-3.5">
                <SwitchField
                  id="create-isUniquePiece"
                  label="Hàng độc bản"
                  description="Sản phẩm thủ công độc bản chỉ có duy nhất 1 đơn vị tồn kho."
                  checked={isUniquePiece}
                  disabled={pending}
                  onChange={setIsUniquePiece}
                />
              </div>
            </SectionCardBody>
          </SectionCard>

          <SectionCard>
            <SectionCardHeader className="py-3">
              <button
                type="button"
                aria-expanded={seoOpen}
                onClick={() => setSeoOpen((open) => !open)}
                className="flex w-full items-center justify-between gap-2 text-left"
              >
                <span className="text-[15px] font-semibold text-[var(--fg)]">
                  SEO cơ bản (tùy chọn)
                </span>
                {seoOpen ? (
                  <ChevronUp size={16} aria-hidden="true" className="text-[var(--muted)]" />
                ) : (
                  <ChevronDown size={16} aria-hidden="true" className="text-[var(--muted)]" />
                )}
              </button>
            </SectionCardHeader>
            {seoOpen && (
              <SectionCardBody className="space-y-4">
                <FormField
                  id="create-seoTitle"
                  label="Tiêu đề SEO"
                  labelAction={
                    <span className="text-xs tabular-nums text-[var(--muted)]">
                      {Array.from(seoTitle).length}/70
                    </span>
                  }
                  error={fieldMessage(error, "seoTitle")}
                >
                  <Input
                    id="create-seoTitle"
                    value={seoTitle}
                    maxLength={70}
                    disabled={pending}
                    placeholder="Khuyến nghị 10–60 ký tự"
                    onChange={(event) => setSeoTitle(event.target.value)}
                  />
                </FormField>

                <FormField
                  id="create-seoDescription"
                  label="Mô tả SEO"
                  hint="Cần 50–160 ký tự khi công khai."
                  labelAction={
                    <span className="text-xs tabular-nums text-[var(--muted)]">
                      {Array.from(seoDescription).length}/160
                    </span>
                  }
                  error={fieldMessage(error, "seoDescription")}
                >
                  <Textarea
                    id="create-seoDescription"
                    rows={3}
                    value={seoDescription}
                    maxLength={160}
                    disabled={pending}
                    placeholder="Đoạn mô tả hiển thị trên kết quả tìm kiếm Google…"
                    onChange={(event) => setSeoDescription(event.target.value)}
                  />
                </FormField>

                <FormField
                  id="create-focusKeyword"
                  label="Từ khóa trọng tâm"
                  error={fieldMessage(error, "focusKeyword")}
                >
                  <Input
                    id="create-focusKeyword"
                    value={focusKeyword}
                    disabled={pending}
                    placeholder="VD: ấm tử sa chu nê"
                    onChange={(event) => setFocusKeyword(event.target.value)}
                  />
                </FormField>
              </SectionCardBody>
            )}
          </SectionCard>
        </div>

        <aside className="min-w-0 space-y-4 xl:sticky xl:top-20">
          <SectionCard>
            <SectionCardHeader className="py-2.5">
              <h2 className="text-[14px] font-semibold text-[var(--fg)]">
                Phân loại &amp; Nguồn gốc
              </h2>
            </SectionCardHeader>
            <SectionCardBody className="space-y-4 p-3.5">
              {types.isPending && !types.data && (
                <InlineLoading label="Đang tải loại sản phẩm…" className="py-3" />
              )}

              <ReferenceSelect
                id="create-productTypeId"
                label="Loại sản phẩm"
                value={typeId}
                onChange={setTypeId}
                rows={types.data ?? []}
                disabled={pending || types.isPending}
                activeOnly
                required
                error={fieldMessage(error, "productTypeId")}
              />

              <ReferenceSelect
                id="create-primaryCategoryId"
                label="Danh mục chính"
                value={primaryCategoryId}
                onChange={setPrimaryCategoryId}
                rows={categories.data ?? []}
                disabled={pending || categories.isPending}
                error={fieldMessage(error, "primaryCategoryId")}
              />

              <ReferenceSelect
                id="create-materialId"
                label="Chất liệu"
                value={materialId}
                onChange={setMaterialId}
                rows={materials.data ?? []}
                disabled={pending || materials.isPending}
                error={fieldMessage(error, "materialId")}
              />

              <ReferenceSelect
                id="create-artisanId"
                label="Nghệ nhân"
                value={artisanId}
                onChange={setArtisanId}
                rows={artisans.data ?? []}
                disabled={pending || artisans.isPending}
                error={fieldMessage(error, "artisanId")}
              />

              <div className="border-t border-[var(--border-soft)] pt-3.5">
                <SwitchField
                  id="create-isFeatured"
                  label="Sản phẩm nổi bật"
                  description="Ưu tiên hiển thị ở nhóm nổi bật trên gian hàng."
                  checked={isFeatured}
                  disabled={pending}
                  onChange={setIsFeatured}
                />
              </div>
            </SectionCardBody>
          </SectionCard>

          <Alert tone="info">
            Sau khi tạo bản nháp, bạn có thể thêm ảnh sản phẩm, thuộc tính chi tiết và các biến thể
            khác ngay trên trang chỉnh sửa.
          </Alert>
        </aside>
      </form>
    </div>
  );
}
