"use client";

import { useEffect, useMemo, useState } from "react";
import Image from "next/image";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { Check, ChevronLeft, ChevronRight, Image as ImageIcon, ImagePlus, Search, Trash2, X } from "lucide-react";
import { CatalogApi } from "../../lib/catalog-api";
import { cn } from "../../lib/cn";
import { useAdmin } from "../providers";
import {
  Button,
  EmptyState,
  FormErrorBanner,
  InlineLoading,
  Input,
  Modal
} from "../ui/index";

export type MediaAsset = Awaited<ReturnType<CatalogApi["media"]>>["items"][number];

function isSafeMediaUrl(url?: string | null): url is string {
  return Boolean(
    url && !url.includes("\\") && (/^https:\/\//i.test(url) || /^\/(?!\/)/.test(url))
  );
}

function formatDimensions(width?: number | string | null, height?: number | string | null): string | null {
  const w = Number(width);
  const h = Number(height);
  if (Number.isFinite(w) && Number.isFinite(h) && w > 0 && h > 0) {
    return `${w}×${h}`;
  }
  return null;
}

export function MediaPicker({
  value,
  onChange,
  label,
  onPick,
  selectedLabel,
  selectedUrl,
  hideIds = [],
  disabled = false,
  removable = true
}: {
  value: string;
  onChange: (id: string) => void;
  label: string;
  onPick?: (asset: MediaAsset) => void;
  selectedLabel?: string;
  selectedUrl?: string;
  hideIds?: string[];
  disabled?: boolean;
  removable?: boolean;
}) {
  const { api: admin } = useAdmin();
  const api = useMemo(() => new CatalogApi(admin), [admin]);
  const [open, setOpen] = useState(false);
  const [searchInput, setSearchInput] = useState("");
  const [q, setQ] = useState("");
  const [page, setPage] = useState(1);
  const [pickedAsset, setPickedAsset] = useState<MediaAsset | null>(null);
  const [failedUrls, setFailedUrls] = useState<Record<string, true>>({});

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

  const query = useQuery({
    queryKey: ["catalog", "public-images", page, q],
    queryFn: ({ signal }) => api.media(page, q, signal),
    enabled: open,
    placeholderData: keepPreviousData,
    staleTime: 30_000,
    gcTime: 5 * 60_000,
    refetchOnWindowFocus: false
  });

  const matchedPicked = pickedAsset && pickedAsset.id === value ? pickedAsset : null;
  const previewUrl = selectedUrl ?? matchedPicked?.url;
  const previewAlt = selectedLabel || matchedPicked?.defaultAlt || "Ảnh đã chọn";
  const previewDims = matchedPicked ? formatDimensions(matchedPicked.width, matchedPicked.height) : null;
  const canRenderPreview = isSafeMediaUrl(previewUrl) && !failedUrls[previewUrl];

  const visibleItems = useMemo(() => {
    const items = query.data?.items ?? [];
    return items.filter(
      (item) =>
        item.purpose !== "evidence" &&
        item.mimeType.startsWith("image/") &&
        !item.urlExpiresAt &&
        !hideIds.includes(item.id)
    );
  }, [query.data?.items, hideIds]);

  const totalItems = Number(query.data?.totalItems ?? 0);
  const totalPages = Math.max(1, Math.ceil(totalItems / 20));

  const markFailed = (url: string) => {
    setFailedUrls((prev) => (prev[url] ? prev : { ...prev, [url]: true }));
  };

  return (
    <section aria-label={label} className="space-y-2">
      <div className="flex items-center justify-between gap-2">
        <span className="text-[13px] font-medium leading-5 text-[var(--fg)]">
          {label}
        </span>
      </div>

      <div className="rounded-[var(--radius)] border border-[var(--border)] bg-[var(--canvas)]/60 p-3">
        {value ? (
          <div className="flex flex-wrap items-center gap-3">
            <div className="relative h-16 w-16 shrink-0 overflow-hidden rounded-lg border border-[var(--border)] bg-[var(--bg)]">
              {canRenderPreview ? (
                <Image
                  unoptimized
                  src={previewUrl}
                  alt={previewAlt}
                  width={64}
                  height={64}
                  style={{ width: 64, height: 64 }}
                  referrerPolicy="no-referrer"
                  onError={() => markFailed(previewUrl)}
                  className="h-full w-full aspect-square object-cover"
                />
              ) : (
                <span
                  aria-hidden="true"
                  className="flex h-full w-full items-center justify-center text-[var(--faint)]"
                >
                  <ImageIcon size={22} strokeWidth={1.6} />
                </span>
              )}
            </div>

            <div className="min-w-0 flex-1 space-y-0.5">
              <p className="truncate text-[13.5px] font-medium text-[var(--fg)]">
                {previewAlt}
              </p>
              <p className="truncate font-mono text-[11.5px] text-[var(--muted)]">
                {value}
                {previewDims ? ` · ${previewDims} px` : ""}
              </p>
            </div>

            <div className="flex shrink-0 flex-wrap items-center gap-1.5">
              <Button
                variant="outline"
                size="sm"
                disabled={disabled}
                onClick={() => setOpen(true)}
              >
                <ImagePlus size={13} aria-hidden="true" />
                <span>Đổi ảnh</span>
              </Button>
              {removable && (
                <Button
                  variant="ghost"
                  size="sm"
                  disabled={disabled}
                  aria-label="Bỏ chọn ảnh"
                  onClick={() => {
                    setPickedAsset(null);
                    onChange("");
                  }}
                >
                  <Trash2 size={13} aria-hidden="true" className="text-[var(--bad-fg)]" />
                  <span className="text-[var(--bad-fg)]">Bỏ chọn</span>
                </Button>
              )}
            </div>
          </div>
        ) : (
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex min-w-0 items-center gap-3">
              <span
                aria-hidden="true"
                className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-lg border border-dashed border-[var(--border)] bg-[var(--bg)] text-[var(--faint)]"
              >
                <ImageIcon size={18} strokeWidth={1.6} />
              </span>
              <div className="min-w-0">
                <p className="text-[13px] font-medium text-[var(--fg-2)]">
                  Chưa chọn ảnh
                </p>
                <p className="text-[12px] text-[var(--muted)]">
                  Chọn từ thư viện ảnh công khai đã tải lên.
                </p>
              </div>
            </div>

            <Button
              variant="outline"
              size="sm"
              disabled={disabled}
              onClick={() => setOpen(true)}
            >
              <ImagePlus size={14} aria-hidden="true" />
              <span>Chọn từ thư viện ảnh</span>
            </Button>
          </div>
        )}
      </div>

      <Modal
        open={open}
        onOpenChange={setOpen}
        size="lg"
        layer="nested"
        title={`Thư viện ảnh — ${label}`}
        description="Chỉ hiển thị các tệp ảnh công khai phù hợp để gắn lên website."
        footer={
          <div className="flex w-full flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-1.5 text-xs text-[var(--muted)]">
              <Button
                variant="outline"
                size="sm"
                disabled={page === 1 || query.isPending}
                onClick={() => setPage((prev) => Math.max(1, prev - 1))}
              >
                <ChevronLeft size={14} aria-hidden="true" />
                <span>Trang ảnh trước</span>
              </Button>
              <span className="px-2 font-medium text-[var(--fg)] tabular-nums">
                Trang {page} / {totalPages}
              </span>
              <Button
                variant="outline"
                size="sm"
                disabled={page * 20 >= totalItems || query.isPending}
                onClick={() => setPage((prev) => prev + 1)}
              >
                <span>Trang ảnh sau</span>
                <ChevronRight size={14} aria-hidden="true" />
              </Button>
            </div>

            <Button variant="outline" size="md" onClick={() => setOpen(false)}>
              Đóng
            </Button>
          </div>
        }
      >
        <div className="space-y-4">
          <div className="flex items-center gap-2">
            <Input
              type="search"
              aria-label="Tìm ảnh"
              placeholder="Tìm theo mô tả ALT hoặc từ khóa…"
              maxLength={200}
              value={searchInput}
              leadingIcon={<Search size={14} />}
              trailingAddon={
                searchInput ? (
                  <button
                    type="button"
                    aria-label="Xóa từ khóa tìm ảnh"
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

          {query.isPending && !query.data ? (
            <InlineLoading label="Đang tải thư viện ảnh…" />
          ) : query.isError && !query.data ? (
            <FormErrorBanner
              error={query.error}
              onReload={() => {
                void query.refetch();
              }}
              reloadLabel="Thử tải ảnh lại"
            />
          ) : (
            <>
              {query.isError && (
                <FormErrorBanner
                  error={query.error}
                  onReload={() => {
                    void query.refetch();
                  }}
                  reloadLabel="Thử tải ảnh lại"
                />
              )}

              {visibleItems.length === 0 ? (
                <EmptyState
                  icon={<ImageIcon size={20} />}
                  title="Không có ảnh công khai phù hợp trên trang này."
                  description="Thử tìm với từ khóa khác hoặc kiểm tra trang tiếp theo."
                  className="py-8"
                />
              ) : (
                <div
                  className={cn(
                    "grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-4",
                    query.isFetching && "opacity-60 transition-opacity"
                  )}
                >
                  {visibleItems.map((image) => {
                    const isSelected = value === image.id;
                    const safeUrl = isSafeMediaUrl(image.url) && !failedUrls[image.url];
                    const dims = formatDimensions(image.width, image.height);
                    const caption = image.defaultAlt || "Ảnh chưa có mô tả";
                    return (
                      <button
                        key={image.id}
                        type="button"
                        aria-pressed={isSelected}
                        onClick={() => {
                          setPickedAsset(image);
                          onChange(image.id);
                          onPick?.(image);
                          setOpen(false);
                        }}
                        className={cn(
                          "group relative flex flex-col overflow-hidden rounded-[var(--radius)] border text-left transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--primary)]",
                          isSelected
                            ? "border-[var(--primary)] bg-[var(--primary-soft)]/35 ring-2 ring-[var(--primary)]"
                            : "border-[var(--border)] bg-[var(--bg)] hover:border-[var(--primary-border)] hover:shadow-[var(--shadow-xs)]"
                        )}
                      >
                        <div className="relative aspect-square w-full overflow-hidden border-b border-[var(--border-soft)] bg-[var(--canvas)]">
                          {safeUrl ? (
                            <Image
                              unoptimized
                              src={image.url}
                              alt=""
                              width={240}
                              height={240}
                              style={{ width: "100%", height: "100%" }}
                              referrerPolicy="no-referrer"
                              onError={() => markFailed(image.url)}
                              className="h-full w-full aspect-square object-cover transition-transform duration-150 group-hover:scale-[1.03]"
                            />
                          ) : (
                            <span
                              aria-hidden="true"
                              className="flex h-full w-full items-center justify-center text-[var(--faint)]"
                            >
                              <ImageIcon size={24} strokeWidth={1.5} />
                            </span>
                          )}

                          {isSelected && (
                            <span
                              aria-hidden="true"
                              className="absolute right-1.5 top-1.5 inline-flex h-5 w-5 items-center justify-center rounded-full bg-[var(--primary)] text-white shadow-sm"
                            >
                              <Check size={12} strokeWidth={2.5} />
                            </span>
                          )}
                        </div>

                        <div className="flex flex-1 flex-col justify-between gap-1 p-2">
                          <span className="line-clamp-2 text-[12px] font-medium leading-4 text-[var(--fg)]">
                            {caption}
                          </span>
                          <span className="flex items-center justify-between gap-1 font-mono text-[10.5px] text-[var(--muted)]">
                            <span className="truncate">{dims ?? image.id.slice(0, 8)}</span>
                            <span className="sr-only"> · {image.id}</span>
                          </span>
                        </div>
                      </button>
                    );
                  })}
                </div>
              )}
            </>
          )}
        </div>
      </Modal>
    </section>
  );
}
