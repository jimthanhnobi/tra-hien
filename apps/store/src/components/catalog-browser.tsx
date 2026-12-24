import type { ReactNode } from "react";
import Link from "next/link";
import { ChevronDown } from "@/components/ui/store-icons";
import type {
  StoreLandingPageSummary,
  StoreProductPage
} from "@/lib/server-api";
import {
  buildCatalogHref,
  hasActiveCatalogFilters,
  type CatalogFilterState,
  type CatalogSort
} from "@/lib/catalog-query";
import { buildFacetGroups, type FacetOption } from "@/lib/catalog-facets";
import { toNumber } from "@/lib/format";
import {
  MobileCatalogFilterDrawer,
  type MobileSortLink
} from "@/components/mobile-catalog-filter-drawer";
import { ProductCard } from "@/components/product-card";
import { ProductListTracker } from "@/components/product-list-tracker";
import { Pagination } from "@/components/pagination";

const SORT_OPTIONS: ReadonlyArray<{ value: CatalogSort; label: string }> = [
  { value: "newest", label: "Mới nhất" },
  { value: "price_asc", label: "Giá thấp → cao" },
  { value: "price_desc", label: "Giá cao → thấp" }
];

// Cận trên trừ 1đ để món đúng mốc giá không nằm ở hai khoảng (API lọc bao gồm cả hai đầu).
const PRICE_PRESETS: ReadonlyArray<{
  id: string;
  label: string;
  priceMin?: number;
  priceMax?: number;
}> = [
  { id: "under-5m", label: "Dưới 5 triệu", priceMin: undefined, priceMax: 4_999_999 },
  { id: "5m-10m", label: "5 – 10 triệu", priceMin: 5_000_000, priceMax: 9_999_999 },
  { id: "10m-20m", label: "10 – 20 triệu", priceMin: 10_000_000, priceMax: 19_999_999 },
  { id: "over-20m", label: "Trên 20 triệu", priceMin: 20_000_000, priceMax: undefined }
];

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

  const facetGroups = buildFacetGroups(
    (productPage?.facets ?? []).filter((f) => {
      if (hideCategoryFacet && f.key === "category") return false;
      if (hideCollectionFacet && f.key === "collection") return false;
      if (hideMaterialFacet && f.key === "material") return false;
      if (hideArtisanFacet && f.key === "artisan") return false;
      return true;
    }),
    filterState,
    totalItems
  );

  const activePricePreset = PRICE_PRESETS.some(
    (preset) =>
      filterState.priceMin === preset.priceMin && filterState.priceMax === preset.priceMax
  );

  function renderFacetOption(option: FacetOption) {
    return (
      <li key={option.id}>
        <Link
          href={buildCatalogHref(basePath, option.nextState)}
          data-testid={`facet-${option.id}`}
          aria-current={option.selected ? "true" : undefined}
          className={`th-sidebar-item ${option.selected ? "th-sidebar-item-active" : ""}`}
        >
          <span className="flex min-w-0 items-center gap-2.5">
            <span aria-hidden="true" className="th-sidebar-bullet" />
            <span className="truncate">{option.label}</span>
          </span>
          {option.selected ? (
            <span className="shrink-0 text-sm leading-none">
              <span aria-hidden="true">×</span>
              <span className="sr-only">, bấm để bỏ lọc</span>
            </span>
          ) : (
            <span className="th-sidebar-count">{option.count}</span>
          )}
        </Link>
      </li>
    );
  }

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
            <div className="grid grid-cols-2 gap-1.5">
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

            <form action={basePath} method="get">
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
              <div className="grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto] gap-1.5">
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
                    defaultValue={activePricePreset ? "" : (filterState.priceMin ?? "")}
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
                    defaultValue={activePricePreset ? "" : (filterState.priceMax ?? "")}
                    placeholder="Đến"
                    className="th-sidebar-price-input"
                  />
                </div>
                <button
                  type="submit"
                  aria-label="Lọc theo khoảng giá"
                  className="th-sidebar-price-btn !w-auto"
                >
                  Lọc
                </button>
              </div>
            </form>
          </div>
        </details>

        {facetGroups.map((group) => (
          <details key={group.id} open={group.open} className="th-sidebar-group">
            <summary className="th-sidebar-group-title">
              <span>{group.title}</span>
              <ChevronDown
                className="th-sidebar-chevron h-3.5 w-3.5 shrink-0"
                aria-hidden="true"
              />
            </summary>
            <h3 className="sr-only">{group.title}</h3>
            <ul className="th-sidebar-list">{group.visible.map(renderFacetOption)}</ul>
            {group.more.length > 0 ? (
              <details className="th-sidebar-more">
                <summary>
                  <span className="th-sidebar-more-open">Xem thêm {group.more.length}</span>
                  <span className="th-sidebar-more-close">Thu gọn</span>
                </summary>
                <ul className="th-sidebar-list">{group.more.map(renderFacetOption)}</ul>
              </details>
            ) : null}
          </details>
        ))}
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
                  href={basePath === "/tim-kiem" ? "/cua-hang" : basePath}
                  className="mt-4 inline-block rounded-[2px] bg-[#3B1F11] px-5 py-2 text-sm font-semibold text-white transition-colors hover:bg-[#522C19] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--tea-btn)]"
                >
                  Xem toàn bộ sản phẩm
                </Link>
              ) : null}
            </div>
          )}

          <Pagination
            currentPage={currentPage}
            totalPages={totalPages}
            hrefFor={(page) => buildCatalogHref(basePath, { ...filterState, page })}
            className="mt-8"
          />

          {afterProducts ? <div className="mt-6">{afterProducts}</div> : null}
        </div>
      </div>
    </div>
  );
}
