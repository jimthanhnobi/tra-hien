"use client";

import { useCallback, useMemo, useRef, useState } from "react";
import { useMutation, useQueries, useQuery } from "@tanstack/react-query";
import {
  ArrowDown,
  ArrowUp,
  ChevronLeft,
  ChevronRight,
  ExternalLink,
  Loader2,
  Package,
  Plus,
  RotateCcw,
  Trash2
} from "lucide-react";
import type { components } from "@teapremium/api-client";
import { CatalogApi, productDetailOptions, type ProductDisplay } from "../../lib/catalog-api";
import { isConcurrencyConflict } from "../../lib/api";
import { useAdmin } from "../providers";
import {
  Alert,
  Badge,
  Button,
  ConfirmDialog,
  EmptyState,
  FormErrorBanner,
  InlineLoading,
  RowContextMenu,
  RowContextMenuButton,
  SectionCard,
  SectionCardBody,
  SectionCardFooter,
  SectionCardHeader,
  useRowContextMenu,
  useToast,
  type RowContextMenuItem
} from "../ui/index";
import { ProductIdentity, ProductPicker } from "./product-picker";

export type Relations = components["schemas"]["CollectionProductList"];
export const collectionProductsKey = (id: string) => ["catalog", "collection-products", id];

type OrderProps = {
  writable: boolean;
  disabled: boolean;
  disabledReason?: string;
  parentVersion: string;
  onPendingChange: (pending: boolean) => void;
  onDirtyChange: (dirty: boolean) => void;
  isMetadataBusy: () => boolean;
};

const ordered = (items: Relations["items"]) =>
  [...items].sort((a, b) => Number(a.sortOrder) - Number(b.sortOrder));

export function CollectionProducts({
  id,
  onSaved,
  onReloadMetadata,
  ...props
}: OrderProps & {
  id: string;
  onSaved: (result: Relations) => void;
  onReloadMetadata: () => Promise<void>;
}) {
  const runtime = useAdmin();
  const api = useMemo(() => new CatalogApi(runtime.api), [runtime.api]);
  const key = collectionProductsKey(id);
  const query = useQuery({
    queryKey: key,
    queryFn: ({ signal }) => api.products(id, signal),
    refetchOnWindowFocus: false,
    refetchOnReconnect: false
  });

  if (query.isPending) {
    return (
      <SectionCard aria-label="Sản phẩm trong bộ sưu tập">
        <SectionCardBody>
          <InlineLoading label="Đang tải sản phẩm của bộ sưu tập…" />
        </SectionCardBody>
      </SectionCard>
    );
  }

  if (!query.data) {
    return (
      <SectionCard aria-label="Sản phẩm trong bộ sưu tập">
        <SectionCardBody>
          <FormErrorBanner
            error={query.error}
            onReload={() => {
              void query.refetch();
            }}
            reloadLabel="Thử tải sản phẩm lại"
          />
        </SectionCardBody>
      </SectionCard>
    );
  }

  // Version changes update state explicitly, never remount either form.
  return (
    <div className="space-y-3">
      <FormErrorBanner error={query.error} />
      <ProductOrder
        {...props}
        data={query.data}
        reload={async () => {
          await onReloadMetadata();
          const latest = await api.products(id);
          runtime.queries.setQueryData(key, latest);
          return latest;
        }}
        save={async (rowVersion, items) => {
          const result = await api.orderProducts(id, rowVersion, items);
          runtime.queries.setQueryData(key, result);
          onSaved(result);
          return result;
        }}
      />
    </div>
  );
}

