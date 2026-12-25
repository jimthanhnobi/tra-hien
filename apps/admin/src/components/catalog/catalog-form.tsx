"use client";

import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Controller, useForm, useWatch, type UseFormReturn } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { useMutation } from "@tanstack/react-query";
import { ChevronDown, ChevronUp, Globe, Loader2 } from "lucide-react";
import { ApiError, isConcurrencyConflict } from "../../lib/api";
import { formSchema, type FormField as CatalogFormField, type Values } from "../../lib/catalog-forms";
import type { CatalogRow } from "../../lib/catalog-api";
import { cn } from "../../lib/cn";
import {
  Alert,
  Badge,
  Button,
  ConfirmDialog,
  FormErrorBanner,
  FormField,
  Input,
  Select,
  SwitchField,
  Textarea,
  type SelectOption
} from "../ui/index";

function toSelectOptions(
  fieldName: string,
  options?: readonly (readonly [string, string])[]
): SelectOption[] {
  if (!options) return [];
  return options.map(([value, rawLabel]) => {
    if (fieldName === "parentId" && value !== "") {
      const dashMatch = /^(?:—\s*)+/.exec(rawLabel);
      if (dashMatch) {
        const indent = (dashMatch[0].match(/—/g) ?? []).length;
        return {
          value,
          label: rawLabel.slice(dashMatch[0].length),
          indent
        };
      }
      const depth = rawLabel.split(" / ").length - 1;
      if (depth > 0) {
        return {
          value,
          label: rawLabel,
          indent: depth
        };
      }
    }
    return { value, label: rawLabel };
  });
}

const SEO_FIELD_NAMES = new Set([
  "seoTitle",
  "seoDescription",
  "focusKeyword",
  "robotsNoindex",
  "noindexReason"
]);

const FULL_WIDTH_FIELDS = new Set([
  "description",
  "summary",
  "content",
  "body",
  "seoTitle",
  "seoDescription",
  "noindexReason",
  "parentId",
  "googleProductCategory"
]);

/** Archiving one of these after it was public sends its old links to the list page. */
const ARCHIVE_LIST: Partial<Record<string, string>> = { materials: "chất liệu", artisans: "nghệ nhân" };

