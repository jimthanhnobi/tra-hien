"use client";

import { useEffect, useRef, type KeyboardEvent, type RefObject } from "react";
import Link from "next/link";
import { cn } from "../../lib/cn";

export type TabAlertTone = "warn" | "bad" | "ok";

const DOT_TONE_CLASSES: Record<TabAlertTone, string> = {
  ok: "bg-[var(--ok)]",
  warn: "bg-[var(--warn)]",
  bad: "bg-[var(--bad)]"
};

/** On narrow screens the bar scrolls sideways, so bring the active tab into view without moving the page. */
function useActiveTabInView(bar: RefObject<HTMLElement | null>, active: string | undefined) {
  useEffect(() => {
    const element = bar.current;
    const tab = element?.querySelector<HTMLElement>("[aria-current], [aria-selected=true]");
    if (!element || !tab || element.scrollWidth <= element.clientWidth) return;
    const barBox = element.getBoundingClientRect();
    const tabBox = tab.getBoundingClientRect();
    element.scrollBy({ left: tabBox.left - barBox.left - (barBox.width - tabBox.width) / 2 });
  }, [bar, active]);
}

export interface SegmentedTabItem {
  readonly value: string;
  readonly label: string;
  readonly href?: string;
  readonly count?: number;
  readonly alertDot?: TabAlertTone;
  readonly disabled?: boolean;
}

export interface SegmentedTabsProps {
  items: readonly SegmentedTabItem[];
  value?: string;
  onChange?: (value: string) => void;
  ariaLabel?: string;
  className?: string;
}

export function SegmentedTabs({
  items,
  value,
  onChange,
  ariaLabel,
  className
}: SegmentedTabsProps) {
  const tabRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const barRef = useRef<HTMLElement | null>(null);
  useActiveTabInView(barRef, value);
  const isLinkMode = items.some((item) => Boolean(item.href));

  const firstEnabledIndex = items.findIndex((item) => !item.disabled);
  const activeIndex = items.findIndex(
    (item) => !item.disabled && item.value === value
  );
  const focusableIndex =
    activeIndex >= 0 ? activeIndex : Math.max(0, firstEnabledIndex);

  function handleKeyDown(
    event: KeyboardEvent<HTMLButtonElement>,
    currentIndex: number
  ) {
    const enabledIndices = items
      .map((item, idx) => (item.disabled ? -1 : idx))
      .filter((idx) => idx >= 0);

    if (enabledIndices.length === 0) return;

    const currentPos = enabledIndices.indexOf(currentIndex);
    let nextIndex: number | undefined;

    if (event.key === "ArrowRight") {
      nextIndex = enabledIndices[(currentPos + 1) % enabledIndices.length];
    } else if (event.key === "ArrowLeft") {
      nextIndex =
        enabledIndices[
          (currentPos - 1 + enabledIndices.length) % enabledIndices.length
        ];
    } else if (event.key === "Home") {
      nextIndex = enabledIndices[0];
    } else if (event.key === "End") {
      nextIndex = enabledIndices[enabledIndices.length - 1];
    }

    if (nextIndex === undefined) return;
    event.preventDefault();
    tabRefs.current[nextIndex]?.focus();
    const target = items[nextIndex];
    if (target) onChange?.(target.value);
  }

  function renderContent(item: SegmentedTabItem, isActive: boolean) {
    return (
      <>
        {item.alertDot && (
          <span
            aria-hidden="true"
            className={cn(
              "h-1.5 w-1.5 shrink-0 rounded-full",
              DOT_TONE_CLASSES[item.alertDot]
            )}
          />
        )}
        <span>{item.label}</span>
        {typeof item.count === "number" && (
          <span
            className={cn(
              "inline-flex min-w-[18px] items-center justify-center rounded-full px-1.5 text-[11px] font-semibold tabular-nums",
              isActive
                ? "bg-[var(--accent)] text-[var(--fg-2)]"
                : "bg-[var(--bg)]/70 text-[var(--muted)]"
            )}
          >
            {item.count}
          </span>
        )}
      </>
    );
  }

  const tabItemClass = (isActive: boolean, disabled?: boolean) =>
    cn(
      "inline-flex h-8 max-md:h-10 shrink-0 items-center gap-1.5 rounded-[8px] px-3 text-[13px] whitespace-nowrap transition-colors",
      isActive
        ? "bg-[var(--bg)] font-medium text-[var(--fg)] shadow-[0_1px_2px_rgba(26,33,30,0.06)]"
        : "font-normal text-[var(--muted)] hover:text-[var(--fg)]",
      disabled && "pointer-events-none cursor-not-allowed opacity-50"
    );

  if (isLinkMode) {
    return (
      <nav
        ref={barRef}
        aria-label={ariaLabel}
        className={cn(
          "inline-flex max-w-full items-center gap-1 overflow-x-auto rounded-[10px] bg-[var(--accent)] p-1",
          className
        )}
      >
        {items.map((item) => {
          const isActive = item.value === value;
          if (item.href && !item.disabled) {
            return (
              <Link
                key={item.value}
                href={item.href}
                aria-current={isActive ? "page" : undefined}
                className={tabItemClass(isActive)}
              >
                {renderContent(item, isActive)}
              </Link>
            );
          }

          return (
            <button
              key={item.value}
              type="button"
              disabled={item.disabled}
              aria-current={isActive ? "page" : undefined}
              onClick={() => {
                if (!item.disabled) onChange?.(item.value);
              }}
              className={tabItemClass(isActive, item.disabled)}
            >
              {renderContent(item, isActive)}
            </button>
          );
        })}
      </nav>
    );
  }

  return (
    <div
      ref={(element) => {
        barRef.current = element;
      }}
      role="tablist"
      aria-label={ariaLabel}
      className={cn(
        "inline-flex max-w-full items-center gap-1 overflow-x-auto rounded-[10px] bg-[var(--accent)] p-1",
        className
      )}
    >
      {items.map((item, index) => {
        const isActive = item.value === value;
        return (
          <button
            key={item.value}
            ref={(el) => {
              tabRefs.current[index] = el;
            }}
            type="button"
            role="tab"
            aria-selected={isActive}
            tabIndex={index === focusableIndex ? 0 : -1}
            disabled={item.disabled}
            onClick={() => {
              if (!item.disabled) onChange?.(item.value);
            }}
            onKeyDown={(event) => handleKeyDown(event, index)}
            className={tabItemClass(isActive, item.disabled)}
          >
            {renderContent(item, isActive)}
          </button>
        );
      })}
    </div>
  );
}

