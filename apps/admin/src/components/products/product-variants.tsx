"use client";

import { ProductQrButton } from "./product-qr";
import { memo, useCallback, useId, useMemo, useState } from "react";
import { Loader2, Package, Pencil, Plus, Tag, Trash2 } from "lucide-react";
import { ApiError } from "../../lib/api";
import type { AttributeRow } from "../../lib/catalog-api";
import { cn } from "../../lib/cn";
import {
  buildAttributes,
  nullable,
  parseDimensions,
  parseVnd,
  readDimensions,
  variantPayload,
  vnd,
  type DimensionDraft
} from "../../lib/product-forms";
import type { Variant, VariantPatch } from "../../lib/products-api";
import {
  Alert,
  Badge,
  Button,
  CopyableText,
  EmptyState,
  FormErrorBanner,
  FormField,
  Input,
  Modal,
  RowContextMenu,
  RowContextMenuButton,
  SectionCard,
  SectionCardBody,
  SectionCardHeader,
  Select,
  StatusBadge as UiStatusBadge,
  SwitchField,
  useRowContextMenu,
  type RowContextMenuItem,
  type SelectOption
} from "../ui/index";
import { AttributeFields, DimensionFields, type AttributeChanges } from "./product-attributes";
import { fieldMessage, inputError } from "./product-fields";
import type { VariantStockSummary } from "./product-references";
import { VariantSalePricesModal } from "./variant-sale-prices";

const intFormat = new Intl.NumberFormat("vi-VN");

const VARIANT_STATUS_OPTIONS: readonly SelectOption[] = [
  { value: "active", label: "Hoạt động" },
  { value: "inactive", label: "Ngừng bán" }
];

export function VariantPrice({ amount }: { amount?: number | string | null }) {
  if (amount == null) {
    return (
      <span className="text-xs font-medium text-[var(--warn-fg)]">Chưa có giá</span>
    );
  }
  return (
    <span className="font-semibold tabular-nums text-[var(--fg)]">
      {vnd.format(Number(amount))}
    </span>
  );
}

export function VariantDetails({
  variant,
  definitions
}: {
  variant: Variant;
  definitions: AttributeRow[];
}) {
  return (
    <section className="space-y-3 pt-2">
      <dl className="grid grid-cols-2 gap-3 text-xs sm:grid-cols-4">
        <div>
          <dt className="text-[var(--muted)]">Mã vạch</dt>
          <dd className="mt-0.5 font-mono font-medium text-[var(--fg)]">
            {variant.barcode ? (
              <CopyableText
                value={variant.barcode}
                label="mã vạch"
                variant="code-badge"
                size="xs"
              />
            ) : (
              "—"
            )}
          </dd>
        </div>
        <div>
          <dt className="text-[var(--muted)]">Khối lượng</dt>
          <dd className="mt-0.5 font-medium tabular-nums text-[var(--fg)]">
            {variant.weightG == null ? "—" : `${variant.weightG} g`}
          </dd>
        </div>
        <div>
          <dt className="text-[var(--muted)]">Vị trí</dt>
          <dd className="mt-0.5 font-medium tabular-nums text-[var(--fg)]">
            {variant.position ?? "—"}
          </dd>
        </div>
        <div>
          <dt className="text-[var(--muted)]">Hàng độc bản</dt>
          <dd className="mt-0.5 font-medium text-[var(--fg)]">
            {variant.isUniquePiece ? "Có" : "Không"}
          </dd>
        </div>
      </dl>
      {!!variant.packageDimsCm && (
        <DimensionFields
          label="Kích thước gói (cm)"
          value={readDimensions(variant.packageDimsCm)}
          onChange={() => {}}
          disabled
        />
      )}
      <AttributeFields
        definitions={definitions}
        original={variant.attributes ?? []}
        changes={{}}
        onChange={() => {}}
        idPrefix={`display-${variant.id}`}
        readOnly
      />
    </section>
  );
}

