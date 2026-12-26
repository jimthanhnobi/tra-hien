"use client";

import { useMemo, useRef, useState, type FormEvent } from "react";
import { useQuery } from "@tanstack/react-query";
import { Loader2 } from "lucide-react";
import { isConcurrencyConflict } from "../../lib/api";
import {
  InventoryApi,
  inventoryCostCorrectionsKey,
  inventoryKey,
  type CostCorrectionPreview,
  type CostCorrectionRequest
} from "../../lib/inventory-api";
import {
  formatCostVnd,
  formatInt,
  formatVnDateTime,
  parseCostVnd,
  writeUnsettled
} from "../../lib/inventory-forms";
import { useAdmin } from "../providers";
import { Alert, Button, FormErrorBanner, FormField, Input, Modal, Textarea, useToast } from "../ui/index";

export interface CostCorrectionTarget {
  readonly movementId: string;
  readonly variantId: string;
  /** SKU and product name, or what the screen knows about the line. */
  readonly title: string;
  readonly quantity: number | string;
  /** Cost in force: the latest correction, or the cost on the document. */
  readonly unitCostVnd: number | string | null | undefined;
}

function Figure({ label, value, note }: { label: string; value: string; note?: string }) {
  return (
    <div className="min-w-0 rounded-[var(--radius)] border border-[var(--border-soft)] bg-[var(--bg)] px-3 py-2">
      <dt className="text-[12px] text-[var(--muted)]">{label}</dt>
      <dd className="mt-0.5 text-[14px] font-semibold tabular-nums text-[var(--fg)]">{value}</dd>
      {note && <dd className="mt-0.5 text-[12px] text-[var(--muted)]">{note}</dd>}
    </div>
  );
}

function expensedNote(amount: number): string {
  if (amount > 0) return "Cộng vào chi phí của tháng này.";
  if (amount < 0) return "Trừ khỏi chi phí của tháng này.";
  return "Không ảnh hưởng lãi lỗ.";
}

