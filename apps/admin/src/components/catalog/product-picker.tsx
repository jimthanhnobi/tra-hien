"use client";

import { useEffect, useMemo, useState } from "react";
import Image from "next/image";
import { useQuery } from "@tanstack/react-query";
import { ChevronLeft, ChevronRight, Image as ImageIcon, Package, Search, X } from "lucide-react";
import {
  CatalogApi,
  productSearchOptions,
  type ProductDisplay,
  type ProductStatus
} from "../../lib/catalog-api";
import { cn } from "../../lib/cn";
import { useAdmin } from "../providers";
import {
  Badge,
  Button,
  ConfirmDialog,
  CopyableText,
  EmptyState,
  FormErrorBanner,
  InlineLoading,
  Input,
  Modal,
  Select,
  StatusBadge,
  type StatusMeta
} from "../ui/index";

const PRODUCT_PICKER_STATUSES: Record<ProductStatus, StatusMeta> = {
  draft: { label: "Bản nháp", tone: "warn" },
  active: { label: "Đang bán", tone: "ok" },
  archived: { label: "Đã lưu trữ", tone: "neu" }
};

function isSafeImageUrl(url?: string | null): url is string {
  return Boolean(
    url && !url.includes("\\") && (/^https:\/\//i.test(url) || /^\/(?!\/)/.test(url))
  );
}

export function ProductIdentity({
  product,
  id,
  copyable = false
}: {
  product?: ProductDisplay;
  id: string;
  copyable?: boolean;
}) {
  const [failedUrl, setFailedUrl] = useState<string>();
  const cover = product?.cover;
  const url = cover?.url;
  const safeUrl = isSafeImageUrl(url) && failedUrl !== url;
  const statusMeta =
    product?.status && product.status in PRODUCT_PICKER_STATUSES
      ? PRODUCT_PICKER_STATUSES[product.status as ProductStatus]
      : null;

  return (
    <span className="flex min-w-0 items-center gap-3">
      {safeUrl ? (
        <Image
          unoptimized
          src={url}
          width={44}
          height={44}
          referrerPolicy="no-referrer"
          alt={cover?.altText || product?.name || "Ảnh sản phẩm"}
          onError={() => setFailedUrl(url)}
          style={{ width: 44, height: 44 }}
          className="aspect-square shrink-0 rounded-lg border border-[var(--border)] bg-[var(--canvas)] object-cover"
        />
      ) : (
        <span
          style={{ width: 44, height: 44 }}
          aria-hidden="true"
          className="inline-flex shrink-0 items-center justify-center rounded-lg border border-[var(--border)] bg-[var(--canvas)] text-[var(--faint)]"
        >
          <ImageIcon size={18} strokeWidth={1.6} />
        </span>
      )}

      <span className="min-w-0 flex-1 space-y-0.5">
        <span className="flex flex-wrap items-center gap-1.5">
          {copyable && product?.name ? (
            <CopyableText
              value={product.name}
              label="tên sản phẩm"
              variant="inline-hover"
              displayText={
                <strong className="block truncate text-[13.5px] font-semibold leading-5 text-[var(--fg)]">
                  {product.name}
                </strong>
              }
            />
          ) : (
            <strong className="truncate text-[13.5px] font-semibold leading-5 text-[var(--fg)]">
              {product?.name || "Sản phẩm chưa tải được thông tin"}
            </strong>
          )}
          {statusMeta ? (
            <StatusBadge label={statusMeta.label} tone={statusMeta.tone} />
          ) : (
            <StatusBadge
              label={product?.status || "Chưa rõ trạng thái"}
              tone="neu"
            />
          )}
        </span>

        <span className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[12px] text-[var(--muted)]">
          {copyable && product?.skuBase ? (
            <CopyableText
              value={product.skuBase}
              label="SKU sản phẩm"
              variant="code-badge"
              tone="tea"
              size="xs"
            />
          ) : (
            <span className="font-mono font-medium text-[var(--fg-2)]">
              {product?.skuBase || "Chưa có SKU"}
            </span>
          )}
          {copyable ? (
            <CopyableText
              value={id}
              label="mã sản phẩm"
              variant="code-badge"
              size="xs"
            />
          ) : (
            <small className="truncate font-mono text-[11px] text-[var(--muted)]">
              {id}
            </small>
          )}
        </span>
      </span>
    </span>
  );
}

export function ProductPicker({
  selectedIds,
  onAdd,
  onClose,
  returnFocus,
  excludedId,
  limit = 5000,
  target = "bộ sưu tập"
}: {
  selectedIds: string[];
  onAdd: (ids: string[]) => void;
  onClose: () => void;
  returnFocus: () => void;
  excludedId?: string;
  limit?: number;
  /** What receives the products, in lower case; used in the texts of the dialog. */
  target?: string;
}) {
  const runtime = useAdmin();
  const api = useMemo(() => new CatalogApi(runtime.api), [runtime.api]);
  const [searchInput, setSearchInput] = useState("");
  const [q, setQ] = useState("");
  const [status, setStatus] = useState<ProductStatus | "">("");
  const [page, setPage] = useState(1);
  const [chosen, setChosen] = useState<string[]>([]);
  const [discardConfirmOpen, setDiscardConfirmOpen] = useState(false);

  useEffect(() => {
    const trimmed = searchInput.trim();
    if (trimmed === q) return;
    const timer = window.setTimeout(
      () => {
        setQ(trimmed);
        setPage(1);
      },
      trimmed ? 450 : 0
    );
    return () => window.clearTimeout(timer);
  }, [searchInput, q]);

  const existing = useMemo(() => new Set(selectedIds), [selectedIds]);
  const full = existing.size + chosen.length >= limit;
  const query = useQuery(productSearchOptions(api, runtime.queries, q, status, page));

  const scheduleFocusReturn = () => {
    window.requestAnimationFrame(() => {
      returnFocus();
    });
  };

  const requestClose = () => {
    if (chosen.length > 0) {
      setDiscardConfirmOpen(true);
      return;
    }
    onClose();
    scheduleFocusReturn();
  };

  const handleConfirmAdd = () => {
    if (!chosen.length) return;
    onAdd(chosen);
    scheduleFocusReturn();
  };

  const visibleProducts = useMemo(
    () =>
      (query.data?.items ?? []).filter(
        (product): product is ProductDisplay & { id: string } =>
          Boolean(product.id && product.id !== excludedId)
      ),
    [query.data?.items, excludedId]
  );

  const totalItems = Number(query.data?.totalItems ?? 0);

  return (
    <>
      <Modal
      open
      onOpenChange={(nextOpen) => {
        if (!nextOpen) requestClose();
      }}
      size="lg"
      layer="nested"
      title="Thêm sản phẩm"
      description="Tìm theo tên hoặc SKU. Chọn nhiều sản phẩm rồi thêm vào danh sách; chỉ ghi lên hệ thống khi bạn lưu danh sách."
      footer={
        <div className="flex w-full flex-wrap items-center justify-between gap-2">
          <p role="status" className="text-xs text-[var(--muted)]">
            Đã chọn thêm{" "}
            <strong className="font-semibold text-[var(--fg)] tabular-nums">
              {chosen.length}
            </strong>{" "}
            sản phẩm.{" "}
            {excludedId
              ? `Tối đa ${limit} sản phẩm liên quan.`
              : `${target.charAt(0).toUpperCase()}${target.slice(1)} tối đa ${limit.toLocaleString("vi-VN")} sản phẩm.`}
          </p>

          <div className="flex items-center gap-2">
            <Button variant="outline" size="md" onClick={requestClose}>
              Hủy chọn
            </Button>
            <Button
              variant="primary"
              size="md"
              disabled={!chosen.length}
              onClick={handleConfirmAdd}
            >
              Thêm {chosen.length} sản phẩm đã chọn
            </Button>
          </div>
        </div>
      }
    >
      <div className="space-y-4">
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-[minmax(0,1fr)_180px]">
          <div className="space-y-1">
            <label
              htmlFor="product-picker-search"
              className="block text-[12.5px] font-medium text-[var(--fg)]"
            >
              Tìm sản phẩm theo tên hoặc SKU
            </label>
            <Input
              id="product-picker-search"
              autoFocus
              type="search"
              maxLength={200}
              value={searchInput}
              placeholder="Nhập tên sản phẩm, SKU gốc hoặc SKU biến thể…"
              leadingIcon={<Search size={14} />}
              trailingAddon={
                searchInput ? (
                  <button
                    type="button"
                    aria-label="Xóa từ khóa tìm sản phẩm"
                    onClick={() => setSearchInput("")}
                    className="rounded p-0.5 text-[var(--muted)] hover:bg-[var(--accent)] hover:text-[var(--fg)]"
                  >
                    <X size={13} aria-hidden="true" />
                  </button>
                ) : undefined
              }
              onChange={(event) => {
                setSearchInput(event.target.value);
              }}
            />
          </div>

          <div className="space-y-1">
            <label
              htmlFor="product-picker-status"
              className="block text-[12.5px] font-medium text-[var(--fg)]"
            >
              Trạng thái sản phẩm
            </label>
            <Select
              id="product-picker-status"
              searchable={false}
              value={status}
              options={[
                { value: "", label: "Tất cả trạng thái" },
                ...(Object.entries(PRODUCT_PICKER_STATUSES) as [ProductStatus, StatusMeta][]).map(
                  ([val, meta]) => ({
                    value: val,
                    label: meta.label
                  })
                )
              ]}
              onValueChange={(next) => {
                setStatus(next as ProductStatus | "");
                setPage(1);
              }}
            />
          </div>
        </div>

        {query.isPending ? (
          <InlineLoading label="Đang tìm sản phẩm…" />
        ) : query.isError ? (
          <FormErrorBanner
            error={query.error}
            onReload={() => {
              void query.refetch();
            }}
            reloadLabel="Thử tìm lại"
          />
        ) : (
          <div className="space-y-3">
            {visibleProducts.length === 0 ? (
              <EmptyState
                icon={<Package size={20} />}
                title="Không tìm thấy sản phẩm phù hợp."
                description="Thử thay đổi từ khóa hoặc bỏ lọc trạng thái sản phẩm."
                className="py-8"
              />
            ) : (
              <ul className="m-0 list-none divide-y divide-[var(--border-soft)] overflow-hidden rounded-[var(--radius)] border border-[var(--border)] bg-[var(--bg)] p-0">
                {visibleProducts.map((product) => {
                  const isExisting = existing.has(product.id);
                  const isChosen = chosen.includes(product.id);
                  const isDisabled = isExisting || (full && !isChosen);
                  const checkboxLabel = `Chọn ${product.name?.trim() || "sản phẩm"}, ${
                    product.skuBase?.trim()
                      ? `SKU ${product.skuBase.trim()}`
                      : `mã ${product.id}`
                  }`;

                  return (
                    <li key={product.id}>
                      <label
                        className={cn(
                          "flex min-h-[64px] items-center gap-3 px-3.5 py-2.5 transition-colors",
                          isDisabled ? "cursor-not-allowed" : "cursor-pointer",
                          isChosen
                            ? "bg-[var(--primary-soft)]/50"
                            : isExisting
                              ? "bg-[var(--canvas)]/70 opacity-80"
                              : "hover:bg-[var(--canvas)]"
                        )}
                      >
                        <input
                          type="checkbox"
                          aria-label={checkboxLabel}
                          checked={isExisting || isChosen}
                          disabled={isDisabled}
                          onChange={(event) => {
                            const productId = product.id;
                            setChosen((old) =>
                              event.target.checked
                                ? [...new Set([...old, productId])]
                                : old.filter((item) => item !== productId)
                            );
                          }}
                          className="h-4 w-4 shrink-0 rounded-[4px] border border-[var(--border)] accent-[var(--primary)] disabled:cursor-not-allowed"
                        />

                        <span className="min-w-0 flex-1">
                          <ProductIdentity product={product} id={product.id} />
                        </span>

                        {isExisting && (
                          <Badge tone="neu" className="shrink-0">
                            Đã trong danh sách
                          </Badge>
                        )}
                      </label>
                    </li>
                  );
                })}
              </ul>
            )}

            <div className="flex flex-wrap items-center justify-between gap-2 pt-1 text-xs text-[var(--muted)]">
              <span className="tabular-nums">
                Trang {page} · {totalItems} kết quả
              </span>
              <div className="flex items-center gap-1.5">
                <Button
                  variant="outline"
                  size="sm"
                  disabled={page === 1}
                  onClick={() => setPage((prev) => Math.max(1, prev - 1))}
                >
                  <ChevronLeft size={14} aria-hidden="true" />
                  <span>Trang sản phẩm trước</span>
                </Button>
                <Button
                  variant="outline"
                  size="sm"
                  disabled={page * 20 >= totalItems}
                  onClick={() => setPage((prev) => prev + 1)}
                >
                  <span>Trang sản phẩm sau</span>
                  <ChevronRight size={14} aria-hidden="true" />
                </Button>
              </div>
            </div>
          </div>
        )}
      </div>
      </Modal>

      <ConfirmDialog
        open={discardConfirmOpen}
        onOpenChange={setDiscardConfirmOpen}
        title={
          excludedId
            ? "Bỏ lựa chọn sản phẩm liên quan?"
            : `Bỏ lựa chọn chưa thêm vào ${target}?`
        }
        description={`Bạn đang chọn ${chosen.length} sản phẩm nhưng chưa thêm vào danh sách.`}
        confirmLabel="Bỏ lựa chọn"
        cancelLabel="Tiếp tục chọn"
        tone="danger"
        onConfirm={() => {
          setDiscardConfirmOpen(false);
          onClose();
          scheduleFocusReturn();
        }}
      />
    </>
  );
}
