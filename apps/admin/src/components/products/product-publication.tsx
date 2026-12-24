"use client";

import { memo, useState } from "react";
import { ChevronRight, CircleAlert, CircleCheck, Clock, Loader2 } from "lucide-react";
import type { AttributeRow } from "../../lib/catalog-api";
import { cn } from "../../lib/cn";
import {
  priceLimit,
  publishIssues,
  tabLabels,
  type ProductTab
} from "../../lib/product-forms";
import type { Product, ProductValue } from "../../lib/products-api";
import {
  Alert,
  Badge,
  Button,
  FormErrorBanner,
  FormField,
  Input,
  Modal,
  SectionCard,
  SectionCardBody,
  SectionCardHeader
} from "../ui/index";
import { fieldMessage } from "./product-fields";
import { ThinDescriptionNote } from "./product-seo";

function present(values: ProductValue[] | undefined, id: string) {
  return (
    values?.some(
      (value) => value.attributeId === id && (value.valueText == null || !!value.valueText.trim())
    ) ?? false
  );
}

export interface PublicationChecklistProps {
  product: Product;
  definitions?: AttributeRow[];
  primaryVisible?: boolean;
  issues: ReturnType<typeof publishIssues>;
  inspect: (tab: ProductTab, target?: string) => void;
  dirty?: boolean;
  /** Replaces the line under the progress bar. */
  note?: string;
}

