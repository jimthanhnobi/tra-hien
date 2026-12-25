"use client";

import type { ReactNode } from "react";
import * as DropdownMenu from "@radix-ui/react-dropdown-menu";
import { ChevronDown, Copy, Download, FileSpreadsheet, Loader2, Printer, QrCode, TableProperties } from "lucide-react";
import { Button } from "../ui/index";

const count = new Intl.NumberFormat("vi-VN");

const linkClass = "inline-flex min-h-8 items-center gap-1.5 rounded-[var(--radius-sm)] text-left font-medium text-[var(--primary)] underline-offset-2 hover:text-[var(--primary-hover)] hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--primary)] disabled:opacity-55";

interface MenuAction {
  label: string;
  note: string;
  icon: ReactNode;
  run: () => void;
}

function ActionMenu({ label, icon, busy = false, actions }: { label: string; icon: ReactNode; busy?: boolean; actions: readonly MenuAction[] }) {
  return (
    // Not modal: an action may open a dialog, which takes the focus and the pointer itself.
    <DropdownMenu.Root modal={false}>
      <DropdownMenu.Trigger asChild>
        <Button variant="outline" size="md" disabled={busy}>
          <span className="max-sm:hidden">{busy ? <Loader2 size={15} aria-hidden="true" className="animate-spin" /> : icon}</span>
          <span>{label}</span>
          <ChevronDown size={14} aria-hidden="true" className="text-[var(--muted)]" />
        </Button>
      </DropdownMenu.Trigger>
      <DropdownMenu.Portal>
        <DropdownMenu.Content
          side="top"
          align="end"
          sideOffset={6}
          collisionPadding={8}
          className="z-40 w-[290px] max-w-[calc(100vw-16px)] rounded-[var(--radius)] border border-[var(--border)] bg-[var(--bg)] p-1 shadow-[var(--shadow-popover)]"
        >
          {actions.map((action) => (
            <DropdownMenu.Item
              key={action.label}
              textValue={action.label}
              onSelect={action.run}
              className="flex cursor-pointer items-start gap-2.5 rounded-[var(--radius-sm)] px-2.5 py-2 text-[13px] text-[var(--fg)] outline-none hover:bg-[var(--accent)] focus:bg-[var(--accent)]"
            >
              <span aria-hidden="true" className="mt-0.5 text-[var(--muted)]">{action.icon}</span>
              <span>
                <span className="block font-medium">{action.label}</span>
                <span className="block text-xs leading-[18px] text-[var(--muted)]">{action.note}</span>
              </span>
            </DropdownMenu.Item>
          ))}
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  );
}

/** What can be done with the ticked products. Stays in sight at the bottom while the list scrolls. */
export function ProductSelectionBar({ selected, max, selectAll, onClear, onCopy, onPrintLabels, onExportExcel, exporting, onPrintList }: {
  selected: number;
  max: number;
  /** Left out when there is nothing more to select. */
  selectAll?: { total: number; busy: boolean; run: () => void };
  onClear: () => void;
  onCopy: (withNames: boolean) => void;
  onPrintLabels: () => void;
  onExportExcel: () => void;
  exporting: boolean;
  onPrintList: () => void;
}) {
  return (
    <div
      role="region"
      aria-label="Sản phẩm đã chọn"
      className="sticky bottom-3 z-20 flex flex-wrap items-center justify-between gap-x-4 gap-y-2 rounded-[var(--radius-card)] border border-[var(--primary-border)] bg-[var(--bg)] px-4 py-2.5 shadow-[var(--shadow-popover)]"
    >
      <div className="flex flex-wrap items-center gap-x-5 gap-y-1 text-[13px] text-[var(--fg)]">
        <p role="status">
          Đang chọn <strong className="font-semibold tabular-nums">{count.format(selected)}</strong> sản phẩm
        </p>
        <button type="button" onClick={onClear} className={linkClass}>Bỏ chọn</button>
        {selectAll && (
          <button type="button" disabled={selectAll.busy} onClick={selectAll.run} className={linkClass}>
            {selectAll.busy && <Loader2 size={14} aria-hidden="true" className="animate-spin" />}
            {selectAll.total > max
              ? `Chọn ${count.format(max)} sản phẩm đầu (tối đa ${count.format(max)} mỗi lần)`
              : `Chọn tất cả ${count.format(selectAll.total)} sản phẩm đang lọc`}
          </button>
        )}
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <ActionMenu
          label="Sao chép"
          icon={<Copy size={15} aria-hidden="true" />}
          actions={[
            { label: "Sao chép mã", note: "Mỗi dòng một mã.", icon: <Copy size={15} />, run: () => onCopy(false) },
            { label: "Sao chép mã + tên", note: "Dán được vào Excel và vào ô dán danh sách của Kho.", icon: <TableProperties size={15} />, run: () => onCopy(true) }
          ]}
        />
        <Button variant="outline" size="md" onClick={onPrintLabels}>
          <Printer size={15} aria-hidden="true" className="max-sm:hidden" />
          <span>In tem QR</span>
        </Button>
        <ActionMenu
          label={exporting ? "Đang tạo…" : "Xuất file"}
          icon={<Download size={15} aria-hidden="true" />}
          busy={exporting}
          actions={[
            { label: "Excel danh sách", note: "Mã, tên, loại, danh mục, giá, địa chỉ QR.", icon: <FileSpreadsheet size={15} />, run: onExportExcel },
            { label: "Danh sách mã QR để in", note: "Giấy A4 có hình QR, lưu được thành PDF.", icon: <QrCode size={15} />, run: onPrintList }
          ]}
        />
      </div>
    </div>
  );
}
