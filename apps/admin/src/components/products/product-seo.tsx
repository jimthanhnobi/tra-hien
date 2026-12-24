"use client";

import { memo, useState } from "react";
import { Sparkles } from "lucide-react";
import { thinDescription } from "../../lib/product-forms";
import type { Product } from "../../lib/products-api";
import { MediaPicker } from "../catalog/media-picker";
import {
  Alert,
  Badge,
  ConfirmDialog,
  CopyableText,
  FormField,
  Input,
  SectionCard,
  SectionCardBody,
  SectionCardHeader,
  SwitchField,
  Textarea
} from "../ui/index";
import { fieldMessage } from "./product-fields";

export function ThinDescriptionNote({ product }: { product: Product }) {
  if (!thinDescription(product)) return null;
  return (
    <Alert tone="warn" role="status">
      Mô tả chi tiết có <strong>{product.descriptionWordCount ?? "dưới 150"} từ</strong>. Bạn vẫn
      có thể công khai nếu đủ điều kiện. Hệ thống tự áp dụng noindex cho đến khi mô tả có ít nhất
      150 từ. Cờ noindex thủ công được giữ riêng.
    </Alert>
  );
}

export type ProductSeoTextKey =
  | "seoTitle"
  | "seoDescription"
  | "focusKeyword"
  | "canonicalUrl"
  | "noindexReason";

function buildSuggestion(source: string, limit: number): string {
  let suggestion = "";
  for (const word of source.trim().split(/\s+/)) {
    const candidate = suggestion ? `${suggestion} ${word}` : word;
    if (candidate.length > limit) break;
    suggestion = candidate;
  }
  return suggestion;
}

export interface ProductSeoSectionProps {
  liveProduct: Product;
  seoTitle: string;
  seoDescription: string;
  focusKeyword: string;
  canonicalUrl: string;
  seoKeepAfterSold: boolean;
  robotsNoindex: boolean;
  baselineRobotsNoindex: boolean;
  noindexReason: string;
  ogMediaId: string;
  ogMediaLabel?: string;
  ogMediaUrl?: string | null;
  currentName: string;
  currentShortDescription: string;
  readOnly: boolean;
  pending: boolean;
  error?: unknown;
  onTextChange: (key: ProductSeoTextKey, value: string) => void;
  onKeepAfterSoldChange: (checked: boolean) => void;
  onRobotsNoindexChange: (checked: boolean) => void;
  onOgMediaChange: (id: string, asset?: { url?: string | null; defaultAlt?: string | null }) => void;
}

