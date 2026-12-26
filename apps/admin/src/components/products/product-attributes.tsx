"use client";

import { memo, useMemo, useState } from "react";
import { useQueries } from "@tanstack/react-query";
import { Plus, Trash2 } from "lucide-react";
import { CatalogApi, type AttributeRow } from "../../lib/catalog-api";
import {
  dimensionKeys,
  initialAttributeValue,
  type DimensionDraft,
  type DimensionKey
} from "../../lib/product-forms";
import type { ProductValue } from "../../lib/products-api";
import { useAdmin } from "../providers";
import {
  Alert,
  Badge,
  Button,
  ConfirmDialog,
  FormErrorBanner,
  FormField,
  PanelLoading,
  Input,
  SectionCard,
  SectionCardBody,
  SectionCardHeader,
  Select,
  type SelectOption
} from "../ui/index";
import { fieldMessage } from "./product-fields";
import { attributeOptions, useAttributeOptions } from "./product-references";

export type AttributeChanges = Record<string, string | DimensionDraft>;

export type AttributeDraftMap = Record<
  string,
  { definition: AttributeRow; value: AttributeChanges[string] }
>;

const dimensionLabels: Record<DimensionKey, string> = {
  d: "Đường kính",
  h: "Chiều cao",
  mouth: "Miệng",
  l: "Chiều dài",
  w: "Chiều rộng"
};

const BOOLEAN_ATTRIBUTE_OPTIONS: readonly SelectOption[] = [
  { value: "", label: "Chưa có giá trị" },
  { value: "true", label: "Có" },
  { value: "false", label: "Không" }
];

export function DimensionFields({
  label,
  value,
  onChange,
  disabled,
  headerAction
}: {
  label: string;
  value: DimensionDraft;
  onChange: (value: DimensionDraft) => void;
  disabled?: boolean;
  headerAction?: React.ReactNode;
}) {
  return (
    <fieldset
      aria-label={label}
      disabled={disabled}
      className="min-w-0 rounded-[var(--radius)] border border-[var(--border)] bg-[var(--canvas)]/60 p-3 disabled:opacity-75"
    >
      <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2">
        <legend className="text-[13px] font-medium text-[var(--fg)]">{label}</legend>
        {headerAction}
      </div>
      <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-5">
        {dimensionKeys.map((key) => (
          <label key={key} className="flex min-w-0 flex-col gap-1">
            <span className="text-[11.5px] font-medium text-[var(--muted)]">
              {dimensionLabels[key]}
            </span>
            <Input
              size="sm"
              inputMode="decimal"
              value={value[key] ?? ""}
              disabled={disabled}
              placeholder="—"
              onChange={(event) => onChange({ ...value, [key]: event.target.value })}
            />
          </label>
        ))}
      </div>
    </fieldset>
  );
}

function attributeAccessibleLabel(def: AttributeRow) {
  return `${def.name}${def.unit ? ` (${def.unit})` : ""}${def.isRequiredForPublish ? " · Bắt buộc" : ""}${def.isVariantAxis ? " · Trục biến thể" : ""}${def.isActive ? "" : " · Ngừng dùng"}`;
}

function AttributeBadges({ definition }: { definition: AttributeRow }) {
  if (!definition.isRequiredForPublish && !definition.isVariantAxis && definition.isActive) {
    return null;
  }
  return (
    <span className="inline-flex flex-wrap items-center gap-1">
      {definition.isRequiredForPublish && (
        <Badge tone="warn" className="px-1.5 py-0 text-[10.5px]">
          Bắt buộc
        </Badge>
      )}
      {definition.isVariantAxis && (
        <Badge tone="primary" className="px-1.5 py-0 text-[10.5px]">
          Trục biến thể
        </Badge>
      )}
      {!definition.isActive && (
        <Badge tone="neu" className="px-1.5 py-0 text-[10.5px]">
          Ngừng dùng
        </Badge>
      )}
    </span>
  );
}