export function CostCorrectionDialog({ target, onClose }: {
  target: CostCorrectionTarget;
  onClose: () => void;
}) {
  const { api: admin, queries } = useAdmin();
  const api = useMemo(() => new InventoryApi(admin), [admin]);
  const toast = useToast();

  const [cost, setCost] = useState("");
  const [reason, setReason] = useState("");
  const [preview, setPreview] = useState<CostCorrectionPreview | null>(null);
  const [errors, setErrors] = useState<{ cost?: string; reason?: string }>({});
  const [apiError, setApiError] = useState<unknown>();
  const [pending, setPending] = useState<"preview" | "save" | null>(null);
  // A request whose answer was lost. It is repeated unchanged, with the same key, until its result is known.
  const [unanswered, setUnanswered] = useState<{ body: CostCorrectionRequest; key: string } | null>(null);
  const busy = useRef(false);

  const history = useQuery({
    queryKey: inventoryCostCorrectionsKey(target.variantId),
    queryFn: ({ signal }) => api.listCostCorrections(target.variantId, signal),
    refetchOnWindowFocus: false
  });
  const past = (history.data ?? []).filter(item => item.movementId === target.movementId);
  const currentCost = preview?.oldUnitCostVnd ?? past[0]?.newUnitCostVnd ?? target.unitCostVnd;
  const locked = pending !== null || unanswered !== null;

  async function run(kind: "preview" | "save", work: () => Promise<void>) {
    if (busy.current) return;
    busy.current = true;
    setPending(kind);
    setApiError(undefined);
    try {
      await work();
    } finally {
      busy.current = false;
      setPending(null);
    }
  }

  function readCost(): number | null {
    try {
      const value = parseCostVnd(cost);
      if (currentCost !== null && currentCost !== undefined && value === Number(currentCost)) {
        setErrors({ cost: "Giá vốn mới phải khác giá đang ghi." });
        return null;
      }
      setErrors({});
      return value;
    } catch (error) {
      setErrors({ cost: error instanceof Error ? error.message : "Giá vốn không hợp lệ." });
      return null;
    }
  }

  function showPreview() {
    const unitCostVnd = readCost();
    if (unitCostVnd === null) return;
    void run("preview", async () => {
      try {
        setPreview(await api.previewCostCorrection({ movementId: target.movementId, unitCostVnd }));
      } catch (error) {
        setApiError(error);
      }
    });
  }

  function save() {
    let request = unanswered;
    if (!request) {
      if (!preview) return;
      const text = reason.trim();
      if (Array.from(text).length < 3) {
        setErrors({ reason: "Nhập lý do sửa giá vốn, tối thiểu 3 ký tự." });
        return;
      }
      setErrors({});
      request = {
        key: crypto.randomUUID(),
        body: {
          movementId: target.movementId,
          expectedUnitCostVnd: preview.oldUnitCostVnd,
          unitCostVnd: preview.newUnitCostVnd,
          reason: text
        }
      };
    }
    const sent = request;
    void run("save", async () => {
      try {
        await api.correctCost(sent.body, sent.key);
        void queries.invalidateQueries({ queryKey: inventoryKey });
        toast.success("Đã sửa giá vốn", `${target.title} · ${formatCostVnd(sent.body.unitCostVnd)}`);
        onClose();
      } catch (error) {
        setApiError(error);
        const unsettled = writeUnsettled(error, unanswered !== null);
        setUnanswered(unsettled ? sent : null);
        if (!unsettled && isConcurrencyConflict(error)) {
          // Someone else corrected this line first: show the cost now in force and work the figures out again.
          setPreview(null);
          void queries.invalidateQueries({ queryKey: inventoryKey });
        }
        toast.error(
          unsettled ? "Chưa rõ giá vốn đã được sửa hay chưa" : "Không thể sửa giá vốn",
          unsettled ? "Bấm Thử lại yêu cầu cũ trong hộp thoại." : "Kiểm tra thông báo trong hộp thoại."
        );
      }
    });
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (preview || unanswered) save();
    else showPreview();
  }

  const formId = "cost-correction-form";
  return (
    <Modal
      open
      onOpenChange={open => {
        if (!open && !busy.current) onClose();
      }}
      size="lg"
      title="Sửa giá vốn đã nhập"
      subtitle={target.title}
      footer={
        <>
          <Button type="button" variant="outline" size="md" disabled={pending !== null} onClick={onClose}>
            Đóng
          </Button>
          <Button type="submit" form={formId} variant="primary" size="md" disabled={pending !== null}>
            {pending !== null && <Loader2 size={14} aria-hidden="true" className="animate-spin" />}
            <span>
              {unanswered
                ? "Thử lại yêu cầu cũ"
                : preview
                  ? pending === "save" ? "Đang ghi…" : "Ghi giá vốn mới"
                  : pending === "preview" ? "Đang tính…" : "Tính thử"}
            </span>
          </Button>
        </>
      }
    >
      <form id={formId} noValidate onSubmit={submit} className="space-y-4">
        <p className="text-[13px] leading-relaxed text-[var(--muted)]">
          Số lượng tồn, phiếu nhập đã chốt và các đơn cũ giữ nguyên. Tiền chênh của hàng đã xuất kho
          ghi vào chi phí của tháng này, lãi lỗ các tháng trước không đổi.
        </p>

        <FormErrorBanner error={apiError} />
        {unanswered && (
          <Alert tone="warn" role="status">
            Chưa rõ máy chủ đã ghi giá vốn mới hay chưa. Bấm “Thử lại yêu cầu cũ”: giá vốn chỉ được sửa một lần.
          </Alert>
        )}

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <dl className="m-0 grid grid-cols-2 gap-3 sm:col-span-2">
            <Figure label="Số lượng của dòng" value={formatInt(target.quantity)} />
            <Figure label="Giá vốn đang ghi" value={formatCostVnd(currentCost)} />
          </dl>
          <FormField
            id="cost-correction-cost"
            label="Giá vốn đúng (VND)"
            required
            error={errors.cost}
            className="sm:col-span-2"
          >
            <Input
              id="cost-correction-cost"
              type="text"
              inputMode="numeric"
              autoComplete="off"
              value={cost}
              disabled={locked}
              invalid={Boolean(errors.cost)}
              onChange={event => {
                setCost(event.target.value);
                setPreview(null);
                setErrors({});
              }}
            />
          </FormField>
        </div>

        {preview && (
          <>
            <section
              aria-label="Kết quả tính thử"
              className="rounded-[var(--radius)] border border-[var(--border)] bg-[var(--canvas)] p-3"
            >
              <dl className="m-0 grid grid-cols-1 gap-3 sm:grid-cols-3">
                <Figure
                  label="Giá vốn bình quân trước"
                  value={formatCostVnd(preview.avgCostBeforeVnd)}
                />
                <Figure
                  label="Giá vốn bình quân sau"
                  value={formatCostVnd(preview.avgCostAfterVnd)}
                  note={`Đang tồn ${formatInt(preview.onHand)}`}
                />
                <Figure
                  label="Chênh của hàng đã xuất"
                  value={formatCostVnd(preview.expensedVnd)}
                  note={expensedNote(preview.expensedVnd)}
                />
              </dl>
            </section>
            <FormField id="cost-correction-reason" label="Lý do sửa" required error={errors.reason}>
              <Textarea
                id="cost-correction-reason"
                value={reason}
                maxLength={2000}
                disabled={locked}
                invalid={Boolean(errors.reason)}
                placeholder="Ví dụ: nhập nhầm giá trên hóa đơn"
                onChange={event => {
                  setReason(event.target.value);
                  setErrors({});
                }}
              />
            </FormField>
          </>
        )}

        {history.isError && (
          <Alert tone="warn" role="status">Chưa tải được các lần sửa trước của dòng này.</Alert>
        )}
        {past.length > 0 && (
          <section aria-labelledby="cost-correction-history" className="space-y-2">
            <h3 id="cost-correction-history" className="text-[13px] font-semibold text-[var(--fg)]">
              Các lần sửa trước
            </h3>
            <ul className="m-0 list-none space-y-2 p-0">
              {past.map(item => (
                <li
                  key={item.id}
                  className="rounded-[var(--radius)] border border-[var(--border-soft)] px-3 py-2 text-[12.5px] text-[var(--fg-2)]"
                >
                  <span className="tabular-nums">
                    {formatVnDateTime(item.occurredAt)} · {formatCostVnd(item.oldUnitCostVnd)} →{" "}
                    <strong className="font-semibold text-[var(--fg)]">{formatCostVnd(item.newUnitCostVnd)}</strong>
                  </span>
                  <span className="mt-0.5 block break-words text-[var(--muted)]">{item.reason}</span>
                </li>
              ))}
            </ul>
          </section>
        )}
      </form>
    </Modal>
  );
}
