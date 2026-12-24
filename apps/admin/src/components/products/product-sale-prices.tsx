"use client";

import { useMemo, useState, type FormEvent } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { Loader2, Trash2 } from "lucide-react";
import { formatVnDateTime, fromVnDateTimeLocal, toVnDateTimeLocal } from "../../lib/inventory-forms";
import { parseVnd, vnd } from "../../lib/product-forms";
import { productInsightsKey } from "../../lib/product-insights";
import { ProductsApi, productsKey, type SalePrice, type Variant } from "../../lib/products-api";
import { useAdmin } from "../providers";
import {
  Alert,
  Badge,
  Button,
  ConfirmDialog,
  CopyableText,
  DateTimePicker,
  FormErrorBanner,
  FormField,
  Input,
  Modal,
  PanelLoading,
  useToast
} from "../ui/index";
import { fieldMessage, inputError } from "./product-fields";

const DAY = 86_400_000;
const FORM_ID = "product-sale-price-form";

function defaults() {
  const now = Date.now();
  return {
    percent: "",
    price: "",
    startsAt: toVnDateTimeLocal(new Date(now).toISOString()),
    endsAt: toVnDateTimeLocal(new Date(now + 7 * DAY).toISOString()),
    note: ""
  };
}

/** Whole percent off the list price, for the hint only. */
function percentOff(listPrice: number, price: number) {
  return Math.round((1 - price / listPrice) * 100);
}

function SaleState({ row, now, listPrice }: { row: SalePrice; now: number; listPrice: number }) {
  if (Date.parse(row.endsAt) <= now) return <Badge tone="neu">Đã hết hạn</Badge>;
  // The list price was lowered afterwards; the shop then sells at the list price (BR-PRC-02).
  if (Number(row.salePriceVnd) >= listPrice) return <Badge tone="warn">Không thấp hơn giá gốc, không áp dụng</Badge>;
  if (Date.parse(row.startsAt) > now) return <Badge tone="info">Chưa bắt đầu</Badge>;
  return <Badge tone="ok">Đang giảm</Badge>;
}

