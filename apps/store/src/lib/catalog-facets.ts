import type { StoreFacet } from "@/lib/server-api";
import { encodeAttrFacetValue, type CatalogFilterState } from "@/lib/catalog-query";
import { toNumber } from "@/lib/format";

/** Tên hiển thị của thuộc tính lọc (theo 03-database.md §thuộc tính theo loại sản phẩm). */
const ATTRIBUTE_TITLES: Readonly<Record<string, string>> = {
  capacity_ml: "Dung tích",
  capacity_g: "Sức chứa",
  filter_type: "Kiểu lọc",
  technique: "Kỹ thuật",
  set_size: "Số lượng trong bộ",
  incense_style: "Kiểu xông trầm",
  tray_style: "Kiểu khay",
  wood_type: "Loại gỗ",
  artisan_rank: "Cấp bậc nghệ nhân"
};

const NUMBER_UNITS: Readonly<Record<string, string>> = { capacity_ml: "ml", capacity_g: "g" };

const TAXONOMY_TITLES: Readonly<Record<string, string>> = {
  category: "Danh mục",
  collection: "Bộ sưu tập",
  material: "Chất liệu",
  artisan: "Nghệ nhân",
  type: "Loại sản phẩm"
};

const GROUP_ORDER = ["category", "type", "material", "attr.capacity_ml", "artisan", "collection"];

/** Nhóm phụ: thu gọn sẵn, bấm tiêu đề để mở. */
const COLLAPSED_KEYS = new Set(["type", "attr.filter_type", "attr.technique"]);

/** Khoảng dung tích; cận trên .99 vì API lọc bao gồm cả hai đầu. */
const CAPACITY_BUCKETS = [
  { label: "Dưới 150ml", min: 0, max: 149.99 },
  { label: "150 – 199ml", min: 150, max: 199.99 },
  { label: "200 – 249ml", min: 200, max: 249.99 },
  { label: "250 – 299ml", min: 250, max: 299.99 },
  { label: "300 – 399ml", min: 300, max: 399.99 },
  { label: "Từ 400ml", min: 400, max: 999999 }
] as const;

/** Ít mức dung tích thì liệt kê từng mức, nhiều hơn thì gộp thành khoảng. */
const MAX_SINGLE_CAPACITIES = 6;
const MAX_VISIBLE_OPTIONS = 6;

export type FacetOption = {
  id: string;
  label: string;
  count: number;
  selected: boolean;
  nextState: Partial<CatalogFilterState>;
};

export type FacetOptionGroup = {
  id: string;
  title: string;
  open: boolean;
  visible: FacetOption[];
  more: FacetOption[];
};

function capitalizeFirst(label: string): string {
  return label.charAt(0).toLocaleUpperCase("vi-VN") + label.slice(1);
}

function isCatchAll(label: string): boolean {
  return label.trim().toLocaleLowerCase("vi-VN") === "khác";
}

function stateValue(state: CatalogFilterState, key: string): string | undefined {
  switch (key) {
    case "category":
      return state.category;
    case "collection":
      return state.collection;
    case "material":
      return state.material;
    case "artisan":
      return state.artisan;
    case "type":
      return state.type;
    default:
      return key.startsWith("attr.") ? state.attrs[key.slice(5)] : undefined;
  }
}

function toggledState(
  state: CatalogFilterState,
  key: string,
  value: string,
  selected: boolean,
  facetType: string | null
): CatalogFilterState {
  const next: CatalogFilterState = { ...state, page: 1, attrs: { ...state.attrs } };
  const target = selected ? undefined : value;
  if (key === "category") next.category = target;
  else if (key === "collection") next.collection = target;
  else if (key === "material") next.material = target;
  else if (key === "artisan") next.artisan = target;
  else if (key === "type") next.type = target;
  else if (key.startsWith("attr.")) {
    const code = key.slice(5);
    if (selected) {
      delete next.attrs[code];
    } else {
      next.attrs[code] = value;
      // API xét mọi loại có cùng mã thuộc tính, kể cả loại không có trong kết quả đang xem, và từ chối khi chúng
      // khác phạm vi hoặc đơn vị (05-api.md §Store). Vì vậy luôn kèm loại, dù ở đây chỉ thấy một loại.
      if (facetType) next.type = facetType;
    }
  }
  return next;
}