export const ProductSeoSection = memo(function ProductSeoSection({
  liveProduct,
  seoTitle,
  seoDescription,
  focusKeyword,
  canonicalUrl,
  seoKeepAfterSold,
  robotsNoindex,
  baselineRobotsNoindex,
  noindexReason,
  ogMediaId,
  ogMediaLabel,
  ogMediaUrl,
  currentName,
  currentShortDescription,
  readOnly,
  pending,
  error,
  onTextChange,
  onKeepAfterSoldChange,
  onRobotsNoindexChange,
  onOgMediaChange
}: ProductSeoSectionProps) {
  const [confirmAutoFill, setConfirmAutoFill] = useState<{
    key: "seoTitle" | "seoDescription";
    suggestion: string;
    label: string;
  } | null>(null);

  const requiresReason = robotsNoindex && !baselineRobotsNoindex;
  const titleLen = Array.from(seoTitle).length;
  const descLen = Array.from(seoDescription).length;

  function requestAutoFill(
    key: "seoTitle" | "seoDescription",
    source: string,
    limit: number,
    label: string
  ) {
    const suggestion = buildSuggestion(source, limit);
    if (!suggestion) return;
    const existing = key === "seoTitle" ? seoTitle.trim() : seoDescription.trim();
    if (existing && existing !== suggestion) {
      setConfirmAutoFill({ key, suggestion, label });
      return;
    }
    onTextChange(key, suggestion);
  }

  return (
    <SectionCard id="section-seo" className="scroll-mt-28">
      <SectionCardHeader>
        <div className="flex flex-wrap items-center gap-2">
          <h2 className="text-[15px] font-semibold text-[var(--fg)]">SEO &amp; Tìm kiếm</h2>
          {robotsNoindex ? (
            <Badge tone="neu">Noindex thủ công</Badge>
          ) : thinDescription(liveProduct) ? (
            <Badge tone="warn">Mô tả mỏng (&lt; 150 từ)</Badge>
          ) : (
            <Badge tone="ok">Index mặc định</Badge>
          )}
        </div>
        {liveProduct.slug && (
          <CopyableText
            value={`/san-pham/${liveProduct.slug}`}
            label="đường dẫn slug"
            variant="inline-hover"
            textClassName="max-w-[240px] font-mono text-xs text-[var(--muted)]"
          />
        )}
      </SectionCardHeader>

      <SectionCardBody className="space-y-5">
        <ThinDescriptionNote product={liveProduct} />

        <FormField
          id="seoTitle"
          label="Tiêu đề SEO"
          error={fieldMessage(error, "seoTitle")}
          labelAction={
            <div className="flex items-center gap-2">
              <span
                className={
                  titleLen > 60
                    ? "text-xs font-semibold tabular-nums text-[var(--warn-fg)]"
                    : titleLen >= 10
                      ? "text-xs font-medium tabular-nums text-[var(--ok-fg)]"
                      : "text-xs tabular-nums text-[var(--muted)]"
                }
              >
                {titleLen}/70
              </span>
              {!readOnly && (
                <button
                  type="button"
                  disabled={pending || !currentName.trim()}
                  onClick={() =>
                    requestAutoFill("seoTitle", currentName, 70, "Tiêu đề SEO")
                  }
                  className="inline-flex h-6 items-center gap-1 rounded-[var(--radius-sm)] px-2 text-xs font-medium text-[var(--primary)] transition-colors hover:bg-[var(--primary-soft)] disabled:pointer-events-none disabled:opacity-50"
                >
                  <Sparkles size={11} aria-hidden="true" />
                  <span>Điền từ tên SP</span>
                </button>
              )}
            </div>
          }
        >
          <Input
            id="seoTitle"
            name="seoTitle"
            value={seoTitle}
            maxLength={70}
            disabled={readOnly || pending}
            invalid={Boolean(fieldMessage(error, "seoTitle"))}
            placeholder="Hiển thị trên tiêu đề kết quả Google (khuyến nghị 10–60 ký tự)"
            onChange={(event) => onTextChange("seoTitle", event.target.value)}
          />
        </FormField>

        <FormField
          id="seoDescription"
          label="Mô tả SEO"
          hint="Cần từ 50 đến 160 ký tự khi công khai sản phẩm."
          error={fieldMessage(error, "seoDescription")}
          labelAction={
            <div className="flex items-center gap-2">
              <span
                className={
                  descLen >= 50 && descLen <= 160
                    ? "text-xs font-medium tabular-nums text-[var(--ok-fg)]"
                    : descLen > 0
                      ? "text-xs font-semibold tabular-nums text-[var(--warn-fg)]"
                      : "text-xs tabular-nums text-[var(--muted)]"
                }
              >
                {descLen}/160
              </span>
              {!readOnly && (
                <button
                  type="button"
                  disabled={pending || !currentShortDescription.trim()}
                  onClick={() =>
                    requestAutoFill(
                      "seoDescription",
                      currentShortDescription,
                      160,
                      "Mô tả SEO"
                    )
                  }
                  className="inline-flex h-6 items-center gap-1 rounded-[var(--radius-sm)] px-2 text-xs font-medium text-[var(--primary)] transition-colors hover:bg-[var(--primary-soft)] disabled:pointer-events-none disabled:opacity-50"
                >
                  <Sparkles size={11} aria-hidden="true" />
                  <span>Điền từ mô tả ngắn</span>
                </button>
              )}
            </div>
          }
        >
          <Textarea
            id="seoDescription"
            name="seoDescription"
            rows={3}
            value={seoDescription}
            maxLength={160}
            disabled={readOnly || pending}
            invalid={Boolean(fieldMessage(error, "seoDescription"))}
            placeholder="Tóm tắt hấp dẫn cho đoạn mô tả hiển thị trên kết quả tìm kiếm Google…"
            onChange={(event) => onTextChange("seoDescription", event.target.value)}
          />
        </FormField>

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <FormField
            id="focusKeyword"
            label="Từ khóa trọng tâm"
            error={fieldMessage(error, "focusKeyword")}
          >
            <Input
              id="focusKeyword"
              name="focusKeyword"
              value={focusKeyword}
              disabled={readOnly || pending}
              placeholder="VD: ấm tử sa chu nê"
              invalid={Boolean(fieldMessage(error, "focusKeyword"))}
              onChange={(event) => onTextChange("focusKeyword", event.target.value)}
            />
          </FormField>

          <FormField
            id="canonicalUrl"
            label="Canonical URL"
            labelAction={
              canonicalUrl.trim() ? (
                <CopyableText
                  value={canonicalUrl.trim()}
                  label="Canonical URL"
                  variant="inline-hover"
                  displayText="Sao chép URL"
                  textClassName="text-xs font-medium text-[var(--muted)]"
                />
              ) : undefined
            }
            error={fieldMessage(error, "canonicalUrl")}
          >
            <Input
              id="canonicalUrl"
              name="canonicalUrl"
              type="url"
              value={canonicalUrl}
              disabled={readOnly || pending}
              placeholder="Để trống để dùng URL chuẩn mặc định"
              invalid={Boolean(fieldMessage(error, "canonicalUrl"))}
              onChange={(event) => onTextChange("canonicalUrl", event.target.value)}
            />
          </FormField>
        </div>

        <div className="space-y-4 rounded-[var(--radius)] border border-[var(--border-soft)] bg-[var(--canvas)]/60 p-3.5">
          <SwitchField
            id="seoKeepAfterSold"
            label="Giữ trang khi độc bản đã bán"
            description="Theo BR-SEO-21: giữ nguyên trang công khai kèm nhãn đã bán để bảo toàn thứ hạng tìm kiếm thay vì ẩn."
            checked={seoKeepAfterSold}
            disabled={readOnly || pending}
            onChange={onKeepAfterSoldChange}
          />

          <div className="border-t border-[var(--border-soft)] pt-3.5">
            <SwitchField
              id="robotsNoindex"
              tone="warn"
              label="Noindex thủ công"
              description="Theo BR-SEO-34: gắn thẻ noindex để công cụ tìm kiếm không lập chỉ mục trang sản phẩm này."
              checked={robotsNoindex}
              disabled={readOnly || pending}
              onChange={onRobotsNoindexChange}
            />
          </div>

          {requiresReason && (
            <div className="border-t border-[var(--border-soft)] pt-3.5">
              <FormField
                id="noindexReason"
                label="Lý do noindex"
                required
                error={fieldMessage(error, "noindexReason")}
              >
                <Textarea
                  id="noindexReason"
                  name="noindexReason"
                  rows={2}
                  required
                  value={noindexReason}
                  disabled={readOnly || pending}
                  invalid={Boolean(fieldMessage(error, "noindexReason"))}
                  placeholder="Ghi rõ lý do bật noindex thủ công (bắt buộc theo BR-SEO-34)…"
                  onChange={(event) => onTextChange("noindexReason", event.target.value)}
                />
              </FormField>
            </div>
          )}
        </div>

        <div className="border-t border-[var(--border-soft)] pt-4">
          <MediaPicker
            label="Ảnh chia sẻ MXH (OG)"
            value={ogMediaId}
            selectedLabel={ogMediaLabel || (ogMediaId ? "Ảnh OG đã chọn" : undefined)}
            selectedUrl={ogMediaUrl ?? undefined}
            disabled={readOnly || pending}
            onChange={(nextId) => onOgMediaChange(nextId)}
            onPick={(asset) =>
              onOgMediaChange(asset.id, {
                url: asset.url,
                defaultAlt: asset.defaultAlt
              })
            }
          />
        </div>
      </SectionCardBody>

      <ConfirmDialog
        open={Boolean(confirmAutoFill)}
        onOpenChange={(open) => {
          if (!open) setConfirmAutoFill(null);
        }}
        title={`Thay thế ${confirmAutoFill?.label ?? "nội dung SEO"}?`}
        description="Nội dung hiện tại sẽ được thay bằng nội dung đề xuất từ thông tin sản phẩm."
        confirmLabel="Thay thế"
        onConfirm={() => {
          if (confirmAutoFill) {
            onTextChange(confirmAutoFill.key, confirmAutoFill.suggestion);
          }
          setConfirmAutoFill(null);
        }}
      />
    </SectionCard>
  );
});