function VariantStockCell({
  stock,
  loading
}: {
  stock?: VariantStockSummary;
  loading: boolean;
}) {
  if (loading && !stock) {
    return (
      <span
        title="Đang tải tồn kho…"
        className="inline-flex items-center text-[var(--faint)]"
      >
        <Loader2 size={13} className="animate-spin" aria-hidden="true" />
      </span>
    );
  }
  if (!stock) {
    return <span className="text-xs text-[var(--faint)]">—</span>;
  }
  if (stock.available !== null) {
    const reservedNote =
      stock.reserved > 0 ? ` · Đang giữ: ${intFormat.format(stock.reserved)}` : "";
    const onHandNote =
      stock.onHand !== null ? ` · Thực tế: ${intFormat.format(stock.onHand)}` : "";
    const toneClass =
      stock.available <= 0
        ? "text-[var(--bad-fg)]"
        : stock.lowStock
          ? "text-[var(--warn-fg)]"
          : "text-[var(--fg-2)]";
    return (
      <span
        title={`Tồn khả dụng: ${intFormat.format(stock.available)}${onHandNote}${reservedNote}`}
        className={cn("text-[13px] font-semibold tabular-nums", toneClass)}
      >
        {intFormat.format(stock.available)}
      </span>
    );
  }
  if (stock.availability === "out_of_stock") {
    return <span className="text-xs font-semibold text-[var(--bad-fg)]">Hết</span>;
  }
  if (stock.availability === "low_stock") {
    return <span className="text-xs font-semibold text-[var(--warn-fg)]">Thấp</span>;
  }
  return <span className="text-xs font-semibold text-[var(--ok-fg)]">Còn</span>;
}

export interface ProductVariantsSectionProps {
  variants: Variant[];
  qrProduct: { id: string; name?: string };
  productSlug?: string;
  definitions: AttributeRow[];
  definitionsReady: boolean;
  definitionsError?: unknown;
  onRetryDefinitions: () => void;
  canReadInventory: boolean;
  variantStockMap?: ReadonlyMap<string, VariantStockSummary>;
  stockLoading: boolean;
  editable: boolean;
  /** Sale prices need `pricing.write`, to read as well as to change. */
  canPrice: boolean;
  disabled: boolean;
  onAdd: () => void;
  onEdit: (variant: Variant) => void;
}

