import type { ReactNode } from "react";
import Link from "next/link";
import { ChevronDown } from "@/components/ui/store-icons";
import type {
  StoreFacet,
  StoreLandingPageSummary,
  StoreProductPage
} from "@/lib/server-api";
import {
  buildCatalogHref,
  encodeAttrFacetValue,
  hasActiveCatalogFilters,
  type CatalogFilterState,
  type CatalogSort
} from "@/lib/catalog-query";
import { toNumber } from "@/lib/format";
import {
  MobileCatalogFilterDrawer,
  type MobileSortLink
} from "@/components/mobile-catalog-filter-drawer";
import { ProductCard } from "@/components/product-card";
import { ProductListTracker } from "@/components/product-list-tracker";

const SORT_OPTIONS: ReadonlyArray<{ value: CatalogSort; label: string }> = [
  { value: "newest", label: "Mới nhất" },
  { value: "price_asc", label: "Giá thấp → cao" },
  { value: "price_desc", label: "Giá cao → thấp" }
];

const PRICE_PRESETS: ReadonlyArray<{
  id: string;
  label: string;
  priceMin?: number;
  priceMax?: number;
}> = [
  { id: "under-2m", label: "Dưới 2tr", priceMin: undefined, priceMax: 2_000_000 },
  { id: "2m-5m", label: "2 – 5tr", priceMin: 2_000_000, priceMax: 5_000_000 },
  { id: "over-5m", label: "Trên 5tr", priceMin: 5_000_000, priceMax: undefined }
];

type FacetGroup = {
  id: string;
  key: string;
  type: string | null;
  ambiguousKey: boolean;
  facets: StoreFacet[];
};

function groupFacets(facets: StoreFacet[]): FacetGroup[] {
  const typesByKey = new Map<string, Set<string>>();
  for (const facet of facets) {
    if (facet.type) {
      const set = typesByKey.get(facet.key) ?? new Set<string>();
      set.add(facet.type);
      typesByKey.set(facet.key, set);
    }
  }

  const groupMap = new Map<string, FacetGroup>();
  for (const facet of facets) {
    const distinctTypes = typesByKey.get(facet.key);
    const ambiguousKey = Boolean(distinctTypes && distinctTypes.size > 1);
    const groupId = ambiguousKey && facet.type ? `${facet.key}::${facet.type}` : facet.key;
    const existing = groupMap.get(groupId);
    if (existing) {
      existing.facets.push(facet);
    } else {
      groupMap.set(groupId, {
        id: groupId,
        key: facet.key,
        type: ambiguousKey ? facet.type ?? null : null,
        ambiguousKey,
        facets: [facet]
      });
    }
  }
  return Array.from(groupMap.values());
}

function facetGroupTitle(group: FacetGroup): string {
  switch (group.key) {
    case "category":
      return "Danh mục";
    case "collection":
      return "Bộ sưu tập";
    case "material":
      return "Chất liệu";
    case "artisan":
      return "Nghệ nhân";
    case "type":
      return "Loại sản phẩm";
    default:
      if (group.key.startsWith("attr.")) {
        const attrCode = group.key.slice(5);
        return group.type
          ? `Thuộc tính (${attrCode} · ${group.type})`
          : `Thuộc tính (${attrCode})`;
      }
      return group.key;
  }
}

function isFacetSelected(
  state: CatalogFilterState,
  facet: StoreFacet,
  ambiguousKey: boolean
): boolean {
  if (facet.key === "category") return state.category === facet.value;
  if (facet.key === "collection") return state.collection === facet.value;
  if (facet.key === "material") return state.material === facet.value;
  if (facet.key === "artisan") return state.artisan === facet.value;
  if (facet.key === "type") return state.type === facet.value;
  if (facet.key.startsWith("attr.")) {
    const code = facet.key.slice(5);
    const encoded = encodeAttrFacetValue(facet.value);
    const valueMatches = state.attrs[code] === encoded || state.attrs[code] === facet.value;
    if (!valueMatches) return false;
    if (ambiguousKey && facet.type) {
      return state.type === facet.type;
    }
    return true;
  }
  return false;
}

