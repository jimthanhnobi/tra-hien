"use client";

import { useState } from "react";
import { cn } from "../../lib/cn";
import { SectionCard, SectionCardBody, SectionCardHeader } from "../ui/index";

export interface ChartSeries {
  readonly label: string;
  readonly color: "var(--primary)" | "var(--tea)";
  /** Null for a step that has not started. */
  readonly values: readonly (number | null)[];
}

/** A round number at or above the largest value, so the axis reads 0, half, whole. */
export function niceCeiling(value: number): number {
  if (value <= 0) return 1;
  const power = 10 ** Math.floor(Math.log10(value));
  const step = [1, 2, 3, 4, 5, 6, 8, 10].find(candidate => candidate * power >= value) ?? 10;
  return Math.max(step * power, 2);
}

/** Columns per time step on one axis from zero. Pointing at, touching or tabbing to a step reads out its figures. */
export function StepChart({ title, note, steps, series, format, formatAxis = format }: {
  title: string;
  note?: string;
  steps: readonly { readonly short: string; readonly full: string }[];
  series: readonly ChartSeries[];
  format: (value: number) => string;
  formatAxis?: (value: number) => string;
}) {
  const [active, setActive] = useState<number | null>(null);
  const top = niceCeiling(Math.max(0, ...series.flatMap(item => item.values.map(value => value ?? 0))));
  const every = Math.ceil(steps.length / 8);
  const spoken = (index: number) =>
    `${steps[index].full}: ${series.map(item => `${item.label.toLowerCase()} ${item.values[index] === null ? "chưa có" : format(item.values[index] ?? 0)}`).join(", ")}`;

  return (
    <SectionCard className="min-w-0 overflow-hidden">
      <figure className="m-0 min-w-0">
        <SectionCardHeader>
          <figcaption className="min-w-0">
            <span className="block text-[14px] font-semibold text-[var(--fg)]">{title}</span>
            <span className="block min-h-[18px] text-[12.5px] tabular-nums text-[var(--muted)]" aria-hidden="true">
              {active === null ? note : spoken(active)}
            </span>
          </figcaption>
          {series.length > 1 && (
            <div className="flex shrink-0 flex-wrap gap-x-3.5 gap-y-1 text-[12px] text-[var(--fg-2)]">
              {series.map(item => (
                <span key={item.label} className="inline-flex items-center gap-1.5">
                  <span aria-hidden="true" className="h-2.5 w-2.5 rounded-[3px]" style={{ background: item.color }} />
                  {item.label}
                </span>
              ))}
            </div>
          )}
        </SectionCardHeader>
        <SectionCardBody className="p-3 sm:p-4">
          <div className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-2">
            <div aria-hidden="true" className="relative h-[180px] min-w-[34px] text-right text-[11px] tabular-nums text-[var(--muted)]">
              {[1, 0.5, 0].map(part => (
                <span key={part} className="absolute right-0 -translate-y-1/2 whitespace-nowrap" style={{ top: `${(1 - part) * 100}%` }}>
                  {formatAxis(top * part)}
                </span>
              ))}
              <span className="invisible">{formatAxis(top)}</span>
            </div>
            <div className="relative h-[180px] min-w-0">
              {[0, 50, 100].map(position => (
                <span
                  key={position}
                  aria-hidden="true"
                  className={cn("absolute inset-x-0 border-t", position === 100 ? "border-[var(--border)]" : "border-[var(--border-soft)]")}
                  style={{ top: `${position}%` }}
                />
              ))}
              <ul aria-label={title} className="absolute inset-0 m-0 flex list-none p-0" onMouseLeave={() => setActive(null)}>
                {steps.map((step, index) => (
                  <li key={step.full} className="h-full min-w-0 flex-1">
                    <button
                      type="button"
                      aria-label={spoken(index)}
                      onMouseEnter={() => setActive(index)}
                      onFocus={() => setActive(index)}
                      onBlur={() => setActive(null)}
                      onClick={() => setActive(index)}
                      className={cn("flex h-full w-full items-end justify-center gap-[2px] px-[1px]", active === index && "bg-[var(--accent)]")}
                    >
                      {series.map(item => {
                        const value = item.values[index] ?? 0;
                        return (
                          <span
                            key={item.label}
                            className="block w-full max-w-[24px] rounded-t-[4px]"
                            style={{ height: value > 0 ? `max(2px, ${(value / top) * 100}%)` : 0, background: item.color }}
                          />
                        );
                      })}
                    </button>
                  </li>
                ))}
              </ul>
            </div>
            <span />
            <div aria-hidden="true" className="mt-1.5 flex min-w-0 text-[11px] tabular-nums text-[var(--muted)]">
              {steps.map((step, index) => (
                <span key={step.full} className="flex min-w-0 flex-1 justify-center">
                  <span className="whitespace-nowrap">{index % every === 0 ? step.short : ""}</span>
                </span>
              ))}
            </div>
          </div>
        </SectionCardBody>
      </figure>
    </SectionCard>
  );
}
