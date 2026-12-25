import { addDaysIso, formatVietnamDate, getVietnamToday } from "./finance-utils";
import { currentSelection, REPORT_KINDS, type ReportKind, type ReportSelection } from "./report-period";
import type { ListAddress } from "./list-address";
import type { StockReportFilters, StockReportStep } from "./inventory-api";

type Address = ListAddress<"period" | "date" | "from" | "to" | "tab" | "q" | "type" | "category" | "direct" | "show" | "sort" | "page" | "pageSize">;

/** The period named in the page address; this month when there is none. */
export function reportSelection(address: Address, today = getVietnamToday().isoDate): ReportSelection {
  const kind = (REPORT_KINDS as readonly string[]).includes(address.period ?? "") ? (address.period as ReportKind) : "month";
  const start = currentSelection(kind, today);
  return { kind, date: address.date ?? today, start: address.from ?? start.start, end: address.to ?? start.end };
}

export function selectionAddress(selection: ReportSelection): Address {
  return selection.kind === "custom"
    ? { period: "custom", date: undefined, from: selection.start, to: selection.end }
    : { period: selection.kind, date: selection.date, from: undefined, to: undefined };
}

export function reportFilters(address: Address): Omit<StockReportFilters, "period" | "date" | "from" | "to"> {
  return {
    q: address.q,
    typeId: address.type,
    categoryId: address.category && address.category !== "none" ? address.category : undefined,
    categoryOnly: address.direct && address.category && address.category !== "none" ? true : undefined,
    uncategorized: address.category === "none" ? true : undefined,
    show: address.show as StockReportFilters["show"]
  };
}

/** "So kỳ trước: tăng 12,5%" against the period before; words when a percentage would mean nothing. */
export function changeText(now: number, before: number): string {
  if (now === before) return "Bằng kỳ trước";
  if (before === 0) return "Kỳ trước: 0";
  const percent = ((now - before) / Math.abs(before)) * 100;
  return `So kỳ trước: ${percent > 0 ? "tăng" : "giảm"} ${new Intl.NumberFormat("vi-VN", { maximumFractionDigits: 1 }).format(Math.abs(percent))}%`;
}

export function stepNames(steps: readonly StockReportStep[]): { short: string; full: string }[] {
  return steps.map(({ from, to }) => {
    const last = addDaysIso(to, -1);
    if (from === last) return { short: `${from.slice(8)}/${from.slice(5, 7)}`, full: `Ngày ${formatVietnamDate(from)}` };
    if (from.endsWith("-01") && to.endsWith("-01")) {
      return { short: `T${Number(from.slice(5, 7))}`, full: `Tháng ${Number(from.slice(5, 7))}/${from.slice(0, 4)}` };
    }
    return { short: `${from.slice(8)}/${from.slice(5, 7)}`, full: `${formatVietnamDate(from)} – ${formatVietnamDate(last)}` };
  });
}