function ProductOrder({
  data,
  writable,
  disabled,
  disabledReason,
  parentVersion,
  onPendingChange,
  onDirtyChange,
  isMetadataBusy,
  reload,
  save
}: OrderProps & {
  data: Relations;
  reload: () => Promise<Relations>;
  save: (version: string, items: Relations["items"]) => Promise<Relations>;
}) {
  const [draft, setDraft] = useState<{ items: Relations["items"]; version: string }>();
  const baseline = draft?.version ?? data.rowVersion;
  const items = draft?.items ?? ordered(data.items);
  const dirty = Boolean(draft);
  const [conflict, setConflict] = useState(false);
  const [reloading, setReloading] = useState(false);
  const [reloadError, setReloadError] = useState<unknown>();
  const [pickerOpen, setPickerOpen] = useState(false);
  const [cancelConfirmOpen, setCancelConfirmOpen] = useState(false);
  const [reloadConfirmOpen, setReloadConfirmOpen] = useState(false);
  const [page, setPage] = useState(1);

  const runtime = useAdmin();
  const toast = useToast();
  const api = useMemo(() => new CatalogApi(runtime.api), [runtime.api]);
  const contextMenu = useRowContextMenu<{
    readonly productId: string;
    readonly index: number;
    readonly product?: ProductDisplay;
  }>();
  const totalPages = Math.max(1, Math.ceil(items.length / 20));
  const currentPage = Math.min(page, totalPages);
  const start = (currentPage - 1) * 20;
  const visibleItems = items.slice(start, start + 20);

  // At most twenty observed detail requests; never hydrate the entire collection/catalog.
  const details = useQueries({
    queries: visibleItems.map((item) => productDetailOptions(api, item.productId))
  });

  const mutation = useMutation({
    mutationFn: (next: Relations["items"]) => save(baseline, next)
  });

  const busy = useRef(false);
  const addButton = useRef<HTMLButtonElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);

  // A newer relation token must never silently rebase an older metadata snapshot.
  const staleParent = baseline !== parentVersion || baseline !== data.rowVersion;
  const blocked = disabled || mutation.isPending || reloading || conflict || staleParent;
  const canEdit = () => writable && !blocked && !busy.current && !isMetadataBusy();

  const changeItems = (next: Relations["items"]) => {
    setDraft({ items: next, version: baseline });
    onDirtyChange(true);
  };

  const clearDraft = () => {
    setDraft(undefined);
    onDirtyChange(false);
  };

  const move = useCallback(
    (index: number, offset: number) => {
      if (
        !writable ||
        blocked ||
        busy.current ||
        isMetadataBusy() ||
        pickerOpen ||
        index + offset < 0 ||
        index + offset >= items.length
      ) {
        return;
      }
      const next = [...items];
      [next[index], next[index + offset]] = [next[index + offset], next[index]];
      setDraft({ items: next, version: baseline });
      onDirtyChange(true);
    },
    [baseline, blocked, isMetadataBusy, items, onDirtyChange, pickerOpen, writable]
  );

  const removeProduct = useCallback(
    (productId: string) => {
      if (!writable || blocked || busy.current || isMetadataBusy() || pickerOpen) return;
      setDraft({ items: items.filter((x) => x.productId !== productId), version: baseline });
      onDirtyChange(true);
    },
    [baseline, blocked, isMetadataBusy, items, onDirtyChange, pickerOpen, writable]
  );

  const requestCancel = () => {
    if (!writable || busy.current || pickerOpen) return;
    setCancelConfirmOpen(true);
  };

  const executeReload = async () => {
    if (disabled || busy.current || pickerOpen || isMetadataBusy()) {
      setReloadConfirmOpen(false);
      return;
    }
    busy.current = true;
    setReloading(true);
    onPendingChange(true);
    setReloadError(undefined);
    try {
      await reload();
      clearDraft();
      setConflict(false);
      mutation.reset();
      setReloadConfirmOpen(false);
      toast.info("Đã tải lại thứ tự sản phẩm mới nhất");
    } catch (error) {
      setReloadError(error);
      setReloadConfirmOpen(false);
    } finally {
      busy.current = false;
      setReloading(false);
      onPendingChange(false);
    }
  };

  const contextPayload = contextMenu.state?.payload ?? null;
  const contextItems = useMemo<readonly RowContextMenuItem[]>(() => {
    if (!contextPayload) return [];
    const { productId, index, product } = contextPayload;
    return [
      ...(product?.name
        ? [
            {
              id: "copy-name",
              label: "Sao chép tên sản phẩm",
              copyValue: product.name,
              copyLabel: "tên sản phẩm"
            }
          ]
        : []),
      ...(product?.skuBase
        ? [
            {
              id: "copy-sku",
              label: "Sao chép mã SKU",
              hint: product.skuBase,
              copyValue: product.skuBase,
              copyLabel: "mã SKU"
            }
          ]
        : []),
      {
        id: "copy-id",
        label: "Sao chép mã sản phẩm (ID)",
        hint: productId.slice(0, 8),
        copyValue: productId,
        copyLabel: "mã sản phẩm"
      },
      {
        id: "open-product",
        label: "Mở chi tiết sản phẩm",
        icon: <ExternalLink size={14} aria-hidden="true" />,
        href: `/catalog/products/${productId}`,
        dividerBefore: true
      },
      ...(writable && !blocked
        ? [
            {
              id: "move-up",
              label: "Đưa lên một bậc",
              icon: <ArrowUp size={14} aria-hidden="true" />,
              disabled: index === 0,
              dividerBefore: true,
              onSelect: () => move(index, -1)
            },
            {
              id: "move-down",
              label: "Đưa xuống một bậc",
              icon: <ArrowDown size={14} aria-hidden="true" />,
              disabled: index >= items.length - 1,
              onSelect: () => move(index, 1)
            },
            {
              id: "remove",
              label: "Bỏ khỏi bộ sưu tập",
              icon: <Trash2 size={14} aria-hidden="true" />,
              tone: "danger" as const,
              dividerBefore: true,
              onSelect: () => removeProduct(productId)
            }
          ]
        : [])
    ];
  }, [blocked, contextPayload, items.length, move, removeProduct, writable]);

  const showFooter =
    (writable && (items.length > 0 || dirty)) || dirty || conflict || staleParent;

  return (
    <SectionCard aria-label="Sản phẩm trong bộ sưu tập">
      <SectionCardHeader>
        <div className="flex flex-wrap items-center gap-2">
          <h3
            ref={heading}
            tabIndex={-1}
            className="text-[14px] font-semibold text-[var(--fg)]"
          >
            Sản phẩm trong bộ sưu tập
          </h3>
          <Badge tone="neu" className="tabular-nums">
            {items.length.toLocaleString("vi-VN")} / 5.000
          </Badge>
          {dirty && <Badge tone="warn">Chưa lưu</Badge>}
        </div>

        {writable && (
          <Button
            ref={addButton}
            variant="primary"
            size="sm"
            disabled={blocked || items.length >= 5000}
            onClick={() => {
              if (!canEdit() || items.length >= 5000) return;
              onDirtyChange(true);
              setPickerOpen(true);
            }}
          >
            <Plus size={14} aria-hidden="true" />
            <span>Thêm sản phẩm</span>
          </Button>
        )}
      </SectionCardHeader>

      <SectionCardBody className="space-y-3">
        <p className="text-[12.5px] leading-relaxed text-[var(--muted)]">
          Thêm, bỏ hoặc sắp xếp sản phẩm rồi lưu danh sách. Bỏ khỏi bộ sưu tập không xóa sản phẩm.
        </p>

        {dirty && (
          <Alert tone="warn" role="status">
            Danh sách sản phẩm có thay đổi chưa lưu ({items.length}/5.000).
          </Alert>
        )}
        {disabled && disabledReason && (
          <Alert tone="info" role="status">
            {disabledReason}
          </Alert>
        )}
        {staleParent && (
          <Alert tone="bad" role="alert">
            Thông tin bộ sưu tập đã thay đổi. Tải bản mới trước khi sắp xếp sản phẩm.
          </Alert>
        )}
        {conflict && (
          <Alert tone="bad" role="alert">
            Thứ tự có xung đột. Chưa ghi đè; sao chép thứ tự và thông tin cần giữ trước khi tải bản mới.
          </Alert>
        )}
        <FormErrorBanner error={mutation.error} />
        <FormErrorBanner error={reloadError} />

        {!items.length ? (
          <EmptyState
            icon={<Package size={20} />}
            title="Bộ sưu tập chưa có sản phẩm."
            description={
              writable
                ? "Nhấn «Thêm sản phẩm» để tìm và gắn sản phẩm vào bộ sưu tập này."
                : "Bộ sưu tập hiện chưa có sản phẩm nào."
            }
            className="border-dashed py-7"
          />
        ) : (
          <ol
            start={start + 1}
            className="m-0 list-none divide-y divide-[var(--border-soft)] overflow-hidden rounded-[var(--radius)] border border-[var(--border)] bg-[var(--bg)] p-0"
          >
            {visibleItems.map((item, localIndex) => {
              const index = start + localIndex;
              const detail = details[localIndex];
              return (
                <li
                  key={item.productId}
                  onContextMenu={(event) =>
                    contextMenu.handleContextMenu(event, {
                      productId: item.productId,
                      index,
                      product: detail.data
                    })
                  }
                  className="group/row flex flex-wrap items-center justify-between gap-3 px-3 py-2.5 transition-colors hover:bg-[var(--canvas)]/60"
                >
                  <div className="flex min-w-0 flex-1 items-start gap-2.5">
                    <span
                      data-collection-row-number={index + 1}
                      className="mt-2 inline-flex h-6 min-w-[28px] shrink-0 items-center justify-center rounded-md bg-[var(--accent)] px-1.5 font-mono text-[11.5px] font-semibold text-[var(--fg-2)] tabular-nums"
                    >
                      #{index + 1}
                    </span>

                    <div className="min-w-0 flex-1 space-y-1.5">
                      <ProductIdentity product={detail.data} id={item.productId} copyable />
                      {detail.isPending && (
                        <p role="status" className="text-xs text-[var(--muted)]">
                          Đang tải thông tin sản phẩm…
                        </p>
                      )}
                      {detail.isError && (
                        <FormErrorBanner
                          error={detail.error}
                          onReload={() => {
                            void detail.refetch();
                          }}
                          reloadLabel={`Tải lại thông tin ${item.productId}`}
                        />
                      )}
                    </div>
                  </div>

                  <div className="flex shrink-0 items-center gap-1">
                    {writable && (
                      <>
                        <Button
                          variant="outline"
                          size="icon-sm"
                          disabled={index === 0 || blocked}
                          aria-label={`Đưa sản phẩm ${item.productId} lên`}
                          title="Đưa lên"
                          onClick={() => move(index, -1)}
                        >
                          <ArrowUp size={14} aria-hidden="true" />
                        </Button>
                        <Button
                          variant="outline"
                          size="icon-sm"
                          disabled={index === items.length - 1 || blocked}
                          aria-label={`Đưa sản phẩm ${item.productId} xuống`}
                          title="Đưa xuống"
                          onClick={() => move(index, 1)}
                        >
                          <ArrowDown size={14} aria-hidden="true" />
                        </Button>
                        <Button
                          variant="ghost"
                          size="icon-sm"
                          disabled={blocked}
                          aria-label={`Bỏ sản phẩm ${item.productId} khỏi bộ sưu tập`}
                          title="Bỏ khỏi bộ sưu tập"
                          onClick={() => removeProduct(item.productId)}
                        >
                          <Trash2 size={14} aria-hidden="true" className="text-[var(--bad-fg)]" />
                        </Button>
                      </>
                    )}

                    <RowContextMenuButton
                      ariaLabel={`Tùy chọn sao chép sản phẩm ${detail.data?.name ?? item.productId}`}
                      onOpen={(anchor) =>
                        contextMenu.openAtElement(anchor, {
                          productId: item.productId,
                          index,
                          product: detail.data
                        })
                      }
                    />
                  </div>
                </li>
              );
            })}
          </ol>
        )}

        {items.length > 20 && (
          <div className="flex flex-wrap items-center justify-between gap-2 pt-1 text-xs text-[var(--muted)]">
            <span className="tabular-nums">
              Trang đã chọn {currentPage} / {totalPages}
            </span>
            <div className="flex items-center gap-1.5">
              <Button
                variant="outline"
                size="sm"
                disabled={currentPage === 1}
                onClick={() => setPage(currentPage - 1)}
              >
                <ChevronLeft size={14} aria-hidden="true" />
                <span>Trang đã chọn trước</span>
              </Button>
              <Button
                variant="outline"
                size="sm"
                disabled={currentPage * 20 >= items.length}
                onClick={() => setPage(currentPage + 1)}
              >
                <span>Trang đã chọn sau</span>
                <ChevronRight size={14} aria-hidden="true" />
              </Button>
            </div>
          </div>
        )}
      </SectionCardBody>

      {showFooter && (
        <SectionCardFooter className="bg-[var(--canvas)]/60">
          <div className="flex flex-wrap items-center gap-2">
            {(conflict || staleParent) && (
              <Button
                variant="outline"
                size="sm"
                disabled={disabled || mutation.isPending || reloading}
                onClick={() => {
                  if (disabled || busy.current || pickerOpen || isMetadataBusy()) return;
                  setReloadConfirmOpen(true);
                }}
              >
                <RotateCcw size={13} aria-hidden="true" />
                <span>{reloading ? "Đang tải…" : "Tải lại thứ tự"}</span>
              </Button>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {dirty && (
              <Button
                variant="outline"
                size="sm"
                disabled={mutation.isPending || reloading}
                onClick={requestCancel}
              >
                Hủy thay đổi sản phẩm
              </Button>
            )}
            {writable && (items.length > 0 || dirty) && (
              <Button
                variant="primary"
                size="sm"
                disabled={!dirty || blocked}
                onClick={async () => {
                  if (!dirty || pickerOpen || !canEdit()) return;
                  busy.current = true;
                  onPendingChange(true);
                  try {
                    await mutation.mutateAsync(
                      items.map((item, sortOrder) => ({ ...item, sortOrder }))
                    );
                    clearDraft();
                    toast.success(
                      "Đã lưu danh sách sản phẩm",
                      "Thứ tự sản phẩm trong bộ sưu tập đã được cập nhật."
                    );
                  } catch (error) {
                    const isConflict = isConcurrencyConflict(error);
                    if (isConflict) setConflict(true);
                    toast.error(
                      isConflict
                        ? "Xung đột phiên bản bộ sưu tập"
                        : "Không thể lưu danh sách sản phẩm"
                    );
                  } finally {
                    busy.current = false;
                    onPendingChange(false);
                  }
                }}
              >
                {mutation.isPending && (
                  <Loader2 size={13} aria-hidden="true" className="animate-spin" />
                )}
                <span>Lưu danh sách sản phẩm</span>
              </Button>
            )}
          </div>
        </SectionCardFooter>
      )}

      {pickerOpen && (
        <ProductPicker
          selectedIds={items.map((item) => item.productId)}
          returnFocus={() => {
            if (addButton.current && !addButton.current.disabled) addButton.current.focus();
            else heading.current?.focus();
          }}
          onClose={() => {
            setPickerOpen(false);
            onDirtyChange(dirty);
          }}
          onAdd={(ids) => {
            if (!canEdit()) return;
            const combined = [...new Set([...items.map((item) => item.productId), ...ids])];
            if (combined.length > 5000) return;
            changeItems(combined.map((productId, sortOrder) => ({ productId, sortOrder })));
            setPickerOpen(false);
          }}
        />
      )}

      <RowContextMenu
        open={Boolean(contextMenu.state)}
        position={contextMenu.state?.position ?? null}
        title={contextPayload?.product?.name ?? contextPayload?.productId}
        items={contextItems}
        onClose={contextMenu.close}
      />

      <ConfirmDialog
        open={cancelConfirmOpen}
        onOpenChange={setCancelConfirmOpen}
        title="Bỏ thay đổi danh sách sản phẩm chưa lưu?"
        description="Thứ tự và các sản phẩm vừa thêm hoặc bỏ sẽ trở về trạng thái đã lưu gần nhất."
        confirmLabel="Bỏ thay đổi"
        cancelLabel="Tiếp tục sắp xếp"
        tone="danger"
        onConfirm={() => {
          setCancelConfirmOpen(false);
          clearDraft();
          mutation.reset();
        }}
      />

      <ConfirmDialog
        open={reloadConfirmOpen}
        onOpenChange={(nextOpen) => {
          if (!reloading) setReloadConfirmOpen(nextOpen);
        }}
        title="Tải lại thứ tự mới nhất?"
        description="Bỏ thay đổi thứ tự và thông tin chưa lưu, rồi tải bản mới từ máy chủ."
        confirmLabel="Tải bản mới"
        cancelLabel="Quay lại"
        tone="danger"
        busy={reloading}
        onConfirm={() => {
          void executeReload();
        }}
      />
    </SectionCard>
  );
}
