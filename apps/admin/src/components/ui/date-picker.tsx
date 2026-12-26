"use client";

import {
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type FocusEvent,
  type KeyboardEvent,
  type MouseEvent
} from "react";
import * as DropdownMenu from "@radix-ui/react-dropdown-menu";
import {
  Calendar,
  ChevronLeft,
  ChevronRight,
  Clock,
  Minus,
  Plus,
  X
} from "lucide-react";
import { cn } from "../../lib/cn";

export type DatePickerSize = "sm" | "md";
export type DatePickerAlign = "start" | "center" | "end";

interface BasePickerProps {
  id?: string;
  name?: string;
  value?: string;
  defaultValue?: string;
  onValueChange?: (value: string) => void;
  min?: string;
  max?: string;
  placeholder?: string;
  disabled?: boolean;
  required?: boolean;
  invalid?: boolean;
  clearable?: boolean;
  size?: DatePickerSize;
  align?: DatePickerAlign;
  ariaLabel?: string;
  ariaDescribedBy?: string;
  className?: string;
  contentClassName?: string;
}

export interface DatePickerProps extends BasePickerProps {
  dayFilter?: (isoDate: string) => boolean;
}

export interface MonthPickerProps extends BasePickerProps {
  compact?: boolean;
}

export interface DateTimePickerProps extends BasePickerProps {
  dayFilter?: (isoDate: string) => boolean;
}

interface DateParts {
  year: number;
  month: number;
  day: number;
}

interface MonthParts {
  year: number;
  month: number;
}

interface DateTimeParts {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
}

interface CalendarCell extends DateParts {
  iso: string;
  inCurrentMonth: boolean;
}

const VN_TIME_ZONE = "Asia/Ho_Chi_Minh";
const MIN_PICKER_YEAR = 2000;
const MAX_PICKER_YEAR = 2100;
const MAX_DECADE_START = 2090;

const WEEKDAY_LABELS = ["T2", "T3", "T4", "T5", "T6", "T7", "CN"] as const;
const MONTH_SHORT_LABELS = [
  "Thg 1",
  "Thg 2",
  "Thg 3",
  "Thg 4",
  "Thg 5",
  "Thg 6",
  "Thg 7",
  "Thg 8",
  "Thg 9",
  "Thg 10",
  "Thg 11",
  "Thg 12"
] as const;

const DAYS_PER_MONTH = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31] as const;
const SAKAMOTO_OFFSETS = [0, 3, 2, 5, 0, 3, 5, 1, 4, 6, 2, 4] as const;
const HOURS_24 = Array.from({ length: 24 }, (_, idx) => idx);
const MINUTES_60 = Array.from({ length: 60 }, (_, idx) => idx);
const PICKER_CONTENT_SCROLL_CLASS =
  "max-h-[min(82dvh,calc(var(--radix-dropdown-menu-content-available-height,var(--radix-popper-available-height,420px))-8px))] overflow-x-hidden overflow-y-auto overscroll-contain";

function pad2(n: number): string {
  return String(n).padStart(2, "0");
}

function pad4(n: number): string {
  return String(n).padStart(4, "0");
}

function isLeapYear(year: number): boolean {
  return (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
}

function daysInMonth(year: number, month: number): number {
  if (month === 2 && isLeapYear(year)) {
    return 29;
  }
  return DAYS_PER_MONTH[month - 1] ?? 31;
}

/**
 * Pure integer weekday calculation (Tomohiko Sakamoto's algorithm).
 * Returns 0 for Monday (T2) through 6 for Sunday (CN).
 */
function dayOfWeekMondayZero(year: number, month: number, day: number): number {
  const y = month < 3 ? year - 1 : year;
  const offset = SAKAMOTO_OFFSETS[month - 1] ?? 0;
  const sunZero =
    (y +
      Math.floor(y / 4) -
      Math.floor(y / 100) +
      Math.floor(y / 400) +
      offset +
      day) %
    7;
  return (sunZero + 6) % 7;
}

function shiftMonth(year: number, month: number, delta: number): MonthParts {
  const total = year * 12 + (month - 1) + delta;
  const nextYear = Math.floor(total / 12);
  const nextMonth = (((total % 12) + 12) % 12) + 1;
  return { year: nextYear, month: nextMonth };
}

function clampYear(year: number): number {
  if (year < MIN_PICKER_YEAR) return MIN_PICKER_YEAR;
  if (year > MAX_PICKER_YEAR) return MAX_PICKER_YEAR;
  return year;
}

function getDecadeStart(year: number): number {
  const clamped = clampYear(year);
  const start = Math.floor((clamped - MIN_PICKER_YEAR) / 10) * 10 + MIN_PICKER_YEAR;
  return start > MAX_DECADE_START ? MAX_DECADE_START : start;
}

function getDecadeYears(decadeStart: number): number[] {
  const end = decadeStart >= MAX_DECADE_START ? MAX_PICKER_YEAR : decadeStart + 9;
  const years: number[] = [];
  for (let y = decadeStart; y <= end; y += 1) {
    years.push(y);
  }
  return years;
}

function formatIsoDate(d: DateParts): string {
  return `${pad4(d.year)}-${pad2(d.month)}-${pad2(d.day)}`;
}

function formatDisplayDate(d: DateParts): string {
  return `${pad2(d.day)}/${pad2(d.month)}/${pad4(d.year)}`;
}

function formatIsoMonth(m: MonthParts): string {
  return `${pad4(m.year)}-${pad2(m.month)}`;
}

function formatDisplayMonth(m: MonthParts, compact: boolean): string {
  return compact
    ? `${pad2(m.month)}/${pad4(m.year)}`
    : `Tháng ${pad2(m.month)}/${pad4(m.year)}`;
}

function formatIsoDateTime(dt: DateTimeParts): string {
  return `${pad4(dt.year)}-${pad2(dt.month)}-${pad2(dt.day)}T${pad2(dt.hour)}:${pad2(dt.minute)}`;
}

function formatDisplayDateTime(dt: DateTimeParts): string {
  return `${pad2(dt.day)}/${pad2(dt.month)}/${pad4(dt.year)} ${pad2(dt.hour)}:${pad2(dt.minute)}`;
}

function parseIsoDate(raw: string | undefined): DateParts | null {
  if (!raw) return null;
  const match = /^(\d{4})-(\d{2})-(\d{2})(?:$|T)/.exec(raw.trim());
  if (!match) return null;
  const year = Number.parseInt(match[1], 10);
  const month = Number.parseInt(match[2], 10);
  const day = Number.parseInt(match[3], 10);
  if (month < 1 || month > 12) return null;
  if (day < 1 || day > daysInMonth(year, month)) return null;
  return { year, month, day };
}

function parseIsoMonth(raw: string | undefined): MonthParts | null {
  if (!raw) return null;
  const match = /^(\d{4})-(\d{2})(?:$|-)/.exec(raw.trim());
  if (!match) return null;
  const year = Number.parseInt(match[1], 10);
  const month = Number.parseInt(match[2], 10);
  if (month < 1 || month > 12) return null;
  return { year, month };
}

function parseIsoDateTime(
  raw: string | undefined,
  fallbackEdge?: "min" | "max"
): DateTimeParts | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  const dtMatch = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::\d{2})?$/.exec(
    trimmed
  );
  if (dtMatch) {
    const year = Number.parseInt(dtMatch[1], 10);
    const month = Number.parseInt(dtMatch[2], 10);
    const day = Number.parseInt(dtMatch[3], 10);
    const hour = Number.parseInt(dtMatch[4], 10);
    const minute = Number.parseInt(dtMatch[5], 10);
    if (month < 1 || month > 12) return null;
    if (day < 1 || day > daysInMonth(year, month)) return null;
    if (hour < 0 || hour > 23 || minute < 0 || minute > 59) return null;
    return { year, month, day, hour, minute };
  }
  if (fallbackEdge) {
    const d = parseIsoDate(trimmed);
    if (d) {
      return {
        ...d,
        hour: fallbackEdge === "max" ? 23 : 0,
        minute: fallbackEdge === "max" ? 59 : 0
      };
    }
  }
  return null;
}

function compareDate(a: DateParts, b: DateParts): number {
  return a.year - b.year || a.month - b.month || a.day - b.day;
}

function compareMonth(a: MonthParts, b: MonthParts): number {
  return a.year - b.year || a.month - b.month;
}

function compareDateTime(a: DateTimeParts, b: DateTimeParts): number {
  return (
    a.year - b.year ||
    a.month - b.month ||
    a.day - b.day ||
    a.hour - b.hour ||
    a.minute - b.minute
  );
}

function clampDateTime(
  dt: DateTimeParts,
  minDt: DateTimeParts | null,
  maxDt: DateTimeParts | null
): DateTimeParts {
  let result = dt;
  if (minDt && compareDateTime(result, minDt) < 0) {
    result = { ...minDt };
  }
  if (maxDt && compareDateTime(result, maxDt) > 0) {
    result = { ...maxDt };
  }
  return result;
}

const VN_DATE_TIME_FORMATTER = new Intl.DateTimeFormat("en-CA", {
  timeZone: VN_TIME_ZONE,
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23"
});

function getVietnamNowParts(): DateTimeParts {
  const parts = VN_DATE_TIME_FORMATTER.formatToParts(new Date());
  const read = (type: Intl.DateTimeFormatPartTypes): number => {
    const raw = parts.find((item) => item.type === type)?.value;
    return raw ? Number.parseInt(raw, 10) : 0;
  };
  const hourRaw = read("hour");
  return {
    year: read("year"),
    month: read("month"),
    day: read("day"),
    hour: hourRaw === 24 ? 0 : hourRaw,
    minute: read("minute")
  };
}