function OptionField({
  id,
  definition,
  value,
  onChange,
  disabled
}: {
  id: string;
  definition: AttributeRow;
  value: string;
  onChange: (value: string) => void;
  disabled: boolean;
}) {
  const options = useAttributeOptions(definition.productTypeId, definition.id);
  const title = `${definition.name}${definition.unit ? ` (${definition.unit})` : ""}`;
  const selectOptions = useMemo<SelectOption[]>(() => {
    const items: SelectOption[] = [{ value: "", label: "Chưa có giá trị" }];
    if (value && !options.data?.some((option) => option.id === value)) {
      items.push({ value, label: "Lựa chọn đã lưu (chưa tải được tên)" });
    }
    for (const option of options.data ?? []) {
      if (!option.isActive && option.id !== value) continue;
      items.push({
        value: option.id,
        label: option.label,
        badge: option.isActive ? undefined : "Ngừng dùng",
        disabled: !option.isActive
      });
    }
    return items;
  }, [options.data, value]);

  return (
    <div className="space-y-1.5">
      <FormField
        id={id}
        label={title}
        labelAction={<AttributeBadges definition={definition} />}
      >
        <Select
          id={id}
          ariaLabel={attributeAccessibleLabel(definition)}
          value={value}
          onValueChange={onChange}
          options={selectOptions}
          placeholder="Chưa có giá trị"
          searchable="auto"
          disabled={disabled || !options.data}
        />
      </FormField>
      {options.isError && (
        <FormErrorBanner
          error={options.error}
          onReload={() => {
            void options.refetch();
          }}
          reloadLabel="Tải lại lựa chọn"
        />
      )}
    </div>
  );
}

export function AttributeFields({
  definitions,
  original,
  changes,
  onChange,
  readOnly = false,
  idPrefix = "attribute"
}: {
  definitions: AttributeRow[];
  original: ProductValue[];
  changes: AttributeChanges;
  onChange: (id: string, value: string | DimensionDraft) => void;
  readOnly?: boolean;
  idPrefix?: string;
}) {
  const visible = definitions.filter(
    (def) => def.isActive || original.some((value) => value.attributeId === def.id)
  );
  if (!visible.length) {
    return (
      <p className="text-[13px] text-[var(--muted)]">
        Loại sản phẩm chưa có thuộc tính nào cho mục này.
      </p>
    );
  }

  return (
    <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
      {visible.map((def) => {
        const value =
          changes[def.id] ??
          initialAttributeValue(
            def,
            original.find((item) => item.attributeId === def.id)
          );
        const disabled = readOnly || !def.isActive;
        const change = (next: string | DimensionDraft) => onChange(def.id, next);
        const title = `${def.name}${def.unit ? ` (${def.unit})` : ""}`;
        const ariaLabel = attributeAccessibleLabel(def);
        const id = `${idPrefix}-${def.id}`;

        if (def.dataType === "option") {
          return (
            <OptionField
              key={def.id}
              id={id}
              definition={def}
              value={String(value)}
              onChange={change}
              disabled={disabled}
            />
          );
        }

        if (def.dataType === "dimensions") {
          return (
            <div key={def.id} id={id} tabIndex={-1} className="sm:col-span-2">
              {typeof value === "object" ? (
                <DimensionFields
                  label={title}
                  value={value}
                  onChange={change}
                  disabled={disabled}
                  headerAction={
                    <div className="flex items-center gap-2">
                      <AttributeBadges definition={def} />
                      {!disabled && (
                        <Button
                          variant="ghost"
                          size="sm"
                          onClick={() => change("")}
                          className="text-[var(--muted)] hover:text-[var(--bad-fg)]"
                        >
                          <Trash2 size={13} aria-hidden="true" />
                          <span>Bỏ giá trị</span>
                        </Button>
                      )}
                    </div>
                  }
                />
              ) : (
                <div className="flex flex-wrap items-center justify-between gap-2 rounded-[var(--radius)] border border-dashed border-[var(--border)] bg-[var(--canvas)]/50 px-3.5 py-2.5">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-[13px] font-medium text-[var(--fg)]">{title}</span>
                    <AttributeBadges definition={def} />
                    {disabled && (
                      <span className="text-xs text-[var(--faint)]">· Chưa có giá trị</span>
                    )}
                  </div>
                  {!disabled && (
                    <Button variant="outline" size="sm" onClick={() => change({})}>
                      <Plus size={13} aria-hidden="true" />
                      <span>Nhập {def.name}</span>
                    </Button>
                  )}
                </div>
              )}
            </div>
          );
        }

        if (def.dataType === "boolean") {
          return (
            <FormField
              key={def.id}
              id={id}
              label={title}
              labelAction={<AttributeBadges definition={def} />}
            >
              <Select
                id={id}
                ariaLabel={ariaLabel}
                value={String(value)}
                onValueChange={change}
                options={BOOLEAN_ATTRIBUTE_OPTIONS}
                placeholder="Chưa có giá trị"
                searchable={false}
                disabled={disabled}
              />
            </FormField>
          );
        }

        return (
          <FormField
            key={def.id}
            id={id}
            label={title}
            labelAction={<AttributeBadges definition={def} />}
          >
            <Input
              id={id}
              aria-label={ariaLabel}
              value={String(value)}
              disabled={disabled}
              inputMode={def.dataType === "number" ? "decimal" : undefined}
              placeholder={def.dataType === "number" ? "VD: 180" : undefined}
              onChange={(event) => change(event.target.value)}
            />
          </FormField>
        );
      })}
    </div>
  );
}