export const PublicationChecklist = memo(function PublicationChecklist({
  product,
  definitions,
  primaryVisible,
  issues,
  inspect,
  dirty = false,
  note
}: PublicationChecklistProps) {
  const active = (product.variants ?? []).filter((variant) => variant.status === "active");
  const cover = product.media?.find((image) => image.isCover);
  const required = definitions?.filter((def) => def.isActive && def.isRequiredForPublish);
  const axes = definitions?.filter((def) => def.isActive && def.isVariantAxis);
  const combinations = active.map((variant) =>
    JSON.stringify(
      axes?.map((axis) => {
        const value = variant.attributes?.find((item) => item.attributeId === axis.id);
        return value?.valueNumber != null
          ? Number(value.valueNumber)
          : value?.optionId ?? value?.valueText;
      })
    )
  );

  const single = product.variants?.length === 1;
  const checks: Array<{
    label: string;
    tab: ProductTab;
    target?: string;
    passed: boolean | undefined;
  }> = [
    {
      label: "Tên, mô tả ngắn và mô tả chi tiết",
      tab: "information",
      target: "name",
      passed:
        !!product.name?.trim() &&
        !!product.shortDescription?.trim() &&
        Number(product.descriptionWordCount) > 0
    },
    {
      label: "Danh mục chính hiển thị & thuộc SP",
      tab: "information",
      target: "primaryCategoryId",
      passed:
        primaryVisible === undefined && product.primaryCategoryId
          ? undefined
          : !!primaryVisible &&
            !!product.primaryCategoryId &&
            !!product.categoryIds?.includes(product.primaryCategoryId)
    },
    {
      label: single ? "Đang bật bán & có giá hợp lệ" : "Có biến thể hoạt động & giá hợp lệ",
      tab: "variants",
      target: "variants",
      passed:
        active.length > 0 &&
        active.every((variant) => {
          const amount = Number(variant.priceVnd);
          return Number.isSafeInteger(amount) && amount >= 1 && amount <= priceLimit;
        })
    },
    {
      label: "Ảnh bìa có văn bản ALT hợp lệ",
      tab: "images",
      target: "media.cover.altText",
      passed:
        !!cover?.altText &&
        cover.altText.trim().length >= 3 &&
        cover.altText.trim().length <= 200
    },
    {
      label: "Thuộc tính sản phẩm bắt buộc",
      tab: "attributes",
      passed: required
        ?.filter((def) => def.scope === "product")
        .every((def) => present(product.attributes, def.id))
    },
    {
      label: single ? "Thông số riêng bắt buộc" : "Thuộc tính biến thể bắt buộc",
      tab: "variants",
      target: "variants",
      passed: required
        ?.filter((def) => def.scope === "variant")
        .every((def) => active.every((variant) => present(variant.attributes, def.id)))
    },
    {
      label: single ? "Mã hàng không bị trùng thông số" : "Trục biến thể đầy đủ & không trùng",
      tab: "variants",
      target: "variants",
      passed:
        active.length < 2 ||
        (axes !== undefined &&
          active.every((variant) =>
            axes.every((axis) => present(variant.attributes, axis.id))
          ) &&
          new Set(combinations).size === active.length)
    },
    {
      label: "Tiêu đề và mô tả SEO (50–160 ký tự)",
      tab: "seo",
      target: "seoTitle",
      passed:
        !!product.seoTitle?.trim() &&
        product.seoTitle.length <= 70 &&
        (product.seoDescription?.length ?? 0) >= 50 &&
        (product.seoDescription?.length ?? 0) <= 160
    }
  ];

  const totalCount = checks.length;
  const passedCount = checks.filter((item) => item.passed === true).length;
  const allPassed = passedCount === totalCount && issues.length === 0;
  const percent = Math.round((passedCount / totalCount) * 100);

  return (
    <SectionCard aria-label="Điều kiện đăng bán">
      <SectionCardHeader className="py-2.5">
        <h2 className="text-[14px] font-semibold text-[var(--fg)]">Điều kiện đăng bán</h2>
        <Badge tone={allPassed ? "ok" : issues.length > 0 ? "bad" : "warn"} className="tabular-nums">
          {passedCount}/{totalCount}
        </Badge>
      </SectionCardHeader>

      <SectionCardBody className="space-y-3 p-3.5">
        <div className="space-y-1.5">
          <div
            role="progressbar"
            aria-valuenow={passedCount}
            aria-valuemin={0}
            aria-valuemax={totalCount}
            aria-label={`Đạt ${passedCount} trên ${totalCount} điều kiện đăng bán`}
            className="h-1.5 w-full overflow-hidden rounded-full bg-[var(--accent)]"
          >
            <div
              style={{ width: `${percent}%` }}
              className={cn(
                "h-full rounded-full transition-all duration-300",
                allPassed ? "bg-[var(--primary)]" : "bg-[var(--warn)]"
              )}
            />
          </div>
          <p className="text-[11.5px] text-[var(--muted)]">
            {note ?? (dirty
              ? "Kiểm tra trên dữ liệu đã lưu · Lưu thay đổi trước khi mở bán."
              : "Kiểm tra sơ bộ theo BR-CAT-04. Hệ thống xác minh lại khi mở bán.")}
          </p>
        </div>

        {issues.length > 0 && (
          <Alert tone="bad" role="alert" title="Chưa đủ điều kiện mở bán">
            <ul className="mt-1 space-y-1.5 text-xs">
              {issues.map((issue, index) => {
                const target = issue.variantId
                  ? `variant-${issue.variantId}`
                  : issue.attrId
                    ? `attribute-${issue.attrId}`
                    : issue.field;
                return (
                  <li key={`${issue.field}-${index}`} className="leading-snug">
                    {issue.label && <strong>{issue.label} · </strong>}
                    <span>{issue.message}</span>{" "}
                    {issue.tab && (
                      <button
                        type="button"
                        onClick={() => inspect(issue.tab!, target)}
                        className="font-semibold underline underline-offset-2 hover:opacity-80"
                      >
                        Đi tới {tabLabels[issue.tab]}
                      </button>
                    )}
                  </li>
                );
              })}
            </ul>
          </Alert>
        )}

        <ul className="divide-y divide-[var(--border-soft)] rounded-[var(--radius)] border border-[var(--border-soft)] bg-[var(--bg)]">
          {checks.map((item) => (
            <li key={item.label}>
              <button
                type="button"
                onClick={() => inspect(item.tab, item.target)}
                className="group flex w-full items-center gap-2 px-2.5 py-2 text-left text-xs transition-colors hover:bg-[var(--canvas)]"
              >
                {item.passed === true ? (
                  <CircleCheck
                    size={14}
                    aria-hidden="true"
                    className="shrink-0 text-[var(--primary)]"
                  />
                ) : item.passed === false ? (
                  <CircleAlert
                    size={14}
                    aria-hidden="true"
                    className="shrink-0 text-[var(--warn-fg)]"
                  />
                ) : (
                  <Clock
                    size={14}
                    aria-hidden="true"
                    className="shrink-0 text-[var(--faint)]"
                  />
                )}
                <span
                  className={cn(
                    "min-w-0 flex-1 leading-snug",
                    item.passed === true
                      ? "text-[var(--fg-2)]"
                      : item.passed === false
                        ? "font-medium text-[var(--fg)]"
                        : "text-[var(--muted)]"
                  )}
                >
                  {item.label}
                </span>
                <ChevronRight
                  size={13}
                  aria-hidden="true"
                  className="shrink-0 text-[var(--faint)] transition-transform group-hover:translate-x-0.5 group-hover:text-[var(--fg-2)]"
                />
              </button>
            </li>
          ))}
        </ul>

        <ThinDescriptionNote product={product} />
      </SectionCardBody>
    </SectionCard>
  );
});

