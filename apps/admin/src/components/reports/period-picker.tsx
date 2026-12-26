"use client";

import { useState, type FormEvent, type ReactNode } from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { formatVietnamDate, getVietnamToday } from "../../lib/finance-utils";
import {
  currentSelection,
  resolvePeriod,
  shiftSelection,
  type ReportKind,
  type ReportSelection
} from "../../lib/report-period";
import { Alert, Button, DatePicker, SectionCard, SectionCardBody, SegmentedTabs, type SegmentedTabItem } from "../ui/index";

const KIND_TABS: readonly SegmentedTabItem[] = [
  { value: "day", label: "Ngày" },
  { value: "week", label: "Tuần" },
  { value: "month", label: "Tháng" },
  { value: "quarter", label: "Quý" },
  { value: "year", label: "Năm" },
  { value: "custom", label: "Tùy chọn" }
];

function DateBox({ id, label, value, min, max, onChange }: {
  id: string; label: string; value: string; min?: string; max?: string; onChange: (value: string) => void;
}) {
  return (
    <div className="flex min-w-0 flex-1 flex-col gap-1 sm:w-[165px] sm:flex-none">
      <label htmlFor={id} className="text-[12px] font-medium text-[var(--muted)]">{label}</label>
      <DatePicker id={id} size="sm" clearable={false} min={min} max={max} value={value} onValueChange={onChange} />
    </div>
  );
}

/** The one period chooser of every report: kind, previous and next period, or any two days. */
export function ReportPeriodPicker({ value, onChange, children }: {
  value: ReportSelection;
  onChange: (next: ReportSelection) => void;
  /** Options that belong to the same bar. */
  children?: ReactNode;
}) {
  const today = getVietnamToday().isoDate;
  const [ends, setEnds] = useState({ start: value.start, end: value.end });
  const [error, setError] = useState("");
  const resolved = resolvePeriod(value);
  const period = "period" in resolved ? resolved.period : null;
  const isCurrent = period !== null && period.from <= today && today < period.to;

  function changeKind(kind: ReportKind) {
    setError("");
    if (kind === "custom" && period) {
      // Start from what is on screen, so the figures do not jump before the days are changed.
      setEnds({ start: period.from, end: period.endInclusive });
      onChange({ ...value, kind, start: period.from, end: period.endInclusive });
      return;
    }
    // The first day of a long period would send a day view far back; stay on today when it is in view.
    onChange({ ...value, kind, date: isCurrent || !period ? today : period.from });
  }

  function applyEnds(event: FormEvent) {
    event.preventDefault();
    const next = resolvePeriod({ ...value, kind: "custom", ...ends });
    if ("error" in next) {
      setError(next.error);
      return;
    }
    setError("");
    onChange({ ...value, kind: "custom", ...ends });
  }

  function shift(direction: -1 | 1) {
    const next = shiftSelection(value, direction);
    setError("");
    setEnds({ start: next.start, end: next.end });
    onChange(next);
  }

  return (
    <SectionCard aria-label="Chọn kỳ báo cáo" className="min-w-0">
      <SectionCardBody className="space-y-3 p-3.5 sm:p-4">
        <div className="flex min-w-0 flex-col gap-3 lg:flex-row lg:flex-wrap lg:items-end">
          <div className="min-w-0">
            <SegmentedTabs items={KIND_TABS} value={value.kind} onChange={next => changeKind(next as ReportKind)} ariaLabel="Loại kỳ báo cáo" />
          </div>
          {value.kind === "custom" ? (
            <form className="flex min-w-0 flex-wrap items-end gap-2.5" onSubmit={applyEnds}>
              <DateBox id="report-start" label="Từ ngày" value={ends.start} max={ends.end || undefined} onChange={start => setEnds({ ...ends, start })} />
              <DateBox id="report-end" label="Đến hết ngày" value={ends.end} min={ends.start || undefined} onChange={end => setEnds({ ...ends, end })} />
              <Button type="submit" variant="primary" size="md">Xem kỳ này</Button>
            </form>
          ) : (
            <div className="flex min-w-0">
              <DateBox id="report-date" label="Kỳ có ngày" value={value.date} onChange={date => onChange({ ...value, date })} />
            </div>
          )}
          {children && <div className="lg:ml-auto lg:pb-1">{children}</div>}
        </div>

        <div className="flex flex-wrap items-center gap-2 border-t border-[var(--border-soft)] pt-3">
          <Button variant="outline" size="sm" disabled={!period} onClick={() => shift(-1)}>
            <ChevronLeft size={14} aria-hidden="true" />
            <span>Kỳ trước</span>
          </Button>
          <Button variant="outline" size="sm" disabled={!period || period.to > today} onClick={() => shift(1)}>
            <span>Kỳ sau</span>
            <ChevronRight size={14} aria-hidden="true" />
          </Button>
          {!isCurrent && value.kind !== "custom" && (
            <Button variant="ghost" size="sm" onClick={() => onChange(currentSelection(value.kind, today))}>Về kỳ này</Button>
          )}
          {period && (
            <p aria-live="polite" className="m-0 min-w-0 basis-full text-[13px] text-[var(--muted)] sm:basis-auto sm:pl-1">
              Đang xem: <strong className="font-semibold text-[var(--fg)]">{period.label}</strong>
              {(value.kind === "month" || value.kind === "quarter" || value.kind === "year") && (
                <span className="tabular-nums"> ({formatVietnamDate(period.from)} – {formatVietnamDate(period.endInclusive)})</span>
              )}
            </p>
          )}
        </div>

        {(error || !period) && <Alert tone="bad" role="alert">{error || ("error" in resolved ? resolved.error : "")}</Alert>}
      </SectionCardBody>
    </SectionCard>
  );
}