export const ProductVariantsSection = memo(function ProductVariantsSection({
  variants,
  qrProduct,
  productSlug,
  definitions,
  definitionsReady,
  definitionsError,
  onRetryDefinitions,
  canReadInventory,
  variantStockMap,
  stockLoading,
  editable,
  canPrice,
  disabled,
  onAdd,
  onEdit
}: ProductVariantsSectionProps) {
  const [pricingId, setPricingId] = useState<string | null>(null);
  const pricingIndex = canPrice && pricingId ? variants.findIndex((row) => row.id === pricingId) : -1;
  const pricing = pricingIndex >= 0 ? variants[pricingIndex] : undefined;
  const contextMenu = useRowContextMenu<{ variant: Variant; index: number }>();

  // A product with one variant is just a product: say price and code, not "variant".
  const single = variants.length === 1;

  const missingPriceCount = variants.filter(
    (row) => row.status === "active" && row.priceVnd == null
  ).length;

  const resolveVariantTitle = useCallback(
    (row: Variant, index: number) =>
      row.name ||
      (single && qrProduct.name ? qrProduct.name : index === 0 ? "Biến thể mặc định" : `Biến thể ${index + 1}`),
    [single, qrProduct.name]
  );

  const activeMenu = useMemo(() => {
    if (!contextMenu.state) return null;
    const { variant, index } = contextMenu.state.payload;
    const title = resolveVariantTitle(variant, index);
    const items: RowContextMenuItem[] = [
      {
        id: "copy-name",
        label: single ? "Sao chép tên" : "Sao chép tên biến thể",
        copyValue: title,
        copyLabel: single ? "tên" : "tên biến thể"
      }
    ];
    if (variant.sku) {
      items.push({
        id: "copy-sku",
        label: single ? "Sao chép SKU" : "Sao chép SKU biến thể",
        copyValue: variant.sku,
        copyLabel: single ? "SKU" : "SKU biến thể",
        hint: variant.sku
      });
    }
    if (variant.barcode) {
      items.push({
        id: "copy-barcode",
        label: "Sao chép mã vạch",
        copyValue: variant.barcode,
        copyLabel: "mã vạch",
        hint: variant.barcode
      });
    }
    if (productSlug) {
      items.push({
        id: "copy-slug",
        label: "Sao chép đường dẫn slug",
        copyValue: `/san-pham/${productSlug}`,
        copyLabel: "đường dẫn slug",
        hint: productSlug
      });
    }
    if (canPrice && variant.id) {
      const variantId = variant.id;
      items.push({
        id: "sale-prices",
        dividerBefore: true,
        label: "Giá khuyến mãi",
        icon: <Tag size={14} aria-hidden="true" />,
        onSelect: () => setPricingId(variantId)
      });
    }
    if (editable && variant.id) {
      items.push({
        id: "edit-variant",
        dividerBefore: true,
        label: single ? "Sửa giá và mã" : "Chỉnh sửa biến thể",
        icon: <Pencil size={14} aria-hidden="true" />,
        disabled: disabled || !definitionsReady,
        onSelect: () => onEdit(variant)
      });
    }
    return {
      title: variant.sku ? `${title} · ${variant.sku}` : title,
      items
    };
  }, [
    canPrice,
    contextMenu.state,
    definitionsReady,
    disabled,
    editable,
    onEdit,
    productSlug,
    resolveVariantTitle,
    single
  ]);

  const gridColsClass = canReadInventory
    ? "md:grid-cols-[40px_minmax(0,1.8fr)_116px_64px_102px_116px]"
    : "md:grid-cols-[40px_minmax(0,1.8fr)_124px_106px_116px]";

  return (
    <SectionCard id="section-variants" className="scroll-mt-28">
      <SectionCardHeader>
        <div className="flex flex-wrap items-center gap-2">
          <h2
            id="variants"
            tabIndex={-1}
            className="text-[15px] font-semibold text-[var(--fg)]"
          >
            {single ? "Giá và mã" : <>Biến thể &amp; giá niêm yết</>}
          </h2>
          {!single && (
            <Badge tone="neu" className="tabular-nums">
              {variants.length}
            </Badge>
          )}
          {missingPriceCount > 0 && (
            <Badge tone="warn" className="tabular-nums">
              {single ? "Chưa có giá" : `${missingPriceCount} chưa có giá`}
            </Badge>
          )}
        </div>

        {editable && !single && (
          <Button
            variant="outline"
            size="sm"
            disabled={disabled || !definitionsReady}
            onClick={onAdd}
          >
            <Plus size={14} aria-hidden="true" />
            <span>Thêm biến thể</span>
          </Button>
        )}
      </SectionCardHeader>

      {Boolean(definitionsError) && (
        <div className="border-b border-[var(--border-soft)] p-4">
          <FormErrorBanner
            error={definitionsError}
            onReload={onRetryDefinitions}
            reloadLabel="Tải lại thuộc tính"
          />
        </div>
      )}

      {variants.length === 0 ? (
        <SectionCardBody>
          <EmptyState
            icon={<Package size={20} />}
            title="Chưa có biến thể nào"
            description="Sản phẩm cần ít nhất một biến thể hoạt động có giá niêm yết hợp lệ để công khai bán."
            className="border-dashed py-8 shadow-none"
            action={
              editable ? (
                <Button
                  variant="primary"
                  size="sm"
                  disabled={disabled || !definitionsReady}
                  onClick={onAdd}
                >
                  <Plus size={14} aria-hidden="true" />
                  <span>Thêm biến thể</span>
                </Button>
              ) : undefined
            }
          />
        </SectionCardBody>
      ) : (
        <div>
          <div
            aria-hidden="true"
            className={cn(
              "hidden border-b border-[var(--border-soft)] bg-[var(--head)] px-4 py-2 text-[11.5px] font-semibold text-[var(--muted)] md:grid md:items-center md:gap-2.5",
              gridColsClass
            )}
          >
            <span className="text-center">STT</span>
            <span>{single ? "Mã hàng (SKU)" : "Biến thể / SKU"}</span>
            <span className="text-right">Giá niêm yết</span>
            {canReadInventory && <span className="text-right">Tồn kho</span>}
            <span>Trạng thái</span>
            <span className="text-right">Thao tác</span>
          </div>

          <ul className="divide-y divide-[var(--border-soft)]">
            {variants.map((row, index) => {
              const title = resolveVariantTitle(row, index);
              const stock = row.id ? variantStockMap?.get(row.id) : undefined;

              return (
                <li
                  key={row.id ?? index}
                  id={row.id ? `variant-${row.id}` : undefined}
                  tabIndex={-1}
                  onContextMenu={(event) =>
                    contextMenu.handleContextMenu(event, { variant: row, index })
                  }
                  className={cn(
                    "group/row grid grid-cols-1 gap-2.5 px-4 py-3 transition-colors hover:bg-[var(--canvas)]/60 focus:bg-[var(--primary-soft)]/35 focus:outline-none md:items-center md:gap-2.5",
                    gridColsClass
                  )}
                >
                  <span className="hidden text-center font-mono text-[12.5px] font-medium tabular-nums text-[var(--muted)] md:block">
                    {index + 1}
                  </span>

                  <div className="min-w-0 space-y-1">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span
                        data-mobile-row-number={index + 1}
                        className="inline-flex shrink-0 items-center rounded-[5px] border border-[var(--border-soft)] bg-[var(--canvas)] px-1.5 py-0.5 font-mono text-[11px] font-medium leading-4 tabular-nums text-[var(--muted)] md:hidden"
                      >
                        #{index + 1}
                      </span>
                      <CopyableText
                        value={title}
                        label={single ? "tên" : "tên biến thể"}
                        variant="inline-hover"
                        textClassName="text-[13.5px] font-semibold text-[var(--fg)]"
                      />
                      {row.isUniquePiece && (
                        <Badge tone="tea" className="px-1.5 py-0 text-[10.5px]">
                          Độc bản
                        </Badge>
                      )}
                    </div>
                    <div className="flex flex-wrap items-center gap-1.5 text-xs text-[var(--muted)]">
                      {row.sku ? (
                        <CopyableText
                          value={row.sku}
                          label={single ? "SKU" : "SKU biến thể"}
                          variant="code-badge"
                          size="xs"
                        />
                      ) : (
                        <span className="font-mono text-[12px] text-[var(--faint)]">
                          Chưa cấp SKU
                        </span>
                      )}
                      {row.barcode && (
                        <CopyableText
                          value={row.barcode}
                          label="mã vạch"
                          variant="code-badge"
                          size="xs"
                          displayText={`BC ${row.barcode}`}
                        />
                      )}
                      {row.weightG != null && (
                        <span className="text-[11.5px] text-[var(--faint)] tabular-nums">
                          · {row.weightG} g
                        </span>
                      )}
                    </div>
                  </div>

                  <div className="flex items-center justify-between gap-2 md:block md:text-right">
                    <span className="text-xs text-[var(--muted)] md:hidden">Giá niêm yết</span>
                    {row.priceVnd == null ? (
                      <Badge tone="warn" className="px-2 py-0.5 text-[11px]">
                        Chưa có giá
                      </Badge>
                    ) : (
                      <span className="whitespace-nowrap text-[13.5px] font-semibold tabular-nums text-[var(--fg)]">
                        {vnd.format(Number(row.priceVnd))}
                      </span>
                    )}
                    {canPrice && row.id && (
                      <Button
                        variant="ghost"
                        size="sm"
                        aria-label={`Giá khuyến mãi của ${row.sku || title}`}
                        onClick={() => setPricingId(row.id ?? null)}
                      >
                        <Tag size={12} aria-hidden="true" />
                        <span>Khuyến mãi</span>
                      </Button>
                    )}
                  </div>

                  {canReadInventory && (
                    <div className="flex items-center justify-between gap-2 md:block md:text-right">
                      <span className="text-xs text-[var(--muted)] md:hidden">Tồn kho</span>
                      <VariantStockCell stock={stock} loading={stockLoading} />
                    </div>
                  )}

                  <div className="flex items-center justify-between gap-2 md:block">
                    <span className="text-xs text-[var(--muted)] md:hidden">Trạng thái</span>
                    <UiStatusBadge
                      label={row.status === "active" ? "Hoạt động" : "Ngừng bán"}
                      tone={row.status === "active" ? "ok" : "neu"}
                    />
                  </div>

                  <div className="flex items-center justify-end gap-1">
                    {row.id && <ProductQrButton compact productId={qrProduct.id} productName={qrProduct.name} variant={row} />}
                    {editable && row.id && (
                      <Button
                        variant="outline"
                        size="sm"
                        disabled={disabled || !definitionsReady}
                        aria-label={`${single ? "Sửa giá và mã" : "Chỉnh sửa biến thể"} ${row.sku}`}
                        onClick={() => onEdit(row)}
                      >
                        <Pencil size={12} aria-hidden="true" />
                        <span>Sửa</span>
                      </Button>
                    )}
                    <RowContextMenuButton
                      ariaLabel={`Tùy chọn sao chép ${single ? "" : "biến thể "}${row.sku || title}`}
                      onOpen={(anchor) =>
                        contextMenu.openAtElement(anchor, { variant: row, index })
                      }
                    />
                  </div>
                </li>
              );
            })}
          </ul>
        </div>
      )}

      <RowContextMenu
        open={Boolean(activeMenu)}
        position={contextMenu.state?.position ?? null}
        title={activeMenu?.title}
        items={activeMenu?.items ?? []}
        onClose={contextMenu.close}
      />

      {pricing?.id && (
        <VariantSalePricesModal
          key={pricing.id}
          variant={{ ...pricing, id: pricing.id }}
          title={resolveVariantTitle(pricing, pricingIndex)}
          onClose={() => setPricingId(null)}
        />
      )}

      {definitions.length > 0 && variants.length > 0 && (
        <div className="border-t border-[var(--border-soft)] bg-[var(--canvas)]/50 px-4 py-2 text-[11.5px] text-[var(--muted)]">
          {single ? "Thông số áp dụng" : "Thuộc tính biến thể áp dụng"}: {definitions.filter((d) => d.isActive).map((d) => d.name).join(", ") || "Không có"}
        </div>
      )}

      {editable && single && (
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[var(--border-soft)] px-4 py-2 text-[12px] text-[var(--muted)]">
          <span>Chỉ cần khi sản phẩm có nhiều cỡ hoặc nhiều màu bán riêng.</span>
          <Button variant="ghost" size="sm" disabled={disabled || !definitionsReady} onClick={onAdd}>
            <Plus size={13} aria-hidden="true" />
            <span>Thêm biến thể</span>
          </Button>
        </div>
      )}
    </SectionCard>
  );
});

