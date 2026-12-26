"use client";

import { useId, useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import {
  CatalogApi,
  type AttributeRow,
  type CatalogResource,
  type CatalogRow,
  type OptionRow,
  type ReferenceRow,
  type TypeRow
} from "../../lib/catalog-api";
import {
  InventoryApi,
  MAX_VARIANT_HYDRATE_PAGES,
  VARIANT_HYDRATE_PAGE_SIZE,
  inventoryKey
} from "../../lib/inventory-api";
import { ApiError } from "../../lib/api";
import { useAdmin } from "../providers";
import { FormField, Select, type SelectOption } from "../ui/index";

const REFERENCE_CACHE = {
  staleTime: 5 * 60_000,
  gcTime: 10 * 60_000,
  refetchOnWindowFocus: false
} as const;

const STOCK_MAP_CACHE = {
  staleTime: 30_000,
  gcTime: 5 * 60_000,
  refetchOnWindowFocus: false
} as const;

export interface VariantStockSummary {
  readonly available: number | null;
  readonly onHand: number | null;
  readonly reserved: number;
  readonly lowStock: boolean;
  readonly availability: "in_stock" | "low_stock" | "out_of_stock";
}

export interface ProductStockSummary {
  readonly available: number | null;
  readonly onHand: number | null;
  readonly reserved: number;
  readonly hasLowStock: boolean;
  readonly availability: "in_stock" | "low_stock" | "out_of_stock";
  readonly variantCount: number;
  readonly variants?: ReadonlyMap<string, VariantStockSummary>;
}

async function referencePages<T>(load: (page: number) => Promise<{ items: T[]; totalItems: string | number }>) {
  const items: T[] = [];
  for (let page = 1; ; page++) {
    const result = await load(page);
    items.push(...result.items);
    if (items.length >= Number(result.totalItems)) return items;
    if (!result.items.length) throw new ApiError(502, {});
  }
}

export function useProductTypes() {
  const { api } = useAdmin();
  const catalog = useMemo(() => new CatalogApi(api), [api]);
  return useQuery({
    queryKey: ["product-references", "types"],
    ...REFERENCE_CACHE,
    queryFn: ({ signal }) =>
      referencePages<ReferenceRow>((page) =>
        catalog.references({ kind: "types" }, { page, pageSize: 100 }, signal)
      ).then((rows) => rows.filter((row): row is TypeRow => "skuPrefix" in row))
  });
}

export function useTaxonomy(resource: Exclude<CatalogResource, "collections">) {
  const { api } = useAdmin();
  const catalog = useMemo(() => new CatalogApi(api), [api]);
  return useQuery({
    queryKey: ["product-references", resource],
    ...REFERENCE_CACHE,
    queryFn: ({ signal }) =>
      resource === "categories"
        ? catalog.categoryTree(signal)
        : referencePages<CatalogRow>((page) => catalog.list(resource, { page, pageSize: 100 }, signal))
  });
}

/** Stock of one product, asked by id: a variant code may differ from the product code. */
export function useProductStockMap(enabled: boolean, productId: string) {
  const { api } = useAdmin();
  const inventory = useMemo(() => new InventoryApi(api), [api]);

  return useQuery({
    queryKey: [...inventoryKey, "product-stock-map", productId],
    enabled,
    ...STOCK_MAP_CACHE,
    queryFn: async ({ signal }) => {
      const byProduct = new Map<
        string,
        {
          available: number | null;
          onHand: number | null;
          reserved: number;
          hasLowStock: boolean;
          hasInStock: boolean;
          variantCount: number;
          variants: Map<string, VariantStockSummary>;
        }
      >();

      for (let page = 1; page <= MAX_VARIANT_HYDRATE_PAGES; page++) {
        if (signal?.aborted) break;
        const batch = await inventory.listStock(
          { page, pageSize: VARIANT_HYDRATE_PAGE_SIZE, productId },
          signal
        );
        for (const row of batch.items) {
          const existing = byProduct.get(row.productId) ?? {
            available: null,
            onHand: null,
            reserved: 0,
            hasLowStock: false,
            hasInStock: false,
            variantCount: 0,
            variants: new Map<string, VariantStockSummary>()
          };
          const avail = row.available == null ? null : Number(row.available);
          const hand = row.onHand == null ? null : Number(row.onHand);
          const resv = row.reserved == null ? 0 : Number(row.reserved);
          const rowLow = Boolean(row.lowStock || row.availability === "low_stock");
          const rowInStock = Boolean(
            row.availability === "in_stock" ||
              row.availability === "low_stock" ||
              (avail !== null && avail > 0)
          );

          if (avail !== null && Number.isFinite(avail)) {
            existing.available = (existing.available ?? 0) + avail;
          }
          if (hand !== null && Number.isFinite(hand)) {
            existing.onHand = (existing.onHand ?? 0) + hand;
          }
          if (Number.isFinite(resv)) {
            existing.reserved += resv;
          }
          if (rowLow) {
            existing.hasLowStock = true;
          }
          if (rowInStock) {
            existing.hasInStock = true;
          }
          const variantAvailability: VariantStockSummary["availability"] =
            !rowInStock || (avail !== null && avail <= 0)
              ? "out_of_stock"
              : rowLow
                ? "low_stock"
                : "in_stock";
          existing.variants.set(row.variantId, {
            available: avail !== null && Number.isFinite(avail) ? avail : null,
            onHand: hand !== null && Number.isFinite(hand) ? hand : null,
            reserved: Number.isFinite(resv) ? resv : 0,
            lowStock: rowLow,
            availability: variantAvailability
          });
          existing.variantCount += 1;
          byProduct.set(row.productId, existing);
        }

        if (
          batch.items.length === 0 ||
          page * VARIANT_HYDRATE_PAGE_SIZE >= Number(batch.totalItems)
        ) {
          break;
        }
      }

      const result = new Map<string, ProductStockSummary>();
      for (const [productId, entry] of byProduct) {
        const availability: ProductStockSummary["availability"] =
          !entry.hasInStock || (entry.available !== null && entry.available <= 0)
            ? "out_of_stock"
            : entry.hasLowStock
              ? "low_stock"
              : "in_stock";
        result.set(productId, {
          available: entry.available,
          onHand: entry.onHand,
          reserved: entry.reserved,
          hasLowStock: entry.hasLowStock,
          availability,
          variantCount: entry.variantCount,
          variants: entry.variants
        });
      }
      return result;
    }
  });
}

export function useAttributes(typeId?: string) {
  const { api } = useAdmin();
  const catalog = useMemo(() => new CatalogApi(api), [api]);
  return useQuery({
    enabled: !!typeId,
    queryKey: ["product-references", "attributes", typeId],
    queryFn: ({ signal }) =>
      referencePages<ReferenceRow>((page) =>
        catalog.references({ kind: "attributes", typeId: typeId! }, { page, pageSize: 100 }, signal)
      ).then((rows) => rows.filter((row): row is AttributeRow => "dataType" in row))
  });
}

export function useAttributeOptions(typeId: string, attributeId: string) {
  const { api } = useAdmin();
  const catalog = useMemo(() => new CatalogApi(api), [api]);
  return useQuery(attributeOptions(catalog, typeId, attributeId));
}

export function attributeOptions(catalog: CatalogApi, typeId: string, attributeId: string) {
  return {
    queryKey: ["product-references", "options", typeId, attributeId],
    queryFn: ({ signal }: { signal: AbortSignal }) =>
      referencePages<ReferenceRow>((page) =>
        catalog.references({ kind: "options", typeId, attributeId }, { page, pageSize: 100 }, signal)
      ).then((rows) => rows.filter((row): row is OptionRow => "label" in row))
  };
}

export function ReferenceSelect({
  id: explicitId,
  label,
  value,
  onChange,
  rows,
  disabled,
  empty = "Chưa chọn",
  required,
  activeOnly = false,
  hint,
  error,
  className
}: {
  id?: string;
  label: string;
  value: string;
  onChange: (value: string) => void;
  rows: readonly { id: string; name: string; isActive?: boolean; status?: string }[];
  disabled?: boolean;
  empty?: string;
  required?: boolean;
  activeOnly?: boolean;
  hint?: string;
  error?: string;
  className?: string;
}) {
  const autoId = useId();
  const id = explicitId ?? autoId;
  const options = useMemo<SelectOption[]>(() => {
    const items: SelectOption[] = [{ value: "", label: empty }];
    if (value && !rows.some((row) => row.id === value)) {
      items.push({ value, label: "Tham chiếu đã lưu (chưa tải được tên)" });
    }
    for (const row of rows) {
      if (activeOnly && row.id !== value && row.isActive === false) continue;
      items.push({
        value: row.id,
        label: row.name,
        badge:
          row.isActive === false
            ? "Ngừng dùng"
            : row.status === "hidden"
              ? "Ẩn"
              : undefined,
        disabled: activeOnly && row.isActive === false
      });
    }
    return items;
  }, [rows, value, empty, activeOnly]);

  return (
    <FormField
      id={id}
      label={label}
      required={required}
      hint={hint}
      error={error}
      className={className}
    >
      <Select
        id={id}
        value={value}
        onValueChange={onChange}
        options={options}
        placeholder={empty}
        disabled={disabled}
        invalid={Boolean(error)}
        searchable="auto"
        searchPlaceholder="Tìm nhanh…"
      />
    </FormField>
  );
}