function buildCalendarCells(viewYear: number, viewMonth: number): CalendarCell[] {
  const leadingCount = dayOfWeekMondayZero(viewYear, viewMonth, 1);
  const prev = shiftMonth(viewYear, viewMonth, -1);
  const next = shiftMonth(viewYear, viewMonth, 1);
  const prevDays = daysInMonth(prev.year, prev.month);
  const currentDays = daysInMonth(viewYear, viewMonth);

  const cells: CalendarCell[] = [];

  for (let i = leadingCount - 1; i >= 0; i -= 1) {
    const day = prevDays - i;
    const cellDate: DateParts = { year: prev.year, month: prev.month, day };
    cells.push({
      ...cellDate,
      iso: formatIsoDate(cellDate),
      inCurrentMonth: false
    });
  }

  for (let day = 1; day <= currentDays; day += 1) {
    const cellDate: DateParts = { year: viewYear, month: viewMonth, day };
    cells.push({
      ...cellDate,
      iso: formatIsoDate(cellDate),
      inCurrentMonth: true
    });
  }

  const trailingCount = 42 - cells.length;
  for (let day = 1; day <= trailingCount; day += 1) {
    const cellDate: DateParts = { year: next.year, month: next.month, day };
    cells.push({
      ...cellDate,
      iso: formatIsoDate(cellDate),
      inCurrentMonth: false
    });
  }

  return cells;
}

function isMonthOutOfBounds(
  year: number,
  month: number,
  minDate: DateParts | null,
  maxDate: DateParts | null
): boolean {
  const firstDay: DateParts = { year, month, day: 1 };
  const lastDay: DateParts = { year, month, day: daysInMonth(year, month) };
  if (minDate && compareDate(lastDay, minDate) < 0) return true;
  if (maxDate && compareDate(firstDay, maxDate) > 0) return true;
  return false;
}

function isYearOutOfBounds(
  year: number,
  minYear: number | null,
  maxYear: number | null
): boolean {
  if (minYear !== null && year < minYear) return true;
  if (maxYear !== null && year > maxYear) return true;
  return false;
}

const PICKER_CONTROLS = "button:not(:disabled), input:not(:disabled)";

function pickerControls(root: HTMLElement): HTMLElement[] {
  return [...root.querySelectorAll<HTMLElement>(PICKER_CONTROLS)].filter(
    (node) => node.getClientRects().length > 0
  );
}

/** The one cell of a grid that Tab stops at: the chosen one, else today, else the first. */
function gridEntry(grid: HTMLElement): HTMLElement | undefined {
  const cells = pickerControls(grid);
  return (
    cells.find((cell) => cell.matches('[aria-pressed="true"], [aria-selected="true"]')) ??
    cells.find((cell) => cell.matches('[aria-current="date"]')) ??
    cells[0]
  );
}

const ARROW_STEPS: Record<string, (columns: number) => number> = {
  ArrowLeft: () => -1,
  ArrowRight: () => 1,
  ArrowUp: (columns) => -columns,
  ArrowDown: (columns) => columns
};

/**
 * The surrounding menu primitive cancels Tab and knows only menu items, so the picker moves
 * the focus itself: Tab between controls (one stop per grid), arrow keys inside a grid.
 */
function handlePickerContentKeyDown(event: KeyboardEvent<HTMLDivElement>) {
  if (event.key === "Escape") return;
  event.stopPropagation();
  const root = event.currentTarget;
  const active = document.activeElement as HTMLElement | null;
  const grid = active?.closest<HTMLElement>("[data-picker-grid]");

  if (event.key === "Tab") {
    event.preventDefault();
    const stops = pickerControls(root).filter((node) => {
      const own = node.closest<HTMLElement>("[data-picker-grid]");
      return !own || (own === grid ? node === active : node === gridEntry(own));
    });
    const index = active ? stops.indexOf(active) : -1;
    const next = event.shiftKey ? (index <= 0 ? stops.length : index) - 1 : (index + 1) % stops.length;
    stops[next]?.focus();
    return;
  }

  const step = ARROW_STEPS[event.key]?.(Number(grid?.dataset.pickerGrid));
  if (!grid || !active || !step) return;
  event.preventDefault();
  const cells = [...grid.querySelectorAll<HTMLButtonElement>("button")];
  for (let index = cells.indexOf(active as HTMLButtonElement) + step; cells[index]; index += step) {
    if (cells[index]!.disabled) continue;
    cells[index]!.focus();
    return;
  }
}

/** Choosing a month or year replaces the grid, and with it the focused button. */
function useGridFocusAfter(viewMode: string) {
  const panelRef = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    if (document.activeElement && document.activeElement !== document.body) return;
    const grid = panelRef.current?.querySelector<HTMLElement>("[data-picker-grid]");
    if (grid) gridEntry(grid)?.focus();
  }, [viewMode]);
  return panelRef;
}

function useControllableIsoValue(
  controlledValue: string | undefined,
  defaultValue: string | undefined,
  onValueChange: ((value: string) => void) | undefined
) {
  const [uncontrolledValue, setUncontrolledValue] = useState(
    () => defaultValue ?? ""
  );
  const hiddenInputRef = useRef<HTMLInputElement | null>(null);
  const isControlled = controlledValue !== undefined;
  const currentValue = isControlled ? controlledValue : uncontrolledValue;

  const setValue = useCallback(
    (next: string) => {
      if (!isControlled) {
        setUncontrolledValue(next);
      }
      onValueChange?.(next);
    },
    [isControlled, onValueChange]
  );

  useEffect(() => {
    if (isControlled) return;
    const form = hiddenInputRef.current?.form;
    if (!form) return;
    const handleReset = () => {
      const next = defaultValue ?? "";
      setUncontrolledValue(next);
      onValueChange?.(next);
    };
    form.addEventListener("reset", handleReset);
    return () => {
      form.removeEventListener("reset", handleReset);
    };
  }, [defaultValue, isControlled, onValueChange]);

  return { currentValue, setValue, hiddenInputRef };
}

function buildTriggerClassName({
  size,
  invalid,
  open,
  showClearButton,
  className
}: {
  size: DatePickerSize;
  invalid: boolean;
  open: boolean;
  showClearButton: boolean;
  className?: string;
}): string {
  const sizeClass = size === "sm" ? "h-8 text-[12.5px]" : "h-9 text-[13.5px]";
  const paddingClass =
    size === "sm"
      ? showClearButton
        ? "pl-2.5 pr-8"
        : "px-2.5"
      : showClearButton
        ? "pl-3 pr-8"
        : "px-3";
  const borderClass = open
    ? invalid
      ? "border-[var(--bad)] ring-2 ring-[var(--bad-bg)] focus:border-[var(--bad)] focus:ring-[var(--bad-bg)]"
      : "border-[var(--primary)] ring-2 ring-[var(--primary-soft)] focus:border-[var(--primary)] focus:ring-[var(--primary-soft)]"
    : invalid
      ? "border-[var(--bad)] focus:border-[var(--bad)] focus:ring-[var(--bad-bg)]"
      : "border-[var(--border)] hover:border-[var(--muted)]/50 focus:border-[var(--primary)] focus:ring-[var(--primary-soft)]";

  return cn(
    "inline-flex w-full items-center justify-between gap-2 rounded-[10px] border bg-[var(--bg)] text-left tabular-nums transition-colors focus:outline-none focus-visible:outline-none focus:ring-2 disabled:cursor-not-allowed disabled:bg-[var(--canvas)] disabled:text-[var(--muted)]",
    sizeClass,
    paddingClass,
    borderClass,
    className
  );
}

interface CalendarPanelProps {
  viewYear: number;
  viewMonth: number;
  viewMode: "day" | "month" | "year";
  decadeStart: number;
  selectedDate: DateParts | null;
  todayDate: DateParts;
  minDate: DateParts | null;
  maxDate: DateParts | null;
  dayFilter?: (isoDate: string) => boolean;
  onViewYearChange: (year: number) => void;
  onViewMonthChange: (month: number) => void;
  onViewModeChange: (mode: "day" | "month" | "year") => void;
  onDecadeStartChange: (decadeStart: number) => void;
  onSelectDate: (date: DateParts) => void;
}