function integer(raw: string, key: string, label: string, minimum: number) {
  const value = Number(raw);
  if (!/^\d+$/.test(raw) || !Number.isSafeInteger(value) || value < minimum || value > 2_147_483_647) {
    throw inputError(key, `${label} cần là số nguyên từ ${minimum} đến 2.147.483.647.`);
  }
  return value;
}

export interface VariantDrawerProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  variant?: Variant;
  /** The product has only this variant, so the form speaks of the product. */
  single?: boolean;
  rowVersion: string;
  canPrice: boolean;
  owner: boolean;
  canEnableUniquePiece: boolean;
  definitions: AttributeRow[];
  pending: boolean;
  stale: boolean;
  failure: unknown;
  onDiscardAndReload: () => void;
  save: (body: VariantPatch) => Promise<unknown>;
}

export interface VariantFormOptions {
  variant?: Variant;
  single?: boolean;
  rowVersion: string;
  canPrice: boolean;
  owner: boolean;
  canEnableUniquePiece: boolean;
  definitions: AttributeRow[];
  failure?: unknown;
}

export type VariantForm = ReturnType<typeof useVariantForm>;

/** Draft of one variant. `build` returns the request body or throws a field error. */
export function useVariantForm({
  variant,
  single = false,
  rowVersion,
  canPrice,
  owner,
  canEnableUniquePiece,
  definitions,
  failure
}: VariantFormOptions) {
  const [patch, setPatch] = useState<VariantPatch>({ rowVersion });
  const [price, setPrice] = useState<string>();
  const [weight, setWeight] = useState<string>();
  const [position, setPosition] = useState<string>();
  const [threshold, setThreshold] = useState<string>();
  const [dims, setDims] = useState<DimensionDraft | null>();
  const [attrs, setAttrs] = useState<AttributeChanges>({});
  const [localError, setLocalError] = useState<unknown>();

  const activeError = localError ?? failure;
  const skuLocked = activeError instanceof ApiError && activeError.code === "sku_locked";
  const skuEditable = owner && !skuLocked;
  const current = { ...variant, ...patch };
  const uniqueRestricted = Boolean(variant && !variant.isUniquePiece && !canEnableUniquePiece);
  const uniqueHint = useId();
  const uniqueReason = `Cần quyền đọc và ghi kho để chuyển ${single ? "sản phẩm" : "biến thể"} này thành hàng độc bản.`;
  const currentDims =
    dims === undefined
      ? variant?.packageDimsCm == null
        ? null
        : readDimensions(variant.packageDimsCm)
      : dims;
  const original = variant?.attributes ?? [];

  function change<K extends keyof VariantPatch>(key: K, value: VariantPatch[K]) {
    setPatch((old) => ({ ...old, [key]: value }));
    setLocalError(undefined);
  }

  const changed =
    !variant ||
    Object.keys(patch).length > 1 ||
    [price, weight, position, threshold, dims].some((value) => value !== undefined) ||
    Object.keys(attrs).length > 0;

  function build(): VariantPatch {
    const body: VariantPatch = { ...patch };
    if (uniqueRestricted) delete body.isUniquePiece;
    if (canPrice && price !== undefined && price !== String(variant?.priceVnd ?? "")) {
      try {
        body.priceVnd = parseVnd(price);
      } catch (error) {
        throw inputError("priceVnd", (error as Error).message);
      }
    }
    if (skuEditable && body.sku !== undefined) {
      body.sku = body.sku.trim();
      if (!body.sku && !variant) delete body.sku;
      else if (!/^[A-Z0-9][A-Z0-9-]{1,39}$/.test(body.sku)) {
        throw inputError("sku", "SKU cần 2–40 ký tự in hoa, số hoặc dấu gạch nối.");
      } else if (body.sku === variant?.sku) {
        delete body.sku;
      }
    }
    if (weight !== undefined) {
      body.weightG = weight === "" ? null : integer(weight, "weightG", "Khối lượng", 1);
    }
    if (position !== undefined && position !== "") {
      body.position = integer(position, "position", "Vị trí", 0);
    }
    if (threshold !== undefined && threshold !== "") {
      body.lowStockThreshold = integer(threshold, "lowStockThreshold", "Ngưỡng tồn thấp", 0);
    }
    if (dims !== undefined) {
      try {
        body.packageDimsCm = dims === null ? null : parseDimensions(dims);
      } catch (error) {
        throw inputError("packageDimsCm", (error as Error).message);
      }
    }
    if (Object.keys(attrs).length) {
      try {
        body.attributes = buildAttributes(original, definitions, attrs);
      } catch (error) {
        throw inputError("attributes", (error as Error).message);
      }
    }
    return variantPayload(rowVersion, body, canPrice, skuEditable);
  }

  return {
    variant, single, definitions, canPrice, activeError, skuLocked, skuEditable, current, currentDims, original,
    uniqueRestricted, uniqueHint, uniqueReason, price, weight, position, threshold, attrs, changed,
    change, setPrice, setWeight, setPosition, setThreshold, setDims, setAttrs, setLocalError, build
  };
}

