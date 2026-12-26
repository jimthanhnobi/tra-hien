"use client";

import { useId, useState } from "react";
import { keepPreviousData, useMutation, useQuery } from "@tanstack/react-query";
import type { Editor } from "@tiptap/react";
import type { components } from "@teapremium/api-client";
import {
  ChevronLeft,
  ChevronRight,
  FolderSearch,
  ImagePlus,
  Link2,
  Link2Off,
  PackagePlus,
  Plus,
  Search,
  Trash2,
  Upload,
  X
} from "lucide-react";
import { CatalogApi } from "../../lib/catalog-api";
import { ProductsApi } from "../../lib/products-api";
import { MediaPicker } from "../catalog/media-picker";
import { useAdmin } from "../providers";
import {
  Badge,
  Button,
  EmptyState,
  FormErrorBanner,
  FormField,
  InlineLoading,
  Input,
  Modal,
  Select,
  buttonClassName,
  useToast,
  type SelectOption
} from "../ui/index";
import { required } from "./content-utils";

type Asset = components["schemas"]["AssetView"];
type Reference = components["schemas"]["ArticleReference"];

const referenceTypes = {
  material: "Chất liệu",
  artisan: "Nghệ nhân",
  category: "Danh mục sản phẩm",
  product_type: "Loại sản phẩm"
} as const;

const REFERENCE_TYPE_OPTIONS: readonly SelectOption[] = Object.entries(referenceTypes).map(
  ([value, label]) => ({ value, label })
);

function isId(value: string) {
  return /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(value.trim());
}

/** Mục và đường dẫn của nội dung đang soạn, để ảnh tải lên nằm đúng thư mục trên kho. */
export type UploadPlace = { folder: "bai-viet" | "trang" | "tac-gia" | "chu-de"; slug: string };

function uploadTarget(place?: UploadPlace) {
  const slug = place?.slug.trim() ?? "";
  return place && slug.length <= 80 && /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug) ? { folder: place.folder, slugHint: slug } : {};
}

function useUpload(onSuccess: (asset: Asset) => void, place?: UploadPlace) {
  const { api } = useAdmin();
  const toast = useToast();
  return useMutation({
    mutationFn: (file: File) =>
      new ProductsApi(api).upload(file, uploadTarget(place), fetch, "content"),
    onSuccess: (asset) => {
      toast.success("Đã tải ảnh lên thư viện.");
      onSuccess(asset);
    }
  });
}

export function AssetField({
  title,
  value,
  onChange,
  canReadCatalog,
  uploadTo,
  disabled = false,
  removable = true
}: {
  title: string;
  value: string;
  onChange: (id: string, alt?: string) => void;
  canReadCatalog: boolean;
  uploadTo?: UploadPlace;
  disabled?: boolean;
  removable?: boolean;
}) {
  const inputId = useId();
  const upload = useUpload((asset) => onChange(asset.id, asset.defaultAlt ?? undefined), uploadTo);

  return (
    <section aria-label={title} className="min-w-0 space-y-2.5">
      {canReadCatalog ? (
        <MediaPicker
          label={title}
          value={value}
          disabled={disabled || upload.isPending}
          removable={removable}
          onChange={(id) => {
            if (!id) onChange("");
          }}
          onPick={(asset) => onChange(asset.id, asset.defaultAlt ?? undefined)}
        />
      ) : (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-[var(--radius)] border border-[var(--border)] bg-[var(--canvas)]/60 px-3 py-2.5">
          <div className="min-w-0">
            <p className="text-[13px] font-medium text-[var(--fg)]">{title}</p>
            <p className="text-xs text-[var(--muted)]">
              {value ? `Đã chọn ảnh (${value.slice(0, 8)}…)` : "Chưa chọn ảnh"}
            </p>
          </div>
          {value && removable && (
            <Button
              variant="ghost"
              size="sm"
              disabled={disabled || upload.isPending}
              onClick={() => onChange("")}
            >
              <Trash2 size={13} aria-hidden="true" className="text-[var(--bad-fg)]" />
              <span className="text-[var(--bad-fg)]">Bỏ ảnh</span>
            </Button>
          )}
        </div>
      )}

      <div className="flex flex-wrap items-center gap-2">
        <label
          htmlFor={inputId}
          className={buttonClassName({
            variant: "outline",
            size: "sm",
            className:
              disabled || upload.isPending
                ? "pointer-events-none opacity-50"
                : "cursor-pointer"
          })}
        >
          <Upload size={13} aria-hidden="true" />
          <span>Tải {title.toLowerCase()}</span>
          <input
            id={inputId}
            type="file"
            accept="image/jpeg,image/png,image/webp,image/avif"
            disabled={disabled || upload.isPending}
            className="sr-only"
            onChange={(event) => {
              const file = event.target.files?.[0];
              if (file) upload.mutate(file);
              event.currentTarget.value = "";
            }}
          />
        </label>
        {upload.isPending && <InlineLoading label="Đang tải ảnh…" className="py-0" />}
      </div>

      {upload.error && <FormErrorBanner error={upload.error} />}
    </section>
  );
}

