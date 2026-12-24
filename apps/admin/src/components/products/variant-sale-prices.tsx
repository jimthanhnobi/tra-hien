"use client";

import { useMemo, useRef, useState, type FormEvent } from "react";
import { useQuery } from "@tanstack/react-query";
import { Plus, Trash2 } from "lucide-react";
import { ApiError, isConcurrencyConflict } from "../../lib/api";
import { formatVnDateTime, toVnDateTimeLocal } from "../../lib/inventory-forms";
import { vnd } from "../../lib/product-forms";
import { productInsightsKey } from "../../lib/product-insights";
import { productsKey, type Variant } from "../../lib/products-api";
import {
  buildSalePrice,
  discountedPrice,
  hasSalePrice,
  percentOff,
  salePriceState,
  SalePricesApi,
  salePricesKey,
  type SalePrice,
  type SalePriceDraft,
  type SalePriceErrors,
  type SalePriceState
} from "../../lib/sale-prices-api";
import { isLostAnswer, readableError } from "../../lib/lost-answer";
import { useShown } from "../../lib/use-shown";
import { useAdmin } from "../providers";
import {
  Alert,
  Button,
  ConfirmDialog,
  DateTimePicker,
  EmptyState,
  FormErrorBanner,
  FormField,
  InlineLoading,
  Input,
  Modal,
  StatusBadge,
  useToast,
  type StatusMeta
} from "../ui/index";

const STATE: Record<SalePriceState, StatusMeta> = {
  active: { label: "Đang áp dụng", tone: "ok" },
  upcoming: { label: "Sắp tới", tone: "info" },
  ended: { label: "Đã hết", tone: "neu" },
  ineffective: { label: "Không thấp hơn giá gốc, không áp dụng", tone: "warn" }
};

const period = (item: SalePrice) => `${formatVnDateTime(item.startsAt)} đến ${formatVnDateTime(item.endsAt)}`;

function saveError(error: unknown): unknown {
  if (!(error instanceof ApiError)) return error;
  if (error.code === "sale_price_overlap") {
    return new Error("Khoảng thời gian này trùng với một khuyến mãi khác. Hãy đổi giờ hoặc xóa khuyến mãi cũ.");
  }
  if (error.code === "variant_not_sellable") return new Error("Biến thể phải đang hoạt động và có giá niêm yết.");
  if (error.code === "validation_failed" && error.fields.salePriceVnd) {
    return new Error("Giá khuyến mãi phải thấp hơn giá niêm yết đang lưu. Hãy tải lại trang để xem giá mới nhất.");
  }
  return error;
}