function CalendarPanel({
  viewYear,
  viewMonth,
  viewMode,
  decadeStart,
  selectedDate,
  todayDate,
  minDate,
  maxDate,
  dayFilter,
  onViewYearChange,
  onViewMonthChange,
  onViewModeChange,
  onDecadeStartChange,
  onSelectDate
}: CalendarPanelProps) {
  const cells = useMemo(
    () => buildCalendarCells(viewYear, viewMonth),
    [viewYear, viewMonth]
  );

  const decadeYears = useMemo(
    () => getDecadeYears(decadeStart),
    [decadeStart]
  );

  const isDayDisabled = useCallback(
    (cell: CalendarCell): boolean => {
      if (minDate && compareDate(cell, minDate) < 0) return true;
      if (maxDate && compareDate(cell, maxDate) > 0) return true;
      if (dayFilter && !dayFilter(cell.iso)) return true;
      return false;
    },
    [dayFilter, maxDate, minDate]
  );

  const canGoPrevMonth =
    viewYear > MIN_PICKER_YEAR || (viewYear === MIN_PICKER_YEAR && viewMonth > 1);
  const canGoNextMonth =
    viewYear < MAX_PICKER_YEAR || (viewYear === MAX_PICKER_YEAR && viewMonth < 12);

  if (viewMode === "year") {
    const decadeEnd = decadeYears[decadeYears.length - 1] ?? decadeStart;
    return (
      <div>
        <div className="mb-2 flex items-center justify-between gap-1">
          <button
            type="button"
            disabled={decadeStart <= MIN_PICKER_YEAR}
            aria-label="Thập kỷ trước"
            onClick={() =>
              onDecadeStartChange(Math.max(MIN_PICKER_YEAR, decadeStart - 10))
            }
            className="inline-flex h-7 w-7 items-center justify-center rounded-[var(--radius-md)] text-[var(--fg-2)] transition-colors hover:bg-[var(--accent)] hover:text-[var(--fg)] focus:outline-none focus:ring-2 focus:ring-[var(--primary-soft)] disabled:cursor-not-allowed disabled:opacity-40"
          >
            <ChevronLeft size={15} aria-hidden="true" />
          </button>

          <button
            type="button"
            onClick={() => onViewModeChange("month")}
            aria-label="Quay lại chọn tháng"
            className="rounded-[var(--radius-md)] px-2.5 py-1 text-[13px] font-semibold tabular-nums text-[var(--fg)] transition-colors hover:bg-[var(--accent)] focus:outline-none focus:ring-2 focus:ring-[var(--primary-soft)]"
          >
            {decadeStart} – {decadeEnd}
          </button>

          <button
            type="button"
            disabled={decadeStart >= MAX_DECADE_START}
            aria-label="Thập kỷ sau"
            onClick={() =>
              onDecadeStartChange(Math.min(MAX_DECADE_START, decadeStart + 10))
            }
            className="inline-flex h-7 w-7 items-center justify-center rounded-[var(--radius-md)] text-[var(--fg-2)] transition-colors hover:bg-[var(--accent)] hover:text-[var(--fg)] focus:outline-none focus:ring-2 focus:ring-[var(--primary-soft)] disabled:cursor-not-allowed disabled:opacity-40"
          >
            <ChevronRight size={15} aria-hidden="true" />
          </button>
        </div>

        <div data-picker-grid="3" className="grid grid-cols-3 gap-1.5">
          {decadeYears.map((year) => {
            const disabled = isYearOutOfBounds(
              year,
              minDate?.year ?? null,
              maxDate?.year ?? null
            );
            const isSelectedYear = selectedDate?.year === year;
            const isCurrentYear = todayDate.year === year;

            return (
              <button
                key={year}
                type="button"
                disabled={disabled}
                aria-pressed={isSelectedYear}
                onClick={() => {
                  onViewYearChange(year);
                  onViewModeChange("month");
                }}
                className={cn(
                  "h-9 rounded-[var(--radius-md)] text-[12.5px] tabular-nums transition-colors focus:outline-none focus:ring-2 focus:ring-[var(--primary-soft)]",
                  disabled
                    ? "cursor-not-allowed text-[var(--muted)] opacity-35"
                    : isSelectedYear
                      ? "bg-[var(--primary)] font-semibold text-white hover:bg-[var(--primary-hover)]"
                      : isCurrentYear
                        ? "border border-[var(--primary)] bg-[var(--primary-soft)]/50 font-semibold text-[var(--primary-ink)] hover:bg-[var(--primary-soft)]"
                        : "text-[var(--fg)] hover:bg-[var(--accent)]"
                )}
              >
                {year}
              </button>
            );
          })}
        </div>
      </div>
    );
  }

  if (viewMode === "month") {
    return (
      <div>
        <div className="mb-2 flex items-center justify-between gap-1">
          <button
            type="button"
            disabled={viewYear <= MIN_PICKER_YEAR}
            aria-label="Năm trước"
            onClick={() => onViewYearChange(Math.max(MIN_PICKER_YEAR, viewYear - 1))}
            className="inline-flex h-7 w-7 items-center justify-center rounded-[var(--radius-md)] text-[var(--fg-2)] transition-colors hover:bg-[var(--accent)] hover:text-[var(--fg)] focus:outline-none focus:ring-2 focus:ring-[var(--primary-soft)] disabled:cursor-not-allowed disabled:opacity-40"
          >
            <ChevronLeft size={15} aria-hidden="true" />
          </button>

          <button
            type="button"
            onClick={() => {
              onDecadeStartChange(getDecadeStart(viewYear));
              onViewModeChange("year");
            }}
            aria-label="Chọn nhanh năm"
            className="rounded-[var(--radius-md)] px-2.5 py-1 text-[13px] font-semibold tabular-nums text-[var(--fg)] transition-colors hover:bg-[var(--accent)] focus:outline-none focus:ring-2 focus:ring-[var(--primary-soft)]"
          >
            Năm {viewYear}
          </button>

          <button
            type="button"
            disabled={viewYear >= MAX_PICKER_YEAR}
            aria-label="Năm sau"
            onClick={() => onViewYearChange(Math.min(MAX_PICKER_YEAR, viewYear + 1))}
            className="inline-flex h-7 w-7 items-center justify-center rounded-[var(--radius-md)] text-[var(--fg-2)] transition-colors hover:bg-[var(--accent)] hover:text-[var(--fg)] focus:outline-none focus:ring-2 focus:ring-[var(--primary-soft)] disabled:cursor-not-allowed disabled:opacity-40"
          >
            <ChevronRight size={15} aria-hidden="true" />
          </button>
        </div>

        <div data-picker-grid="3" className="grid grid-cols-3 gap-1.5">
          {MONTH_SHORT_LABELS.map((label, idx) => {
            const monthNumber = idx + 1;
            const disabled = isMonthOutOfBounds(
              viewYear,
              monthNumber,
              minDate,
              maxDate
            );
            const isSelectedMonth =
              selectedDate?.year === viewYear &&
              selectedDate?.month === monthNumber;
            const isCurrentMonth =
              todayDate.year === viewYear && todayDate.month === monthNumber;

            return (
              <button
                key={monthNumber}
                type="button"
                disabled={disabled}
                aria-pressed={isSelectedMonth}
                onClick={() => {
                  onViewMonthChange(monthNumber);
                  onViewModeChange("day");
                }}
                className={cn(
                  "h-9 rounded-[var(--radius-md)] text-[12.5px] transition-colors focus:outline-none focus:ring-2 focus:ring-[var(--primary-soft)]",
                  disabled
                    ? "cursor-not-allowed text-[var(--muted)] opacity-35"
                    : isSelectedMonth
                      ? "bg-[var(--primary)] font-semibold text-white hover:bg-[var(--primary-hover)]"
                      : isCurrentMonth
                        ? "border border-[var(--primary)] bg-[var(--primary-soft)]/50 font-semibold text-[var(--primary-ink)] hover:bg-[var(--primary-soft)]"
                        : "text-[var(--fg)] hover:bg-[var(--accent)]"
                )}
              >
                {label}
              </button>
            );
          })}
        </div>
      </div>
    );
  }

  return (
    <div>
      <div className="mb-2 flex items-center justify-between gap-1">
        <button
          type="button"
          disabled={!canGoPrevMonth}
          aria-label="Tháng trước"
          onClick={() => {
            const prev = shiftMonth(viewYear, viewMonth, -1);
            onViewYearChange(clampYear(prev.year));
            onViewMonthChange(prev.month);
          }}
          className="inline-flex h-7 w-7 items-center justify-center rounded-[var(--radius-md)] text-[var(--fg-2)] transition-colors hover:bg-[var(--accent)] hover:text-[var(--fg)] focus:outline-none focus:ring-2 focus:ring-[var(--primary-soft)] disabled:cursor-not-allowed disabled:opacity-40"
        >
          <ChevronLeft size={15} aria-hidden="true" />
        </button>

        <button
          type="button"
          onClick={() => onViewModeChange("month")}
          aria-label={`Chọn nhanh tháng và năm, hiện tại Tháng ${viewMonth}, ${viewYear}`}
          className="rounded-[var(--radius-md)] px-2.5 py-1 text-[13px] font-semibold tabular-nums text-[var(--fg)] transition-colors hover:bg-[var(--accent)] focus:outline-none focus:ring-2 focus:ring-[var(--primary-soft)]"
        >
          Tháng {viewMonth}, {viewYear}
        </button>

        <button
          type="button"
          disabled={!canGoNextMonth}
          aria-label="Tháng sau"
          onClick={() => {
            const next = shiftMonth(viewYear, viewMonth, 1);
            onViewYearChange(clampYear(next.year));
            onViewMonthChange(next.month);
          }}
          className="inline-flex h-7 w-7 items-center justify-center rounded-[var(--radius-md)] text-[var(--fg-2)] transition-colors hover:bg-[var(--accent)] hover:text-[var(--fg)] focus:outline-none focus:ring-2 focus:ring-[var(--primary-soft)] disabled:cursor-not-allowed disabled:opacity-40"
        >
          <ChevronRight size={15} aria-hidden="true" />
        </button>
      </div>

      <div className="mb-1 grid grid-cols-7 text-center">
        {WEEKDAY_LABELS.map((weekday) => (
          <span
            key={weekday}
            className="py-1 text-[11px] font-medium text-[var(--muted)]"
          >
            {weekday}
          </span>
        ))}
      </div>

      <div data-picker-grid="7" className="grid grid-cols-7 gap-y-0.5">
        {cells.map((cell) => {
          const disabled = isDayDisabled(cell);
          const isSelected =
            selectedDate !== null && compareDate(cell, selectedDate) === 0;
          const isToday = compareDate(cell, todayDate) === 0;

          return (
            <button
              key={cell.iso}
              type="button"
              disabled={disabled}
              aria-label={formatDisplayDate(cell)}
              aria-pressed={isSelected}
              aria-current={isToday ? "date" : undefined}
              onClick={() => {
                if (disabled) return;
                if (!cell.inCurrentMonth) {
                  onViewYearChange(clampYear(cell.year));
                  onViewMonthChange(cell.month);
                }
                onSelectDate({
                  year: cell.year,
                  month: cell.month,
                  day: cell.day
                });
              }}
              className={cn(
                "mx-auto inline-flex h-8 w-8 items-center justify-center rounded-full text-[12.5px] tabular-nums transition-colors focus:outline-none focus:ring-2 focus:ring-[var(--primary-soft)]",
                disabled
                  ? "cursor-not-allowed text-[var(--muted)] opacity-35"
                  : isSelected
                    ? "bg-[var(--primary)] font-semibold text-white hover:bg-[var(--primary-hover)]"
                    : isToday
                      ? "border border-[var(--primary)] bg-[var(--primary-soft)]/60 font-semibold text-[var(--primary-ink)] hover:bg-[var(--primary-soft)]"
                      : cell.inCurrentMonth
                        ? "text-[var(--fg)] hover:bg-[var(--accent)]"
                        : "text-[var(--muted)] hover:bg-[var(--accent)] hover:text-[var(--fg)]"
              )}
            >
              {cell.day}
            </button>
          );
        })}
      </div>
    </div>
  );
}