/** Sale prices of one variant: see the schedule, add a period, remove a period (FR-PRC-02, BR-PRC-01/02). */
export function SalePriceDialog({ variant, title, onClose }: { variant: Variant; title: string; onClose: () => void }) {
  const { api: admin, queries } = useAdmin();
  const api = useMemo(() => new ProductsApi(admin), [admin]);
  const toast = useToast();
  const listPrice = Number(variant.priceVnd);
  const key = ["catalog", "sale-prices", variant.id];
  const [draft, setDraft] = useState(defaults);
  const [error, setError] = useState<unknown>();
  const [removing, setRemoving] = useState<SalePrice>();

  const read = useQuery({ queryKey: key, queryFn: ({ signal }) => api.salePrices(variant.id!, signal) });
  // Taken with the data, so the state labels stay stable while the form is typed in.
  const now = read.dataUpdatedAt;
  const rows = [...(read.data?.items ?? [])].sort((a, b) => Date.parse(b.startsAt) - Date.parse(a.startsAt));

  function refresh() {
    void queries.invalidateQueries({ queryKey: key });
    void queries.invalidateQueries({ queryKey: productInsightsKey });
    void queries.invalidateQueries({ queryKey: [...productsKey, "list"] });
  }

  const add = useMutation({
    mutationFn: (body: Parameters<ProductsApi["addSalePrice"]>[1]) => api.addSalePrice(variant.id!, body),
    onSuccess: () => {
      toast.success("Đã đặt giá giảm.");
      setDraft(defaults());
      refresh();
    },
    onError: setError
  });
  const remove = useMutation({
    mutationFn: (row: SalePrice) => api.removeSalePrice(variant.id!, row.id, row.rowVersion),
    onSuccess: () => {
      toast.success("Đã bỏ giá giảm.");
      refresh();
    },
    onError: setError,
    onSettled: () => setRemoving(undefined)
  });
  const busy = add.isPending || remove.isPending;

  function change(patch: Partial<typeof draft>) {
    setDraft((old) => ({ ...old, ...patch }));
    setError(undefined);
  }

  function changePercent(percent: string) {
    const value = Number(percent);
    const valid = /^\d{1,2}$/.test(percent) && value > 0;
    // Rounded to a thousand đồng, the way prices are written in the shop.
    change({ percent, price: valid ? Math.max(1, Math.round((listPrice * (100 - value)) / 100_000) * 1000).toLocaleString("vi-VN") : "" });
  }

  function submit(event: FormEvent) {
    event.preventDefault();
    if (busy || !read.data) return;
    try {
      let salePriceVnd: number | null;
      try {
        salePriceVnd = parseVnd(draft.price);
      } catch (cause) {
        throw inputError("salePriceVnd", (cause as Error).message);
      }
      if (salePriceVnd === null) throw inputError("salePriceVnd", "Nhập giá bán khi giảm.");
      if (salePriceVnd >= listPrice) throw inputError("salePriceVnd", `Giá giảm phải thấp hơn giá gốc ${vnd.format(listPrice)}.`);
      const startsAt = fromVnDateTimeLocal(draft.startsAt);
      const endsAt = fromVnDateTimeLocal(draft.endsAt);
      if (!startsAt) throw inputError("startsAt", "Chọn thời điểm bắt đầu.");
      if (!endsAt || Date.parse(endsAt) <= Date.parse(startsAt)) throw inputError("endsAt", "Thời điểm kết thúc phải sau thời điểm bắt đầu.");
      if (Date.parse(endsAt) <= Date.now()) throw inputError("endsAt", "Thời điểm kết thúc đã qua.");
      setError(undefined);
      add.mutate({ rowVersion: read.data.rowVersion, salePriceVnd, startsAt, endsAt, note: draft.note.trim() || null });
    } catch (cause) {
      setError(cause);
    }
  }

  let typedPrice = 0;
  try {
    typedPrice = parseVnd(draft.price) ?? 0;
  } catch {
    // Shown as a field error on submit.
  }
  const hint =
    typedPrice > 0 && typedPrice < listPrice ? `Giảm ${percentOff(listPrice, typedPrice)}% so với giá gốc.` : undefined;

  return (
    <>
      <Modal
        open
        onOpenChange={(open) => {
          if (!open && !busy) onClose();
        }}
        title="Đặt giá giảm"
        subtitle={`${title} · Giá gốc ${vnd.format(listPrice)}`}
        badge={variant.sku ? <CopyableText value={variant.sku} label="SKU biến thể" variant="code-badge" size="xs" /> : undefined}
        footer={
          <>
            <Button variant="outline" size="md" disabled={busy} onClick={onClose}>
              Đóng
            </Button>
            <Button type="submit" form={FORM_ID} variant="primary" size="md" disabled={busy || !read.data}>
              {add.isPending && <Loader2 size={14} aria-hidden="true" className="animate-spin" />}
              <span>Lưu giá giảm</span>
            </Button>
          </>
        }
      >
        <div className="space-y-5">
          {Boolean(error) && <FormErrorBanner error={error} onReload={() => { setError(undefined); void read.refetch(); }} />}

          <section className="space-y-2">
            <h3 className="text-[13px] font-semibold text-[var(--fg)]">Các đợt giảm đã đặt</h3>
            {read.isPending ? (
              <PanelLoading label="Đang tải giá giảm…" rows={1} />
            ) : read.isError ? (
              <FormErrorBanner error={read.error} onReload={() => void read.refetch()} reloadLabel="Thử lại" />
            ) : rows.length === 0 ? (
              <p className="text-[13px] text-[var(--muted)]">Chưa có đợt giảm nào.</p>
            ) : (
              <ul className="divide-y divide-[var(--border-soft)] rounded-[var(--radius)] border border-[var(--border)]">
                {rows.map((row) => (
                  <li key={row.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 px-3 py-2.5">
                    <div className="min-w-0 flex-1">
                      <p className="flex flex-wrap items-center gap-2 text-[13px] font-semibold tabular-nums text-[var(--fg)]">
                        {vnd.format(Number(row.salePriceVnd))}
                        {Number(row.salePriceVnd) < listPrice && (
                          <span className="font-normal text-[var(--muted)]">−{percentOff(listPrice, Number(row.salePriceVnd))}%</span>
                        )}
                        <SaleState row={row} now={now} listPrice={listPrice} />
                      </p>
                      <p className="text-xs tabular-nums text-[var(--muted)]">
                        {formatVnDateTime(row.startsAt)} – {formatVnDateTime(row.endsAt)}
                      </p>
                      {row.note && <p className="truncate text-xs text-[var(--muted)]">{row.note}</p>}
                    </div>
                    <Button
                      variant="outline"
                      size="sm"
                      disabled={busy}
                      aria-label={`Bỏ đợt giảm ${vnd.format(Number(row.salePriceVnd))}`}
                      onClick={() => setRemoving(row)}
                    >
                      <Trash2 size={13} aria-hidden="true" />
                      <span>Bỏ</span>
                    </Button>
                  </li>
                ))}
              </ul>
            )}
          </section>

          <form id={FORM_ID} noValidate onSubmit={submit} className="space-y-4 border-t border-[var(--border-soft)] pt-4">
            <h3 className="text-[13px] font-semibold text-[var(--fg)]">Thêm đợt giảm mới</h3>
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-[120px_minmax(0,1fr)]">
              <FormField id="sale-percent" label="Giảm (%)">
                <Input
                  id="sale-percent"
                  inputMode="numeric"
                  placeholder="VD: 10"
                  value={draft.percent}
                  disabled={busy}
                  onChange={(event) => changePercent(event.target.value.trim())}
                />
              </FormField>
              <FormField id="sale-price" label="Giá bán khi giảm (VND)" required hint={hint} error={fieldMessage(error, "salePriceVnd")}>
                <Input
                  id="sale-price"
                  inputMode="numeric"
                  placeholder="Tự tính theo %, hoặc nhập tay"
                  value={draft.price}
                  disabled={busy}
                  aria-invalid={Boolean(fieldMessage(error, "salePriceVnd"))}
                  onChange={(event) => change({ price: event.target.value, percent: "" })}
                />
              </FormField>
            </div>
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <FormField id="sale-starts-at" label="Bắt đầu" required error={fieldMessage(error, "startsAt")}>
                <DateTimePicker
                  id="sale-starts-at"
                  ariaLabel="Bắt đầu giảm"
                  required
                  clearable={false}
                  value={draft.startsAt}
                  invalid={Boolean(fieldMessage(error, "startsAt"))}
                  disabled={busy}
                  onValueChange={(startsAt) => change({ startsAt })}
                />
              </FormField>
              <FormField id="sale-ends-at" label="Kết thúc" required error={fieldMessage(error, "endsAt")}>
                <DateTimePicker
                  id="sale-ends-at"
                  ariaLabel="Kết thúc giảm"
                  required
                  clearable={false}
                  value={draft.endsAt}
                  min={draft.startsAt || undefined}
                  invalid={Boolean(fieldMessage(error, "endsAt"))}
                  disabled={busy}
                  onValueChange={(endsAt) => change({ endsAt })}
                />
              </FormField>
            </div>
            <FormField id="sale-note" label="Ghi chú nội bộ">
              <Input id="sale-note" value={draft.note} disabled={busy} maxLength={200} onChange={(event) => change({ note: event.target.value })} />
            </FormField>
            <Alert tone="info">Đến giờ bắt đầu giá tự giảm, hết giờ tự về giá gốc. Hai đợt giảm không được trùng thời gian.</Alert>
          </form>
        </div>
      </Modal>

      <ConfirmDialog
        open={Boolean(removing)}
        onOpenChange={(open) => {
          if (!open && !busy) setRemoving(undefined);
        }}
        title="Bỏ đợt giảm giá này?"
        description={removing ? `Đợt giảm còn ${vnd.format(Number(removing.salePriceVnd))} sẽ bị xóa. Nếu đang giảm, sản phẩm về lại giá gốc ngay.` : ""}
        confirmLabel="Bỏ giá giảm"
        tone="danger"
        busy={remove.isPending}
        onConfirm={() => removing && remove.mutate(removing)}
      />
    </>
  );
}