export function RichTools({
  editor,
  cards,
  canReadCatalog,
  uploadTo
}: {
  editor: Editor;
  cards: boolean;
  canReadCatalog: boolean;
  uploadTo?: UploadPlace;
}) {
  const { api } = useAdmin();
  const toast = useToast();
  const uploadInputId = useId();
  const [product, setProduct] = useState("");
  const [search, setSearch] = useState("");
  const [href, setHref] = useState("");
  const [alt, setAlt] = useState("");
  const [media, setMedia] = useState<Asset>();
  const upload = useUpload(setMedia, uploadTo);

  const products = useQuery({
    queryKey: ["content", "product-options", search],
    enabled: cards && canReadCatalog && search.trim().length >= 2,
    staleTime: 30_000,
    refetchOnWindowFocus: false,
    queryFn: ({ signal }) =>
      new CatalogApi(api).searchProducts(
        { page: 1, pageSize: 10, q: search.trim(), status: "active" },
        signal
      )
  });

  function insertCard() {
    const trimmed = product.trim();
    if (!isId(trimmed)) return;
    const position = editor.state.selection.$to;
    const end = position.depth > 0 ? position.after(1) : position.pos;
    editor.chain().insertContentAt(end, { type: "productCard", attrs: { productId: trimmed } }).focus().run();
    setProduct("");
    toast.success("Đã chèn thẻ sản phẩm vào nội dung.");
  }

  const validHref = Boolean(href && /^(https?:\/\/|\/(?!\/)|#)/i.test(href));

  return (
    <div className="min-w-0 space-y-2.5 py-1">
      {/* Link tools */}
      <div className="flex flex-wrap items-end gap-2">
        <div className="min-w-[200px] flex-1">
          <FormField id={`${uploadInputId}-href`} label="Địa chỉ liên kết">
            <Input
              id={`${uploadInputId}-href`}
              size="sm"
              value={href}
              onChange={(event) => setHref(event.target.value)}
              placeholder="https://... hoặc /kien-thuc/..."
            />
          </FormField>
        </div>
        <Button
          variant="outline"
          size="sm"
          disabled={!validHref}
          onMouseDown={(event) => event.preventDefault()}
          onClick={() => {
            editor.chain().focus().setLink({ href }).run();
            toast.success("Đã gắn liên kết.");
          }}
        >
          <Link2 size={13} aria-hidden="true" />
          <span>Gắn liên kết</span>
        </Button>
        <Button
          variant="ghost"
          size="sm"
          onMouseDown={(event) => event.preventDefault()}
          onClick={() => editor.chain().focus().unsetLink().run()}
        >
          <Link2Off size={13} aria-hidden="true" />
          <span>Bỏ liên kết</span>
        </Button>
      </div>

      {/* Image insertion tools */}
      <div className="space-y-2 border-t border-[var(--border-soft)] pt-2">
        <div className="flex flex-wrap items-center gap-2">
          <label
            htmlFor={uploadInputId}
            className={buttonClassName({
              variant: "outline",
              size: "sm",
              className: upload.isPending
                ? "pointer-events-none opacity-50"
                : "cursor-pointer"
            })}
          >
            <Upload size={13} aria-hidden="true" />
            <span>Tải ảnh nội dung</span>
            <input
              id={uploadInputId}
              type="file"
              accept="image/jpeg,image/png,image/webp,image/avif"
              disabled={upload.isPending}
              className="sr-only"
              onChange={(event) => {
                const file = event.target.files?.[0];
                if (file) upload.mutate(file);
                event.currentTarget.value = "";
              }}
            />
          </label>
          {upload.isPending && <InlineLoading label="Đang tải ảnh…" className="py-0" />}
        </div>

        {upload.error && <FormErrorBanner error={upload.error} />}

        {canReadCatalog && (
          <MediaPicker
            label="Chọn ảnh nội dung"
            value={media?.id ?? ""}
            onChange={(id) => {
              if (!id) setMedia(undefined);
            }}
            onPick={(asset) => {
              setMedia(asset);
              if (asset.defaultAlt && !alt) {
                setAlt(asset.defaultAlt);
              }
            }}
          />
        )}

        {media && (
          <div className="flex flex-wrap items-end gap-2 rounded-[var(--radius-md)] border border-[var(--border)] bg-[var(--bg)] p-2.5">
            <div className="min-w-[200px] flex-1">
              <FormField id={`${uploadInputId}-alt`} label="Mô tả ảnh nội dung">
                <Input
                  id={`${uploadInputId}-alt`}
                  size="sm"
                  value={alt}
                  maxLength={125}
                  onChange={(event) => setAlt(event.target.value)}
                  placeholder="Nhập mô tả ALT ngắn gọn cho ảnh"
                />
              </FormField>
            </div>
            <Button
              variant="primary"
              size="sm"
              onClick={() => {
                editor.chain().focus().setImage({ src: media.url, alt }).run();
                setMedia(undefined);
                setAlt("");
                toast.success("Đã chèn ảnh vào nội dung.");
              }}
            >
              <ImagePlus size={13} aria-hidden="true" />
              <span>Chèn ảnh</span>
            </Button>
          </div>
        )}
      </div>

      {/* Product card insertion tools */}
      {cards && (
        <div className="space-y-2 border-t border-[var(--border-soft)] pt-2">
          {canReadCatalog && (
            <div className="space-y-1.5">
              <FormField id={`${uploadInputId}-search`} label="Tìm sản phẩm">
                <Input
                  id={`${uploadInputId}-search`}
                  type="search"
                  size="sm"
                  value={search}
                  leadingIcon={<Search size={13} />}
                  placeholder="Gõ tối thiểu 2 ký tự để tìm sản phẩm đang bán…"
                  onChange={(event) => setSearch(event.target.value)}
                />
              </FormField>
              {products.error && <FormErrorBanner error={products.error} />}
              {products.data && products.data.items.length > 0 && (
                <div className="flex flex-wrap gap-1.5">
                  {products.data.items.map(
                    (item) =>
                      item.id && (
                        <Button
                          key={item.id}
                          variant={product === item.id ? "primary" : "outline"}
                          size="sm"
                          onClick={() => setProduct(item.id!)}
                        >
                          <span className="max-w-[200px] truncate">{item.name}</span>
                        </Button>
                      )
                  )}
                </div>
              )}
            </div>
          )}

          <div className="flex flex-wrap items-end gap-2">
            <div className="min-w-[220px] flex-1">
              <FormField id={`${uploadInputId}-product`} label="Mã sản phẩm">
                <Input
                  id={`${uploadInputId}-product`}
                  size="sm"
                  value={product}
                  onChange={(event) => setProduct(event.target.value)}
                  placeholder="Dán mã sản phẩm hoặc bấm chọn"
                  className="font-mono"
                />
              </FormField>
            </div>
            <Button
              variant="outline"
              size="sm"
              disabled={!isId(product)}
              onClick={insertCard}
            >
              <PackagePlus size={13} aria-hidden="true" />
              <span>Chèn thẻ sản phẩm</span>
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}

export function ReferenceFields({
  value,
  onChange,
  canReadCatalog,
  disabled = false
}: {
  value: Reference[];
  onChange: (items: Reference[]) => void;
  canReadCatalog: boolean;
  disabled?: boolean;
}) {
  const { api } = useAdmin();
  const fieldId = useId();
  const [type, setType] = useState<keyof typeof referenceTypes>("material");
  const [id, setId] = useState("");
  const [open, setOpen] = useState(false);
  const [page, setPage] = useState(1);
  const [resolvedNames, setResolvedNames] = useState<Record<string, string>>({});

  const options = useQuery({
    queryKey: ["content", "reference", type, page],
    enabled: canReadCatalog && open,
    placeholderData: keepPreviousData,
    staleTime: 60_000,
    refetchOnWindowFocus: false,
    queryFn: async ({ signal }) => {
      const catalog = new CatalogApi(api);
      const query = { page, pageSize: 20 };
      return type === "product_type"
        ? required(
            (await api.client.GET("/api/v1/admin/product-types", { params: { query }, signal }))
              .data
          )
        : catalog.list(
            type === "material" ? "materials" : type === "artisan" ? "artisans" : "categories",
            query,
            signal
          );
    }
  });

  const totalItems = Number(options.data?.totalItems ?? 0);
  const totalPages = Math.max(1, Math.ceil(totalItems / 20));
  const trimmedId = id.trim();
  const canAdd =
    !disabled &&
    isId(trimmedId) &&
    !value.some((item) => item.targetType === type && item.targetId === trimmedId);

  return (
    <section aria-label="Liên kết nội dung" className="min-w-0 space-y-3">
      {value.length > 0 ? (
        <ul className="flex flex-wrap gap-2">
          {value.map((item) => {
            const typeLabel =
              referenceTypes[item.targetType as keyof typeof referenceTypes] ?? item.targetType;
            const displayName = resolvedNames[item.targetId] ?? item.targetId;
            return (
              <li
                key={`${item.targetType}-${item.targetId}`}
                className="inline-flex max-w-full items-center gap-1.5 rounded-[var(--radius-md)] border border-[var(--border)] bg-[var(--canvas)] px-2.5 py-1 text-xs text-[var(--fg)]"
              >
                <Badge tone="neu" className="px-1.5 py-0 text-[10.5px]">
                  {typeLabel}
                </Badge>
                <span className="max-w-[200px] truncate font-mono text-[11.5px]">
                  {displayName}
                </span>
                <button
                  type="button"
                  disabled={disabled}
                  aria-label="Bỏ liên kết"
                  onClick={() => onChange(value.filter((entry) => entry !== item))}
                  className="inline-flex h-4 w-4 shrink-0 items-center justify-center rounded text-[var(--muted)] transition-colors hover:bg-[var(--bad-bg)] hover:text-[var(--bad-fg)] disabled:pointer-events-none disabled:opacity-50"
                >
                  <X size={12} aria-hidden="true" />
                </button>
              </li>
            );
          })}
        </ul>
      ) : (
        <p className="text-xs text-[var(--muted)]">
          Chưa gắn liên kết tới chất liệu, nghệ nhân hay danh mục sản phẩm nào.
        </p>
      )}

      <div className="grid min-w-0 grid-cols-1 gap-3 sm:grid-cols-2">
        <FormField id={`${fieldId}-type`} label="Loại liên kết">
          <Select
            id={`${fieldId}-type`}
            ariaLabel="Loại liên kết"
            searchable={false}
            disabled={disabled}
            value={type}
            options={REFERENCE_TYPE_OPTIONS}
            onValueChange={(next) => {
              setType(next as keyof typeof referenceTypes);
              setId("");
              setPage(1);
            }}
          />
        </FormField>

        <FormField id={`${fieldId}-id`} label="Mã mục liên kết">
          <Input
            id={`${fieldId}-id`}
            value={id}
            disabled={disabled}
            onChange={(event) => setId(event.target.value)}
            placeholder="Dán mã mục cần liên kết hoặc bấm chọn"
            className="font-mono"
          />
        </FormField>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        {canReadCatalog && (
          <Button
            variant="outline"
            size="sm"
            disabled={disabled}
            onClick={() => setOpen(true)}
          >
            <FolderSearch size={14} aria-hidden="true" />
            <span>Chọn từ Catalog</span>
          </Button>
        )}
        <Button
          variant="outline"
          size="sm"
          disabled={!canAdd}
          onClick={() => {
            onChange([...value, { targetType: type, targetId: trimmedId }]);
            setId("");
          }}
        >
          <Plus size={14} aria-hidden="true" />
          <span>Thêm liên kết</span>
        </Button>
      </div>

      <Modal
        open={open}
        onOpenChange={setOpen}
        size="lg"
        layer="nested"
        title={`Chọn ${referenceTypes[type].toLowerCase()} từ Catalog`}
        description="Chọn một mục để tự động điền ID liên kết cho bài viết."
        footer={
          <div className="flex w-full flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-1.5 text-xs text-[var(--muted)]">
              <Button
                variant="outline"
                size="sm"
                disabled={page <= 1 || options.isPending}
                onClick={() => setPage((prev) => Math.max(1, prev - 1))}
              >
                <ChevronLeft size={14} aria-hidden="true" />
                <span>Trang liên kết trước</span>
              </Button>
              <span className="px-2 font-medium text-[var(--fg)] tabular-nums">
                Trang {page} / {totalPages}
              </span>
              <Button
                variant="outline"
                size="sm"
                disabled={page * 20 >= totalItems || options.isPending}
                onClick={() => setPage((prev) => prev + 1)}
              >
                <span>Trang liên kết sau</span>
                <ChevronRight size={14} aria-hidden="true" />
              </Button>
            </div>
            <Button variant="outline" size="md" onClick={() => setOpen(false)}>
              Đóng
            </Button>
          </div>
        }
      >
        <div className="min-w-0 space-y-3">
          {options.isError && (
            <FormErrorBanner
              error={options.error}
              onReload={() => {
                void options.refetch();
              }}
              reloadLabel="Thử lại"
            />
          )}
          {options.isPending && !options.data ? (
            <InlineLoading label="Đang tải danh sách Catalog…" />
          ) : !options.data?.items.length ? (
            <EmptyState
              title="Chưa có dữ liệu trong mục này."
              description="Thử chuyển sang loại liên kết khác hoặc kiểm tra trang tiếp theo."
              className="py-8"
            />
          ) : (
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              {options.data.items.map((row) => {
                const alreadyLinked = value.some(
                  (entry) => entry.targetType === type && entry.targetId === row.id
                );
                return (
                  <button
                    key={row.id}
                    type="button"
                    disabled={alreadyLinked}
                    onClick={() => {
                      setId(row.id);
                      setResolvedNames((prev) => ({ ...prev, [row.id]: row.name }));
                      setOpen(false);
                    }}
                    className="flex min-w-0 items-center justify-between gap-2 rounded-[var(--radius)] border border-[var(--border)] bg-[var(--bg)] px-3 py-2.5 text-left transition-colors hover:border-[var(--primary-border)] hover:bg-[var(--primary-soft)]/35 disabled:cursor-not-allowed disabled:opacity-55"
                  >
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-[13px] font-medium text-[var(--fg)]">
                        {row.name}
                      </p>
                      <p className="truncate font-mono text-[11px] text-[var(--muted)]">
                        {row.id}
                      </p>
                    </div>
                    {alreadyLinked && <Badge tone="ok">Đã gắn</Badge>}
                  </button>
                );
              })}
            </div>
          )}
        </div>
      </Modal>
    </section>
  );
}
