"use client";

import { useCallback, useMemo, useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { ArrowDown, ArrowUp, RotateCcw, Save, SlidersHorizontal } from "lucide-react";
import { cn } from "../../lib/cn";
import {
  DEFAULT_TABLE_LAYOUT,
  ProductInsightsApi,
  moveColumn,
  productTableQueryKey,
  type ProductTableLayout,
  type TableDensity,
  type TableImage
} from "../../lib/product-insights";
import { useAdmin } from "../providers";
import { Button, Popover, useToast } from "../ui/index";
import { PRODUCT_TABLE_COLUMN_LABELS } from "./product-list-helpers";

const DENSITIES: readonly { id: TableDensity; label: string }[] = [
  { id: "compact", label: "Sít" },
  { id: "normal", label: "Vừa" },
  { id: "roomy", label: "Thoáng" }
];
const IMAGES: readonly { id: TableImage; label: string }[] = [
  { id: "none", label: "Ẩn" },
  { id: "small", label: "Nhỏ" },
  { id: "medium", label: "Vừa" },
  { id: "large", label: "To" }
];

/** The saved layout, plus the changes being tried out on screen before they are saved. */
export function useProductTableLayout(canSave: boolean) {
  const { api: admin, queries } = useAdmin();
  const api = useMemo(() => new ProductInsightsApi(admin), [admin]);
  const toast = useToast();
  const [draft, setDraft] = useState<ProductTableLayout | null>(null);
  const saved = useQuery({
    queryKey: productTableQueryKey,
    queryFn: ({ signal }) => api.tableLayout(signal),
    staleTime: 5 * 60_000,
    refetchOnWindowFocus: false
  });
  const save = useMutation({
    mutationFn: (layout: ProductTableLayout) => api.saveTableLayout(saved.data!.version, layout),
    onSuccess: (result) => {
      queries.setQueryData(productTableQueryKey, result);
      setDraft(null);
      toast.success("Đã lưu cách bày bảng", "Lần sau mở trang Sản phẩm vẫn giữ nguyên như vậy.");
    },
    onError: () => {
      void saved.refetch();
      toast.error("Chưa lưu được cách bày bảng", "Bấm Lưu thêm một lần nữa.");
    }
  });
  const layout = draft ?? saved.data?.layout ?? DEFAULT_TABLE_LAYOUT;
  return {
    layout,
    changed: draft !== null,
    canSave: canSave && saved.isSuccess,
    saving: save.isPending,
    change: setDraft,
    save: useCallback(() => save.mutate(layout), [save, layout])
  };
}

function Choice<T extends string>({ label, options, value, onChange }: {
  label: string;
  options: readonly { id: T; label: string }[];
  value: T;
  onChange: (value: T) => void;
}) {
  return (
    <div className="flex items-center justify-between gap-3">
      <span className="text-xs font-medium text-[var(--muted)]">{label}</span>
      <div role="group" aria-label={label} className="inline-flex rounded-[var(--radius)] border border-[var(--border)] p-0.5">
        {options.map((option) => (
          <button
            key={option.id}
            type="button"
            aria-pressed={value === option.id}
            onClick={() => onChange(option.id)}
            className={cn(
              "h-6 rounded-[var(--radius-sm)] px-2 text-xs font-medium transition-colors",
              value === option.id
                ? "bg-[var(--primary)] text-white"
                : "text-[var(--fg-2)] hover:bg-[var(--accent)]"
            )}
          >
            {option.label}
          </button>
        ))}
      </div>
    </div>
  );
}

export function ProductTableDesign({ design, hiddenIds }: {
  design: ReturnType<typeof useProductTableLayout>;
  /** Columns this account may not see at all. */
  hiddenIds: ReadonlySet<string>;
}) {
  const { layout, change } = design;
  const columns = layout.columns.filter((column) => !hiddenIds.has(column.id));
  return (
    <Popover
      align="end"
      ariaLabel="Thiết kế bảng"
      className="w-[312px] p-3.5"
      trigger={
        <Button variant="outline" size="sm" aria-label="Thiết kế bảng">
          <SlidersHorizontal size={14} aria-hidden="true" />
          <span>Thiết kế bảng</span>
        </Button>
      }
    >
      <div className="space-y-3">
        <Choice label="Khoảng cách" options={DENSITIES} value={layout.density} onChange={(density) => change({ ...layout, density })} />
        <Choice label="Ảnh sản phẩm" options={IMAGES} value={layout.image} onChange={(image) => change({ ...layout, image })} />
        <div className="border-t border-[var(--border-soft)] pt-2">
          <p className="pb-1 text-xs font-medium text-[var(--muted)]">Chọn cột và thứ tự từ trái sang phải</p>
          <ul>
            {columns.map((column, index) => {
              const label = PRODUCT_TABLE_COLUMN_LABELS[column.id] ?? column.id;
              return (
                <li key={column.id} className="flex items-center gap-1 rounded-[var(--radius-sm)] px-1 hover:bg-[var(--canvas)]">
                  <label className="flex min-w-0 flex-1 cursor-pointer items-center gap-2 py-1.5 text-[13px] text-[var(--fg)]">
                    <input
                      type="checkbox"
                      checked={column.visible}
                      onChange={(event) =>
                        change({
                          ...layout,
                          columns: layout.columns.map((item) =>
                            item.id === column.id ? { ...item, visible: event.target.checked } : item
                          )
                        })
                      }
                      className="h-4 w-4 cursor-pointer accent-[var(--primary)]"
                    />
                    <span className="truncate">{label}</span>
                  </label>
                  <Button variant="ghost" size="icon-sm" aria-label={`Đưa cột ${label} sang trái`} disabled={index === 0}
                    onClick={() => change({ ...layout, columns: moveColumn(layout.columns, column.id, -1) })}>
                    <ArrowUp size={13} aria-hidden="true" />
                  </Button>
                  <Button variant="ghost" size="icon-sm" aria-label={`Đưa cột ${label} sang phải`} disabled={index === columns.length - 1}
                    onClick={() => change({ ...layout, columns: moveColumn(layout.columns, column.id, 1) })}>
                    <ArrowDown size={13} aria-hidden="true" />
                  </Button>
                </li>
              );
            })}
          </ul>
        </div>
        <div className="flex items-center justify-between gap-2 border-t border-[var(--border-soft)] pt-3">
          <Button variant="ghost" size="sm" onClick={() => change(DEFAULT_TABLE_LAYOUT)}>
            <RotateCcw size={13} aria-hidden="true" />
            <span>Mặc định</span>
          </Button>
          {design.canSave && (
            <Button variant="primary" size="sm" disabled={!design.changed || design.saving} onClick={design.save}>
              <Save size={13} aria-hidden="true" />
              <span>{design.saving ? "Đang lưu…" : "Lưu cách bày"}</span>
            </Button>
          )}
        </div>
      </div>
    </Popover>
  );
}