export function useAttributeReconciliation(
  definitions: AttributeRow[],
  draft: AttributeDraftMap,
  verificationPending: boolean
) {
  const { api: admin } = useAdmin();
  const api = useMemo(() => new CatalogApi(admin), [admin]);
  const entries = useMemo(() => Object.values(draft), [draft]);
  const optionEntries = useMemo(
    () => entries.filter(({ definition, value }) => definition.dataType === "option" && !!value),
    [entries]
  );

  const optionQueries = useQueries({
    queries: optionEntries.map(({ definition }) => ({
      ...attributeOptions(api, definition.productTypeId, definition.id),
      refetchOnMount: false
    }))
  });

  const byId = useMemo(
    () => new Map(definitions.map((def) => [def.id, def])),
    [definitions]
  );

  const conflicts = useMemo(
    () =>
      entries.filter(({ definition, value }) => {
        const latest = byId.get(definition.id);
        if (
          !latest?.isActive ||
          latest.dataType !== definition.dataType ||
          latest.unit !== definition.unit
        ) {
          return true;
        }
        const optIndex = optionEntries.findIndex(
          (option) => option.definition.id === definition.id
        );
        const result = optIndex >= 0 ? optionQueries[optIndex] : undefined;
        return (
          !!result?.data &&
          !result.data.some((option) => option.id === value && option.isActive)
        );
      }),
    [entries, byId, optionEntries, optionQueries]
  );

  const conflictsById = useMemo(
    () => new Set(conflicts.map(({ definition }) => definition.id)),
    [conflicts]
  );

  const cleanChanges = useMemo<AttributeChanges>(
    () =>
      Object.fromEntries(
        entries
          .filter(({ definition }) => !conflictsById.has(definition.id))
          .map(({ definition, value }) => [definition.id, value])
      ),
    [entries, conflictsById]
  );

  const displayedDefinitions = useMemo(
    () => definitions.filter((def) => !conflictsById.has(def.id)),
    [definitions, conflictsById]
  );

  const hasChanges = entries.length > 0;
  const unverified =
    hasChanges &&
    (verificationPending ||
      optionQueries.some((query) => !query.data || query.isError || query.isFetching));

  return {
    conflicts,
    conflictsById,
    cleanChanges,
    displayedDefinitions,
    hasChanges,
    unverified
  };
}

export interface ProductAttributesSectionProps {
  definitions: AttributeRow[];
  displayedDefinitions: AttributeRow[];
  original: ProductValue[];
  changes: AttributeChanges;
  conflicts: Array<{ definition: AttributeRow; value: AttributeChanges[string] }>;
  unverified: boolean;
  typeChanged: boolean;
  definitionsReady: boolean;
  definitionsPending: boolean;
  definitionsError?: unknown;
  onRetryDefinitions: () => void;
  readOnly: boolean;
  pending: boolean;
  error?: unknown;
  onChangeAttribute: (id: string, value: string | DimensionDraft) => void;
  onDiscardConflicts: () => void;
}