export function DatePicker({
  id,
  name,
  value,
  defaultValue,
  onValueChange,
  min,
  max,
  dayFilter,
  placeholder = "dd/mm/yyyy",
  disabled = false,
  required = false,
  invalid = false,
  clearable,
  size = "md",
  align = "start",
  ariaLabel,
  ariaDescribedBy,
  className,
  contentClassName
}: DatePickerProps) {
  const generatedId = useId();
  const dialogId = `${generatedId}-dialog`;
  const { currentValue, setValue, hiddenInputRef } = useControllableIsoValue(
    value,
    defaultValue,
    onValueChange
  );

  const selectedDate = useMemo(() => parseIsoDate(currentValue), [currentValue]);
  const minDate = useMemo(() => parseIsoDate(min), [min]);
  const maxDate = useMemo(() => parseIsoDate(max), [max]);
  const effectiveClearable = clearable ?? !required;

  const [open, setOpen] = useState(false);
  const [viewMode, setViewMode] = useState<"day" | "month" | "year">("day");
  const panelRef = useGridFocusAfter(viewMode);
  const [viewYear, setViewYear] = useState<number>(() => {
    const initial = parseIsoDate(value ?? defaultValue);
    return clampYear(initial ? initial.year : getVietnamNowParts().year);
  });
  const [viewMonth, setViewMonth] = useState<number>(() => {
    const initial = parseIsoDate(value ?? defaultValue);
    return initial ? initial.month : getVietnamNowParts().month;
  });
  const [decadeStart, setDecadeStart] = useState<number>(() =>
    getDecadeStart(viewYear)
  );
  const [todayDate, setTodayDate] = useState<DateParts>(() => {
    const now = getVietnamNowParts();
    return { year: now.year, month: now.month, day: now.day };
  });

  const effectiveOpen = disabled ? false : open;
  const displayText = selectedDate ? formatDisplayDate(selectedDate) : "";
  const showClearButton = Boolean(
    effectiveClearable && selectedDate && !disabled
  );

  const isTodayDisabled = useMemo(() => {
    if (minDate && compareDate(todayDate, minDate) < 0) return true;
    if (maxDate && compareDate(todayDate, maxDate) > 0) return true;
    if (dayFilter && !dayFilter(formatIsoDate(todayDate))) return true;
    return false;
  }, [dayFilter, maxDate, minDate, todayDate]);

  const handleOpenChange = useCallback(
    (nextOpen: boolean) => {
      if (disabled && nextOpen) return;
      if (nextOpen) {
        const now = getVietnamNowParts();
        const vnToday: DateParts = {
          year: now.year,
          month: now.month,
          day: now.day
        };
        setTodayDate(vnToday);
        const anchor = selectedDate ?? vnToday;
        const clampedYear = clampYear(anchor.year);
        setViewYear(clampedYear);
        setViewMonth(anchor.month);
        setDecadeStart(getDecadeStart(clampedYear));
        setViewMode("day");
      }
      setOpen(nextOpen);
    },
    [disabled, selectedDate]
  );

  const handleSelectDate = useCallback(
    (date: DateParts) => {
      setValue(formatIsoDate(date));
      setOpen(false);
    },
    [setValue]
  );

  const handleTodayClick = useCallback(() => {
    const now = getVietnamNowParts();
    const vnToday: DateParts = {
      year: now.year,
      month: now.month,
      day: now.day
    };
    if (minDate && compareDate(vnToday, minDate) < 0) return;
    if (maxDate && compareDate(vnToday, maxDate) > 0) return;
    if (dayFilter && !dayFilter(formatIsoDate(vnToday))) return;
    setValue(formatIsoDate(vnToday));
    setOpen(false);
  }, [dayFilter, maxDate, minDate, setValue]);

  const handleClear = useCallback(
    (event?: MouseEvent<HTMLButtonElement>) => {
      event?.stopPropagation();
      // The clear button disappears with the value, so the focus goes back to the field.
      event?.currentTarget.parentElement?.querySelector("button")?.focus();
      setValue("");
      setOpen(false);
    },
    [setValue]
  );

  const normalizedHiddenValue = selectedDate ? formatIsoDate(selectedDate) : "";

  return (
    <div className="relative flex w-full items-center">
      {name && (
        <input
          ref={hiddenInputRef}
          type="hidden"
          name={name}
          value={normalizedHiddenValue}
          disabled={disabled}
        />
      )}

      <DropdownMenu.Root
        modal={false}
        open={effectiveOpen}
        onOpenChange={handleOpenChange}
      >
        <DropdownMenu.Trigger asChild disabled={disabled}>
          <button
            {...(id ? { id } : {})}
            type="button"
            role="combobox"
            aria-controls={dialogId}
            aria-haspopup="dialog"
            aria-expanded={effectiveOpen}
            aria-label={ariaLabel}
            aria-describedby={ariaDescribedBy}
            aria-invalid={invalid || undefined}
            aria-required={required || undefined}
            disabled={disabled}
            className={buildTriggerClassName({
              size,
              invalid,
              open: effectiveOpen,
              showClearButton,
              className
            })}
          >
            <span className="flex min-w-0 flex-1 items-center gap-2">
              <Calendar
                size={size === "sm" ? 13 : 14}
                aria-hidden="true"
                className="shrink-0 text-[var(--muted)]"
              />
              <span
                className={cn(
                  "min-w-0 truncate",
                  displayText ? "text-[var(--fg)]" : "text-[var(--muted)]"
                )}
              >
                {displayText || placeholder}
              </span>
            </span>
          </button>
        </DropdownMenu.Trigger>

        <DropdownMenu.Portal>
          <DropdownMenu.Content
            id={dialogId}
            align={align}
            sideOffset={5}
            collisionPadding={8}
            role="dialog"
            aria-orientation={undefined}
            aria-modal="false"
            aria-label={ariaLabel ? `Chọn ${ariaLabel}` : "Chọn ngày"}
            data-ui-picker-content="true"
            onKeyDown={handlePickerContentKeyDown}
            className={cn(
              "pointer-events-auto z-[75] w-[288px] max-w-[calc(100vw-16px)] rounded-[var(--radius)] border border-[var(--border)] bg-[var(--bg)] shadow-[var(--shadow-popover)] focus:outline-none",
              PICKER_CONTENT_SCROLL_CLASS,
              contentClassName
            )}
          >
            <div ref={panelRef} className="p-2.5">
              <CalendarPanel
                viewYear={viewYear}
                viewMonth={viewMonth}
                viewMode={viewMode}
                decadeStart={decadeStart}
                selectedDate={selectedDate}
                todayDate={todayDate}
                minDate={minDate}
                maxDate={maxDate}
                dayFilter={dayFilter}
                onViewYearChange={setViewYear}
                onViewMonthChange={setViewMonth}
                onViewModeChange={setViewMode}
                onDecadeStartChange={setDecadeStart}
                onSelectDate={handleSelectDate}
              />
            </div>

            <div className="flex items-center justify-between gap-2 border-t border-[var(--border-soft)] bg-[var(--canvas)] px-2.5 py-2">
              <button
                type="button"
                disabled={isTodayDisabled}
                onClick={handleTodayClick}
                className="inline-flex h-7 items-center rounded-[var(--radius-md)] px-2 text-xs font-medium text-[var(--primary-ink)] transition-colors hover:bg-[var(--primary-soft)] focus:outline-none focus:ring-2 focus:ring-[var(--primary-soft)] disabled:cursor-not-allowed disabled:text-[var(--muted)] disabled:opacity-45"
              >
                Hôm nay
              </button>

              {effectiveClearable && (
                <button
                  type="button"
                  disabled={!selectedDate}
                  onClick={() => handleClear()}
                  className="inline-flex h-7 items-center rounded-[var(--radius-md)] px-2 text-xs font-medium text-[var(--fg-2)] transition-colors hover:bg-[var(--accent)] hover:text-[var(--fg)] focus:outline-none focus:ring-2 focus:ring-[var(--primary-soft)] disabled:cursor-not-allowed disabled:text-[var(--muted)] disabled:opacity-45"
                >
                  Xóa
                </button>
              )}
            </div>
          </DropdownMenu.Content>
        </DropdownMenu.Portal>
      </DropdownMenu.Root>

      {showClearButton && (
        <button
          type="button"
          disabled={disabled}
          aria-label={ariaLabel ? `Xóa ${ariaLabel}` : "Xóa ngày đã chọn"}
          onClick={handleClear}
          className="absolute right-1.5 inline-flex h-5 w-5 items-center justify-center rounded-[var(--radius-sm)] text-[var(--muted)] transition-colors hover:bg-[var(--accent)] hover:text-[var(--fg)] focus:outline-none focus:ring-2 focus:ring-[var(--primary-soft)] disabled:pointer-events-none disabled:opacity-40"
        >
          <X size={13} aria-hidden="true" />
        </button>
      )}
    </div>
  );
}

