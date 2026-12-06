import Link from "next/link";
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
import { ProductCard } from "@/components/product-card";
import { ProductListTracker } from "@/components/product-list-tracker";

const SORT_OPTIONS: ReadonlyArray<{ value: CatalogSort; label: string }> = [
  { value: "newest", label: "Mới nhất" },
  { value: "price_asc", label: "Giá thấp đến cao" },
  { value: "price_desc", label: "Giá cao đến thấp" }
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
  hideArtisanFacet = false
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

  const facetGroups = groupFacets(
    (productPage?.facets ?? []).filter((f) => {
      if (hideCategoryFacet && f.key === "category") return false;
      if (hideCollectionFacet && f.key === "collection") return false;
      if (hideMaterialFacet && f.key === "material") return false;
      if (hideArtisanFacet && f.key === "artisan") return false;
      return true;
    })
  );

  return (
    <div className="space-y-8">
      <ProductListTracker
        listId={analyticsListId}
        listName={analyticsListName}
        items={analyticsListItems}
      />
      {relatedLandings.length > 0 ? (
        <section
          aria-label="Tìm theo chủ đề"
          data-testid="related-landing-links"
          className="rounded-xl border border-[#DFD6C8] bg-white p-4"
        >
          <h2 className="text-sm font-bold uppercase tracking-wider text-[#57534E]">
            Tìm theo chủ đề
          </h2>
          <div className="mt-3 flex flex-wrap gap-2">
            {relatedLandings.map((lp) => (
              <Link
                key={lp.slug}
                href={`/chu-de/${lp.slug}`}
                className="rounded-full border border-[#DFD6C8] bg-[#FAF7F2] px-3.5 py-1.5 text-sm font-medium text-[#1C1917] hover:border-[#7C2D12] hover:text-[#7C2D12]"
              >
                {lp.h1 || lp.title}
              </Link>
            ))}
          </div>
        </section>
      ) : null}

      <div className="grid gap-8 lg:grid-cols-[260px_1fr]">
        <aside aria-label="Bộ lọc sản phẩm" className="space-y-5">
          <div className="rounded-xl border border-[#DFD6C8] bg-white p-4">
            <div className="flex items-center justify-between">
              <h2 className="text-base font-bold text-[#1C1917]">Bộ lọc</h2>
              {showClearFiltersLink ? (
                <Link
                  href={clearFiltersHref}
                  className="text-xs font-medium text-[#7C2D12] hover:underline"
                >
                  Xóa lọc
                </Link>
              ) : null}
            </div>

            <div className="mt-4 border-t border-[#EFE7DB] pt-4">
              <Link
                href={buildCatalogHref(basePath, {
                  ...filterState,
                  inStock: !filterState.inStock,
                  page: 1
                })}
                className={`flex items-center justify-between rounded-lg border px-3 py-2 text-sm font-medium ${
                  filterState.inStock
                    ? "border-[#7C2D12] bg-[#7C2D12] text-white"
                    : "border-[#DFD6C8] bg-[#FAF7F2] text-[#1C1917] hover:border-[#7C2D12]"
                }`}
                data-testid="filter-in-stock"
              >
                <span>Chỉ xem còn hàng</span>
                <span>{filterState.inStock ? "Đang bật" : "Tắt"}</span>
              </Link>
            </div>

            <form action={basePath} method="get" className="mt-4 space-y-3 border-t border-[#EFE7DB] pt-4">
              {filterState.q ? <input type="hidden" name="q" value={filterState.q} /> : null}
              {filterState.category ? <input type="hidden" name="danh-muc" value={filterState.category} /> : null}
              {filterState.collection ? <input type="hidden" name="bo-suu-tap" value={filterState.collection} /> : null}
              {filterState.material ? <input type="hidden" name="chat-lieu" value={filterState.material} /> : null}
              {filterState.artisan ? <input type="hidden" name="nghe-nhan" value={filterState.artisan} /> : null}
              {filterState.type ? <input type="hidden" name="loai" value={filterState.type} /> : null}
              {filterState.inStock ? <input type="hidden" name="con-hang" value="1" /> : null}
              {filterState.sort !== "newest" ? <input type="hidden" name="sap-xep" value={filterState.sort} /> : null}
              {Object.entries(filterState.attrs).map(([code, val]) => (
                <input key={code} type="hidden" name={`attr.${code}`} value={val} />
              ))}
              <p className="text-xs font-semibold uppercase tracking-wider text-[#57534E]">
                Khoảng giá (VND)
              </p>
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label htmlFor="filter-price-min" className="sr-only">
                    Giá tối thiểu
                  </label>
                  <input
                    id="filter-price-min"
                    name="gia-tu"
                    type="number"
                    min={0}
                    step={50000}
                    defaultValue={filterState.priceMin ?? ""}
                    placeholder="Từ"
                    className="w-full rounded border border-[#DFD6C8] px-2.5 py-1.5 text-sm text-[#1C1917]"
                  />
                </div>
                <div>
                  <label htmlFor="filter-price-max" className="sr-only">
                    Giá tối đa
                  </label>
                  <input
                    id="filter-price-max"
                    name="gia-den"
                    type="number"
                    min={0}
                    step={50000}
                    defaultValue={filterState.priceMax ?? ""}
                    placeholder="Đến"
                    className="w-full rounded border border-[#DFD6C8] px-2.5 py-1.5 text-sm text-[#1C1917]"
                  />
                </div>
              </div>
              <button
                type="submit"
                className="w-full rounded-lg border border-[#7C2D12] px-3 py-1.5 text-sm font-medium text-[#7C2D12] hover:bg-[#7C2D12] hover:text-white"
              >
                Áp dụng khoảng giá
              </button>
            </form>

            {facetGroups.map((group) => (
              <div key={group.id} className="mt-4 border-t border-[#EFE7DB] pt-4">
                <h3 className="text-xs font-semibold uppercase tracking-wider text-[#57534E]">
                  {facetGroupTitle(group)}
                </h3>
                <ul className="mt-2 space-y-1.5">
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
                          className={`flex items-center justify-between rounded px-2.5 py-1.5 text-sm ${
                            selected
                              ? "bg-[#7C2D12] font-medium text-white"
                              : "text-[#1C1917] hover:bg-[#F3EDE4]"
                          }`}
                        >
                          <span>{facet.label}</span>
                          <span className={selected ? "text-white/90" : "text-xs text-[#57534E]"}>
                            ({toNumber(facet.productCount)})
                          </span>
                        </Link>
                      </li>
                    );
                  })}
                </ul>
              </div>
            ))}
          </div>
        </aside>

        <div>
          <div className="mb-5 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#DFD6C8] bg-white px-4 py-3">
            <p className="text-sm text-[#57534E]" data-testid="catalog-total-count">
              Hiển thị <strong className="text-[#1C1917]">{items.length}</strong> /{" "}
              <strong className="text-[#1C1917]">{totalItems}</strong> tác phẩm
            </p>
            <div className="flex flex-wrap items-center gap-2 text-sm">
              <span className="text-[#57534E]">Sắp xếp:</span>
              {SORT_OPTIONS.map((opt) => {
                const active = filterState.sort === opt.value;
                return (
                  <Link
                    key={opt.value}
                    href={buildCatalogHref(basePath, {
                      ...filterState,
                      sort: opt.value,
                      page: 1
                    })}
                    className={`rounded-lg px-2.5 py-1 text-sm font-medium ${
                      active
                        ? "bg-[#7C2D12] text-white"
                        : "bg-[#FAF7F2] text-[#1C1917] hover:bg-[#F3EDE4]"
                    }`}
                  >
                    {opt.label}
                  </Link>
                );
              })}
            </div>
          </div>

          {items.length > 0 ? (
            <div className="grid gap-5 sm:grid-cols-2 xl:grid-cols-3" data-testid="catalog-product-grid">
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
            <div className="rounded-xl border border-[#DFD6C8] bg-white p-10 text-center">
              <p className="text-base font-semibold text-[#1C1917]">
                Không tìm thấy sản phẩm phù hợp với bộ lọc hiện tại.
              </p>
              <p className="mt-2 text-sm text-[#57534E]">
                Bạn có thể bỏ bớt điều kiện lọc hoặc tìm kiếm từ khóa khác.
              </p>
              {activeFilters ? (
                <Link
                  href={basePath}
                  className="mt-4 inline-block rounded-lg bg-[#7C2D12] px-4 py-2 text-sm font-medium text-white hover:bg-[#62220D]"
                >
                  Xem toàn bộ sản phẩm
                </Link>
              ) : null}
            </div>
          )}

          {totalPages > 1 ? (
            <nav aria-label="Phân trang" className="mt-8 flex flex-wrap items-center justify-center gap-2">
              {currentPage > 1 ? (
                <Link
                  href={buildCatalogHref(basePath, { ...filterState, page: currentPage - 1 })}
                  className="rounded-lg border border-[#DFD6C8] bg-white px-3.5 py-2 text-sm font-medium text-[#1C1917] hover:border-[#7C2D12]"
                >
                  Trang trước
                </Link>
              ) : null}
              {Array.from({ length: totalPages }, (_, idx) => idx + 1).map((pageNum) => (
                <Link
                  key={pageNum}
                  href={buildCatalogHref(basePath, { ...filterState, page: pageNum })}
                  aria-current={pageNum === currentPage ? "page" : undefined}
                  className={`rounded-lg px-3.5 py-2 text-sm font-medium ${
                    pageNum === currentPage
                      ? "bg-[#7C2D12] text-white"
                      : "border border-[#DFD6C8] bg-white text-[#1C1917] hover:border-[#7C2D12]"
                  }`}
                >
                  {pageNum}
                </Link>
              ))}
              {currentPage < totalPages ? (
                <Link
                  href={buildCatalogHref(basePath, { ...filterState, page: currentPage + 1 })}
                  className="rounded-lg border border-[#DFD6C8] bg-white px-3.5 py-2 text-sm font-medium text-[#1C1917] hover:border-[#7C2D12]"
                >
                  Trang sau
                </Link>
              ) : null}
            </nav>
          ) : null}
        </div>
      </div>
    </div>
  );
}
