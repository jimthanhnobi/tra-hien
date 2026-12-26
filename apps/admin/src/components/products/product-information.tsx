"use client";

import { memo, useMemo, useRef, useState } from "react";
import { useQueries } from "@tanstack/react-query";
import { ChevronDown, ChevronUp, Plus, X } from "lucide-react";
import {
  CatalogApi,
  productDetailOptions,
  type CatalogRow,
  type TypeRow
} from "../../lib/catalog-api";
import { cn } from "../../lib/cn";
import { ProductIdentity, ProductPicker } from "../catalog/product-picker";
import { useAdmin } from "../providers";
import {
  Alert,
  Badge,
  Button,
  CheckboxField,
  CopyableText,
  FormErrorBanner,
  FormField,
  InlineLoading,
  Input,
  SectionCard,
  SectionCardBody,
  SectionCardHeader,
  SwitchField,
  Textarea
} from "../ui/index";
import { fieldMessage } from "./product-fields";
import { ReferenceSelect } from "./product-references";
import { ProductRichText } from "./product-rich-text";

export type ProductInfoTextKey =
  | "name"
  | "subtitle"
  | "slug"
  | "shortDescription"
  | "originNote";

export type RichTextChange = { html: string | null } | { json: unknown } | undefined;

function RelatedProducts({
  ids,
  productId,
  readOnly,
  pending,
  onChange
}: {
  ids: string[];
  productId: string;
  readOnly: boolean;
  pending: boolean;
  onChange: (ids: string[]) => void;
}) {
  const { api } = useAdmin();
  const catalog = useMemo(() => new CatalogApi(api), [api]);
  const results = useQueries({
    queries: ids.map((id) => productDetailOptions(catalog, id))
  });
  const [open, setOpen] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);

  return (
    <div className="space-y-3 border-t border-[var(--border-soft)] pt-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <h3
            ref={heading}
            tabIndex={-1}
            className="text-[13.5px] font-semibold text-[var(--fg)]"
          >
            Sản phẩm liên quan
          </h3>
          <Badge tone="neu" className="tabular-nums">
            {ids.length}/8
          </Badge>
        </div>

        {!readOnly && (
          <Button
            ref={trigger}
            variant="outline"
            size="sm"
            disabled={pending || ids.length >= 8}
            onClick={() => setOpen(true)}
          >
            <Plus size={13} aria-hidden="true" />
            <span>Thêm sản phẩm liên quan</span>
          </Button>
        )}
      </div>

      {ids.length === 0 ? (
        <p className="text-[13px] text-[var(--muted)]">
          Chưa có sản phẩm liên quan (chọn tối đa 8 sản phẩm gợi ý đi kèm).
        </p>
      ) : (
        <ul className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
          {ids.map((relatedId, index) => {
            const result = results[index];
            const label =
              result?.data?.name ?? `sản phẩm liên quan ${index + 1}`;
            return (
              <li
                key={relatedId}
                className="flex items-start justify-between gap-2 rounded-[var(--radius)] border border-[var(--border)] bg-[var(--canvas)]/45 p-2.5"
              >
                <div className="min-w-0 flex-1">
                  {result?.data ? (
                    <ProductIdentity product={result.data} id={relatedId} />
                  ) : (
                    <div className="space-y-0.5 py-1">
                      <p className="text-[13px] font-medium text-[var(--fg)]">
                        {result?.isPending
                          ? "Đang tải thông tin sản phẩm…"
                          : "Sản phẩm đã lưu · chưa tải được tên"}
                      </p>
                      <CopyableText
                        value={relatedId}
                        label="mã sản phẩm"
                        variant="code-badge"
                        size="xs"
                      />
                    </div>
                  )}
                </div>

                {!readOnly && (
                  <Button
                    variant="ghost"
                    size="icon-sm"
                    disabled={pending}
                    aria-label={`Bỏ ${label}`}
                    title={`Bỏ ${label}`}
                    className="shrink-0 text-[var(--muted)] hover:text-[var(--bad-fg)]"
                    onClick={() => {
                      onChange(ids.filter((value) => value !== relatedId));
                      heading.current?.focus();
                    }}
                  >
                    <X size={14} aria-hidden="true" />
                  </Button>
                )}
              </li>
            );
          })}
        </ul>
      )}

      {open && !readOnly && (
        <ProductPicker
          selectedIds={ids}
          excludedId={productId}
          limit={8}
          onClose={() => setOpen(false)}
          returnFocus={() => {
            if (trigger.current?.disabled) heading.current?.focus();
            else trigger.current?.focus();
          }}
          onAdd={(selected) => {
            onChange([...new Set([...ids, ...selected])].slice(0, 8));
            setOpen(false);
          }}
        />
      )}
    </div>
  );
}