function toggleFacetState(
  state: CatalogFilterState,
  facet: StoreFacet,
  ambiguousKey: boolean
): Partial<CatalogFilterState> {
  const next: CatalogFilterState = {
    ...state,
    page: 1,
    attrs: { ...state.attrs }
  };
  if (facet.key === "category") {
    next.category = state.category === facet.value ? undefined : facet.value;
  } else if (facet.key === "collection") {
    next.collection = state.collection === facet.value ? undefined : facet.value;
  } else if (facet.key === "material") {
    next.material = state.material === facet.value ? undefined : facet.value;
  } else if (facet.key === "artisan") {
    next.artisan = state.artisan === facet.value ? undefined : facet.value;
  } else if (facet.key === "type") {
    next.type = state.type === facet.value ? undefined : facet.value;
  } else if (facet.key.startsWith("attr.")) {
    const code = facet.key.slice(5);
    const encoded = encodeAttrFacetValue(facet.value);
    const currentlySelected = isFacetSelected(state, facet, ambiguousKey);
    if (currentlySelected) {
      delete next.attrs[code];
    } else {
      next.attrs[code] = encoded;
      // Disambiguate product type on backend when attr.<code> exists across multiple types
      // or when a facet explicitly carries a type code and none is active yet.
      if (facet.type && (ambiguousKey || !next.type)) {
        next.type = facet.type;
      }
    }
  }
  return next;
}

