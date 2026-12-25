"use client";

import { ProductQrButton } from "./product-qr";
import { memo, useCallback, useMemo, useState } from "react";
import dynamic from "next/dynamic";
import Link from "next/link";
import * as DropdownMenu from "@radix-ui/react-dropdown-menu";
import { keepPreviousData, useMutation, useQuery } from "@tanstack/react-query";
import { functionalUpdate, type Updater } from "@tanstack/react-table";
import type { ColumnDef, PaginationState, RowSelectionState, VisibilityState } from "@tanstack/react-table";
import {
  Copy,
  ExternalLink,
  Filter,
  MoreHorizontal,
  Pencil,
  Plus,
  Upload,
  Warehouse,
  X
} from "lucide-react";
import type { Auth } from "../../lib/api";
import { saveBlob } from "../../lib/download";
import { MAX_SELECTED, pickProducts, pickedText, type PickedProduct, type PickedProducts } from "../../lib/product-selection";
import { categoryPath } from "../../lib/catalog-forms";
import { cn } from "../../lib/cn";
import { productsAddress, useAddressDraft, useExistingPage, useListAddress, useSearchSettling } from "../../lib/list-address";
import {
  ProductsApi,
  productIdPattern,
  productRoute,
  productsKey,
  type ProductListRow
} from "../../lib/products-api";
import {
  Button,
  CopyableText,
  DataTable,
  FormErrorBanner,
  PanelLoading,
  Popover,
  RowContextMenuButton,
  SectionCard,
  SectionCardBody,
  SegmentedSummaryBar,
  Select,
  StatusBadge as UiStatusBadge,
  buttonClassName,
  copyTextToClipboard,
  paginationParams,
  useToast,
  type RowContextMenuItem,
  type SelectOption,
  type SummarySegment
} from "../ui/index";
import { useAdmin } from "../providers";
import { StatusPage } from "../shell/status-page";
import { ProductImportPanel } from "./product-import-panel";
import {
  useProductTypes,
  useTaxonomy
} from "./product-references";
import { ProductThumbnail } from "./product-fields";
import {
  STATUS_FILTER_OPTIONS,
  STOCK_FILTER_OPTIONS,
  formatCategoryName,
  formatMaterialArtisan,
  formatShortDate,
  PRODUCT_STATUS_HINT,
  resolveProductStatusBadge
} from "./product-list-helpers";
import {
  IMAGE_PIXELS,
  ProductInsightsApi,
  productInsightsKey,
  type ProductSeoInsight
} from "../../lib/product-insights";
import { ProductLabelsDialog } from "./product-labels";
import { ProductQrListDialog } from "./product-qr-list";
import { ProductSelectionBar } from "./product-selection-bar";
import { ProductTableDesign, useProductTableLayout } from "./product-table-design";
import {
  ListPriceCell,
  SalePriceCell,
  SeoDetailModal,
  SeoLegend,
  SeoScoreCell,
  StockCell
} from "./product-table-cells";

export type ProductsPage = "list" | "new" | "import" | { id: string };
export type ProductUser = Auth["user"];
type SummarySegmentId = "active-in" | "active-out" | "draft" | "archived";

const DEFAULT_PAGE_SIZE = 10;
const countFormat = new Intl.NumberFormat("vi-VN");
const ProductEditor = dynamic(
  () => import("./product-editor").then((module) => module.ProductEditor),
  { loading: () => <PanelLoading label="Đang tải trình chỉnh sửa…" rows={6} /> }
);

const CreateProduct = dynamic(
  () => import("./product-create").then((module) => module.CreateProduct),
  { loading: () => <PanelLoading label="Đang mở trang thêm sản phẩm…" rows={6} /> }
);