function buildOptions(
  key: string,
  typeCode: string | null,
  facets: StoreFacet[],
  state: CatalogFilterState,
  totalItems: number
): FacetOption[] {
  const code = key.startsWith("attr.") ? key.slice(5) : null;
  const current = stateValue(state, key);
  const typeMatches = !typeCode || state.type === typeCode;
  // Mọi facet trong nhóm cùng một loại: nhóm có từ hai loại đã được tách trước khi vào đây.
  const facetType = typeCode ?? facets[0]?.type ?? null;

  if (code === "capacity_ml") {
    const buckets = CAPACITY_BUCKETS.map((bucket) => ({
      ...bucket,
      value: `${bucket.min}-${bucket.max}`
    }));
    const bucketSelected = typeMatches && buckets.some((bucket) => bucket.value === current);
    if (bucketSelected || facets.length > MAX_SINGLE_CAPACITIES) {
      return buckets.flatMap((bucket) => {
        const count = facets.reduce((sum, facet) => {
          const capacity = Number(facet.value);
          return capacity >= bucket.min && capacity <= bucket.max
            ? sum + toNumber(facet.productCount)
            : sum;
        }, 0);
        const selected = typeMatches && bucket.value === current;
        if (count === 0 && !selected) return [];
        return [
          {
            id: `${key}-${typeCode ? `${typeCode}-` : ""}${bucket.value}`,
            label: bucket.label,
            // Sản phẩm nhiều phiên bản có thể được đếm ở vài mức, không để vượt tổng kết quả.
            count: totalItems > 0 ? Math.min(count, totalItems) : count,
            selected,
            nextState: toggledState(state, key, bucket.value, selected, facetType)
          }
        ];
      });
    }
  }

  const unit = code ? NUMBER_UNITS[code] : undefined;
  const isNumeric = Boolean(code) && facets.every((facet) => Number.isFinite(Number(facet.value)));
  const options = facets.map((facet) => {
    const value = code ? encodeAttrFacetValue(facet.value) : facet.value;
    const selected = typeMatches && (current === value || current === facet.value);
    return {
      id: `${key}-${facet.type ? `${facet.type}-` : ""}${facet.value}`,
      label: isNumeric ? `${Number(facet.value)}${unit ?? ""}` : capitalizeFirst(facet.label),
      count: toNumber(facet.productCount),
      selected,
      nextState: toggledState(state, key, value, selected, facetType),
      sortNumber: Number(facet.value)
    };
  });
  options.sort((a, b) => {
    if (a.selected !== b.selected) return a.selected ? -1 : 1;
    if (isNumeric) return a.sortNumber - b.sortNumber;
    const aLast = isCatchAll(a.label);
    if (aLast !== isCatchAll(b.label)) return aLast ? 1 : -1;
    return b.count - a.count || a.label.localeCompare(b.label, "vi");
  });
  return options.map(({ id, label, count, selected, nextState }) => ({
    id,
    label,
    count,
    selected,
    nextState
  }));
}

/** Gộp facet của API thành các nhóm lọc gọn cho khách: tên tiếng Việt, khoảng dung tích, ẩn nhóm vô ích. */
export function buildFacetGroups(
  facets: StoreFacet[],
  state: CatalogFilterState,
  totalItems: number
): FacetOptionGroup[] {
  const typeLabels = new Map(
    facets.filter((facet) => facet.key === "type").map((facet) => [facet.value, facet.label])
  );
  const byKey = new Map<string, StoreFacet[]>();
  for (const facet of facets) {
    byKey.set(facet.key, [...(byKey.get(facet.key) ?? []), facet]);
  }

  const orderOf = (key: string) => {
    const index = GROUP_ORDER.indexOf(key);
    return index === -1 ? GROUP_ORDER.length : index;
  };
  const keys = Array.from(byKey.keys()).sort(
    (a, b) => orderOf(a) - orderOf(b) || a.localeCompare(b)
  );

  const groups: FacetOptionGroup[] = [];
  for (const key of keys) {
    const keyFacets = byKey.get(key) ?? [];
    const types = Array.from(
      new Set(keyFacets.map((facet) => facet.type).filter((type): type is string => Boolean(type)))
    );
    const ambiguous = types.length > 1;
    const baseTitle =
      TAXONOMY_TITLES[key] ??
      (key.startsWith("attr.") ? ATTRIBUTE_TITLES[key.slice(5)] : undefined) ??
      "Đặc điểm khác";

    for (const typeCode of ambiguous ? types : [null]) {
      const own = typeCode ? keyFacets.filter((facet) => facet.type === typeCode) : keyFacets;
      const options = buildOptions(key, typeCode, own, state, totalItems);
      const hasSelection = options.some((option) => option.selected);
      const [only] = options;
      if (!only) continue;
      // Một lựa chọn duy nhất mà mọi kết quả đều có thì bấm vào không lọc được gì.
      if (options.length === 1 && !hasSelection && totalItems > 0 && only.count >= totalItems) {
        continue;
      }
      // Dư đúng một mục thì hiện luôn, khỏi thêm nút "Xem thêm".
      const visibleCount =
        options.length <= MAX_VISIBLE_OPTIONS + 1 ? options.length : MAX_VISIBLE_OPTIONS;
      groups.push({
        id: typeCode ? `${key}::${typeCode}` : key,
        title: typeCode ? `${baseTitle} (${typeLabels.get(typeCode) ?? typeCode})` : baseTitle,
        open: hasSelection || !COLLAPSED_KEYS.has(key),
        visible: options.slice(0, visibleCount),
        more: options.slice(visibleCount)
      });
    }
  }
  return groups;
}