export interface ProductInformationProps {
  productId: string;
  name: string;
  slug: string;
  subtitle: string;
  originNote: string;
  shortDescription: string;
  baselineDescriptionHtml?: string | null;
  baselineDescriptionJson?: string | null;
  baselineCareHtml?: string | null;
  relatedProductIds: string[];
  editorResetKey: number;
  /** New product: the address may stay empty, the server makes it from the name. */
  creating?: boolean;
  readOnly: boolean;
  pending: boolean;
  error?: unknown;
  onTextChange: (key: ProductInfoTextKey, value: string) => void;
  onDescriptionChange: (value: RichTextChange) => void;
  onCareChange: (value: RichTextChange) => void;
  onRelatedChange: (ids: string[]) => void;
}

export const ProductInformation = memo(function ProductInformation({
  productId,
  name,
  slug,
  subtitle,
  originNote,
  shortDescription,
  baselineDescriptionHtml,
  baselineDescriptionJson,
  baselineCareHtml,
  relatedProductIds,
  editorResetKey,
  creating = false,
  readOnly,
  pending,
  error,
  onTextChange,
  onDescriptionChange,
  onCareChange,
  onRelatedChange
}: ProductInformationProps) {
  const hasSavedCare = Boolean(baselineCareHtml?.trim());
  const [careManuallyOpen, setCareManuallyOpen] = useState(false);
  const careOpen = hasSavedCare || careManuallyOpen;

  return (
    <SectionCard id="section-info" className="scroll-mt-28">
      <SectionCardHeader>
        <div className="flex items-center gap-2">
          <h2 className="text-[15px] font-semibold text-[var(--fg)]">Thông tin cơ bản</h2>
          {readOnly && <Badge tone="neu">Chỉ xem</Badge>}
        </div>
      </SectionCardHeader>

      <SectionCardBody className="space-y-5">
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <FormField
            id="name"
            label="Tên sản phẩm"
            required
            labelAction={
              name.trim() ? (
                <CopyableText
                  value={name.trim()}
                  label="tên sản phẩm"
                  variant="inline-hover"
                  displayText="Sao chép tên"
                  textClassName="text-xs font-medium text-[var(--muted)]"
                />
              ) : undefined
            }
            error={fieldMessage(error, "name")}
          >
            <Input
              id="name"
              name="name"
              value={name}
              required
              minLength={2}
              maxLength={200}
              disabled={readOnly || pending}
              invalid={Boolean(fieldMessage(error, "name"))}
              onChange={(event) => onTextChange("name", event.target.value)}
            />
          </FormField>

          <FormField
            id="slug"
            label="Slug"
            required={!creating}
            labelAction={
              slug.trim() ? (
                <CopyableText
                  value={`/san-pham/${slug.trim()}`}
                  label="đường dẫn slug"
                  variant="inline-hover"
                  displayText={`/san-pham/${slug.trim()}`}
                  textClassName="max-w-[180px] font-mono text-[11.5px] text-[var(--muted)]"
                />
              ) : undefined
            }
            hint={creating ? "Để trống để hệ thống tự tạo từ tên sản phẩm." : "Đổi slug của sản phẩm đã công khai sẽ tự tạo chuyển hướng 301 từ đường dẫn cũ."}
            error={fieldMessage(error, "slug")}
          >
            <Input
              id="slug"
              name="slug"
              value={slug}
              required={!creating}
              maxLength={80}
              disabled={readOnly || pending}
              invalid={Boolean(fieldMessage(error, "slug"))}
              className="font-mono text-[13px]"
              leadingIcon={
                <span className="font-mono text-xs text-[var(--faint)]">/san-pham/</span>
              }
              onChange={(event) => onTextChange("slug", event.target.value)}
            />
          </FormField>

          <FormField
            id="subtitle"
            label="Tên phụ"
            error={fieldMessage(error, "subtitle")}
          >
            <Input
              id="subtitle"
              name="subtitle"
              value={subtitle}
              disabled={readOnly || pending}
              placeholder="VD: Đất tử sa nguyên khoáng Nghi Hưng"
              invalid={Boolean(fieldMessage(error, "subtitle"))}
              onChange={(event) => onTextChange("subtitle", event.target.value)}
            />
          </FormField>

          <FormField
            id="originNote"
            label="Ghi chú xuất xứ"
            error={fieldMessage(error, "originNote")}
          >
            <Input
              id="originNote"
              name="originNote"
              value={originNote}
              disabled={readOnly || pending}
              placeholder="VD: Chế tác thủ công tại Nghi Hưng, Giang Tô"
              invalid={Boolean(fieldMessage(error, "originNote"))}
              onChange={(event) => onTextChange("originNote", event.target.value)}
            />
          </FormField>
        </div>

        <FormField
          id="shortDescription"
          label="Mô tả ngắn"
          error={fieldMessage(error, "shortDescription")}
        >
          <Textarea
            id="shortDescription"
            name="shortDescription"
            rows={3}
            value={shortDescription}
            disabled={readOnly || pending}
            invalid={Boolean(fieldMessage(error, "shortDescription"))}
            placeholder="Tóm tắt ngắn gọn đặc điểm nổi bật của sản phẩm…"
            onChange={(event) => onTextChange("shortDescription", event.target.value)}
          />
        </FormField>

        <ProductRichText
          key={`desc-${editorResetKey}`}
          id="descriptionHtml"
          label="Mô tả chi tiết"
          initialHtml={baselineDescriptionHtml}
          initialJson={baselineDescriptionJson}
          showWordCount
          minWords={150}
          disabled={pending}
          error={fieldMessage(error, "descriptionHtml")}
          onChange={readOnly ? undefined : onDescriptionChange}
        />

        <div className="space-y-3 border-t border-[var(--border-soft)] pt-4">
          {!careOpen ? (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-[var(--radius)] border border-dashed border-[var(--border)] bg-[var(--canvas)]/50 px-3.5 py-2.5">
              <div>
                <p className="text-[13px] font-medium text-[var(--fg)]">Hướng dẫn bảo quản</p>
                <p className="text-xs text-[var(--muted)]">
                  Chưa có nội dung. Thêm hướng dẫn tráng ấm, dưỡng trà cụ hoặc bảo quản trà.
                </p>
              </div>
              {!readOnly && (
                <Button
                  variant="outline"
                  size="sm"
                  disabled={pending}
                  onClick={() => setCareManuallyOpen(true)}
                >
                  <Plus size={13} aria-hidden="true" />
                  <span>Thêm hướng dẫn</span>
                </Button>
              )}
            </div>
          ) : (
            <div className="space-y-2">
              {!hasSavedCare && !readOnly && (
                <div className="flex justify-end">
                  <button
                    type="button"
                    onClick={() => setCareManuallyOpen(false)}
                    className="inline-flex items-center gap-1 text-xs font-medium text-[var(--muted)] hover:text-[var(--fg)]"
                  >
                    <ChevronUp size={13} aria-hidden="true" />
                    <span>Thu gọn hướng dẫn bảo quản</span>
                  </button>
                </div>
              )}
              <ProductRichText
                key={`care-${editorResetKey}`}
                id="careHtml"
                label="Hướng dẫn bảo quản"
                initialHtml={baselineCareHtml}
                disabled={pending}
                error={fieldMessage(error, "careHtml")}
                onChange={readOnly ? undefined : onCareChange}
              />
            </div>
          )}
        </div>

        <RelatedProducts
          productId={productId}
          ids={relatedProductIds}
          readOnly={readOnly}
          pending={pending}
          onChange={onRelatedChange}
        />
      </SectionCardBody>
    </SectionCard>
  );
});

