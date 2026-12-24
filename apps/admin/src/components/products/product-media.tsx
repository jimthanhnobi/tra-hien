"use client";

import { memo, useMemo, useRef, useState } from "react";
import type { components } from "@teapremium/api-client";
import {
  ArrowLeft,
  ArrowRight,
  Image as ImageIcon,
  Loader2,
  Pencil,
  Plus,
  Sparkles,
  Star,
  Trash2,
  TriangleAlert,
  Upload
} from "lucide-react";
import { cn } from "../../lib/cn";
import {
  COVER_MIN_SHORT_EDGE_PX,
  RECOMMENDED_ALT_MAX,
  buildRecommendedAltTemplate,
  getProductImageWarnings,
  toPositiveDim
} from "../../lib/product-image-seo";
import type { Product, ProductImage } from "../../lib/products-api";
import { MediaPicker } from "../catalog/media-picker";
import {
  Alert,
  Badge,
  Button,
  ConfirmDialog,
  EmptyState,
  FormErrorBanner,
  FormField,
  Modal,
  SectionCard,
  SectionCardBody,
  SectionCardHeader,
  Select,
  SwitchField,
  Textarea,
  useToast,
  type SelectOption
} from "../ui/index";
import { fieldMessage, inputError } from "./product-fields";

type Asset = components["schemas"]["AssetView"];

export interface ProductImageSaveData {
  assetId: string;
  altText: string;
  variantId: string | null;
  makeCover: boolean;
}

function isSafeImageUrl(url?: string | null): url is string {
  return Boolean(url && !url.includes("\\") && (/^(?:https:\/\/|blob:)/i.test(url) || /^\/(?!\/)/.test(url)));
}

function SquarePhoto({ url, alt }: { url?: string | null; alt?: string }) {
  const [failedUrl, setFailedUrl] = useState<string>();
  const valid = isSafeImageUrl(url) && url !== failedUrl;
  if (!valid) {
    return (
      <div
        aria-hidden="true"
        className="flex h-full w-full items-center justify-center bg-[var(--canvas)] text-[var(--faint)]"
      >
        <ImageIcon size={28} strokeWidth={1.5} />
      </div>
    );
  }
  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img
      src={url}
      alt={alt ?? ""}
      referrerPolicy="no-referrer"
      onError={() => setFailedUrl(url)}
      className="h-full w-full object-cover"
    />
  );
}

export interface ProductImagesProps {
  product: Product;
  disabled: boolean;
  editable: boolean;
  onAttach: () => void;
  onEdit: (image: ProductImage) => void;
  onCover: (id: string) => void;
  onRemove: (id: string) => void;
  onOrder: (ids: string[]) => void;
  /** Files picked for a product that does not exist yet: nothing is stored, so removing needs no question. */
  local?: boolean;
}