export function VariantFormFields({ form, pending, isDefault = false }: {
  form: VariantForm;
  pending: boolean;
  /** The single variant of a product being created: no name, status or position of its own. */
  isDefault?: boolean;
}) {
  const {
    variant, single, definitions, canPrice, activeError, skuLocked, skuEditable, current, currentDims, original,
    uniqueRestricted, uniqueHint, uniqueReason, price, weight, position, threshold, attrs,
    change, setPrice, setWeight, setPosition, setThreshold, setDims, setAttrs, setLocalError
  } = form;
  return (
    <>
      <div className="space-y-4">
        <h3 className="text-[13px] font-semibold uppercase tracking-wide text-[var(--muted)]">
          Thông tin &amp; giá bán
        </h3>
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          {!isDefault && <FormField
            id="variant-name"
            label={single ? "Tên phân loại (không bắt buộc)" : "Tên biến thể"}
            error={fieldMessage(activeError, "name")}
          >
            <Input
              id="variant-name"
              value={current.name ?? ""}
              disabled={pending}
              placeholder="VD: Dung tích 180ml · Men tro"
              invalid={Boolean(fieldMessage(activeError, "name"))}
              onChange={(event) => change("name", nullable(event.target.value))}
            />
          </FormField>}

          <FormField
            id="variant-sku"
            label={isDefault ? "Mã sản phẩm (SKU)" : single ? "Mã hàng (SKU)" : "SKU biến thể"}
            hint={
              skuLocked
                ? "SKU đã khóa sau khi phát sinh giao dịch."
                : variant
                  ? `Chỉ chủ cửa hàng có thể đổi SKU trước khi ${single ? "sản phẩm" : "biến thể"} có giao dịch.`
                  : "Để trống để hệ thống tự cấp SKU."
            }
            error={fieldMessage(activeError, "sku")}
          >
            <Input
              id="variant-sku"
              value={(skuLocked ? variant?.sku : current.sku) ?? ""}
              disabled={pending || !skuEditable}
              maxLength={40}
              className="font-mono text-[13px]"
              invalid={Boolean(fieldMessage(activeError, "sku"))}
              onChange={(event) => change("sku", event.target.value)}
            />
          </FormField>

          {canPrice ? (
            <FormField
              id="variant-priceVnd"
              label="Giá niêm yết (VND)"
              hint="Nhập số nguyên (VD: 1.850.000) hoặc để trống nếu chưa định giá."
              error={fieldMessage(activeError, "priceVnd")}
            >
              <Input
                id="variant-priceVnd"
                inputMode="numeric"
                value={price ?? (current.priceVnd != null ? String(current.priceVnd) : "")}
                disabled={pending}
                trailingAddon="₫"
                invalid={Boolean(fieldMessage(activeError, "priceVnd"))}
                onChange={(event) => {
                  setPrice(event.target.value);
                  setLocalError(undefined);
                }}
              />
            </FormField>
          ) : (
            <div className="rounded-[var(--radius)] border border-[var(--border)] bg-[var(--canvas)] px-3.5 py-2.5">
              <p className="text-xs font-medium text-[var(--muted)]">Giá niêm yết</p>
              <p className="mt-1 text-sm">
                <VariantPrice amount={variant?.priceVnd} />
              </p>
              <p className="mt-0.5 text-[11px] text-[var(--faint)]">
                Cần quyền quản lý giá (pricing.write) để cập nhật.
              </p>
            </div>
          )}

          {!isDefault && <FormField
            id="variant-status"
            label={single ? "Trạng thái bán" : "Trạng thái biến thể"}
            error={fieldMessage(activeError, "status")}
          >
            <Select
              id="variant-status"
              ariaLabel={single ? "Trạng thái bán" : "Trạng thái biến thể"}
              value={current.status ?? "active"}
              onValueChange={(next) => change("status", next)}
              options={VARIANT_STATUS_OPTIONS}
              searchable={false}
              disabled={pending}
            />
          </FormField>}
        </div>
      </div>

      <div className="space-y-4 border-t border-[var(--border-soft)] pt-5">
        <h3 className="text-[13px] font-semibold uppercase tracking-wide text-[var(--muted)]">
          Kho vận &amp; nhận diện
        </h3>

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <FormField
            id="variant-barcode"
            label="Mã vạch"
            labelAction={
              current.barcode ? (
                <CopyableText
                  value={current.barcode}
                  label="mã vạch"
                  variant="code-badge"
                  size="xs"
                />
              ) : undefined
            }
            error={fieldMessage(activeError, "barcode")}
          >
            <Input
              id="variant-barcode"
              value={current.barcode ?? ""}
              disabled={pending}
              className="font-mono text-[13px]"
              onChange={(event) => change("barcode", nullable(event.target.value))}
            />
          </FormField>

          <FormField
            id="variant-weightG"
            label="Khối lượng (g)"
            error={fieldMessage(activeError, "weightG")}
          >
            <Input
              id="variant-weightG"
              inputMode="numeric"
              value={weight ?? (current.weightG != null ? String(current.weightG) : "")}
              disabled={pending}
              trailingAddon="g"
              invalid={Boolean(fieldMessage(activeError, "weightG"))}
              onChange={(event) => {
                setWeight(event.target.value);
                setLocalError(undefined);
              }}
            />
          </FormField>

          {!isDefault && <FormField
            id="variant-position"
            label="Vị trí sắp xếp"
            error={fieldMessage(activeError, "position")}
          >
            <Input
              id="variant-position"
              inputMode="numeric"
              value={position ?? (current.position != null ? String(current.position) : "")}
              disabled={pending}
              invalid={Boolean(fieldMessage(activeError, "position"))}
              onChange={(event) => {
                setPosition(event.target.value);
                setLocalError(undefined);
              }}
            />
          </FormField>}

          <FormField
            id="variant-lowStockThreshold"
            label="Ngưỡng cảnh báo tồn thấp"
            error={fieldMessage(activeError, "lowStockThreshold")}
          >
            <Input
              id="variant-lowStockThreshold"
              inputMode="numeric"
              value={
                threshold ??
                (current.lowStockThreshold != null ? String(current.lowStockThreshold) : "")
              }
              disabled={pending}
              invalid={Boolean(fieldMessage(activeError, "lowStockThreshold"))}
              onChange={(event) => {
                setThreshold(event.target.value);
                setLocalError(undefined);
              }}
            />
          </FormField>
        </div>

        <div
          aria-describedby={uniqueRestricted ? uniqueHint : undefined}
          className="rounded-[var(--radius)] border border-[var(--border-soft)] bg-[var(--canvas)]/60 p-3.5"
        >
          <SwitchField
            id="variant-isUniquePiece"
            label="Hàng độc bản"
            description={
              uniqueRestricted
                ? uniqueReason
                : "Sản phẩm thủ công độc bản chỉ có duy nhất 1 đơn vị tồn kho."
            }
            checked={!uniqueRestricted && Boolean(current.isUniquePiece)}
            disabled={pending || uniqueRestricted}
            onChange={(checked) => change("isUniquePiece", checked)}
          />
          {uniqueRestricted && (
            <span id={uniqueHint} className="sr-only">
              {uniqueReason}
            </span>
          )}
        </div>

        {fieldMessage(activeError, "packageDimsCm") && (
          <Alert tone="bad" role="alert">
            {fieldMessage(activeError, "packageDimsCm")}
          </Alert>
        )}

        {currentDims === null ? (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-[var(--radius)] border border-dashed border-[var(--border)] bg-[var(--canvas)]/50 px-3.5 py-2.5">
            <span className="text-[13px] font-medium text-[var(--fg)]">
              Kích thước gói hàng (cm)
            </span>
            <Button
              variant="outline"
              size="sm"
              disabled={pending}
              onClick={() => {
                setDims({});
                setLocalError(undefined);
              }}
            >
              <Plus size={13} aria-hidden="true" />
              <span>Nhập kích thước gói</span>
            </Button>
          </div>
        ) : (
          <DimensionFields
            label="Kích thước gói (cm)"
            value={currentDims}
            disabled={pending}
            onChange={(value) => {
              setDims(value);
              setLocalError(undefined);
            }}
            headerAction={
              <Button
                variant="ghost"
                size="sm"
                disabled={pending}
                onClick={() => {
                  setDims(null);
                  setLocalError(undefined);
                }}
                className="text-[var(--muted)] hover:text-[var(--bad-fg)]"
              >
                <Trash2 size={13} aria-hidden="true" />
                <span>Bỏ kích thước gói</span>
              </Button>
            }
          />
        )}
      </div>

      <div className="space-y-3 border-t border-[var(--border-soft)] pt-5">
        <h3 className="text-[13px] font-semibold uppercase tracking-wide text-[var(--muted)]">
          {isDefault || single ? "Thông số riêng" : "Thuộc tính biến thể"}
        </h3>
        {fieldMessage(activeError, "attributes") && (
          <Alert tone="bad" role="alert">
            {fieldMessage(activeError, "attributes")}
          </Alert>
        )}
        <AttributeFields
          definitions={definitions}
          original={original}
          changes={attrs}
          readOnly={pending}
          idPrefix="variant-attr"
          onChange={(attrId, value) => {
            setAttrs((old) => ({ ...old, [attrId]: value }));
            setLocalError(undefined);
          }}
        />
      </div>
    </>
  );
}

