export type CatalogSort = "newest" | "price_asc" | "price_desc";

export type CatalogFilterState = {
  page: number;
  pageSize: number;
  sort: CatalogSort;
  category?: string;
  collection?: string;
  material?: string;
  artisan?: string;
  type?: string;
  priceMin?: number;
  priceMax?: number;
  inStock?: boolean;
  q?: string;
  attrs: Record<string, string>;
};

export type RawSearchParams = Record<string, string | string[] | undefined>;

// Mirrors StoreCatalogQueryParser.cs Range() bounds: optional '-', 1..10 digits, optional 1..2 decimals.
const NUMERIC_FACET_VALUE_REGEX = /^-?[0-9]{1,10}(?:\.[0-9]{1,2})?$/;

/**
 * Encodes a facet value for `attr.<code>` to match StoreCatalogQueryParser.cs:
 * numeric values (data_type="number") MUST be sent as inclusive range `min-max`
 * (`180` -> `180-180`); option codes (`hoa-mai`) stay as-is.
 */
export function encodeAttrFacetValue(rawValue: string): string {
  const trimmed = rawValue.trim();
  if (NUMERIC_FACET_VALUE_REGEX.test(trimmed)) {
    return `${trimmed}-${trimmed}`;
  }
  return trimmed;
}

function firstValue(value: string | string[] | undefined): string | undefined {
  if (typeof value === "string") return value.trim() || undefined;
  if (Array.isArray(value) && value.length > 0) return value[0]?.trim() || undefined;
  return undefined;
}

function parsePositiveInt(value: string | undefined): number | undefined {
  if (!value || !/^\d+$/.test(value)) return undefined;
  const parsed = Number.parseInt(value, 10);
  return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : undefined;
}

function parseNonNegativeInt(value: string | undefined): number | undefined {
  if (!value || !/^\d+$/.test(value)) return undefined;
  const parsed = Number.parseInt(value, 10);
  return Number.isSafeInteger(parsed) && parsed >= 0 ? parsed : undefined;
}

export function parseCatalogSearchParams(
  raw: RawSearchParams,
  defaultPageSize = 20
): CatalogFilterState {
  const rawPage = firstValue(raw.trang) ?? firstValue(raw.page);
  const page = parsePositiveInt(rawPage) ?? 1;

  const rawSort = (firstValue(raw["sap-xep"]) ?? firstValue(raw.sort))?.toLowerCase();
  const sort: CatalogSort =
    rawSort === "price_asc" || rawSort === "gia-tang"
      ? "price_asc"
      : rawSort === "price_desc" || rawSort === "gia-giam"
        ? "price_desc"
        : "newest";

  const category = firstValue(raw["danh-muc"]) ?? firstValue(raw.category);
  const collection = firstValue(raw["bo-suu-tap"]) ?? firstValue(raw.collection);
  const material = firstValue(raw["chat-lieu"]) ?? firstValue(raw.material);
  const artisan = firstValue(raw["nghe-nhan"]) ?? firstValue(raw.artisan);
  const type = firstValue(raw.loai) ?? firstValue(raw.type);
  const priceMin = parseNonNegativeInt(firstValue(raw["gia-tu"]) ?? firstValue(raw.priceMin));
  const priceMax = parseNonNegativeInt(firstValue(raw["gia-den"]) ?? firstValue(raw.priceMax));
  const rawStock = firstValue(raw["con-hang"]) ?? firstValue(raw.inStock);
  const inStock = rawStock === "1" || rawStock === "true";
  const q = firstValue(raw.q);

  const attrs: Record<string, string> = {};
  for (const [key, value] of Object.entries(raw)) {
    if (key.startsWith("attr.")) {
      const val = firstValue(value);
      const code = key.slice(5);
      if (code && /^[a-z0-9_-]+$/i.test(code) && val) {
        attrs[code] = encodeAttrFacetValue(val);
      }
    }
  }

  return {
    page,
    pageSize: defaultPageSize,
    sort,
    category,
    collection,
    material,
    artisan,
    type,
    priceMin,
    priceMax,
    inStock,
    q,
    attrs
  };
}

export function hasActiveCatalogFilters(state: CatalogFilterState): boolean {
  return Boolean(
    state.q ||
      state.category ||
      state.collection ||
      state.material ||
      state.artisan ||
      state.type ||
      state.priceMin !== undefined ||
      state.priceMax !== undefined ||
      state.inStock ||
      state.sort !== "newest" ||
      Object.keys(state.attrs).length > 0
  );
}

export function buildCatalogHref(
  basePath: string,
  state: Partial<CatalogFilterState>
): string {
  const params = new URLSearchParams();
  if (state.q) params.set("q", state.q);
  if (state.category) params.set("danh-muc", state.category);
  if (state.collection) params.set("bo-suu-tap", state.collection);
  if (state.material) params.set("chat-lieu", state.material);
  if (state.artisan) params.set("nghe-nhan", state.artisan);
  if (state.type) params.set("loai", state.type);
  if (state.priceMin !== undefined) params.set("gia-tu", String(state.priceMin));
  if (state.priceMax !== undefined) params.set("gia-den", String(state.priceMax));
  if (state.inStock) params.set("con-hang", "1");
  if (state.sort && state.sort !== "newest") params.set("sap-xep", state.sort);
  if (state.attrs) {
    for (const [code, value] of Object.entries(state.attrs)) {
      if (value) params.set(`attr.${code}`, encodeAttrFacetValue(value));
    }
  }
  if (state.page && state.page > 1) params.set("trang", String(state.page));
  const query = params.toString();
  return query ? `${basePath}?${query}` : basePath;
}

export function buildBackendProductQuery(
  state: CatalogFilterState,
  fixed: {
    category?: string;
    collection?: string;
    landing?: string;
    material?: string;
    artisan?: string;
  } = {}
): URLSearchParams {
  const params = new URLSearchParams();
  const category = fixed.category ?? state.category;
  const collection = fixed.collection ?? state.collection;
  const material = fixed.material ?? state.material;
  const artisan = fixed.artisan ?? state.artisan;
  if (category) params.set("category", category);
  if (collection) params.set("collection", collection);
  if (fixed.landing) params.set("landing", fixed.landing);
  if (material) params.set("material", material);
  if (artisan) params.set("artisan", artisan);
  if (state.type) params.set("type", state.type);
  if (state.priceMin !== undefined) params.set("priceMin", String(state.priceMin));
  if (state.priceMax !== undefined) params.set("priceMax", String(state.priceMax));
  if (state.inStock) params.set("inStock", "true");
  if (state.q) params.set("q", state.q);
  params.set("sort", state.sort);
  params.set("page", String(state.page));
  params.set("pageSize", String(state.pageSize));
  for (const [code, value] of Object.entries(state.attrs)) {
    params.set(`attr.${code}`, encodeAttrFacetValue(value));
  }
  return params;
}