export function MonthPicker({
  id,
  name,
  value,
  defaultValue,
  onValueChange,
  min,
  max,
  compact = false,
  placeholder,
  disabled = false,
  required = false,
  invalid = false,
  clearable,
  size = "md",
  align = "start",
  ariaLabel,
  ariaDescribedBy,
  className,
  contentClassName
}: MonthPickerProps) {
  const generatedId = useId();
  const dialogId = `${generatedId}-dialog`;
  const { currentValue, setValue, hiddenInputRef } = useControllableIsoValue(
    value,
    defaultValue,
    onValueChange
  );

  const selectedMonth = useMemo(
    () => parseIsoMonth(currentValue),
    [currentValue]
  );
  const minMonth = useMemo(() => parseIsoMonth(min), [min]);
  const maxMonth = useMemo(() => parseIsoMonth(max), [max]);
  const effectiveClearable = clearable ?? !required;

  const [open, setOpen] = useState(false);
  const [viewMode, setViewMode] = useState<"month" | "year">("month");
  const panelRef = useGridFocusAfter(viewMode);
  const [viewYear, setViewYear] = useState<number>(() => {
    const initial = parseIsoMonth(value ?? defaultValue);
    return clampYear(initial ? initial.year : getVietnamNowParts().year);
  });
  const [decadeStart, setDecadeStart] = useState<number>(() =>
    getDecadeStart(viewYear)
  );
  const [currentVnMonth, setCurrentVnMonth] = useState<MonthParts>(() => {
    const now = getVietnamNowParts();
    return { year: now.year, month: now.month };
  });

  const effectiveOpen = disabled ? false : open;
  const displayText = selectedMonth
    ? formatDisplayMonth(selectedMonth, compact)
    : "";
  const effectivePlaceholder = placeholder ?? (compact ? "mm/yyyy" : "Chọn tháng");
  const showClearButton = Boolean(
    effectiveClearable && selectedMonth && !disabled
  );

  const prevVnMonth = useMemo(
    () => shiftMonth(currentVnMonth.year, currentVnMonth.month, -1),
    [currentVnMonth]
  );

  const isMonthDisabled = useCallback(
    (m: MonthParts): boolean => {
      if (minMonth && compareMonth(m, minMonth) < 0) return true;
      if (maxMonth && compareMonth(m, maxMonth) > 0) return true;
      return false;
    },
    [maxMonth, minMonth]
  );

  const decadeYears = useMemo(
    () => getDecadeYears(decadeStart),
    [decadeStart]
  );

  const handleOpenChange = useCallback(
    (nextOpen: boolean) => {
      if (disabled && nextOpen) return;
      if (nextOpen) {
        const now = getVietnamNowParts();
        const vnMonth: MonthParts = { year: now.year, month: now.month };
        setCurrentVnMonth(vnMonth);
        const anchorYear = clampYear(selectedMonth?.year ?? vnMonth.year);
        setViewYear(anchorYear);
        setDecadeStart(getDecadeStart(anchorYear));
        setViewMode("month");
      }
      setOpen(nextOpen);
    },
    [disabled, selectedMonth]
  );

  const handleSelectMonth = useCallback(
    (m: MonthParts) => {
      if (isMonthDisabled(m)) return;
      setValue(formatIsoMonth(m));
      setOpen(false);
    },
    [isMonthDisabled, setValue]
  );

  const handleClear = useCallback(
    (event?: MouseEvent<HTMLButtonElement>) => {
      event?.stopPropagation();
      // The clear button disappears with the value, so the focus goes back to the field.
      event?.currentTarget.parentElement?.querySelector("button")?.focus();
      setValue("");
      setOpen(false);
    },
    [setValue]
  );

  const normalizedHiddenValue = selectedMonth
    ? formatIsoMonth(selectedMonth)
    : "";
  const decadeEnd = decadeYears[decadeYears.length - 1] ?? decadeStart;

  return (
    <div className="relative flex w-full items-center">
      {name && (
        <input
          ref={hiddenInputRef}
          type="hidden"
          name={name}
          value={normalizedHiddenValue}
          disabled={disabled}
        />
      )}

      <DropdownMenu.Root
        modal={false}
        open={effectiveOpen}
        onOpenChange={handleOpenChange}
      >
        <DropdownMenu.Trigger asChild disabled={disabled}>
          <button
            {...(id ? { id } : {})}
            type="button"
            role="combobox"
            aria-controls={dialogId}
            aria-haspopup="dialog"
            aria-expanded={effectiveOpen}
            aria-label={ariaLabel}
            aria-describedby={ariaDescribedBy}
            aria-invalid={invalid || undefined}
            aria-required={required || undefined}
            disabled={disabled}
            className={buildTriggerClassName({
              size,
              invalid,
              open: effectiveOpen,
              showClearButton,
              className
            })}
          >
            <span className="flex min-w-0 flex-1 items-center gap-2">
              <Calendar
                size={size === "sm" ? 13 : 14}
                aria-hidden="true"
                className="shrink-0 text-[var(--muted)]"
              />
              <span
                className={cn(
                  "min-w-0 truncate",
                  displayText ? "text-[var(--fg)]" : "text-[var(--muted)]"
                )}
              >
                {displayText || effectivePlaceholder}
              </span>
            </span>
          </button>
        </DropdownMenu.Trigger>

        <DropdownMenu.Portal>
          <DropdownMenu.Content
            id={dialogId}
            align={align}
            sideOffset={5}
            collisionPadding={8}
            role="dialog"
            aria-orientation={undefined}
            aria-modal="false"
            aria-label={ariaLabel ? `Chọn ${ariaLabel}` : "Chọn tháng"}
            data-ui-picker-content="true"
            onKeyDown={handlePickerContentKeyDown}
            className={cn(
              "pointer-events-auto z-[75] w-[280px] max-w-[calc(100vw-16px)] rounded-[var(--radius)] border border-[var(--border)] bg-[var(--bg)] shadow-[var(--shadow-popover)] focus:outline-none",
              PICKER_CONTENT_SCROLL_CLASS,
              contentClassName
            )}
          >
            <div ref={panelRef} className="p-2.5">
              {viewMode === "year" ? (
                <div>
                  <div className="mb-2 flex items-center justify-between gap-1">
                    <button
                      type="button"
                      disabled={decadeStart <= MIN_PICKER_YEAR}
                      aria-label="Thập kỷ trước"
                      onClick={() =>
                        setDecadeStart(
                          Math.max(MIN_PICKER_YEAR, decadeStart - 10)
                        )
                      }
                      className="inline-flex h-7 w-7 items-center justify-center rounded-[var(--radius-md)] text-[var(--fg-2)] transition-colors hover:bg-[var(--accent)] hover:text-[var(--fg)] focus:outline-none focus:ring-2 focus:ring-[var(--primary-soft)] disabled:cursor-not-allowed disabled:opacity-40"
                    >
                      <ChevronLeft size={15} aria-hidden="true" />
                    </button>

                    <button
                      type="button"
                      onClick={() => setViewMode("month")}
                      aria-label="Quay lại chọn tháng"
                      className="rounded-[var(--radius-md)] px-2.5 py-1 text-[13px] font-semibold tabular-nums text-[var(--fg)] transition-colors hover:bg-[var(--accent)] focus:outline-none focus:ring-2 focus:ring-[var(--primary-soft)]"
                    >
                      {decadeStart} – {decadeEnd}
                    </button>

                    <button
                      type="button"
                      disabled={decadeStart >= MAX_DECADE_START}
                      aria-label="Thập kỷ sau"
                      onClick={() =>
                        setDecadeStart(
                          Math.min(MAX_DECADE_START, decadeStart + 10)
                        )
                      }
                      className="inline-flex h-7 w-7 items-center justify-center rounded-[var(--radius-md)] text-[var(--fg-2)] transition-colors hover:bg-[var(--accent)] hover:text-[var(--fg)] focus:outline-none focus:ring-2 focus:ring-[var(--primary-soft)] disabled:cursor-not-allowed disabled:opacity-40"
                    >
                      <ChevronRight size={15} aria-hidden="true" />
                    </button>
                  </div>

                  <div data-picker-grid="3" className="grid grid-cols-3 gap-1.5">
                    {decadeYears.map((year) => {
                      const yearDisabled = isYearOutOfBounds(
                        year,
                        minMonth?.year ?? null,
                        maxMonth?.year ?? null
                      );
                      const isSelectedYear = selectedMonth?.year === year;
                      const isCurrentYear = currentVnMonth.year === year;

                      return (
                        <button
                          key={year}
                          type="button"
                          disabled={yearDisabled}
                          aria-pressed={isSelectedYear}
                          onClick={() => {
                            setViewYear(year);
                            setViewMode("month");
                          }}
                          className={cn(
                            "h-9 rounded-[var(--radius-md)] text-[12.5px] tabular-nums transition-colors focus:outline-none focus:ring-2 focus:ring-[var(--primary-soft)]",
                            yearDisabled
                              ? "cursor-not-allowed text-[var(--muted)] opacity-35"
                              : isSelectedYear
                                ? "bg-[var(--primary)] font-semibold text-white hover:bg-[var(--primary-hover)]"
                                : isCurrentYear
                                  ? "border border-[var(--primary)] bg-[var(--primary-soft)]/50 font-semibold text-[var(--primary-ink)] hover:bg-[var(--primary-soft)]"
                                  : "text-[var(--fg)] hover:bg-[var(--accent)]"
                          )}
                        >
                          {year}
                        </button>
                      );
                    })}
                  </div>
                </div>
              ) : (
                <div>
                  <div className="mb-2 flex items-center justify-between gap-1">
                    <button
                      type="button"
                      disabled={viewYear <= MIN_PICKER_YEAR}
                      aria-label="Năm trước"
                      onClick={() =>
                        setViewYear((prev) =>
                          Math.max(MIN_PICKER_YEAR, prev - 1)
                        )
                      }
                      className="inline-flex h-7 w-7 items-center justify-center rounded-[var(--radius-md)] text-[var(--fg-2)] transition-colors hover:bg-[var(--accent)] hover:text-[var(--fg)] focus:outline-none focus:ring-2 focus:ring-[var(--primary-soft)] disabled:cursor-not-allowed disabled:opacity-40"
                    >
                      <ChevronLeft size={15} aria-hidden="true" />
                    </button>

                    <button
                      type="button"
                      onClick={() => {
                        setDecadeStart(getDecadeStart(viewYear));
                        setViewMode("year");
                      }}
                      aria-label={`Chọn nhanh năm, hiện tại ${viewYear}`}
                      className="rounded-[var(--radius-md)] px-2.5 py-1 text-[13px] font-semibold tabular-nums text-[var(--fg)] transition-colors hover:bg-[var(--accent)] focus:outline-none focus:ring-2 focus:ring-[var(--primary-soft)]"
                    >
                      {viewYear}
                    </button>

                    <button
                      type="button"
                      disabled={viewYear >= MAX_PICKER_YEAR}
                      aria-label="Năm sau"
                      onClick={() =>
                        setViewYear((prev) =>
                          Math.min(MAX_PICKER_YEAR, prev + 1)
                        )
                      }
                      className="inline-flex h-7 w-7 items-center justify-center rounded-[var(--radius-md)] text-[var(--fg-2)] transition-colors hover:bg-[var(--accent)] hover:text-[var(--fg)] focus:outline-none focus:ring-2 focus:ring-[var(--primary-soft)] disabled:cursor-not-allowed disabled:opacity-40"
                    >
                      <ChevronRight size={15} aria-hidden="true" />
                    </button>
                  </div>

                  <div data-picker-grid="3" className="grid grid-cols-3 gap-1.5">
                    {MONTH_SHORT_LABELS.map((label, idx) => {
                      const monthNumber = idx + 1;
                      const candidate: MonthParts = {
                        year: viewYear,
                        month: monthNumber
                      };
                      const monthDisabled = isMonthDisabled(candidate);
                      const isSelected =
                        selectedMonth !== null &&
                        compareMonth(candidate, selectedMonth) === 0;
                      const isCurrent =
                        compareMonth(candidate, currentVnMonth) === 0;

                      return (
                        <button
                          key={monthNumber}
                          type="button"
                          disabled={monthDisabled}
                          aria-label={`Tháng ${pad2(monthNumber)}/${viewYear}`}
                          aria-pressed={isSelected}
                          aria-current={isCurrent ? "date" : undefined}
                          onClick={() => handleSelectMonth(candidate)}
                          className={cn(
                            "h-9 rounded-[var(--radius-md)] text-[12.5px] transition-colors focus:outline-none focus:ring-2 focus:ring-[var(--primary-soft)]",
                            monthDisabled
                              ? "cursor-not-allowed text-[var(--muted)] opacity-35"
                              : isSelected
                                ? "bg-[var(--primary)] font-semibold text-white hover:bg-[var(--primary-hover)]"
                                : isCurrent
                                  ? "border border-[var(--primary)] bg-[var(--primary-soft)]/60 font-semibold text-[var(--primary-ink)] hover:bg-[var(--primary-soft)]"
                                  : "text-[var(--fg)] hover:bg-[var(--accent)]"
                          )}
                        >
                          {label}
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>

            <div className="flex items-center justify-between gap-1.5 border-t border-[var(--border-soft)] bg-[var(--canvas)] px-2.5 py-2">
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  disabled={isMonthDisabled(currentVnMonth)}
                  onClick={() => handleSelectMonth(currentVnMonth)}
                  className="inline-flex h-7 items-center rounded-[var(--radius-md)] px-2 text-xs font-medium text-[var(--primary-ink)] transition-colors hover:bg-[var(--primary-soft)] focus:outline-none focus:ring-2 focus:ring-[var(--primary-soft)] disabled:cursor-not-allowed disabled:text-[var(--muted)] disabled:opacity-45"
                >
                  Tháng này
                </button>
                <button
                  type="button"
                  disabled={isMonthDisabled(prevVnMonth)}
                  onClick={() => handleSelectMonth(prevVnMonth)}
                  className="inline-flex h-7 items-center rounded-[var(--radius-md)] px-2 text-xs font-medium text-[var(--fg-2)] transition-colors hover:bg-[var(--accent)] hover:text-[var(--fg)] focus:outline-none focus:ring-2 focus:ring-[var(--primary-soft)] disabled:cursor-not-allowed disabled:text-[var(--muted)] disabled:opacity-45"
                >
                  Tháng trước
                </button>
              </div>

              {effectiveClearable && (
                <button
                  type="button"
                  disabled={!selectedMonth}
                  onClick={() => handleClear()}
                  className="inline-flex h-7 items-center rounded-[var(--radius-md)] px-2 text-xs font-medium text-[var(--fg-2)] transition-colors hover:bg-[var(--accent)] hover:text-[var(--fg)] focus:outline-none focus:ring-2 focus:ring-[var(--primary-soft)] disabled:cursor-not-allowed disabled:text-[var(--muted)] disabled:opacity-45"
                >
                  Xóa
                </button>
              )}
            </div>
          </DropdownMenu.Content>
        </DropdownMenu.Portal>
      </DropdownMenu.Root>

      {showClearButton && (
        <button
          type="button"
          disabled={disabled}
          aria-label={ariaLabel ? `Xóa ${ariaLabel}` : "Xóa tháng đã chọn"}
          onClick={handleClear}
          className="absolute right-1.5 inline-flex h-5 w-5 items-center justify-center rounded-[var(--radius-sm)] text-[var(--muted)] transition-colors hover:bg-[var(--accent)] hover:text-[var(--fg)] focus:outline-none focus:ring-2 focus:ring-[var(--primary-soft)] disabled:pointer-events-none disabled:opacity-40"
        >
          <X size={13} aria-hidden="true" />
        </button>
      )}
    </div>
  );
}

export function DateTimePicker({
  id,
  name,
  value,
  defaultValue,
  onValueChange,
  min,
  max,
  dayFilter,
  placeholder = "dd/mm/yyyy hh:mm",
  disabled = false,
  required = false,
  invalid = false,
  clearable,
  size = "md",
  align = "start",
  ariaLabel,
  ariaDescribedBy,
  className,
  contentClassName
}: DateTimePickerProps) {
  const generatedId = useId();
  const dialogId = `${generatedId}-dialog`;
  const { currentValue, setValue, hiddenInputRef } = useControllableIsoValue(
    value,
    defaultValue,
    onValueChange
  );

  const selectedDateTime = useMemo(
    () => parseIsoDateTime(currentValue),
    [currentValue]
  );
  const minDt = useMemo(() => parseIsoDateTime(min, "min"), [min]);
  const maxDt = useMemo(() => parseIsoDateTime(max, "max"), [max]);
  const minDate = useMemo<DateParts | null>(
    () =>
      minDt ? { year: minDt.year, month: minDt.month, day: minDt.day } : null,
    [minDt]
  );
  const maxDate = useMemo<DateParts | null>(
    () =>
      maxDt ? { year: maxDt.year, month: maxDt.month, day: maxDt.day } : null,
    [maxDt]
  );
  const effectiveClearable = clearable ?? !required;

  const [open, setOpen] = useState(false);
  const [viewMode, setViewMode] = useState<"day" | "month" | "year">("day");
  const panelRef = useGridFocusAfter(viewMode);
  const [viewYear, setViewYear] = useState<number>(() => {
    const initial = parseIsoDateTime(value ?? defaultValue);
    return clampYear(initial ? initial.year : getVietnamNowParts().year);
  });
  const [viewMonth, setViewMonth] = useState<number>(() => {
    const initial = parseIsoDateTime(value ?? defaultValue);
    return initial ? initial.month : getVietnamNowParts().month;
  });
  const [decadeStart, setDecadeStart] = useState<number>(() =>
    getDecadeStart(viewYear)
  );
  const [vnNowSnapshot, setVnNowSnapshot] = useState<DateTimeParts>(() =>
    getVietnamNowParts()
  );
  const [editingField, setEditingField] = useState<"hour" | "minute" | null>(
    null
  );
  const [editingText, setEditingText] = useState("");

  const hourItemRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const minuteItemRefs = useRef<Array<HTMLButtonElement | null>>([]);

  const effectiveOpen = disabled ? false : open;
  const displayText = selectedDateTime
    ? formatDisplayDateTime(selectedDateTime)
    : "";
  const showClearButton = Boolean(
    effectiveClearable && selectedDateTime && !disabled
  );

  const todayDate = useMemo<DateParts>(
    () => ({
      year: vnNowSnapshot.year,
      month: vnNowSnapshot.month,
      day: vnNowSnapshot.day
    }),
    [vnNowSnapshot]
  );

  const selectedDate = useMemo<DateParts | null>(
    () =>
      selectedDateTime
        ? {
            year: selectedDateTime.year,
            month: selectedDateTime.month,
            day: selectedDateTime.day
          }
        : null,
    [selectedDateTime]
  );

  const activeDateForTime = useMemo<DateParts>(() => {
    if (selectedDate) return selectedDate;
    const clampedNow = clampDateTime(vnNowSnapshot, minDt, maxDt);
    return {
      year: clampedNow.year,
      month: clampedNow.month,
      day: clampedNow.day
    };
  }, [maxDt, minDt, selectedDate, vnNowSnapshot]);

  const activeHour = selectedDateTime?.hour ?? vnNowSnapshot.hour;
  const activeMinute = selectedDateTime?.minute ?? vnNowSnapshot.minute;

  const isHourDisabled = useCallback(
    (hour: number): boolean => {
      if (
        minDt &&
        compareDate(activeDateForTime, minDt) === 0 &&
        hour < minDt.hour
      ) {
        return true;
      }
      if (
        maxDt &&
        compareDate(activeDateForTime, maxDt) === 0 &&
        hour > maxDt.hour
      ) {
        return true;
      }
      return false;
    },
    [activeDateForTime, maxDt, minDt]
  );

  const isMinuteDisabled = useCallback(
    (minute: number): boolean => {
      if (minDt && compareDate(activeDateForTime, minDt) === 0) {
        if (activeHour < minDt.hour) return true;
        if (activeHour === minDt.hour && minute < minDt.minute) return true;
      }
      if (maxDt && compareDate(activeDateForTime, maxDt) === 0) {
        if (activeHour > maxDt.hour) return true;
        if (activeHour === maxDt.hour && minute > maxDt.minute) return true;
      }
      return false;
    },
    [activeDateForTime, activeHour, maxDt, minDt]
  );

  useEffect(() => {
    if (!effectiveOpen) return;
    const raf = window.requestAnimationFrame(() => {
      const hourNode = hourItemRefs.current[activeHour];
      if (hourNode && hourNode.offsetParent !== null) {
        hourNode.scrollIntoView?.({ block: "nearest" });
      }
      const minuteNode = minuteItemRefs.current[activeMinute];
      if (minuteNode && minuteNode.offsetParent !== null) {
        minuteNode.scrollIntoView?.({ block: "nearest" });
      }
    });
    return () => window.cancelAnimationFrame(raf);
  }, [effectiveOpen, activeHour, activeMinute]);

  const commitDateTime = useCallback(
    (candidate: DateTimeParts): DateTimeParts | null => {
      const clamped = clampDateTime(candidate, minDt, maxDt);
      if (dayFilter && !dayFilter(formatIsoDate(clamped))) {
        return null;
      }
      setValue(formatIsoDateTime(clamped));
      return clamped;
    },
    [dayFilter, maxDt, minDt, setValue]
  );

  const handleOpenChange = useCallback(
    (nextOpen: boolean) => {
      if (disabled && nextOpen) return;
      if (nextOpen) {
        const now = getVietnamNowParts();
        setVnNowSnapshot(now);
        const anchor = selectedDateTime ?? clampDateTime(now, minDt, maxDt);
        const clampedYear = clampYear(anchor.year);
        setViewYear(clampedYear);
        setViewMonth(anchor.month);
        setDecadeStart(getDecadeStart(clampedYear));
        setViewMode("day");
        setEditingField(null);
        setEditingText("");
      } else {
        setEditingField(null);
        setEditingText("");
      }
      setOpen(nextOpen);
    },
    [disabled, maxDt, minDt, selectedDateTime]
  );

  const handleSelectDay = useCallback(
    (date: DateParts) => {
      const baseHour = selectedDateTime?.hour ?? vnNowSnapshot.hour;
      const baseMinute = selectedDateTime?.minute ?? vnNowSnapshot.minute;
      commitDateTime({
        year: date.year,
        month: date.month,
        day: date.day,
        hour: baseHour,
        minute: baseMinute
      });
      setEditingField(null);
    },
    [commitDateTime, selectedDateTime, vnNowSnapshot]
  );

  const handleSelectHour = useCallback(
    (hour: number) => {
      if (isHourDisabled(hour)) return;
      commitDateTime({
        ...activeDateForTime,
        hour,
        minute: activeMinute
      });
      setEditingField(null);
    },
    [activeDateForTime, activeMinute, commitDateTime, isHourDisabled]
  );

  const handleSelectMinute = useCallback(
    (minute: number) => {
      if (isMinuteDisabled(minute)) return;
      commitDateTime({
        ...activeDateForTime,
        hour: activeHour,
        minute
      });
      setEditingField(null);
    },
    [activeDateForTime, activeHour, commitDateTime, isMinuteDisabled]
  );

  const handleTimeInputFocus = useCallback(
    (field: "hour" | "minute", event: FocusEvent<HTMLInputElement>) => {
      setEditingField(field);
      const initial =
        field === "hour"
          ? selectedDateTime
            ? pad2(selectedDateTime.hour)
            : pad2(activeHour)
          : selectedDateTime
            ? pad2(selectedDateTime.minute)
            : pad2(activeMinute);
      setEditingText(initial);
      event.currentTarget.select();
    },
    [activeHour, activeMinute, selectedDateTime]
  );

  const commitTimeText = useCallback(
    (field: "hour" | "minute", rawText: string) => {
      const digits = rawText.replace(/\D/g, "");
      if (!digits) {
        setEditingField(null);
        return;
      }
      const parsed = Number.parseInt(digits, 10);
      if (Number.isNaN(parsed)) {
        setEditingField(null);
        return;
      }
      if (field === "hour") {
        const clampedHour = Math.min(23, Math.max(0, parsed));
        commitDateTime({
          ...activeDateForTime,
          hour: clampedHour,
          minute: activeMinute
        });
      } else {
        const clampedMinute = Math.min(59, Math.max(0, parsed));
        commitDateTime({
          ...activeDateForTime,
          hour: activeHour,
          minute: clampedMinute
        });
      }
      setEditingField(null);
    },
    [activeDateForTime, activeHour, activeMinute, commitDateTime]
  );

  const handleTimeInputChange = useCallback(
    (field: "hour" | "minute", raw: string) => {
      const digits = raw.replace(/\D/g, "").slice(0, 2);
      setEditingField(field);
      setEditingText(digits);
      if (digits.length === 2) {
        const parsed = Number.parseInt(digits, 10);
        const maxUnit = field === "hour" ? 23 : 59;
        if (parsed >= 0 && parsed <= maxUnit) {
          commitDateTime({
            ...activeDateForTime,
            hour: field === "hour" ? parsed : activeHour,
            minute: field === "minute" ? parsed : activeMinute
          });
        }
      }
    },
    [activeDateForTime, activeHour, activeMinute, commitDateTime]
  );

  const stepTimeUnit = useCallback(
    (field: "hour" | "minute", delta: 1 | -1): DateTimeParts | null => {
      if (field === "hour") {
        const nextHour = (activeHour + delta + 24) % 24;
        return commitDateTime({
          ...activeDateForTime,
          hour: nextHour,
          minute: activeMinute
        });
      }
      const nextMinute = (activeMinute + delta + 60) % 60;
      return commitDateTime({
        ...activeDateForTime,
        hour: activeHour,
        minute: nextMinute
      });
    },
    [activeDateForTime, activeHour, activeMinute, commitDateTime]
  );

  const handleStepTimeClick = useCallback(
    (field: "hour" | "minute", delta: 1 | -1) => {
      stepTimeUnit(field, delta);
      setEditingField(null);
    },
    [stepTimeUnit]
  );

  const handleTimeInputKeyDown = useCallback(
    (field: "hour" | "minute", event: KeyboardEvent<HTMLInputElement>) => {
      if (event.key === "Escape" || event.key === "Tab") {
        if (event.key === "Tab") {
          commitTimeText(field, editingText);
        }
        return;
      }
      event.stopPropagation();
      if (event.key === "Enter") {
        event.preventDefault();
        commitTimeText(field, editingText);
        return;
      }
      if (event.key === "ArrowUp" || event.key === "ArrowDown") {
        event.preventDefault();
        const delta = event.key === "ArrowUp" ? 1 : -1;
        const committed = stepTimeUnit(field, delta);
        if (committed) {
          setEditingText(
            pad2(field === "hour" ? committed.hour : committed.minute)
          );
        }
      }
    },
    [commitTimeText, editingText, stepTimeUnit]
  );

  const handleNowClick = useCallback(() => {
    const now = getVietnamNowParts();
    setVnNowSnapshot(now);
    const clamped = clampDateTime(now, minDt, maxDt);
    if (dayFilter && !dayFilter(formatIsoDate(clamped))) {
      return;
    }
    setValue(formatIsoDateTime(clamped));
    const clampedYear = clampYear(clamped.year);
    setViewYear(clampedYear);
    setViewMonth(clamped.month);
    setDecadeStart(getDecadeStart(clampedYear));
    setViewMode("day");
    setEditingField(null);
  }, [dayFilter, maxDt, minDt, setValue]);

  const handleClear = useCallback(
    (event?: MouseEvent<HTMLButtonElement>) => {
      event?.stopPropagation();
      // The clear button disappears with the value, so the focus goes back to the field.
      event?.currentTarget.parentElement?.querySelector("button")?.focus();
      setValue("");
      setEditingField(null);
      setOpen(false);
    },
    [setValue]
  );

  const isNowDisabled = useMemo(() => {
    const clamped = clampDateTime(vnNowSnapshot, minDt, maxDt);
    if (minDt && compareDateTime(clamped, minDt) < 0) return true;
    if (maxDt && compareDateTime(clamped, maxDt) > 0) return true;
    if (dayFilter && !dayFilter(formatIsoDate(clamped))) return true;
    return false;
  }, [dayFilter, maxDt, minDt, vnNowSnapshot]);

  const hourDisplayValue =
    editingField === "hour"
      ? editingText
      : selectedDateTime
        ? pad2(selectedDateTime.hour)
        : pad2(activeHour);

  const minuteDisplayValue =
    editingField === "minute"
      ? editingText
      : selectedDateTime
        ? pad2(selectedDateTime.minute)
        : pad2(activeMinute);

  const normalizedHiddenValue = selectedDateTime
    ? formatIsoDateTime(selectedDateTime)
    : "";

  return (
    <div className="relative flex w-full items-center">
      {name && (
        <input
          ref={hiddenInputRef}
          type="hidden"
          name={name}
          value={normalizedHiddenValue}
          disabled={disabled}
        />
      )}

      <DropdownMenu.Root
        modal={false}
        open={effectiveOpen}
        onOpenChange={handleOpenChange}
      >
        <DropdownMenu.Trigger asChild disabled={disabled}>
          <button
            {...(id ? { id } : {})}
            type="button"
            role="combobox"
            aria-controls={dialogId}
            aria-haspopup="dialog"
            aria-expanded={effectiveOpen}
            aria-label={ariaLabel}
            aria-describedby={ariaDescribedBy}
            aria-invalid={invalid || undefined}
            aria-required={required || undefined}
            disabled={disabled}
            className={buildTriggerClassName({
              size,
              invalid,
              open: effectiveOpen,
              showClearButton,
              className
            })}
          >
            <span className="flex min-w-0 flex-1 items-center gap-2">
              <Calendar
                size={size === "sm" ? 13 : 14}
                aria-hidden="true"
                className="shrink-0 text-[var(--muted)]"
              />
              <span
                className={cn(
                  "min-w-0 truncate",
                  displayText ? "text-[var(--fg)]" : "text-[var(--muted)]"
                )}
              >
                {displayText || placeholder}
              </span>
            </span>
          </button>
        </DropdownMenu.Trigger>

        <DropdownMenu.Portal>
          <DropdownMenu.Content
            id={dialogId}
            align={align}
            sideOffset={5}
            collisionPadding={8}
            role="dialog"
            aria-orientation={undefined}
            aria-modal="false"
            aria-label={ariaLabel ? `Chọn ${ariaLabel}` : "Chọn ngày và giờ"}
            data-ui-picker-content="true"
            onKeyDown={handlePickerContentKeyDown}
            className={cn(
              "pointer-events-auto z-[75] max-w-[calc(100vw-16px)] rounded-[var(--radius)] border border-[var(--border)] bg-[var(--bg)] shadow-[var(--shadow-popover)] focus:outline-none",
              PICKER_CONTENT_SCROLL_CLASS,
              contentClassName
            )}
          >
            <div className="flex flex-col sm:flex-row">
              <div ref={panelRef} className="w-full p-2 sm:w-[272px] sm:p-2.5">
                <CalendarPanel
                  viewYear={viewYear}
                  viewMonth={viewMonth}
                  viewMode={viewMode}
                  decadeStart={decadeStart}
                  selectedDate={selectedDate}
                  todayDate={todayDate}
                  minDate={minDate}
                  maxDate={maxDate}
                  dayFilter={dayFilter}
                  onViewYearChange={setViewYear}
                  onViewMonthChange={setViewMonth}
                  onViewModeChange={setViewMode}
                  onDecadeStartChange={setDecadeStart}
                  onSelectDate={handleSelectDay}
                />
              </div>

              <div className="flex w-full flex-row items-center justify-between gap-2 border-t border-[var(--border-soft)] px-2.5 py-2 sm:w-[152px] sm:flex-col sm:items-stretch sm:justify-start sm:gap-0 sm:border-l sm:border-t-0 sm:p-2.5">
                <div className="flex shrink-0 items-center justify-between gap-1.5 sm:mb-2">
                  <span className="inline-flex items-center gap-1 text-[12px] font-semibold text-[var(--fg)]">
                    <Clock
                      size={13}
                      aria-hidden="true"
                      className="text-[var(--muted)]"
                    />
                    <span className="sm:hidden">Giờ (VN)</span>
                    <span className="hidden sm:inline">Giờ (24h)</span>
                  </span>
                </div>

                <div className="flex items-center justify-center gap-1 sm:mb-2">
                  <div className="inline-flex items-center gap-0.5 sm:gap-0">
                    <button
                      type="button"
                      aria-label="Giảm giờ"
                      onClick={() => handleStepTimeClick("hour", -1)}
                      className="inline-flex h-8 w-7 items-center justify-center rounded-[var(--radius-sm)] border border-[var(--border)] bg-[var(--canvas)] text-[var(--fg-2)] transition-colors hover:bg-[var(--accent)] hover:text-[var(--fg)] focus:outline-none focus:ring-2 focus:ring-[var(--primary-soft)] sm:hidden"
                    >
                      <Minus size={12} aria-hidden="true" />
                    </button>
                    <input
                      type="text"
                      inputMode="numeric"
                      maxLength={2}
                      aria-label="Giờ"
                      value={hourDisplayValue}
                      onFocus={(event) => handleTimeInputFocus("hour", event)}
                      onChange={(event) =>
                        handleTimeInputChange("hour", event.target.value)
                      }
                      onBlur={() => commitTimeText("hour", editingText)}
                      onKeyDown={(event) =>
                        handleTimeInputKeyDown("hour", event)
                      }
                      className="h-8 w-10 rounded-[var(--radius-sm)] border border-[var(--border)] bg-[var(--canvas)] text-center text-[13px] font-medium tabular-nums text-[var(--fg)] focus:border-[var(--primary)] focus:bg-[var(--bg)] focus:outline-none focus:ring-2 focus:ring-[var(--primary-soft)] sm:h-7 sm:w-11 sm:text-[12.5px]"
                    />
                    <button
                      type="button"
                      aria-label="Tăng giờ"
                      onClick={() => handleStepTimeClick("hour", 1)}
                      className="inline-flex h-8 w-7 items-center justify-center rounded-[var(--radius-sm)] border border-[var(--border)] bg-[var(--canvas)] text-[var(--fg-2)] transition-colors hover:bg-[var(--accent)] hover:text-[var(--fg)] focus:outline-none focus:ring-2 focus:ring-[var(--primary-soft)] sm:hidden"
                    >
                      <Plus size={12} aria-hidden="true" />
                    </button>
                  </div>
                  <span
                    aria-hidden="true"
                    className="px-0.5 text-xs font-semibold text-[var(--muted)] sm:px-0"
                  >
                    :
                  </span>
                  <div className="inline-flex items-center gap-0.5 sm:gap-0">
                    <button
                      type="button"
                      aria-label="Giảm phút"
                      onClick={() => handleStepTimeClick("minute", -1)}
                      className="inline-flex h-8 w-7 items-center justify-center rounded-[var(--radius-sm)] border border-[var(--border)] bg-[var(--canvas)] text-[var(--fg-2)] transition-colors hover:bg-[var(--accent)] hover:text-[var(--fg)] focus:outline-none focus:ring-2 focus:ring-[var(--primary-soft)] sm:hidden"
                    >
                      <Minus size={12} aria-hidden="true" />
                    </button>
                    <input
                      type="text"
                      inputMode="numeric"
                      maxLength={2}
                      aria-label="Phút"
                      value={minuteDisplayValue}
                      onFocus={(event) => handleTimeInputFocus("minute", event)}
                      onChange={(event) =>
                        handleTimeInputChange("minute", event.target.value)
                      }
                      onBlur={() => commitTimeText("minute", editingText)}
                      onKeyDown={(event) =>
                        handleTimeInputKeyDown("minute", event)
                      }
                      className="h-8 w-10 rounded-[var(--radius-sm)] border border-[var(--border)] bg-[var(--canvas)] text-center text-[13px] font-medium tabular-nums text-[var(--fg)] focus:border-[var(--primary)] focus:bg-[var(--bg)] focus:outline-none focus:ring-2 focus:ring-[var(--primary-soft)] sm:h-7 sm:w-11 sm:text-[12.5px]"
                    />
                    <button
                      type="button"
                      aria-label="Tăng phút"
                      onClick={() => handleStepTimeClick("minute", 1)}
                      className="inline-flex h-8 w-7 items-center justify-center rounded-[var(--radius-sm)] border border-[var(--border)] bg-[var(--canvas)] text-[var(--fg-2)] transition-colors hover:bg-[var(--accent)] hover:text-[var(--fg)] focus:outline-none focus:ring-2 focus:ring-[var(--primary-soft)] sm:hidden"
                    >
                      <Plus size={12} aria-hidden="true" />
                    </button>
                  </div>
                </div>

                <div className="hidden sm:grid sm:grid-cols-2 sm:gap-1.5">
                  <div>
                    <div className="mb-1 text-center text-[11px] font-medium text-[var(--muted)]">
                      Giờ
                    </div>
                    <div
                      role="listbox"
                      data-picker-grid="1"
                      aria-label="Chọn giờ"
                      className="h-[212px] overflow-y-auto rounded-[var(--radius-md)] border border-[var(--border-soft)] bg-[var(--canvas)]/60 p-1"
                    >
                      {HOURS_24.map((hour) => {
                        const hourDisabled = isHourDisabled(hour);
                        const isSelected =
                          selectedDateTime !== null &&
                          selectedDateTime.hour === hour;

                        return (
                          <button
                            key={hour}
                            ref={(node) => {
                              hourItemRefs.current[hour] = node;
                            }}
                            type="button"
                            role="option"
                            aria-selected={isSelected}
                            disabled={hourDisabled}
                            onClick={() => handleSelectHour(hour)}
                            className={cn(
                              "mb-0.5 flex h-7 w-full items-center justify-center rounded-[var(--radius-sm)] text-[12.5px] tabular-nums transition-colors focus:outline-none focus:ring-2 focus:ring-[var(--primary-soft)]",
                              hourDisabled
                                ? "cursor-not-allowed text-[var(--muted)] opacity-35"
                                : isSelected
                                  ? "bg-[var(--primary)] font-semibold text-white hover:bg-[var(--primary-hover)]"
                                  : "text-[var(--fg)] hover:bg-[var(--accent)]"
                            )}
                          >
                            {pad2(hour)}
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  <div>
                    <div className="mb-1 text-center text-[11px] font-medium text-[var(--muted)]">
                      Phút
                    </div>
                    <div
                      role="listbox"
                      data-picker-grid="1"
                      aria-label="Chọn phút"
                      className="h-[212px] overflow-y-auto rounded-[var(--radius-md)] border border-[var(--border-soft)] bg-[var(--canvas)]/60 p-1"
                    >
                      {MINUTES_60.map((minute) => {
                        const minuteDisabled = isMinuteDisabled(minute);
                        const isSelected =
                          selectedDateTime !== null &&
                          selectedDateTime.minute === minute;

                        return (
                          <button
                            key={minute}
                            ref={(node) => {
                              minuteItemRefs.current[minute] = node;
                            }}
                            type="button"
                            role="option"
                            aria-selected={isSelected}
                            disabled={minuteDisabled}
                            onClick={() => handleSelectMinute(minute)}
                            className={cn(
                              "mb-0.5 flex h-7 w-full items-center justify-center rounded-[var(--radius-sm)] text-[12.5px] tabular-nums transition-colors focus:outline-none focus:ring-2 focus:ring-[var(--primary-soft)]",
                              minuteDisabled
                                ? "cursor-not-allowed text-[var(--muted)] opacity-35"
                                : isSelected
                                  ? "bg-[var(--primary)] font-semibold text-white hover:bg-[var(--primary-hover)]"
                                  : "text-[var(--fg)] hover:bg-[var(--accent)]"
                            )}
                          >
                            {pad2(minute)}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                </div>
              </div>
            </div>

            <div className="flex items-center justify-between gap-2 border-t border-[var(--border-soft)] bg-[var(--canvas)] px-2.5 py-2">
              <button
                type="button"
                disabled={isNowDisabled}
                onClick={handleNowClick}
                className="inline-flex h-7 items-center rounded-[var(--radius-md)] px-2 text-xs font-medium text-[var(--primary-ink)] transition-colors hover:bg-[var(--primary-soft)] focus:outline-none focus:ring-2 focus:ring-[var(--primary-soft)] disabled:cursor-not-allowed disabled:text-[var(--muted)] disabled:opacity-45"
              >
                Bây giờ
              </button>

              <div className="flex items-center gap-1.5">
                {effectiveClearable && (
                  <button
                    type="button"
                    disabled={!selectedDateTime}
                    onClick={() => handleClear()}
                    className="inline-flex h-7 items-center rounded-[var(--radius-md)] px-2 text-xs font-medium text-[var(--fg-2)] transition-colors hover:bg-[var(--accent)] hover:text-[var(--fg)] focus:outline-none focus:ring-2 focus:ring-[var(--primary-soft)] disabled:cursor-not-allowed disabled:text-[var(--muted)] disabled:opacity-45"
                  >
                    Xóa
                  </button>
                )}

                <button
                  type="button"
                  onClick={() => setOpen(false)}
                  className="inline-flex h-7 items-center rounded-[var(--radius-md)] bg-[var(--primary)] px-3 text-xs font-medium text-white shadow-[var(--shadow-xs)] transition-colors hover:bg-[var(--primary-hover)] active:bg-[var(--primary-ink)] focus:outline-none focus:ring-2 focus:ring-[var(--primary-soft)]"
                >
                  Xong
                </button>
              </div>
            </div>
          </DropdownMenu.Content>
        </DropdownMenu.Portal>
      </DropdownMenu.Root>

      {showClearButton && (
        <button
          type="button"
          disabled={disabled}
          aria-label={ariaLabel ? `Xóa ${ariaLabel}` : "Xóa ngày giờ đã chọn"}
          onClick={handleClear}
          className="absolute right-1.5 inline-flex h-5 w-5 items-center justify-center rounded-[var(--radius-sm)] text-[var(--muted)] transition-colors hover:bg-[var(--accent)] hover:text-[var(--fg)] focus:outline-none focus:ring-2 focus:ring-[var(--primary-soft)] disabled:pointer-events-none disabled:opacity-40"
        >
          <X size={13} aria-hidden="true" />
        </button>
      )}
    </div>
  );
}