export const ProductImages = memo(function ProductImages({
  product,
  disabled,
  editable,
  onAttach,
  onEdit,
  onCover,
  onRemove,
  onOrder,
  local = false
}: ProductImagesProps) {
  const [removeTarget, setRemoveTarget] = useState<ProductImage | null>(null);

  const images = useMemo(
    () =>
      [...(product.media ?? [])].sort(
        (a, b) => Number(a.sortOrder ?? 0) - Number(b.sortOrder ?? 0)
      ),
    [product.media]
  );

  const warningCount = useMemo(
    () => images.reduce((acc, img) => acc + getProductImageWarnings(img, images).length, 0),
    [images]
  );

  function move(index: number, offset: number) {
    const ids = images.map((image) => image.id!);
    [ids[index], ids[index + offset]] = [ids[index + offset], ids[index]];
    onOrder(ids);
  }

  return (
    <SectionCard id="section-media" className="scroll-mt-28">
      <SectionCardHeader>
        <div className="flex flex-wrap items-center gap-2">
          <h2
            id="media.cover.altText"
            tabIndex={-1}
            className="text-[15px] font-semibold text-[var(--fg)]"
          >
            Ảnh sản phẩm
          </h2>
          <Badge tone="neu" className="tabular-nums">
            {images.length}
          </Badge>
          {warningCount > 0 && (
            <Badge tone="warn" className="tabular-nums">
              {warningCount} lưu ý SEO ảnh
            </Badge>
          )}
        </div>

        {editable && (
          <Button variant="outline" size="sm" disabled={disabled} onClick={onAttach}>
            <Plus size={14} aria-hidden="true" />
            <span>Thêm ảnh</span>
          </Button>
        )}
      </SectionCardHeader>

      <SectionCardBody>
        {images.length === 0 ? (
          <EmptyState
            icon={<ImageIcon size={20} />}
            title="Sản phẩm chưa có ảnh"
            description="Thêm ảnh bìa (cạnh ngắn tối thiểu 500 px) và văn bản thay thế (ALT) để sản phẩm đạt chuẩn hiển thị và SEO."
            className="border-dashed py-8 shadow-none"
            action={
              editable ? (
                <Button variant="primary" size="sm" disabled={disabled} onClick={onAttach}>
                  <Plus size={14} aria-hidden="true" />
                  <span>Thêm ảnh đầu tiên</span>
                </Button>
              ) : undefined
            }
          />
        ) : (
          <ol className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
            {images.map((image, index) => {
              const variant = product.variants?.find((item) => item.id === image.variantId);
              const width = toPositiveDim(image.width);
              const height = toPositiveDim(image.height);
              const warnings = getProductImageWarnings(image, images);
              const smallCover =
                Boolean(image.isCover) &&
                width !== null &&
                height !== null &&
                Math.min(width, height) < COVER_MIN_SHORT_EDGE_PX;
              const missingAlt = !image.altText?.trim();

              return (
                <li
                  key={image.id}
                  className={cn(
                    "flex flex-col overflow-hidden rounded-[var(--radius)] border bg-[var(--bg)] shadow-[var(--shadow-xs)] transition-colors",
                    image.isCover
                      ? "border-[var(--primary-border)] ring-1 ring-[var(--primary-soft)]"
                      : "border-[var(--border)]"
                  )}
                >
                  <div className="relative aspect-square w-full overflow-hidden bg-[var(--canvas)]">
                    <SquarePhoto url={image.url} alt={image.altText || product.name} />

                    <div className="pointer-events-none absolute inset-x-2 top-2 flex items-start justify-between gap-1">
                      {image.isCover ? (
                        <span className="inline-flex h-5 items-center rounded-full bg-[var(--primary)] px-2 text-[10.5px] font-semibold text-white shadow-xs">
                          Ảnh bìa
                        </span>
                      ) : (
                        <span className="inline-flex h-5 items-center rounded-full bg-[var(--fg)]/65 px-2 text-[10.5px] font-semibold text-white tabular-nums backdrop-blur-[2px]">
                          #{index + 1}
                        </span>
                      )}

                      {width && height && (
                        <span
                          className={cn(
                            "inline-flex h-5 items-center rounded-full px-1.5 text-[10px] font-semibold tabular-nums backdrop-blur-[2px]",
                            smallCover
                              ? "bg-[var(--warn-bg)]/95 text-[var(--warn-fg)]"
                              : "bg-[var(--fg)]/65 text-white"
                          )}
                        >
                          {width}×{height}
                        </span>
                      )}
                    </div>
                  </div>

                  <div className="flex flex-1 flex-col gap-1.5 p-2.5">
                    <p
                      title={image.altText || "Thiếu ALT"}
                      className={cn(
                        "line-clamp-2 text-xs leading-snug",
                        missingAlt
                          ? "font-semibold text-[var(--bad-fg)]"
                          : "font-medium text-[var(--fg)]"
                      )}
                    >
                      {image.altText?.trim() || "Thiếu ALT"}
                    </p>

                    <div className="flex flex-wrap items-center gap-1">
                      {local ? null : variant ? (
                        <Badge tone="neu" className="max-w-full truncate px-1.5 py-0 text-[10.5px]">
                          {variant.name || variant.sku}
                        </Badge>
                      ) : (
                        <span className="text-[11px] text-[var(--faint)]">Ảnh dùng chung</span>
                      )}
                    </div>

                    {warnings.length > 0 && (
                      <ul
                        aria-label="Cảnh báo SEO ảnh"
                        className="mt-auto space-y-1 rounded-[var(--radius-sm)] bg-[var(--warn-bg)]/70 p-1.5 text-[11px] leading-snug text-[var(--warn-fg)]"
                      >
                        {warnings.map((warning) => (
                          <li key={warning} className="flex items-start gap-1">
                            <TriangleAlert
                              size={11}
                              aria-hidden="true"
                              className="mt-0.5 shrink-0"
                            />
                            <span>{warning}</span>
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>

                  {editable && image.id && (
                    <div className="flex flex-wrap items-center justify-between gap-1 border-t border-[var(--border-soft)] bg-[var(--canvas)]/60 px-2 py-1.5">
                      <div className="flex items-center gap-0.5">
                        <Button
                          variant="ghost"
                          size="icon-sm"
                          aria-label={`Đưa ảnh ${index + 1} lên`}
                          title="Chuyển sang trái"
                          disabled={disabled || index === 0}
                          onClick={() => move(index, -1)}
                        >
                          <ArrowLeft size={13} aria-hidden="true" />
                        </Button>
                        <Button
                          variant="ghost"
                          size="icon-sm"
                          aria-label={`Đưa ảnh ${index + 1} xuống`}
                          title="Chuyển sang phải"
                          disabled={disabled || index === images.length - 1}
                          onClick={() => move(index, 1)}
                        >
                          <ArrowRight size={13} aria-hidden="true" />
                        </Button>
                      </div>

                      <div className="flex items-center gap-1">
                        {!image.isCover && (
                          <button
                            type="button"
                            disabled={disabled}
                            title="Đặt làm ảnh bìa"
                            onClick={() => onCover(image.id!)}
                            className="inline-flex h-6 items-center gap-1 rounded-[var(--radius-sm)] px-1.5 text-[11px] font-medium text-[var(--primary)] transition-colors hover:bg-[var(--primary-soft)] disabled:pointer-events-none disabled:opacity-50"
                          >
                            <Star size={11} aria-hidden="true" />
                            <span>Đặt bìa</span>
                          </button>
                        )}
                        <Button
                          variant="ghost"
                          size="icon-sm"
                          disabled={disabled}
                          aria-label={`Sửa ảnh ${index + 1}`}
                          title="Sửa ALT và biến thể"
                          onClick={() => onEdit(image)}
                        >
                          <Pencil size={13} aria-hidden="true" />
                        </Button>
                        <Button
                          variant="ghost"
                          size="icon-sm"
                          disabled={disabled}
                          aria-label={`Gỡ ảnh ${index + 1}`}
                          title="Gỡ ảnh khỏi sản phẩm"
                          onClick={() => (local ? onRemove(image.id!) : setRemoveTarget(image))}
                          className="text-[var(--muted)] hover:text-[var(--bad-fg)]"
                        >
                          <Trash2 size={13} aria-hidden="true" />
                        </Button>
                      </div>
                    </div>
                  )}
                </li>
              );
            })}
          </ol>
        )}
      </SectionCardBody>

      <ConfirmDialog
        open={Boolean(removeTarget)}
        onOpenChange={(open) => {
          if (!open) setRemoveTarget(null);
        }}
        title="Gỡ ảnh khỏi sản phẩm?"
        description="Ảnh sẽ được gỡ khỏi sản phẩm này nhưng vẫn được lưu trong thư viện ảnh công khai để tái sử dụng."
        confirmLabel="Gỡ ảnh"
        tone="danger"
        busy={disabled}
        onConfirm={() => {
          const targetId = removeTarget?.id;
          setRemoveTarget(null);
          if (targetId) onRemove(targetId);
        }}
      />
    </SectionCard>
  );
});

export interface ProductImageDrawerProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  product: Product;
  image?: ProductImage;
  materialName?: string | null;
  pending: boolean;
  stale: boolean;
  failure: unknown;
  onDiscardAndReload: () => void;
  upload: (file: File) => Promise<Asset | undefined>;
  save: (body: ProductImageSaveData) => Promise<unknown>;
}

export function ProductImageDrawer({
  open,
  onOpenChange,
  product,
  image,
  materialName,
  pending,
  stale,
  failure,
  onDiscardAndReload,
  upload,
  save
}: ProductImageDrawerProps) {
  const toast = useToast();
  const [assetId, setAssetId] = useState(image?.assetId ?? "");
  const [asset, setAsset] = useState<Asset>();
  const [altText, setAltText] = useState(image?.altText ?? "");
  const [variantId, setVariantId] = useState(image?.variantId ?? "");
  const [makeCover, setMakeCover] = useState(
    image ? Boolean(image.isCover) : (product.media?.length ?? 0) === 0
  );
  const [file, setFile] = useState<File>();
  const [uploading, setUploading] = useState(false);
  const [localError, setLocalError] = useState<unknown>();
  const fileChooser = useRef<HTMLInputElement>(null);

  const attachedIds = useMemo(
    () => product.media?.flatMap((value) => (value.assetId ? [value.assetId] : [])) ?? [],
    [product.media]
  );

  const previewUrl = asset?.url ?? image?.url ?? null;
  const activeWidth = toPositiveDim(asset?.width ?? image?.width);
  const activeHeight = toPositiveDim(asset?.height ?? image?.height);
  const isAlreadyCover = Boolean(image?.isCover);
  const isFirstImage = !image && (product.media?.length ?? 0) === 0;
  const willBeCover = isAlreadyCover || isFirstImage || makeCover;
  const altTemplate = buildRecommendedAltTemplate(product.name, materialName);
  const altLength = altText.trim().length;
  const warnings = useMemo(
    () =>
      getProductImageWarnings(
        {
          id: image?.id,
          isCover: willBeCover,
          altText,
          width: activeWidth,
          height: activeHeight
        },
        product.media ?? []
      ),
    [image?.id, willBeCover, altText, activeWidth, activeHeight, product.media]
  );

  const variantOptions = useMemo<SelectOption[]>(() => {
    const items: SelectOption[] = [{ value: "", label: "Dùng chung cho sản phẩm" }];
    for (const variant of product.variants ?? []) {
      if (!variant.id) continue;
      items.push({
        value: variant.id,
        label: variant.name ? variant.name : (variant.sku ?? variant.id),
        description: variant.name ? (variant.sku ?? undefined) : undefined
      });
    }
    return items;
  }, [product.variants]);

  const activeError = localError ?? failure;
  const busy = pending || uploading;
  const formId = "product-image-drawer-form";

  function handleSelectAsset(media: Asset) {
    setAssetId(media.id);
    setAsset(media);
    if (!altText.trim() && media.defaultAlt) {
      setAltText(media.defaultAlt);
    }
    setLocalError(undefined);
  }

  async function handleUpload() {
    if (!file || busy || stale) return;
    setUploading(true);
    setLocalError(undefined);
    try {
      const completed = await upload(file);
      if (completed) {
        handleSelectAsset(completed);
        setFile(undefined);
        if (fileChooser.current) fileChooser.current.value = "";
        toast.success(
          "Đã tải ảnh lên",
          "Kiểm tra mô tả ALT và nhấn Gắn ảnh để lưu vào sản phẩm."
        );
      }
    } catch (error) {
      setLocalError(error);
    } finally {
      setUploading(false);
    }
  }

  async function handleSubmit(event: React.FormEvent) {
    event.preventDefault();
    if (busy || stale || !assetId) return;
    setLocalError(undefined);
    const alt = altText.trim();
    if (alt.length < 3 || alt.length > 200) {
      setLocalError(inputError("altText", "ALT cần từ 3 đến 200 ký tự."));
      return;
    }
    try {
      await save({
        assetId,
        altText: alt,
        variantId: variantId || null,
        makeCover: !isAlreadyCover && !isFirstImage && makeCover
      });
    } catch (error) {
      setLocalError(error);
    }
  }

  return (
    <Modal
      open={open}
      onOpenChange={(nextOpen) => {
        if (busy) return;
        onOpenChange(nextOpen);
      }}
      title={image ? "Sửa ảnh sản phẩm" : "Thêm ảnh sản phẩm"}
      subtitle={
        image
          ? "Cập nhật văn bản thay thế (ALT), biến thể gắn kết hoặc ảnh bìa."
          : "Tải ảnh mới lên hoặc chọn ảnh sẵn có trong thư viện công khai."
      }
      badge={willBeCover ? <Badge tone="primary">Ảnh bìa</Badge> : undefined}
      size="lg"
      footer={
        <>
          <Button
            variant="outline"
            size="md"
            disabled={busy}
            onClick={() => onOpenChange(false)}
          >
            Hủy
          </Button>
          <Button
            type="submit"
            form={formId}
            variant="primary"
            size="md"
            disabled={!assetId || busy || stale}
          >
            {pending && <Loader2 size={14} className="animate-spin" aria-hidden="true" />}
            <span>{pending ? "Đang lưu…" : image ? "Lưu ảnh" : "Gắn ảnh"}</span>
          </Button>
        </>
      }
    >
      <form id={formId} onSubmit={(event) => void handleSubmit(event)} className="space-y-5">
        {Boolean(activeError) && (
          <FormErrorBanner
            error={activeError}
            onReload={stale ? onDiscardAndReload : undefined}
            reloadLabel="Bỏ thay đổi và tải phiên bản mới"
          />
        )}

        {assetId && (
          <div className="flex items-center gap-3.5 rounded-[var(--radius)] border border-[var(--border)] bg-[var(--canvas)]/60 p-3">
            <div className="h-20 w-20 shrink-0 overflow-hidden rounded-[var(--radius-md)] border border-[var(--border)] bg-[var(--bg)]">
              <SquarePhoto url={previewUrl} alt={altText || product.name} />
            </div>
            <div className="min-w-0 flex-1 space-y-1">
              <p className="truncate text-[13px] font-semibold text-[var(--fg)]">
                {asset?.defaultAlt || altText || "Ảnh sản phẩm đã chọn"}
              </p>
              {activeWidth && activeHeight ? (
                <p className="text-xs text-[var(--muted)] tabular-nums">
                  Kích thước: {activeWidth} × {activeHeight} px
                </p>
              ) : (
                <p className="text-xs text-[var(--faint)]">Đang chờ thông tin kích thước ảnh</p>
              )}
              {asset && (
                <Badge tone="ok" className="text-[10.5px]">
                  Ảnh đã sẵn sàng để gắn
                </Badge>
              )}
            </div>
          </div>
        )}

        {!image && (
          <div className="space-y-4">
            <div className="space-y-2.5 rounded-[var(--radius)] border border-dashed border-[var(--border)] bg-[var(--canvas)]/60 p-3.5">
              <div className="flex items-center gap-2 text-[13px] font-medium text-[var(--fg)]">
                <Upload size={15} aria-hidden="true" className="text-[var(--primary)]" />
                <span>Tải tệp ảnh mới lên</span>
              </div>
              <p className="text-xs text-[var(--muted)]">
                Hỗ trợ JPEG, PNG, WebP, AVIF (tối đa 15 MiB). Ảnh bìa cần cạnh ngắn từ 500 px, đẹp nhất từ 1200 px.
              </p>
              <div className="flex flex-wrap items-center gap-2">
                <input
                  ref={fileChooser}
                  type="file"
                  aria-label="Tệp ảnh mới"
                  accept="image/jpeg,image/png,image/webp,image/avif"
                  disabled={busy || stale}
                  onChange={(event) => {
                    const selected = event.target.files?.[0];
                    setFile(selected);
                    setLocalError(undefined);
                  }}
                  className="block min-w-0 flex-1 text-xs text-[var(--fg-2)] file:mr-2.5 file:rounded-[var(--radius-md)] file:border file:border-[var(--border)] file:bg-[var(--bg)] file:px-2.5 file:py-1.5 file:text-xs file:font-medium file:text-[var(--fg)] hover:file:bg-[var(--accent)]"
                />
                <Button
                  variant="outline"
                  size="sm"
                  disabled={!file || busy || stale}
                  onClick={() => void handleUpload()}
                >
                  {uploading ? (
                    <Loader2 size={13} className="animate-spin" aria-hidden="true" />
                  ) : (
                    <Upload size={13} aria-hidden="true" />
                  )}
                  <span>{uploading ? "Đang tải lên…" : "Tải ảnh lên"}</span>
                </Button>
              </div>
            </div>

            <MediaPicker
              value={assetId}
              label="Hoặc chọn từ thư viện ảnh công khai"
              selectedLabel={asset?.defaultAlt || "Ảnh công khai"}
              selectedUrl={asset?.url ?? undefined}
              hideIds={attachedIds}
              disabled={busy || stale}
              onChange={(nextId) => {
                setAssetId(nextId);
                if (!nextId) setAsset(undefined);
              }}
              onPick={handleSelectAsset}
            />
          </div>
        )}

        <div className="space-y-2.5">
          <FormField
            id="image-altText"
            label="Văn bản thay thế (ALT)"
            required
            error={fieldMessage(activeError, "altText")}
            labelAction={
              <Badge
                tone={
                  altLength < 3
                    ? "bad"
                    : altLength > RECOMMENDED_ALT_MAX
                      ? "warn"
                      : "ok"
                }
                className="px-1.5 py-0 text-[10.5px] tabular-nums"
              >
                {altLength}/{RECOMMENDED_ALT_MAX}
              </Badge>
            }
          >
            <Textarea
              id="image-altText"
              rows={2}
              required
              minLength={3}
              maxLength={200}
              value={altText}
              disabled={busy}
              invalid={Boolean(fieldMessage(activeError, "altText"))}
              placeholder="Mô tả rõ sản phẩm, chất liệu và góc chụp…"
              onChange={(event) => {
                setAltText(event.target.value);
                setLocalError(undefined);
              }}
            />
          </FormField>

          <div className="flex flex-wrap items-center justify-between gap-2 rounded-[var(--radius-sm)] bg-[var(--canvas)] px-2.5 py-2 text-xs text-[var(--muted)]">
            <span className="min-w-0 flex-1 break-words">
              Mẫu gợi ý:{" "}
              <code className="rounded bg-[var(--accent)] px-1 py-0.5 font-mono text-[11px] text-[var(--fg)]">
                {altTemplate}
              </code>
            </span>
            <Button
              variant="ghost"
              size="sm"
              disabled={busy}
              onClick={() => {
                setAltText(altTemplate);
                setLocalError(undefined);
              }}
              className="shrink-0 text-[var(--primary)] hover:bg-[var(--primary-soft)]"
            >
              <Sparkles size={12} aria-hidden="true" />
              <span>Điền mẫu ALT gợi ý</span>
            </Button>
          </div>

          {warnings.length > 0 && (
            <Alert tone="warn" role="status" title="Lưu ý SEO ảnh (BR-SEO-83/84)">
              <ul className="list-disc space-y-0.5 pl-4 text-xs">
                {warnings.map((warning) => (
                  <li key={warning}>{warning}</li>
                ))}
              </ul>
            </Alert>
          )}
        </div>

        <FormField id="image-variantId" label="Ảnh cho biến thể">
          <Select
            id="image-variantId"
            ariaLabel="Ảnh cho biến thể"
            value={variantId}
            onValueChange={setVariantId}
            options={variantOptions}
            placeholder="Dùng chung cho sản phẩm"
            searchable="auto"
            disabled={busy}
          />
        </FormField>

        <div className="rounded-[var(--radius)] border border-[var(--border-soft)] bg-[var(--canvas)]/60 p-3">
          <SwitchField
            id="image-makeCover"
            label="Đặt làm ảnh bìa"
            description={
              isAlreadyCover
                ? "Đây đang là ảnh bìa hiện tại của sản phẩm."
                : isFirstImage
                  ? "Ảnh đầu tiên sẽ tự động được đặt làm ảnh bìa."
                  : "Hiển thị ảnh này làm ảnh đại diện chính của sản phẩm trên gian hàng và thẻ chia sẻ."
            }
            checked={willBeCover}
            disabled={busy || isAlreadyCover || isFirstImage}
            onChange={setMakeCover}
          />
        </div>
      </form>
    </Modal>
  );
}