export function CatalogBrowser({
  basePath,
  filterState,
  productPage,
  listName,
  relatedLandings = [],
  hideCategoryFacet = false,
  hideCollectionFacet = false,
  hideMaterialFacet = false,
  hideArtisanFacet = false,
  afterProducts
}: {
  basePath: string;
  filterState: CatalogFilterState;
  productPage: StoreProductPage | null;
  listName?: string;
  relatedLandings?: StoreLandingPageSummary[];
  hideCategoryFacet?: boolean;
  hideCollectionFacet?: boolean;
  hideMaterialFacet?: boolean;
  hideArtisanFacet?: boolean;
  afterProducts?: ReactNode;
}) {
  const items = productPage?.items ?? [];
  const analyticsListId = `catalog:${basePath}`;
  const analyticsListName = listName?.trim() || basePath;
  const analyticsListItems = items.map((product, index) => ({
    itemId: product.slug,
    itemName: product.name,
    price: toNumber(product.price.effectivePriceVnd),
    quantity: 1,
    index
  }));
  const totalItems = toNumber(productPage?.totalItems);
  const pageSize = toNumber(productPage?.pageSize) || filterState.pageSize;
  const totalPages = Math.max(1, Math.ceil(totalItems / pageSize));
  const currentPage = filterState.page;
  const activeFilters = hasActiveCatalogFilters(filterState);
  const hasFacetOrSortFilters = Boolean(
    filterState.category ||
      filterState.collection ||
      filterState.material ||
      filterState.artisan ||
      filterState.type ||
      filterState.priceMin !== undefined ||
      filterState.priceMax !== undefined ||
      filterState.inStock ||
      filterState.sort !== "newest" ||
      Object.keys(filterState.attrs).length > 0
  );
  const showClearFiltersLink = basePath === "/tim-kiem" ? hasFacetOrSortFilters : activeFilters;
  const clearFiltersHref =
    basePath === "/tim-kiem" && filterState.q
      ? buildCatalogHref(basePath, { q: filterState.q })
      : basePath;

  const activeFilterCount =
    (filterState.category ? 1 : 0) +
    (filterState.collection ? 1 : 0) +
    (filterState.material ? 1 : 0) +
    (filterState.artisan ? 1 : 0) +
    (filterState.type ? 1 : 0) +
    (filterState.priceMin !== undefined || filterState.priceMax !== undefined ? 1 : 0) +
    Object.keys(filterState.attrs).length;

  const inStockHref = buildCatalogHref(basePath, {
    ...filterState,
    inStock: !filterState.inStock,
    page: 1
  });

  const sortLinks: MobileSortLink[] = SORT_OPTIONS.map((opt) => ({
    value: opt.value,
    label: opt.label,
    href: buildCatalogHref(basePath, {
      ...filterState,
      sort: opt.value,
      page: 1
    }),
    active: filterState.sort === opt.value
  }));

  const facetGroups = groupFacets(
    (productPage?.facets ?? []).filter((f) => {
      if (hideCategoryFacet && f.key === "category") return false;
      if (hideCollectionFacet && f.key === "collection") return false;
      if (hideMaterialFacet && f.key === "material") return false;
      if (hideArtisanFacet && f.key === "artisan") return false;
      return true;
    })
  );

  function renderFilterBody(idPrefix: string) {
    return (
      <>
        {showClearFiltersLink && idPrefix === "desktop-" ? (
          <div className="mb-3 flex items-center justify-end border-b border-[#EAEAEA] pb-2.5">
            <Link
              href={clearFiltersHref}
              className="text-xs font-semibold text-[#8A4B16] transition-colors hover:text-[var(--primary)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--tea-btn)]"
            >
              Xóa lọc
            </Link>
          </div>
        ) : null}

        <details open className="th-sidebar-group">
          <summary className="th-sidebar-group-title">
            <span>Khoảng giá</span>
            <ChevronDown
              className="th-sidebar-chevron h-3.5 w-3.5 shrink-0"
              aria-hidden="true"
            />
          </summary>

          <div className="mt-2.5 space-y-2.5">
            <div className="grid grid-cols-3 gap-1.5">
              {PRICE_PRESETS.map((preset) => {
                const isActive =
                  filterState.priceMin === preset.priceMin &&
                  filterState.priceMax === preset.priceMax;
                const presetHref = buildCatalogHref(basePath, {
                  ...filterState,
                  priceMin: isActive ? undefined : preset.priceMin,
                  priceMax: isActive ? undefined : preset.priceMax,
                  page: 1
                });
                return (
                  <Link
                    key={preset.id}
                    href={presetHref}
                    className={`th-sidebar-price-chip ${
                      isActive ? "th-sidebar-price-chip-active" : ""
                    }`}
                  >
                    {preset.label}
                  </Link>
                );
              })}
            </div>

            <form action={basePath} method="get" className="space-y-2">
              {filterState.q ? <input type="hidden" name="q" value={filterState.q} /> : null}
              {filterState.category ? (
                <input type="hidden" name="danh-muc" value={filterState.category} />
              ) : null}
              {filterState.collection ? (
                <input type="hidden" name="bo-suu-tap" value={filterState.collection} />
              ) : null}
              {filterState.material ? (
                <input type="hidden" name="chat-lieu" value={filterState.material} />
              ) : null}
              {filterState.artisan ? (
                <input type="hidden" name="nghe-nhan" value={filterState.artisan} />
              ) : null}
              {filterState.type ? <input type="hidden" name="loai" value={filterState.type} /> : null}
              {filterState.inStock ? <input type="hidden" name="con-hang" value="1" /> : null}
              {filterState.sort !== "newest" ? (
                <input type="hidden" name="sap-xep" value={filterState.sort} />
              ) : null}
              {Object.entries(filterState.attrs).map(([code, val]) => (
                <input key={code} type="hidden" name={`attr.${code}`} value={val} />
              ))}
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label htmlFor={`${idPrefix}filter-price-min`} className="sr-only">
                    Giá tối thiểu (VND)
                  </label>
                  <input
                    id={`${idPrefix}filter-price-min`}
                    name="gia-tu"
                    type="number"
                    min={0}
                    step={50000}
                    defaultValue={filterState.priceMin ?? ""}
                    placeholder="Từ"
                    className="th-sidebar-price-input"
                  />
                </div>
                <div>
                  <label htmlFor={`${idPrefix}filter-price-max`} className="sr-only">
                    Giá tối đa (VND)
                  </label>
                  <input
                    id={`${idPrefix}filter-price-max`}
                    name="gia-den"
                    type="number"
                    min={0}
                    step={50000}
                    defaultValue={filterState.priceMax ?? ""}
                    placeholder="Đến"
                    className="th-sidebar-price-input"
                  />
                </div>
              </div>
              <button type="submit" className="th-sidebar-price-btn">
                Áp dụng khoảng giá
              </button>
            </form>
          </div>
        </details>

        {facetGroups.map((group) => {
          const title = facetGroupTitle(group);
          return (
            <details
              key={group.id}
              open
              className="th-sidebar-group"
            >
              <summary className="th-sidebar-group-title">
                <span>{title}</span>
                <ChevronDown
                  className="th-sidebar-chevron h-3.5 w-3.5 shrink-0"
                  aria-hidden="true"
                />
              </summary>
              <h3 className="sr-only">{title}</h3>
              <ul className="th-sidebar-list">
                {group.facets.map((facet) => {
                  const selected = isFacetSelected(filterState, facet, group.ambiguousKey);
                  const reactKey = `${facet.key}:${facet.type ?? ""}:${facet.value}`;
                  return (
                    <li key={reactKey}>
                      <Link
                        href={buildCatalogHref(
                          basePath,
                          toggleFacetState(filterState, facet, group.ambiguousKey)
                        )}
                        data-testid={`facet-${facet.key}-${facet.type ? `${facet.type}-` : ""}${facet.value}`}
                        className={`th-sidebar-item ${selected ? "th-sidebar-item-active" : ""}`}
                      >
                        <span className="flex min-w-0 items-center gap-2.5">
                          <span aria-hidden="true" className="th-sidebar-bullet" />
                          <span className="truncate">{facet.label}</span>
                        </span>
                        <span className="th-sidebar-count">{toNumber(facet.productCount)}</span>
                      </Link>
                    </li>
                  );
                })}
              </ul>
            </details>
          );
        })}
      </>
    );
  }

  return (
    <div className="space-y-6">
      <ProductListTracker
        listId={analyticsListId}
        listName={analyticsListName}
        items={analyticsListItems}
      />
      {relatedLandings.length > 0 ? (
        <section
          aria-label="Tìm theo chủ đề"
          data-testid="related-landing-links"
          className="rounded-none border border-[#EAEAEA] bg-white p-4"
        >
          <h2 className="text-xs font-bold uppercase tracking-wider text-[#3B1F11]">
            Tìm theo chủ đề
          </h2>
          <div className="mt-3 flex flex-wrap gap-2">
            {relatedLandings.map((lp) => (
              <Link
                key={lp.slug}
                href={`/chu-de/${lp.slug}`}
                className="rounded-[2px] border border-[#CCCCCC] bg-[#FAF6F0] px-3 py-1.5 text-sm font-medium text-[#0A0A0A] transition-colors hover:border-[#3B1F11] hover:bg-[#3B1F11] hover:text-white focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--tea-btn)]"
              >
                {lp.h1 || lp.title}
              </Link>
            ))}
          </div>
        </section>
      ) : null}

      <div className="grid gap-6 lg:grid-cols-[265px_minmax(0,1fr)]">
        <aside aria-label="Bộ lọc sản phẩm" className="hidden min-w-0 space-y-5 lg:block">
          <div className="th-sidebar-card" data-testid="desktop-filter-sidebar">
            <div className="th-sidebar-header store-widget-header px-4 py-3 text-center text-[12.5px] font-bold uppercase tracking-[0.1em]">
              <h2>Bộ lọc sản phẩm</h2>
            </div>

            <div className="th-sidebar-body">{renderFilterBody("desktop-")}</div>
          </div>
        </aside>

        <div className="min-w-0">
          <MobileCatalogFilterDrawer
            itemsCount={items.length}
            totalItems={totalItems}
            activeFilterCount={activeFilterCount}
            inStock={Boolean(filterState.inStock)}
            inStockHref={inStockHref}
            sortLinks={sortLinks}
            showClearFiltersLink={showClearFiltersLink}
            clearFiltersHref={clearFiltersHref}
            filterContent={renderFilterBody("mobile-")}
          />

          <div className="mb-5 hidden flex-wrap items-center justify-between gap-3 rounded-none border border-[#EAEAEA] bg-white px-4 py-3 lg:flex">
            <p className="text-sm text-[#474747]" data-testid="catalog-total-count">
              Hiển thị <strong className="font-semibold text-[#0A0A0A]">{items.length}</strong> /{" "}
              <strong className="font-semibold text-[#0A0A0A]">{totalItems}</strong> kết quả
            </p>
            <div className="flex flex-wrap items-center gap-1.5 text-sm">
              <span className="mr-1 text-[#474747]">Sắp xếp:</span>
              {sortLinks.map((opt) => (
                <Link
                  key={opt.value}
                  href={opt.href}
                  className={`rounded-none border px-2.5 py-1 text-xs font-semibold transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--tea-btn)] sm:text-sm ${
                    opt.active
                      ? "border-[var(--primary)] bg-[var(--primary)] text-white"
                      : "border-[#CCCCCC] bg-white text-[#0A0A0A] hover:border-[var(--primary)] hover:text-[var(--primary)]"
                  }`}
                >
                  {opt.label}
                </Link>
              ))}
              <span aria-hidden="true" className="mx-1 hidden h-4 w-px bg-[#E5E5E5] sm:inline-block" />
              <Link
                href={inStockHref}
                data-testid="filter-in-stock"
                className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-semibold transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--tea-btn)] sm:text-sm ${
                  filterState.inStock
                    ? "border-[#1B6B53] bg-[#1B6B53] text-white"
                    : "border-[#CCCCCC] bg-white text-[#232220] hover:border-[var(--primary)]"
                }`}
              >
                <span
                  aria-hidden="true"
                  className={`h-1.5 w-1.5 rounded-full ${
                    filterState.inStock ? "bg-[#6EE7B7]" : "bg-[#1B6B53]"
                  }`}
                />
                Còn hàng
              </Link>
            </div>
          </div>

          <h2 className="sr-only">Danh sách sản phẩm</h2>
          {items.length > 0 ? (
            <div
              className="grid grid-cols-2 gap-2.5 sm:gap-4 md:grid-cols-3 lg:grid-cols-4"
              data-testid="catalog-product-grid"
            >
              {items.map((product, index) => (
                <ProductCard
                  key={product.slug}
                  product={product}
                  listId={analyticsListId}
                  listName={analyticsListName}
                  index={index}
                  priority={index === 0}
                />
              ))}
            </div>
          ) : (
            <div className="rounded-none border border-[#EAEAEA] bg-white p-10 text-center">
              <p className="text-base font-bold text-[#0A0A0A]">
                Không tìm thấy sản phẩm phù hợp với bộ lọc hiện tại.
              </p>
              <p className="mt-2 text-sm text-[#474747]">
                Bạn có thể bỏ bớt điều kiện lọc hoặc tìm kiếm từ khóa khác.
              </p>
              {activeFilters ? (
                <Link
                  href={basePath}
                  className="mt-4 inline-block rounded-[2px] bg-[#3B1F11] px-5 py-2 text-sm font-semibold text-white transition-colors hover:bg-[#522C19] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--tea-btn)]"
                >
                  Xem toàn bộ sản phẩm
                </Link>
              ) : null}
            </div>
          )}

          {totalPages > 1 ? (
            <nav
              aria-label="Phân trang"
              className="mt-8 flex flex-wrap items-center justify-center gap-1.5"
            >
              {currentPage > 1 ? (
                <Link
                  href={buildCatalogHref(basePath, { ...filterState, page: currentPage - 1 })}
                  className="rounded-none border border-[#CCCCCC] bg-white px-3.5 py-2 text-sm font-medium text-[#0A0A0A] transition-colors hover:border-[var(--primary)] hover:text-[var(--primary)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--tea-btn)]"
                >
                  Trang trước
                </Link>
              ) : null}
              {Array.from({ length: totalPages }, (_, idx) => idx + 1).map((pageNum) => (
                <Link
                  key={pageNum}
                  href={buildCatalogHref(basePath, { ...filterState, page: pageNum })}
                  aria-current={pageNum === currentPage ? "page" : undefined}
                  className={`min-w-[40px] rounded-none border px-3 py-2 text-center text-sm font-semibold transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--tea-btn)] ${
                    pageNum === currentPage
                      ? "border-[var(--primary)] bg-[var(--primary)] text-white"
                      : "border-[#CCCCCC] bg-white text-[#0A0A0A] hover:border-[var(--primary)] hover:text-[var(--primary)]"
                  }`}
                >
                  {pageNum}
                </Link>
              ))}
              {currentPage < totalPages ? (
                <Link
                  href={buildCatalogHref(basePath, { ...filterState, page: currentPage + 1 })}
                  className="rounded-none border border-[#CCCCCC] bg-white px-3.5 py-2 text-sm font-medium text-[#0A0A0A] transition-colors hover:border-[var(--primary)] hover:text-[var(--primary)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--tea-btn)]"
                >
                  Trang sau
                </Link>
              ) : null}
            </nav>
          ) : null}

          {afterProducts ? <div className="mt-6">{afterProducts}</div> : null}
        </div>
      </div>
    </div>
  );
}