export function CatalogForm({
  fields,
  initial,
  kind,
  row,
  writable,
  locked = false,
  relatedDirty = false,
  lockMessage,
  isRelatedEditing,
  onBusyChange,
  onDirtyChange,
  onSave,
  onCancel,
  onReload,
  children,
  seoExtra,
  footer
}: {
  fields: CatalogFormField[];
  initial: Values;
  kind: string;
  row?: CatalogRow;
  writable: boolean;
  locked?: boolean;
  relatedDirty?: boolean;
  lockMessage?: string;
  isRelatedEditing?: () => boolean;
  onBusyChange?: (busy: boolean) => void;
  onDirtyChange?: (dirty: boolean) => void;
  onSave: (values: Values) => Promise<void | Values>;
  onCancel: () => void;
  onReload?: () => Promise<Values>;
  children?: (form: UseFormReturn<Values>) => ReactNode;
  seoExtra?: (form: UseFormReturn<Values>) => ReactNode;
  footer?: (dirty: boolean, pending: boolean, form: UseFormReturn<Values>) => ReactNode;
}) {
  const schema = useMemo(() => formSchema(fields, kind, row), [fields, kind, row]);
  const form = useForm<Values>({ resolver: zodResolver(schema), defaultValues: initial });
  const status = useWatch({ control: form.control, name: "status" });
  const list = ARCHIVE_LIST[kind];
  const archiveHint =
    list && row?.firstPublishedAt && status === "archived"
      ? `Trang này không còn mở được, khách bấm link cũ sẽ được đưa về trang danh sách ${list}. Xuất bản lại thì trang mở lại, nhưng các link cũ hơn của trang vẫn về trang danh sách.`
      : undefined;
  const mutation = useMutation({ mutationFn: onSave });
  const [error, setError] = useState<unknown>();
  const [conflict, setConflict] = useState(false);
  const [reloading, setReloading] = useState(false);
  const [seoOpen, setSeoOpen] = useState(false);
  const [reloadConfirmOpen, setReloadConfirmOpen] = useState(false);
  const [cancelConfirmOpen, setCancelConfirmOpen] = useState(false);
  const busy = useRef(false);

  const { errors, isSubmitting, isDirty } = form.formState;

  useEffect(() => {
    onDirtyChange?.(isDirty);
  }, [isDirty, onDirtyChange]);

  useEffect(() => {
    if (!isDirty && !relatedDirty) return;
    const warn = (event: BeforeUnloadEvent) => {
      event.preventDefault();
    };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [isDirty, relatedDirty]);

  const { coreFields, seoFields } = useMemo(() => {
    const core: CatalogFormField[] = [];
    const seo: CatalogFormField[] = [];
    for (const f of fields) {
      if (SEO_FIELD_NAMES.has(f.name)) seo.push(f);
      else core.push(f);
    }
    return { coreFields: core, seoFields: seo };
  }, [fields]);

  const hasSeoError = seoFields.some((f) => Boolean(errors[f.name]));
  const effectiveSeoOpen = seoOpen || hasSeoError;
  const metadataBlocked = locked || relatedDirty;
  const fieldsetDisabled = !writable || metadataBlocked || isSubmitting || reloading;
  const footerContent = footer?.(isDirty, isSubmitting || reloading || conflict, form);

  const renderField = (f: CatalogFormField) => {
    const rawMessage = errors[f.name]?.message;
    const fieldError = typeof rawMessage === "string" ? rawMessage : undefined;
    const id = `catalog-${f.name}`;
    const hint = (f.name === "status" && archiveHint) || f.hint;
    const describedBy =
      [hint && `${id}-hint`, fieldError && `${id}-error`].filter(Boolean).join(" ") || undefined;

    if (f.type === "checkbox") {
      return (
        <div
          key={f.name}
          className="sm:col-span-2 rounded-[var(--radius)] border border-[var(--border-soft)] bg-[var(--canvas)]/60 px-3.5 py-2.5"
        >
          <Controller
            name={f.name}
            control={form.control}
            render={({ field }) => (
              <SwitchField
                id={id}
                label={f.label}
                description={f.hint}
                checked={Boolean(field.value)}
                disabled={fieldsetDisabled}
                tone={f.name === "robotsNoindex" ? "warn" : "primary"}
                onChange={(checked) => field.onChange(checked)}
              />
            )}
          />
          {fieldError && (
            <p
              id={`${id}-error`}
              role="alert"
              className="mt-1.5 text-[12px] font-medium leading-relaxed text-[var(--bad-fg)]"
            >
              {fieldError}
            </p>
          )}
        </div>
      );
    }

    const spanFull = f.type === "textarea" || FULL_WIDTH_FIELDS.has(f.name);

    return (
      <FormField
        key={f.name}
        id={id}
        label={f.label}
        required={f.required}
        hint={hint}
        error={fieldError}
        className={spanFull ? "sm:col-span-2" : undefined}
      >
        {f.type === "textarea" ? (
          <Textarea
            id={id}
            rows={f.name === "seoDescription" || f.name === "summary" ? 2 : 3}
            className="min-h-[68px]"
            invalid={Boolean(fieldError)}
            aria-describedby={describedBy}
            {...form.register(f.name)}
          />
        ) : f.type === "select" ? (
          <Controller
            control={form.control}
            name={f.name}
            render={({ field }) => (
              <Select
                id={id}
                value={String(field.value ?? "")}
                onValueChange={(next) => field.onChange(next)}
                options={toSelectOptions(f.name, f.options)}
                invalid={Boolean(fieldError)}
                ariaDescribedBy={describedBy}
                disabled={fieldsetDisabled}
                searchable="auto"
                searchPlaceholder="Tìm nhanh…"
              />
            )}
          />
        ) : (
          <Input
            id={id}
            type={f.type === "number" ? "number" : "text"}
            required={f.required}
            invalid={Boolean(fieldError)}
            aria-describedby={describedBy}
            {...form.register(f.name, { valueAsNumber: f.type === "number" })}
          />
        )}
      </FormField>
    );
  };

  const executeReload = async () => {
    if (!onReload || busy.current || metadataBlocked || isRelatedEditing?.()) {
      setReloadConfirmOpen(false);
      return;
    }
    busy.current = true;
    onBusyChange?.(true);
    setReloading(true);
    try {
      const latest = await onReload();
      form.reset(latest);
      setConflict(false);
      setError(undefined);
      setReloadConfirmOpen(false);
    } catch (reloadErr) {
      setError(reloadErr);
      setReloadConfirmOpen(false);
    } finally {
      busy.current = false;
      onBusyChange?.(false);
      setReloading(false);
    }
  };

  return (
    <form
      noValidate
      className="space-y-4"
      onSubmit={(event) => {
        event.preventDefault();
        if (!writable || metadataBlocked || isRelatedEditing?.() || busy.current || conflict) return;
        busy.current = true;
        onBusyChange?.(true);
        void form
          .handleSubmit(async (values) => {
            setError(undefined);
            try {
              const saved = await mutation.mutateAsync(values);
              if (saved) form.reset(saved);
            } catch (saveError) {
              setError(saveError);
              if (saveError instanceof ApiError) {
                // Only existing aggregates can recover a stale version by loading a detail.
                if (isConcurrencyConflict(saveError) && onReload) setConflict(true);
                for (const f of fields) {
                  const entry = Object.entries(saveError.fieldTexts).find(
                    ([key]) => key.toLowerCase() === f.name.toLowerCase()
                  );
                  if (entry) form.setError(f.name, { message: entry[1].join(" ") });
                }
              }
            }
          })(event)
          .finally(() => {
            busy.current = false;
            onBusyChange?.(false);
          });
      }}
    >
      {!writable && (
        <Alert tone="info" role="status">
          Bạn có quyền xem. Liên hệ người quản lý nếu cần chỉnh sửa.
        </Alert>
      )}
      {locked && lockMessage && (
        <Alert tone="warn" role="status">
          {lockMessage}
        </Alert>
      )}
      {relatedDirty && (
        <Alert tone="warn" role="status">
          Hãy lưu hoặc hủy lựa chọn sản phẩm trước khi lưu thông tin bộ sưu tập.
        </Alert>
      )}

      <FormErrorBanner error={error} />

      {Object.keys(errors).length > 0 && (
        <Alert tone="bad" role="alert">
          Vui lòng kiểm tra các trường được đánh dấu.
        </Alert>
      )}

      {conflict && (
        <Alert
          tone="bad"
          role="alert"
          title="Dữ liệu có xung đột"
          action={
            onReload ? (
              <Button
                variant="outline"
                size="sm"
                disabled={locked || relatedDirty || reloading}
                onClick={() => {
                  if (!onReload || busy.current || metadataBlocked || isRelatedEditing?.()) return;
                  setReloadConfirmOpen(true);
                }}
              >
                {reloading ? "Đang tải…" : "Tải bản mới"}
              </Button>
            ) : undefined
          }
        >
          <p>
            Nội dung bạn nhập vẫn được giữ; hãy sao chép phần cần giữ trước khi tải bản mới. Hệ thống chưa ghi đè dữ liệu.
          </p>
        </Alert>
      )}

      <fieldset
        disabled={fieldsetDisabled}
        className="m-0 min-w-0 space-y-5 border-0 p-0"
      >
        <legend className="sr-only">Thông tin {kind}</legend>

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          {coreFields.map(renderField)}
        </div>

        {children?.(form)}

        {seoFields.length > 0 && (
          <div className="overflow-hidden rounded-[var(--radius-card)] border border-[var(--border)] bg-[var(--bg)]">
            <button
              type="button"
              aria-expanded={effectiveSeoOpen}
              onClick={() => setSeoOpen((prev) => !prev)}
              className="flex w-full items-center justify-between gap-3 bg-[var(--canvas)]/70 px-4 py-3 text-left transition-colors hover:bg-[var(--accent)]/60"
            >
              <span className="flex items-center gap-2 text-[13.5px] font-semibold text-[var(--fg)]">
                <Globe size={15} className="text-[var(--primary)]" aria-hidden="true" />
                <span>Tối ưu tìm kiếm (SEO)</span>
                {hasSeoError && <Badge tone="bad">Có lỗi</Badge>}
              </span>
              <span className="inline-flex items-center gap-1 text-xs font-medium text-[var(--muted)]">
                <span>{effectiveSeoOpen ? "Thu gọn" : "Mở rộng"}</span>
                {effectiveSeoOpen ? (
                  <ChevronUp size={15} aria-hidden="true" />
                ) : (
                  <ChevronDown size={15} aria-hidden="true" />
                )}
              </span>
            </button>

            <div
              className={cn(
                "space-y-4 border-t border-[var(--border-soft)] p-4",
                !effectiveSeoOpen && "hidden"
              )}
            >
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                {seoFields.map(renderField)}
              </div>
              {seoExtra?.(form)}
            </div>
          </div>
        )}
      </fieldset>

      <div className="flex flex-wrap items-center justify-end gap-2 border-t border-[var(--border-soft)] pt-4">
        <Button
          variant="outline"
          size="md"
          type="button"
          disabled={locked || isSubmitting || reloading}
          onClick={() => {
            if (busy.current || locked) return;
            if (!isDirty && !relatedDirty && !isRelatedEditing?.()) {
              onCancel();
              return;
            }
            setCancelConfirmOpen(true);
          }}
        >
          {writable ? "Hủy" : "Đóng"}
        </Button>

        {writable && (
          <Button
            variant="primary"
            size="md"
            type="submit"
            disabled={locked || relatedDirty || isSubmitting || reloading || conflict}
          >
            {isSubmitting && (
              <Loader2 size={14} aria-hidden="true" className="animate-spin" />
            )}
            <span>{isSubmitting ? "Đang lưu…" : "Lưu thay đổi"}</span>
          </Button>
        )}
      </div>

      {footerContent && (
        <div className="space-y-4 border-t border-[var(--border)] pt-5">
          {footerContent}
        </div>
      )}

      <ConfirmDialog
        open={reloadConfirmOpen}
        onOpenChange={(nextOpen) => {
          if (!reloading) setReloadConfirmOpen(nextOpen);
        }}
        title="Tải bản mới và bỏ thay đổi chưa lưu?"
        description="Dữ liệu trên máy chủ đã thay đổi. Tải bản mới sẽ thay thế các chỉnh sửa chưa lưu trong biểu mẫu này."
        confirmLabel="Tải bản mới"
        cancelLabel="Quay lại"
        tone="danger"
        busy={reloading}
        onConfirm={() => {
          void executeReload();
        }}
      />

      <ConfirmDialog
        open={cancelConfirmOpen}
        onOpenChange={setCancelConfirmOpen}
        title="Bỏ các thay đổi chưa lưu?"
        description="Bạn đang có chỉnh sửa chưa được lưu. Đóng biểu mẫu này sẽ hủy các thay đổi đó."
        confirmLabel="Bỏ thay đổi"
        cancelLabel="Tiếp tục sửa"
        tone="danger"
        onConfirm={() => {
          setCancelConfirmOpen(false);
          onCancel();
        }}
      />
    </form>
  );
}