export const ProductAttributesSection = memo(function ProductAttributesSection({
  definitions,
  displayedDefinitions,
  original,
  changes,
  conflicts,
  unverified,
  typeChanged,
  definitionsReady,
  definitionsPending,
  definitionsError,
  onRetryDefinitions,
  readOnly,
  pending,
  error,
  onChangeAttribute,
  onDiscardConflicts
}: ProductAttributesSectionProps) {
  const [confirmDiscardOpen, setConfirmDiscardOpen] = useState(false);
  const visibleCount = useMemo(
    () =>
      definitions.filter(
        (def) => def.isActive || original.some((value) => value.attributeId === def.id)
      ).length,
    [definitions, original]
  );
  const attrError = fieldMessage(error, "attributes");

  return (
    <SectionCard id="section-attributes" className="scroll-mt-28">
      <SectionCardHeader>
        <div className="flex flex-wrap items-center gap-2">
          <h2 className="text-[15px] font-semibold text-[var(--fg)]">Thuộc tính sản phẩm</h2>
          {definitionsReady && (
            <Badge tone="neu" className="tabular-nums">
              {visibleCount}
            </Badge>
          )}
        </div>
        {unverified && (
          <span className="text-xs text-[var(--muted)]">
            Đang xác minh định nghĩa thuộc tính…
          </span>
        )}
      </SectionCardHeader>

      <SectionCardBody className="space-y-4">
        {typeChanged && (
          <Alert tone="info">
            Bạn đang đổi loại sản phẩm. Hãy lưu thay đổi trước để hệ thống nạp bộ thuộc tính của loại mới.
          </Alert>
        )}

        {Boolean(definitionsError) && (
          <FormErrorBanner
            error={definitionsError}
            title={
              definitionsReady
                ? "Chưa tải lại được định nghĩa thuộc tính. Thay đổi đang nhập được giữ lại."
                : "Chưa tải được định nghĩa thuộc tính."
            }
            onReload={onRetryDefinitions}
            reloadLabel="Tải lại thuộc tính"
          />
        )}

        {attrError && (
          <Alert tone="bad" role="alert">
            {attrError}
          </Alert>
        )}

        {conflicts.length > 0 && (
          <Alert
            tone="warn"
            role="alert"
            title="Định nghĩa hoặc lựa chọn thuộc tính đã thay đổi"
            action={
              <Button
                variant="outline"
                size="sm"
                disabled={pending}
                onClick={() => setConfirmDiscardOpen(true)}
              >
                Bỏ thay đổi không tương thích
              </Button>
            }
          >
            <p>Các giá trị sau cần được đối chiếu trước khi lưu:</p>
            <ul className="mt-1 list-disc space-y-0.5 pl-4 text-xs">
              {conflicts.map(({ definition, value }) => (
                <li key={definition.id}>
                  <strong>{definition.name}</strong> ·{" "}
                  {typeof value === "string" ? value || "Bỏ giá trị" : JSON.stringify(value)}
                </li>
              ))}
            </ul>
          </Alert>
        )}

        {!definitionsReady && definitionsPending ? (
          <PanelLoading label="Đang tải định nghĩa thuộc tính…" />
        ) : (
          definitionsReady && (
            <AttributeFields
              definitions={displayedDefinitions}
              original={original}
              changes={changes}
              onChange={onChangeAttribute}
              readOnly={readOnly || pending || typeChanged}
            />
          )
        )}
      </SectionCardBody>

      <ConfirmDialog
        open={confirmDiscardOpen}
        onOpenChange={setConfirmDiscardOpen}
        title="Bỏ các thay đổi thuộc tính không tương thích?"
        description="Các giá trị thuộc tính không còn khớp với định nghĩa hiện hành sẽ được bỏ. Những thay đổi hợp lệ khác trong biểu mẫu vẫn được giữ lại."
        confirmLabel="Bỏ thay đổi không tương thích"
        tone="danger"
        busy={pending}
        onConfirm={() => {
          setConfirmDiscardOpen(false);
          onDiscardConflicts();
        }}
      />
    </SectionCard>
  );
});