export interface ProductClassificationCardProps {
  status?: string;
  productTypeId: string;
  typeChanged: boolean;
  confirmTypeChange: boolean;
  primaryCategoryId: string;
  categoryIds: string[];
  materialId: string;
  artisanId: string;
  isFeatured: boolean;
  types: TypeRow[];
  categories: CatalogRow[];
  materials: CatalogRow[];
  artisans: CatalogRow[];
  typesPending: boolean;
  categoriesPending: boolean;
  materialsPending: boolean;
  artisansPending: boolean;
  refsError?: unknown;
  onRetryRefs: () => void;
  readOnly: boolean;
  pending: boolean;
  error?: unknown;
  onTypeChange: (value: string) => void;
  onConfirmTypeChange: (checked: boolean) => void;
  onPrimaryCategoryChange: (value: string) => void;
  onToggleCategory: (categoryId: string, checked: boolean) => void;
  onMaterialChange: (value: string) => void;
  onArtisanChange: (value: string) => void;
  onFeaturedChange: (checked: boolean) => void;
}

export const ProductClassificationCard = memo(function ProductClassificationCard({
  status,
  productTypeId,
  typeChanged,
  confirmTypeChange,
  primaryCategoryId,
  categoryIds,
  materialId,
  artisanId,
  isFeatured,
  types,
  categories,
  materials,
  artisans,
  typesPending,
  categoriesPending,
  materialsPending,
  artisansPending,
  refsError,
  onRetryRefs,
  readOnly,
  pending,
  error,
  onTypeChange,
  onConfirmTypeChange,
  onPrimaryCategoryChange,
  onToggleCategory,
  onMaterialChange,
  onArtisanChange,
  onFeaturedChange
}: ProductClassificationCardProps) {
  const [secondaryOpen, setSecondaryOpen] = useState(true);
  const refsLoading =
    (typesPending || categoriesPending || materialsPending || artisansPending) &&
    !types.length &&
    !categories.length;

  return (
    <SectionCard aria-label="Phân loại và nguồn gốc">
      <SectionCardHeader className="py-2.5">
        <h2 className="text-[14px] font-semibold text-[var(--fg)]">Phân loại &amp; Nguồn gốc</h2>
      </SectionCardHeader>

      <SectionCardBody className="space-y-4 p-3.5">
        {Boolean(refsError) && (
          <FormErrorBanner
            error={refsError}
            onReload={onRetryRefs}
            reloadLabel="Tải lại"
          />
        )}

        {refsLoading && <InlineLoading label="Đang tải dữ liệu phân loại…" className="py-4" />}

        <ReferenceSelect
          id="productTypeId"
          label="Loại sản phẩm"
          value={productTypeId}
          rows={types}
          activeOnly
          required
          disabled={readOnly || pending || status !== "draft" || typesPending}
          hint={
            status !== "draft"
              ? "Chỉ có thể đổi loại sản phẩm khi sản phẩm đang ở trạng thái Chưa bán."
              : undefined
          }
          error={fieldMessage(error, "productTypeId")}
          onChange={(value) => {
            if (value) onTypeChange(value);
          }}
        />

        {typeChanged && (
          <Alert tone="warn" title="Xác nhận đổi loại sản phẩm">
            <div className="mt-1">
              <CheckboxField
                id="confirmTypeChange"
                label="Tôi xác nhận đổi loại sản phẩm"
                description="Hệ thống sẽ xóa giá trị thuộc tính của sản phẩm và biến thể không thuộc loại mới. SKU đã cấp được giữ nguyên."
                checked={confirmTypeChange}
                disabled={readOnly || pending}
                onChange={onConfirmTypeChange}
              />
            </div>
          </Alert>
        )}

        <ReferenceSelect
          id="primaryCategoryId"
          label="Danh mục chính"
          value={primaryCategoryId}
          rows={categories}
          disabled={readOnly || pending || categoriesPending}
          error={fieldMessage(error, "primaryCategoryId")}
          onChange={onPrimaryCategoryChange}
        />

        <div className="space-y-1.5">
          <button
            type="button"
            aria-expanded={secondaryOpen}
            onClick={() => setSecondaryOpen((open) => !open)}
            className="flex w-full items-center justify-between gap-2 text-[13px] font-medium text-[var(--fg)]"
          >
            <span className="flex items-center gap-1.5">
              <span>Danh mục phụ</span>
              <Badge tone="neu" className="px-1.5 py-0 text-[10.5px] tabular-nums">
                {categoryIds.length}
              </Badge>
            </span>
            {secondaryOpen ? (
              <ChevronUp size={14} aria-hidden="true" className="text-[var(--muted)]" />
            ) : (
              <ChevronDown size={14} aria-hidden="true" className="text-[var(--muted)]" />
            )}
          </button>

          {secondaryOpen && (
            <fieldset
              disabled={readOnly || pending || categoriesPending}
              className="max-h-44 space-y-2 overflow-y-auto rounded-[10px] border border-[var(--border)] bg-[var(--canvas)]/55 p-2.5"
            >
              <legend className="sr-only">Danh mục của sản phẩm</legend>
              {categories.length === 0 ? (
                <p className="text-xs text-[var(--muted)]">
                  {categoriesPending ? "Đang tải danh mục…" : "Chưa có danh mục."}
                </p>
              ) : (
                categories.map((category) => {
                  const checked = categoryIds.includes(category.id);
                  const isPrimary = primaryCategoryId === category.id;
                  return (
                    <label
                      key={category.id}
                      className={cn(
                        "flex items-start gap-2 rounded-[var(--radius-sm)] px-1.5 py-1 text-[13px] transition-colors",
                        !readOnly && "cursor-pointer hover:bg-[var(--accent)]/60"
                      )}
                    >
                      <input
                        type="checkbox"
                        checked={checked}
                        disabled={readOnly || pending}
                        onChange={(event) =>
                          onToggleCategory(category.id, event.target.checked)
                        }
                        className="mt-0.5 h-4 w-4 shrink-0 cursor-pointer rounded-[4px] border border-[var(--border)] accent-[var(--primary)] disabled:cursor-not-allowed"
                      />
                      <span className="min-w-0 flex-1 leading-5 text-[var(--fg)]">
                        {category.name}
                      </span>
                      {isPrimary && (
                        <Badge tone="primary" className="shrink-0 px-1.5 py-0 text-[10px]">
                          Chính
                        </Badge>
                      )}
                      {category.status === "hidden" && (
                        <Badge tone="neu" className="shrink-0 px-1.5 py-0 text-[10px]">
                          Ẩn
                        </Badge>
                      )}
                    </label>
                  );
                })
              )}
            </fieldset>
          )}
        </div>

        <ReferenceSelect
          id="materialId"
          label="Chất liệu"
          value={materialId}
          rows={materials}
          disabled={readOnly || pending || materialsPending}
          error={fieldMessage(error, "materialId")}
          onChange={onMaterialChange}
        />

        <ReferenceSelect
          id="artisanId"
          label="Nghệ nhân"
          value={artisanId}
          rows={artisans}
          disabled={readOnly || pending || artisansPending}
          error={fieldMessage(error, "artisanId")}
          onChange={onArtisanChange}
        />

        <div className="border-t border-[var(--border-soft)] pt-3.5">
          <SwitchField
            id="isFeatured"
            label="Sản phẩm nổi bật"
            description="Ưu tiên hiển thị ở nhóm sản phẩm nổi bật trên gian hàng."
            checked={isFeatured}
            disabled={readOnly || pending}
            onChange={onFeaturedChange}
          />
        </div>
      </SectionCardBody>
    </SectionCard>
  );
});