export interface ArchiveModalProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  product: Product;
  pending: boolean;
  stale: boolean;
  failure: unknown;
  onDiscardAndReload: () => void;
  save: (redirect?: string) => Promise<unknown>;
}

export function ArchiveModal({
  open,
  onOpenChange,
  product,
  pending,
  stale,
  failure,
  onDiscardAndReload,
  save
}: ArchiveModalProps) {
  const [redirect, setRedirect] = useState("");
  const formId = "product-archive-modal-form";

  return (
    <Modal
      open={open}
      onOpenChange={(nextOpen) => {
        if (pending) return;
        onOpenChange(nextOpen);
      }}
      title="Ngừng bán sản phẩm"
      description={
        product.firstPublishedAt
          ? "Sản phẩm này đã từng mở bán. Thiết lập đường dẫn chuyển hướng 301 hoặc để trống để hệ thống tự chọn đích thay thế phù hợp."
          : "Sản phẩm này chưa từng mở bán, nên không cần chuyển hướng đường dẫn."
      }
      size="md"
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
            variant="danger"
            size="md"
            disabled={pending || stale}
          >
            {pending && <Loader2 size={14} className="animate-spin" aria-hidden="true" />}
            <span>{pending ? "Đang xử lý…" : "Xác nhận ngừng bán"}</span>
          </Button>
        </>
      }
    >
      <form
        id={formId}
        onSubmit={(event) => {
          event.preventDefault();
          if (pending || stale) return;
          void save(redirect.trim() || undefined);
        }}
        className="space-y-4"
      >
        {Boolean(failure) && (
          <FormErrorBanner
            error={failure}
            onReload={stale ? onDiscardAndReload : undefined}
            reloadLabel="Bỏ thay đổi và tải phiên bản mới"
          />
        )}

        {product.firstPublishedAt ? (
          <FormField
            id="archive-redirectTo"
            label="Đường dẫn chuyển hướng 301 (tùy chọn)"
            hint="Để trống để hệ thống tự dùng trang nghệ nhân, chất liệu hoặc danh mục chính đủ điều kiện."
            error={fieldMessage(failure, "redirectTo")}
          >
            <Input
              id="archive-redirectTo"
              name="redirectTo"
              value={redirect}
              maxLength={2048}
              disabled={pending}
              placeholder="/danh-muc/ten-danh-muc"
              invalid={Boolean(fieldMessage(failure, "redirectTo"))}
              onChange={(event) => setRedirect(event.target.value)}
            />
          </FormField>
        ) : (
          <Alert tone="info">
            Bạn có thể đưa sản phẩm về trạng thái Chưa bán bất cứ lúc nào để sửa và bán lại.
          </Alert>
        )}
      </form>
    </Modal>
  );
}