export interface SectionAnchorItem {
  readonly id: string;
  readonly label: string;
  readonly count?: number;
  readonly statusDot?: TabAlertTone;
}

export interface SectionAnchorBarProps {
  items: readonly SectionAnchorItem[];
  activeId?: string;
  onSelect: (id: string) => void;
  ariaLabel?: string;
  className?: string;
}

export function SectionAnchorBar({
  items,
  activeId,
  onSelect,
  ariaLabel = "Điều hướng nhanh các mục",
  className
}: SectionAnchorBarProps) {
  const barRef = useRef<HTMLElement | null>(null);
  useActiveTabInView(barRef, activeId);
  return (
    <nav
      ref={barRef}
      aria-label={ariaLabel}
      className={cn(
        "sticky top-[var(--topbar-height)] z-20 -mx-1 overflow-x-auto bg-[var(--canvas)]/95 px-1 py-2 backdrop-blur-[2px]",
        className
      )}
    >
      <div className="inline-flex min-w-full items-center gap-1 rounded-[var(--radius)] border border-[var(--border)] bg-[var(--bg)] p-1 shadow-[var(--shadow-xs)]">
        {items.map((item) => {
          const isActive = item.id === activeId;
          return (
            <button
              key={item.id}
              type="button"
              aria-current={isActive ? "location" : undefined}
              onClick={() => onSelect(item.id)}
              className={cn(
                "inline-flex h-8 max-md:h-10 shrink-0 items-center gap-1.5 rounded-[8px] px-3 text-[13px] whitespace-nowrap transition-colors",
                isActive
                  ? "bg-[var(--primary-soft)] font-semibold text-[var(--primary-ink)]"
                  : "font-medium text-[var(--muted)] hover:bg-[var(--accent)] hover:text-[var(--fg)]"
              )}
            >
              {item.statusDot && (
                <span
                  aria-hidden="true"
                  className={cn(
                    "h-1.5 w-1.5 shrink-0 rounded-full",
                    DOT_TONE_CLASSES[item.statusDot]
                  )}
                />
              )}
              <span>{item.label}</span>
              {typeof item.count === "number" && (
                <span
                  className={cn(
                    "inline-flex min-w-[18px] items-center justify-center rounded-full px-1.5 text-[11px] font-semibold tabular-nums",
                    isActive
                      ? "bg-[var(--bg)]/80 text-[var(--primary-ink)]"
                      : "bg-[var(--accent)] text-[var(--muted)]"
                  )}
                >
                  {item.count}
                </span>
              )}
            </button>
          );
        })}
      </div>
    </nav>
  );
}