export function ProductsScreen({ page, user }: { page: ProductsPage; user: ProductUser }) {
  const canWrite = user.permissions.includes("catalog.write");
  const canReadInventory = user.permissions.includes("inventory.read");

  if (page === "list") {
    return (
      <div className="min-w-0">
        <ProductList canWrite={canWrite} canReadInventory={canReadInventory} canFilterLowStock={user.permissions.includes("inventory.write")} canSaveLayout={user.permissions.includes("settings.write")} />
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
                Liên hệ quản trị viên để được cấp quyền quản lý danh mục.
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
        label: "Chưa bán · khách chưa thấy",
        value: data ? data.draft : null,
        tone: "warn",
        active: activeSegment ? activeSegment === "draft" : undefined,
        title: PRODUCT_STATUS_HINT.draft,
        onClick: () => onSelectSegment("draft")
      },
      {
        id: "archived",
        label: "Ngừng bán · đã gỡ khỏi web",
        value: data ? data.archived : null,
        tone: "neu",
        active: activeSegment ? activeSegment === "archived" : undefined,
        title: PRODUCT_STATUS_HINT.archived,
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

/** One filter in use, with its value written out and a button that drops only this one. */
function FilterChip({ label, value, onRemove }: { label: string; value: string; onRemove: () => void }) {
  return (
    <span className="inline-flex max-w-full items-center rounded-[var(--radius-pill)] border border-[var(--primary-border)] bg-[var(--primary-soft)] pl-3 text-xs text-[var(--primary-ink)]">
      <span className="min-w-0 truncate" title={`${label}: ${value}`}>
        {label}: <strong className="font-semibold">{value}</strong>
      </span>
      <button
        type="button"
        aria-label={`Bỏ lọc ${label}`}
        onClick={onRemove}
        className="ml-0.5 inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-full hover:bg-[var(--primary-border)] max-md:w-11"
      >
        <X size={13} aria-hidden="true" />
      </button>
    </span>
  );
}

const rowLabel = (row: ProductListRow) => row.name || row.skuBase || "sản phẩm";

function toPicked(row: ProductListRow): PickedProduct | null {
  return row.id ? { id: row.id, name: row.name ?? "", codes: row.codes } : null;
}

const NOTHING_PICKED: PickedProducts = new Map();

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
                href={validId ? `/inventory?productId=${row.id}` : "/inventory"}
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
  canReadInventory,
  canFilterLowStock,
  canSaveLayout
}: {
  canWrite: boolean;
  canReadInventory: boolean;
  canFilterLowStock: boolean;
  canSaveLayout: boolean;
}) {
  const { api: admin, queries } = useAdmin();
  const api = useMemo(() => new ProductsApi(admin), [admin]);
  const toast = useToast();
  const types = useProductTypes();
  const categories = useTaxonomy("categories");
  const materials = useTaxonomy("materials");
  const artisans = useTaxonomy("artisans");
  const insightsApi = useMemo(() => new ProductInsightsApi(admin), [admin]);
  const design = useProductTableLayout(canSaveLayout);
  const [seoDetail, setSeoDetail] = useState<{ row: ProductListRow; seo: ProductSeoInsight } | null>(null);
  const openSeoDetail = useCallback((row: ProductListRow, seo: ProductSeoInsight) => setSeoDetail({ row, seo }), []);

  const [address, changeAddress] = useListAddress(productsAddress);
  const q = address.q ?? "";
  const { text: search, settled: settledSearch, type: setSearch, settle: settleSearch } = useAddressDraft(q);
  const filters = useMemo(
    () => ({
      status: address.status,
      // The server refuses the low-stock filter without inventory.write, so a shared link must not carry it in.
      stock: address.stock === "low" && !canFilterLowStock ? undefined : address.stock,
      category: address.category,
      type: address.type,
      material: address.material,
      artisan: address.artisan
    }),
    [address, canFilterLowStock]
  );
  const pagination = useMemo<PaginationState>(
    () => ({
      pageIndex: Number(address.page ?? 1) - 1,
      pageSize: Number(address.pageSize ?? DEFAULT_PAGE_SIZE)
    }),
    [address.page, address.pageSize]
  );
  const setPagination = useCallback(
    (updater: Updater<PaginationState>) =>
      changeAddress((current) => {
        const next = functionalUpdate(updater, {
          pageIndex: Number(current.page ?? 1) - 1,
          pageSize: Number(current.pageSize ?? DEFAULT_PAGE_SIZE)
        });
        return {
          ...current,
          page: String(next.pageIndex + 1),
          pageSize: next.pageSize === DEFAULT_PAGE_SIZE ? undefined : String(next.pageSize)
        };
      }),
    [changeAddress]
  );

  const trimmedSearch = search.trim();
  const searchPending = trimmedSearch !== settledSearch;
  const applySearch = useCallback(
    (text: string) => {
      settleSearch(text);
      changeAddress({ q: text || undefined });
    },
    [settleSearch, changeAddress]
  );
  useSearchSettling(trimmedSearch, searchPending, applySearch);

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

  useExistingPage(
    pagination,
    products.data && !products.isPlaceholderData ? Number(products.data.totalItems ?? 0) : undefined,
    changeAddress
  );

  // Discount, stock and SEO score of the rows on screen, in one request.
  const rowIds = useMemo(
    () => (products.data?.items ?? []).flatMap((row) => (row.id && productIdPattern.test(row.id) ? [row.id] : [])),
    [products.data]
  );
  const insights = useQuery({
    queryKey: [...productInsightsKey, rowIds],
    queryFn: ({ signal }) => insightsApi.read(rowIds, signal),
    enabled: rowIds.length > 0,
    placeholderData: keepPreviousData,
    staleTime: 15_000,
    gcTime: 5 * 60_000,
    refetchOnWindowFocus: false
  });
  const insightMap = useMemo(
    () => new Map((insights.data?.items ?? []).map((item) => [item.productId, item])),
    [insights.data]
  );
  const insightsLoading = insights.isPending || insights.isPlaceholderData;
  const { mutate: rescore, isPending: rescoring } = useMutation({
    mutationFn: () => insightsApi.rescore(),
    onSuccess: () => queries.invalidateQueries({ queryKey: productInsightsKey }),
    onError: () => toast.error("Chưa chấm lại được điểm SEO", "Thử lại sau ít phút.")
  });
  // Scoring reads the whole shop, so it runs from the button or the nightly job, never by itself when the page opens.
  const staleScores = !insights.isPlaceholderData && (insights.data?.items ?? []).some((item) => item.seo?.stale);

  /* Ticked products: kept while the page, filters or search change. */
  const [picked, setPicked] = useState<PickedProducts>(NOTHING_PICKED);
  const [pickedAll, setPickedAll] = useState<{ filters: string; picked: PickedProducts }>();
  const [printing, setPrinting] = useState<"labels" | "list" | null>(null);
  const rowSelection = useMemo<RowSelectionState>(() => Object.fromEntries([...picked.keys()].map((id) => [id, true])), [picked]);
  const pickedIds = useMemo(() => [...picked.keys()], [picked]);
  const addPicked = (base: PickedProducts, rows: Iterable<PickedProduct>) => {
    const next = pickProducts(base, rows);
    setPicked(next.picked);
    if (next.left > 0) {
      toast.warning(`Mỗi lần chọn được tối đa ${MAX_SELECTED} sản phẩm`, `${countFormat.format(next.left)} sản phẩm chưa được chọn thêm. Hãy làm xong nhóm này rồi chọn tiếp.`);
    }
    return next.picked;
  };
  const changeSelection = (updater: Updater<RowSelectionState>) => {
    const wanted = functionalUpdate(updater, rowSelection);
    addPicked(
      new Map([...picked].filter(([id]) => wanted[id])),
      (products.data?.items ?? []).flatMap((row) => (row.id && wanted[row.id] ? toPicked(row) ?? [] : []))
    );
  };
  const listFilters = useMemo(() => ({ ...filters, q: q || undefined }), [filters, q]);
  const filtersKey = JSON.stringify(listFilters);
  const selectAll = useMutation({
    mutationFn: (query: typeof listFilters) => api.selection(query),
    // The filters may have changed while the answer was on its way.
    onSuccess: (result, query) => setPickedAll({ filters: JSON.stringify(query), picked: addPicked(picked, result.items) }),
    onError: (error) => toast.error("Chưa chọn được tất cả", error.message)
  });
  const exportExcel = useMutation({
    mutationFn: () => api.exportList(pickedIds),
    onSuccess: ({ blob, fileName, missing }) => {
      saveBlob(blob, fileName);
      if (missing > 0) return toast.warning(`Excel thiếu ${countFormat.format(missing)} sản phẩm đã chọn`, "Các sản phẩm này đã bị xóa sau khi bạn tích chọn. Những món còn lại có đủ trong file.");
      toast.success("Đã tải Excel danh sách sản phẩm", fileName);
    },
    onError: (error) => toast.error("Chưa xuất được Excel", error.message)
  });
  const copyPicked = (withNames: boolean) => {
    // Names and codes just edited are on screen already; the rest are as they were when ticked.
    const shown = new Map((products.data?.items ?? []).map((row) => [row.id, toPicked(row)]));
    const { text, lines } = pickedText([...picked.values()].map((product) => shown.get(product.id) ?? product), withNames);
    void copyTextToClipboard(text).then((ok) => {
      if (ok) toast.success(`Đã sao chép ${countFormat.format(lines)} ${withNames ? "mã và tên" : "mã"}`, "Dán vào Excel hoặc ô dán danh sách của Kho.");
      else toast.error("Không sao chép được", "Trình duyệt chặn truy cập bộ nhớ tạm.");
    });
  };

  const setFilter = useCallback(
    (key: keyof typeof filters, value: string) => changeAddress({ [key]: value || undefined }),
    [changeAddress]
  );

  const clearAllFilters = useCallback(() => {
    setSearch("");
    settleSearch("");
    changeAddress((current) => ({ pageSize: current.pageSize }));
  }, [setSearch, settleSearch, changeAddress]);

  const clearExtraFilters = useCallback(
    () => changeAddress({ stock: undefined, type: undefined, material: undefined, artisan: undefined }),
    [changeAddress]
  );

  const handleSelectSegment = useCallback((segment: SummarySegmentId) => {
    changeAddress((address) => {
      const prev = { ...address, page: undefined };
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
  }, [changeAddress]);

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
          href: validId ? `/inventory?productId=${row.id}` : "/inventory",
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
    void insights.refetch();
    void queries.invalidateQueries({ queryKey: [...productsKey, "summary"] });
  }, [products, insights, queries]);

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

  const categoryOptions = useMemo<SelectOption[]>(
    () => [
      { value: "", label: "Tất cả danh mục" },
      ...(categories.data ?? [])
        .map((row, _, rows) => ({
          value: row.id,
          label: categoryPath(row, rows),
          ...(row.status === "hidden" ? { badge: "Đang ẩn" } : {})
        }))
        .sort((a, b) => a.label.localeCompare(b.label, "vi"))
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

  const chips = [
    { key: "status", label: "Trạng thái", options: STATUS_FILTER_OPTIONS },
    { key: "category", label: "Danh mục", options: categoryOptions },
    { key: "stock", label: "Tồn kho", options: STOCK_FILTER_OPTIONS },
    { key: "type", label: "Loại", options: typeOptions },
    { key: "material", label: "Chất liệu", options: materialOptions },
    { key: "artisan", label: "Nghệ nhân", options: artisanOptions }
  ] as const;

  const extraFilterCount = [
    filters.stock,
    filters.type,
    filters.material,
    filters.artisan
  ].filter(Boolean).length;

  const { layout } = design;
  const forbiddenColumns = useMemo<ReadonlySet<string>>(
    () => new Set(canReadInventory ? [] : ["stock"]),
    [canReadInventory]
  );
  const columnVisibility = useMemo<VisibilityState>(
    () => Object.fromEntries(layout.columns.map((column) => [column.id, column.visible && !forbiddenColumns.has(column.id)])),
    [layout.columns, forbiddenColumns]
  );
  const columnOrder = useMemo(
    () => ["name", ...layout.columns.map((column) => column.id), "actions"],
    [layout.columns]
  );
  const imageSize = IMAGE_PIXELS[layout.image];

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
            <div className="flex w-[228px] items-center gap-2.5 min-[1600px]:w-[270px]">
              {imageSize > 0 && (
                <ProductThumbnail
                  url={row.cover?.url}
                  alt={row.cover?.altText || row.name || ""}
                  size={imageSize}
                />
              )}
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
                        className="line-clamp-2 whitespace-normal text-[13.5px] font-semibold leading-5 text-[var(--fg)] transition-colors hover:text-[var(--primary-hover)]"
                      >
                        {row.name}
                      </Link>
                    ) : (
                      <span
                        title={row.name}
                        className="line-clamp-2 whitespace-normal text-[13.5px] font-semibold leading-5 text-[var(--fg)]"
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
              className="line-clamp-2 w-max max-w-[84px] min-[1600px]:max-w-[150px] text-[13px] text-[var(--muted)]"
            >
              {label}
            </span>
          );
        }
      },
      {
        id: "materialArtisan",
        header: () => <>Chất liệu -<br className="min-[1600px]:hidden" /> Nghệ nhân</>,
        // Takes the width the other columns leave, so those stay next to each other on a wide screen.
        meta: { headerClassName: "w-full", cellClassName: "w-full" },
        cell: ({ row: { original: row } }) => {
          const label = formatMaterialArtisan(row, materialNames, artisanNames);
          return (
            <span
              title={label !== "—" ? label : undefined}
              className="block w-max max-w-[104px] text-[13px] leading-[18px] min-[1600px]:max-w-[220px] text-[var(--muted)]"
            >
              {/* Clay above, artisan below: side by side they pushed the row buttons off a laptop screen. */}
              {label.split(" · ").map((part) => <span key={part} className="block truncate">{part}</span>)}
            </span>
          );
        }
      },
      {
        id: "listPrice",
        header: "Giá gốc",
        meta: { align: "right" as const },
        cell: ({ row: { original: row } }) => <ListPriceCell row={row} insight={insightMap.get(row.id!)} />
      },
      {
        id: "price",
        header: "Giá bán",
        meta: { align: "right" as const },
        cell: ({ row: { original: row } }) => <SalePriceCell row={row} insight={insightMap.get(row.id!)} />
      },
      {
        id: "stock",
        header: "Tồn kho",
        meta: { align: "right" as const },
        cell: ({ row: { original: row } }) => (
          <StockCell insight={insightMap.get(row.id!)} loading={insightsLoading} allowed={canReadInventory} />
        )
      },
      {
        id: "status",
        header: "Trạng thái",
        cell: ({ row: { original: row } }) => {
          const badge = resolveProductStatusBadge(row);
          return <UiStatusBadge label={badge.label} tone={badge.tone} title={PRODUCT_STATUS_HINT[row.status ?? ""]} />;
        }
      },
      {
        id: "seo",
        header: "Điểm SEO",
        meta: { align: "center" as const },
        cell: ({ row: { original: row } }) => (
          <SeoScoreCell row={row} insight={insightMap.get(row.id!)} onOpen={openSeoDetail} />
        )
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
        meta: { align: "right" as const, cellClassName: "w-[44px]", pinned: "right" as const },
        cell: ({ row: { original: row } }) => (
          <div className="flex items-center justify-end gap-1">
            {row.id && productIdPattern.test(row.id) && <ProductQrButton productId={row.id} productName={row.name} compact />}
            <ProductRowActions row={row} canWrite={canWrite} canReadInventory={canReadInventory} onCopy={handleCopyText} />
          </div>
        )
      }
    ],
    [
      categoryNames,
      materialNames,
      artisanNames,
      insightMap,
      insightsLoading,
      imageSize,
      openSeoDetail,
      canWrite,
      canReadInventory,
      handleCopyText
    ]
  );

  const readError = [types, categories, materials, artisans].find((query) => query.isError);
  const isInitialLoading = products.isPending && !products.data;
  const isBackgroundFetching = products.isFetching || searchPending;
  const listed = products.data?.items ?? [];
  const listedTotal = Number(products.data?.totalItems ?? 0);
  const nothingMore =
    listedTotal === 0 ||
    (listedTotal <= listed.length && listed.every((row) => row.id && picked.has(row.id))) ||
    (pickedAll?.filters === filtersKey && pickedAll.picked === picked);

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

      <SeoLegend
        totals={insights.data?.seo ?? undefined}
        stale={staleScores}
        rescoring={rescoring}
        onRescore={() => rescore()}
      />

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
        enableRowSelection
        rowSelection={rowSelection}
        onRowSelectionChange={changeSelection}
        getRowLabel={rowLabel}
        getRowContextMenu={getProductContextMenu}
        density={layout.density}
        columnVisibility={columnVisibility}
        columnOrder={columnOrder}
        toolbarEnd={
          <div className="hidden md:block">
            <ProductTableDesign design={design} hiddenIds={forbiddenColumns} />
          </div>
        }
        toolbarSplit
        toolbarChips={
          hasActiveFilters && (
            <>
              {q && <FilterChip label="Tìm" value={q} onRemove={() => { setSearch(""); applySearch(""); }} />}
              {chips.map(({ key, label, options }) => {
                const value = filters[key];
                return value && (
                  <FilterChip key={key} label={label} value={options.find((option) => option.value === value)?.label ?? "…"} onRemove={() => setFilter(key, "")} />
                );
              })}
              <Button variant="ghost" size="sm" onClick={clearAllFilters}>
                <X size={13} aria-hidden="true" />
                <span>Xóa lọc</span>
              </Button>
            </>
          )
        }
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
            {/* The wrappers set the widths: Select is always as wide as its place. */}
            <div className="min-w-0 max-sm:w-[calc(50%-4px)] sm:w-[145px]">
              <Select
                size="sm"
                searchable={false}
                ariaLabel="Trạng thái"
                value={filters.status ?? ""}
                onValueChange={(value) => setFilter("status", value)}
                options={STATUS_FILTER_OPTIONS}
              />
            </div>
            <div className="min-w-0 max-sm:w-[calc(50%-4px)] sm:w-[190px]">
              <Select
                size="sm"
                searchable
                searchPlaceholder="Tìm danh mục…"
                ariaLabel="Danh mục"
                value={filters.category ?? ""}
                onValueChange={(value) => setFilter("category", value)}
                options={categoryOptions}
                disabled={categories.isPending}
              />
            </div>

            <Popover
              align="start"
              ariaLabel="Bộ lọc nâng cao"
              className="w-[288px] p-3.5"
              trigger={
                <Button
                  variant="outline"
                  size="md"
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
                    options={canFilterLowStock ? STOCK_FILTER_OPTIONS : STOCK_FILTER_OPTIONS.filter((option) => option.value !== "low")}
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
          </>
        }
        renderMobileCard={(row, meta) => {
          const validId = Boolean(row.id && productIdPattern.test(row.id));
          const badge = resolveProductStatusBadge(row);
          const categoryLabel = formatCategoryName(row, categoryNames);
          const insight = insightMap.get(row.id!);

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
                  {canReadInventory && (
                    <span className="inline-flex items-center gap-1">
                      · Tồn <StockCell insight={insight} loading={insightsLoading} allowed />
                    </span>
                  )}
                  <SeoScoreCell row={row} insight={insight} onOpen={openSeoDetail} />
                  {row.isUniquePiece && (
                    <span className="rounded bg-[var(--tea-soft)] px-1 py-px text-[10px] font-semibold text-[var(--tea)]">
                      Độc bản
                    </span>
                  )}
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
                  <span className="inline-flex items-center gap-2">
                    <SalePriceCell row={row} insight={insight} />
                    {Number(insight?.price?.discountPercent ?? 0) > 0 && <ListPriceCell row={row} insight={insight} />}
                  </span>
                  <UiStatusBadge label={badge.label} tone={badge.tone} />
                  {row.id && validId && <ProductQrButton productId={row.id} productName={row.name} />}
                </div>
              </div>
            </div>
          );
        }}
      />
      {picked.size > 0 && (
        <ProductSelectionBar
          selected={picked.size}
          max={MAX_SELECTED}
          selectAll={nothingMore ? undefined : {
            total: listedTotal,
            busy: selectAll.isPending || searchPending || products.isPlaceholderData,
            run: () => selectAll.mutate(listFilters)
          }}
          onClear={() => setPicked(NOTHING_PICKED)}
          onCopy={copyPicked}
          onPrintLabels={() => setPrinting("labels")}
          onExportExcel={() => exportExcel.mutate()}
          exporting={exportExcel.isPending}
          onPrintList={() => setPrinting("list")}
        />
      )}
      <ProductLabelsDialog open={printing === "labels"} onOpenChange={(open) => setPrinting(open ? "labels" : null)} productIds={pickedIds} title="In tem QR các sản phẩm đã chọn" />
      <ProductQrListDialog open={printing === "list"} onOpenChange={(open) => setPrinting(open ? "list" : null)} productIds={pickedIds} />
      <SeoDetailModal selected={seoDetail} onClose={() => setSeoDetail(null)} />
    </div>
  );
}