export function VariantDrawer({
  open,
  onOpenChange,
  variant,
  single = false,
  rowVersion,
  canPrice,
  owner,
  canEnableUniquePiece,
  definitions,
  pending,
  stale,
  failure,
  onDiscardAndReload,
  save
}: VariantDrawerProps) {
  const form = useVariantForm({
    variant,
    single,
    rowVersion,
    canPrice,
    owner,
    canEnableUniquePiece,
    definitions,
    failure
  });
  const { activeError, changed, setLocalError } = form;
  const formId = "product-variant-drawer-form";

  async function handleSubmit(event: React.FormEvent) {
    event.preventDefault();
    if (pending || stale || !changed) return;
    setLocalError(undefined);
    try {
      await save(form.build());
    } catch (error) {
      setLocalError(error);
    }
  }

  return (
    <Modal
      open={open}
      onOpenChange={(nextOpen) => {
        if (pending) return;
        onOpenChange(nextOpen);
      }}
      title={single ? "Sửa giá và mã" : variant ? "Chỉnh sửa biến thể" : "Thêm biến thể mới"}
      subtitle={
        single
          ? "Cập nhật giá bán, mã hàng, thông số đóng gói và thông số riêng."
          : variant
          ? "Cập nhật thông tin giá bán, thông số đóng gói và thuộc tính riêng của biến thể."
          : "Khởi tạo biến thể mới cho sản phẩm hiện tại."
      }
      badge={
        variant?.sku ? (
          <CopyableText
            value={variant.sku}
            label={single ? "SKU" : "SKU biến thể"}
            variant="code-badge"
            size="xs"
          />
        ) : undefined
      }
      size="xl"
      footer={
        <>
          <Button
            variant="outline"
            size="md"
            disabled={pending}
            onClick={() => onOpenChange(false)}
          >
            Hủy
          </Button>
          <Button
            type="submit"
            form={formId}
            variant="primary"
            size="md"
            disabled={!changed || pending || stale}
          >
            {pending && <Loader2 size={14} className="animate-spin" aria-hidden="true" />}
            <span>
              {pending ? "Đang lưu…" : single ? "Lưu giá và mã" : variant ? "Lưu biến thể" : "Tạo biến thể"}
            </span>
          </Button>
        </>
      }
    >
      <form id={formId} onSubmit={(event) => void handleSubmit(event)} className="space-y-6">
        {Boolean(activeError) && (
          <FormErrorBanner
            error={activeError}
            onReload={stale ? onDiscardAndReload : undefined}
            reloadLabel="Bỏ thay đổi và tải phiên bản mới"
          />
        )}

        <VariantFormFields form={form} pending={pending} />
      </form>
    </Modal>
  );
}