/** Mounted only for staff who hold `pricing.write`; the caller checks it, so nobody else causes a request. */
export function VariantSalePricesModal({ variant, title, onClose }: { variant: Variant & { id: string }; title: string; onClose: () => void }) {
  const { api: admin, queries } = useAdmin();
  const api = useMemo(() => new SalePricesApi(admin), [admin]);
  const toast = useToast();
  const [draft, setDraft] = useState<SalePriceDraft>(() => ({
    price: "",
    startsAt: toVnDateTimeLocal(new Date().toISOString()),
    endsAt: "",
    note: ""
  }));
  const [percent, setPercent] = useState("");
  const [errors, setErrors] = useState<SalePriceErrors>({});
  const [failure, setFailure] = useState<unknown>();
  const [notice, setNotice] = useState("");
  const [removing, setRemoving] = useState<SalePrice | null>(null);
  const [pending, setPending] = useState(false);
  const busy = useRef(false);
  const messages = useShown(failure || notice);

  const list = useQuery({
    queryKey: salePricesKey(variant.id),
    queryFn: ({ signal }) => api.list(variant.id, signal),
    refetchOnWindowFocus: false
  });
  const listPrice = variant.priceVnd == null ? null : Number(variant.priceVnd);
  const canAdd = variant.status === "active" && listPrice !== null;

  async function exclusive(work: () => Promise<void>) {
    if (busy.current) return;
    busy.current = true;
    setPending(true);
    setFailure(undefined);
    setNotice("");
    try {
      await work();
    } finally {
      busy.current = false;
      setPending(false);
      // Even after a failure: the answer may be lost while the price was saved, and the product table shows it.
      void queries.invalidateQueries({ queryKey: productInsightsKey });
      void queries.invalidateQueries({ queryKey: [...productsKey, "list"] });
    }
  }

  function add(event: FormEvent) {
    event.preventDefault();
    if (!list.data || listPrice === null) return;
    const built = buildSalePrice(draft, listPrice, list.data.rowVersion);
    setErrors(built.errors ?? {});
    const payload = built.payload;
    if (!payload) return;
    const saved = () => {
      setDraft(current => ({ ...current, price: "", endsAt: "", note: "" }));
      setPercent("");
      toast.success("Đã thêm giá khuyến mãi", `${vnd.format(payload.salePriceVnd)} cho ${title}`);
    };
    void exclusive(async () => {
      try {
        await api.create(variant.id, payload);
        saved();
        await list.refetch();
      } catch (error) {
        const fresh = await list.refetch();
        if (isLostAnswer(error) && fresh.isSuccess && hasSalePrice(fresh.data.items, payload)) saved();
        else if (isLostAnswer(error)) setNotice("Mất kết nối nên chưa rõ đã thêm hay chưa. Hãy tải lại danh sách rồi thử lại nếu chưa có.");
        else if (isConcurrencyConflict(error)) setNotice("Biến thể vừa được sửa. Đã tải bản mới, hãy xem lại rồi bấm Thêm.");
        else setFailure(saveError(error));
      }
    });
  }

  function remove(item: SalePrice) {
    void exclusive(async () => {
      try {
        await api.remove(variant.id, item.id, item.rowVersion);
        toast.success("Đã xóa giá khuyến mãi");
        await list.refetch();
      } catch (error) {
        const fresh = await list.refetch();
        const gone = fresh.isSuccess && !fresh.data.items.some(row => row.id === item.id);
        if (gone) toast.success("Đã xóa giá khuyến mãi");
        else if (isLostAnswer(error)) setNotice("Mất kết nối nên chưa rõ đã xóa hay chưa. Hãy tải lại danh sách rồi thử lại nếu vẫn còn.");
        else if (isConcurrencyConflict(error)) setNotice("Khuyến mãi này vừa được sửa. Đã tải bản mới, hãy xem lại.");
        else setFailure(error);
      } finally {
        setRemoving(null);
      }
    });
  }

  const refused = list.error instanceof ApiError && (list.error.status === 403 || list.error.status === 404);
  const items = refused ? undefined : list.data?.items;
  const set = (change: Partial<SalePriceDraft>) => setDraft(current => ({ ...current, ...change }));

  return (
    <Modal
      open
      onOpenChange={next => {
        if (!next && !pending) onClose();
      }}
      size="xl"
      title={`Giá khuyến mãi: ${title}`}
      subtitle={listPrice === null ? "Biến thể chưa có giá niêm yết." : `Giá niêm yết ${vnd.format(listPrice)}. Hết khuyến mãi, giá tự trở về giá niêm yết.`}
      footer={
        <Button variant="outline" size="md" disabled={pending} onClick={onClose}>
          Đóng
        </Button>
      }
    >
      <div className="min-w-0 space-y-5">
        <div ref={messages} className="space-y-4 empty:hidden">
          <FormErrorBanner error={failure} />
          {notice && <Alert tone="warn" role="status">{notice}</Alert>}
        </div>

        <section aria-label="Các khuyến mãi đã đặt" className="min-w-0 space-y-2">
          <h3 className="text-[13.5px] font-semibold text-[var(--fg)]">Các khuyến mãi đã đặt</h3>
          {list.isPending ? (
            <InlineLoading label="Đang tải giá khuyến mãi…" />
          ) : !items ? (
            <FormErrorBanner error={readableError(list.error)} onReload={() => void list.refetch()} reloadLabel="Thử tải lại" />
          ) : (
            <>
              {list.isError && (
                <FormErrorBanner error={readableError(list.error)} onReload={() => void list.refetch()} reloadLabel="Tải lại" />
              )}
              {items.length === 0 ? (
                <EmptyState title="Chưa có khuyến mãi nào" className="border-dashed py-6 shadow-none" />
              ) : (
                <ul className="space-y-2">
                  {items.map(item => {
                    const state = STATE[salePriceState(item, list.dataUpdatedAt, listPrice)];
                    return (
                      <li
                        key={item.id}
                        className="flex flex-wrap items-center justify-between gap-3 rounded-[var(--radius)] border border-[var(--border-soft)] bg-[var(--canvas)] px-3.5 py-2.5"
                      >
                        <div className="min-w-0 space-y-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <strong className="text-[14px] font-semibold tabular-nums text-[var(--fg)]">
                              {vnd.format(Number(item.salePriceVnd))}
                            </strong>
                            {listPrice !== null && Number(item.salePriceVnd) < listPrice && (
                              <span className="text-xs tabular-nums text-[var(--muted)]">−{percentOff(listPrice, Number(item.salePriceVnd))}%</span>
                            )}
                            <StatusBadge label={state.label} tone={state.tone} />
                          </div>
                          <p className="text-xs tabular-nums text-[var(--muted)]">{period(item)}</p>
                          {item.note && <p className="break-words text-xs text-[var(--fg-2)]">{item.note}</p>}
                        </div>
                        <Button
                          variant="outline"
                          size="sm"
                          disabled={pending}
                          aria-label={`Xóa khuyến mãi ${vnd.format(Number(item.salePriceVnd))}, ${period(item)}`}
                          onClick={() => setRemoving(item)}
                        >
                          <Trash2 size={13} aria-hidden="true" />
                          <span>Xóa</span>
                        </Button>
                      </li>
                    );
                  })}
                </ul>
              )}
            </>
          )}
        </section>

        {items && !canAdd && (
          <Alert tone="warn" role="status">
            Chỉ thêm được khuyến mãi khi biến thể đang hoạt động và đã có giá niêm yết.
          </Alert>
        )}
        {items && canAdd && (
          <form className="min-w-0 space-y-4 border-t border-[var(--border-soft)] pt-4" noValidate onSubmit={add} aria-label="Thêm khuyến mãi">
            <h3 className="text-[13.5px] font-semibold text-[var(--fg)]">Thêm khuyến mãi</h3>
            <div className="grid min-w-0 grid-cols-1 gap-4 sm:grid-cols-2">
              <FormField id="sale-price-percent" label="Giảm (%)" hint="Tự tính giá bên cạnh, làm tròn nghìn đồng.">
                <Input
                  id="sale-price-percent"
                  inputMode="numeric"
                  autoComplete="off"
                  maxLength={2}
                  placeholder="VD: 10"
                  value={percent}
                  disabled={pending}
                  onChange={event => {
                    const typed = event.target.value.trim();
                    setPercent(typed);
                    set({ price: discountedPrice(listPrice, typed) });
                  }}
                />
              </FormField>
              <FormField id="sale-price-amount" label="Giá khuyến mãi (đồng)" required error={errors.price}>
                <Input
                  id="sale-price-amount"
                  inputMode="numeric"
                  autoComplete="off"
                  maxLength={20}
                  value={draft.price}
                  invalid={Boolean(errors.price)}
                  disabled={pending}
                  onChange={event => {
                    setPercent("");
                    set({ price: event.target.value });
                  }}
                />
              </FormField>
              <FormField id="sale-price-start" label="Bắt đầu" required error={errors.startsAt}>
                <DateTimePicker
                  id="sale-price-start"
                  ariaLabel="Bắt đầu"
                  value={draft.startsAt}
                  invalid={Boolean(errors.startsAt)}
                  disabled={pending}
                  onValueChange={startsAt => set({ startsAt })}
                />
              </FormField>
              <FormField id="sale-price-end" label="Kết thúc" required error={errors.endsAt}>
                <DateTimePicker
                  id="sale-price-end"
                  ariaLabel="Kết thúc"
                  value={draft.endsAt}
                  invalid={Boolean(errors.endsAt)}
                  disabled={pending}
                  onValueChange={endsAt => set({ endsAt })}
                />
              </FormField>
              <FormField id="sale-price-note" label="Ghi chú nội bộ" className="sm:col-span-2">
                <Input
                  id="sale-price-note"
                  autoComplete="off"
                  maxLength={200}
                  value={draft.note}
                  disabled={pending}
                  onChange={event => set({ note: event.target.value })}
                />
              </FormField>
            </div>
            <Button type="submit" variant="primary" size="md" disabled={pending}>
              <Plus size={15} aria-hidden="true" />
              <span>{pending ? "Đang lưu…" : "Thêm khuyến mãi"}</span>
            </Button>
          </form>
        )}
      </div>

      <ConfirmDialog
        open={removing !== null}
        onOpenChange={next => {
          if (!next && !busy.current) setRemoving(null);
        }}
        title="Xóa giá khuyến mãi này?"
        description={
          removing
            ? `${vnd.format(Number(removing.salePriceVnd))}, ${period(removing)}. Nếu đang áp dụng, giá bán trở về giá niêm yết ngay. Đơn đã đặt không đổi.`
            : ""
        }
        confirmLabel="Xóa khuyến mãi"
        tone="danger"
        busy={pending}
        onConfirm={() => {
          if (removing) remove(removing);
        }}
      />
    </Modal>
  );
}
