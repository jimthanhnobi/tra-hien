import {
  addDaysIso,
  buildCustomPeriod,
  buildMonthPeriod,
  buildYearPeriod,
  formatVietnamDate,
  parseIsoDateStrict,
  type FinancePeriod
} from "./finance-utils";

/** The periods every report offers. Same calendar rules as ReportPeriod on the server: Vietnam dates, weeks from Monday. */
export const REPORT_KINDS = ["day", "week", "month", "quarter", "year", "custom"] as const;
export type ReportKind = (typeof REPORT_KINDS)[number];

export interface ReportSelection {
  readonly kind: ReportKind;
  /** Any day of the period; not used by a custom one. */
  readonly date: string;
  /** First and last day of a custom period, both included. */
  readonly start: string;
  readonly end: string;
}

const pad = (value: number) => String(value).padStart(2, "0");
const daysBetween = (from: string, to: string) => Math.round((Date.parse(to) - Date.parse(from)) / 86_400_000);

export function currentSelection(kind: ReportKind, today: string): ReportSelection {
  return { kind, date: today, start: `${today.slice(0, 8)}01`, end: today };
}

export function resolvePeriod(selection: ReportSelection): { period: FinancePeriod } | { error: string } {
  if (selection.kind === "custom") return buildCustomPeriod(selection.start, selection.end);
  const day = parseIsoDateStrict(selection.date);
  const invalid = { error: "Ngày không hợp lệ. Chọn ngày từ năm 2000 đến 2100." };
  if (!day) return invalid;
  const { year, month } = day;
  if (selection.kind === "month") {
    const period = buildMonthPeriod(`${year}-${pad(month)}`);
    return period ? { period } : invalid;
  }
  if (selection.kind === "year") {
    const period = buildYearPeriod(year);
    return period ? { period } : invalid;
  }
  if (selection.kind === "quarter") {
    const quarter = Math.ceil(month / 3);
    const from = `${year}-${pad(quarter * 3 - 2)}-01`;
    const to = quarter === 4 ? `${year + 1}-01-01` : `${year}-${pad(quarter * 3 + 1)}-01`;
    return { period: { from, to, endInclusive: addDaysIso(to, -1), label: `Quý ${quarter}/${year}` } };
  }
  if (selection.kind === "day") {
    const from = selection.date;
    return { period: { from, to: addDaysIso(from, 1), endInclusive: from, label: `Ngày ${formatVietnamDate(from)}` } };
  }
  const sinceMonday = (new Date(Date.UTC(year, month - 1, day.day)).getUTCDay() + 6) % 7;
  const from = addDaysIso(selection.date, -sinceMonday);
  const endInclusive = addDaysIso(from, 6);
  return {
    period: { from, to: addDaysIso(from, 7), endInclusive, label: `Tuần ${formatVietnamDate(from)} – ${formatVietnamDate(endInclusive)}` }
  };
}

/** The period right before or right after; a custom one moves by its own length. */
export function shiftSelection(selection: ReportSelection, direction: -1 | 1): ReportSelection {
  const resolved = resolvePeriod(selection);
  if (!("period" in resolved)) return selection;
  const { from, to, endInclusive } = resolved.period;
  if (selection.kind === "custom") {
    const days = daysBetween(from, to) * direction;
    return { ...selection, start: addDaysIso(from, days), end: addDaysIso(endInclusive, days) };
  }
  return { ...selection, date: direction < 0 ? addDaysIso(from, -1) : to };
}

/** What the report endpoints take: the kind with a day, or the two ends of a custom period. */
export function periodQuery(selection: ReportSelection) {
  return selection.kind === "custom"
    ? { period: selection.kind, from: selection.start, to: selection.end }
    : { period: selection.kind, date: selection.date };
}
