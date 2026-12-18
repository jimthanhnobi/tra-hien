"use client";

import {
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent
} from "react";
import * as DropdownMenu from "@radix-ui/react-dropdown-menu";
import { Check, ChevronDown, Search } from "lucide-react";
import { cn } from "../../lib/cn";

export interface SelectOption {
  value: string;
  label: string;
  description?: string;
  badge?: string;
  disabled?: boolean;
  keywords?: string;
  indent?: number;
}

export interface SelectProps {
  id?: string;
  value: string;
  onValueChange: (value: string) => void;
  options: readonly SelectOption[];
  placeholder?: string;
  disabled?: boolean;
  invalid?: boolean;
  size?: "sm" | "md";
  searchable?: boolean | "auto";
  searchPlaceholder?: string;
  emptyMessage?: string;
  ariaLabel?: string;
  ariaDescribedBy?: string;
  align?: "start" | "center" | "end";
  className?: string;
  contentClassName?: string;
}

function normalizeVietnamese(input: string): string {
  return input
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/đ/g, "d");
}

function findFirstEnabledIndex(options: readonly SelectOption[]): number {
  return options.findIndex((opt) => !opt.disabled);
}

function findLastEnabledIndex(options: readonly SelectOption[]): number {
  for (let i = options.length - 1; i >= 0; i -= 1) {
    if (!options[i]?.disabled) return i;
  }
  return -1;
}

function findNextEnabledIndex(
  options: readonly SelectOption[],
  currentIndex: number,
  direction: 1 | -1
): number {
  const len = options.length;
  if (len === 0) return -1;
  const start =
    currentIndex < 0 || currentIndex >= len
      ? direction === 1
        ? -1
        : 0
      : currentIndex;
  for (let step = 1; step <= len; step += 1) {
    const idx = (start + direction * step + len) % len;
    if (!options[idx]?.disabled) return idx;
  }
  return -1;
}

export function Select({
  id,
  value,
  onValueChange,
  options,
  placeholder = "Chọn…",
  disabled = false,
  invalid = false,
  size = "md",
  searchable = "auto",
  searchPlaceholder = "Tìm nhanh…",
  emptyMessage = "Không tìm thấy lựa chọn phù hợp.",
  ariaLabel,
  ariaDescribedBy,
  align = "start",
  className,
  contentClassName
}: SelectProps) {
  const generatedId = useId();
  const listboxId = `${generatedId}-listbox`;
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [activeIndex, setActiveIndex] = useState(-1);
  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const optionRefs = useRef<Array<HTMLButtonElement | null>>([]);

  const showSearch =
    searchable === true || (searchable === "auto" && options.length >= 8);

  const selectedOption = useMemo(
    () => options.find((opt) => opt.value === value),
    [options, value]
  );

  const filteredOptions = useMemo(() => {
    if (!showSearch) return options;
    const needle = normalizeVietnamese(query.trim());
    if (!needle) return options;
    return options.filter((opt) => {
      const haystack = normalizeVietnamese(
        [opt.label, opt.description, opt.badge, opt.keywords]
          .filter(Boolean)
          .join(" ")
      );
      return haystack.includes(needle);
    });
  }, [options, query, showSearch]);

  const computeInitialActiveIndex = useCallback(
    (list: readonly SelectOption[]) => {
      const selectedIdx = list.findIndex(
        (opt) => opt.value === value && !opt.disabled
      );
      return selectedIdx >= 0 ? selectedIdx : findFirstEnabledIndex(list);
    },
    [value]
  );

  const handleOpenChange = useCallback(
    (nextOpen: boolean) => {
      if (disabled && nextOpen) return;
      if (nextOpen) {
        setQuery("");
        setActiveIndex(computeInitialActiveIndex(options));
      }
      setOpen(nextOpen);
    },
    [computeInitialActiveIndex, disabled, options]
  );

  const handleSelect = useCallback(
    (nextValue: string) => {
      onValueChange(nextValue);
      setOpen(false);
    },
    [onValueChange]
  );

  const scrollOptionIntoView = useCallback((idx: number) => {
    if (idx < 0) return;
    optionRefs.current[idx]?.scrollIntoView?.({ block: "nearest" });
  }, []);

  useEffect(() => {
    if (!open || !showSearch) return;
    const raf = window.requestAnimationFrame(() => {
      searchInputRef.current?.focus();
    });
    return () => window.cancelAnimationFrame(raf);
  }, [open, showSearch]);

  useEffect(() => {
    if (!open || activeIndex < 0) return;
    scrollOptionIntoView(activeIndex);
  }, [open, activeIndex, scrollOptionIntoView]);

  const handleNavigationKey = useCallback(
    (event: KeyboardEvent<HTMLElement>, allowSpaceSelect: boolean): boolean => {
      if (event.key === "ArrowDown") {
        event.preventDefault();
        setActiveIndex((prev) => findNextEnabledIndex(filteredOptions, prev, 1));
        return true;
      }
      if (event.key === "ArrowUp") {
        event.preventDefault();
        setActiveIndex((prev) =>
          findNextEnabledIndex(filteredOptions, prev, -1)
        );
        return true;
      }
      if (event.key === "Home") {
        event.preventDefault();
        setActiveIndex(findFirstEnabledIndex(filteredOptions));
        return true;
      }
      if (event.key === "End") {
        event.preventDefault();
        setActiveIndex(findLastEnabledIndex(filteredOptions));
        return true;
      }
      if (event.key === "Enter" || (allowSpaceSelect && event.key === " ")) {
        event.preventDefault();
        const target = filteredOptions[activeIndex];
        if (target && !target.disabled) {
          handleSelect(target.value);
        }
        return true;
      }
      return false;
    },
    [activeIndex, filteredOptions, handleSelect]
  );

  const handleSearchKeyDown = useCallback(
    (event: KeyboardEvent<HTMLInputElement>) => {
      if (event.key === "Escape") {
        return;
      }
      event.stopPropagation();
      handleNavigationKey(event, false);
    },
    [handleNavigationKey]
  );

  const handleContentKeyDown = useCallback(
    (event: KeyboardEvent<HTMLDivElement>) => {
      if (showSearch && event.target === searchInputRef.current) {
        return;
      }
      if (event.key === "Escape" || event.key === "Tab") {
        return;
      }
      if (handleNavigationKey(event, !showSearch)) {
        event.stopPropagation();
      }
    },
    [handleNavigationKey, showSearch]
  );

  const handleSearchChange = useCallback(
    (nextQuery: string) => {
      setQuery(nextQuery);
      const needle = normalizeVietnamese(nextQuery.trim());
      const nextFiltered = needle
        ? options.filter((opt) => {
            const haystack = normalizeVietnamese(
              [opt.label, opt.description, opt.badge, opt.keywords]
                .filter(Boolean)
                .join(" ")
            );
            return haystack.includes(needle);
          })
        : options;
      setActiveIndex(
        needle
          ? findFirstEnabledIndex(nextFiltered)
          : computeInitialActiveIndex(nextFiltered)
      );
    },
    [computeInitialActiveIndex, options]
  );

  const effectiveOpen = disabled ? false : open;
  const activeDescendantId =
    effectiveOpen && activeIndex >= 0 && filteredOptions[activeIndex]
      ? `${listboxId}-opt-${activeIndex}`
      : undefined;

  return (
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
          data-value={value}
          aria-expanded={effectiveOpen}
          aria-haspopup="listbox"
          aria-controls={listboxId}
          aria-label={ariaLabel}
          aria-describedby={ariaDescribedBy}
          aria-invalid={invalid || undefined}
          disabled={disabled}
          className={cn(
            "inline-flex w-full items-center justify-between gap-2 rounded-[10px] border bg-[var(--bg)] px-3 text-left transition-colors focus:outline-none focus-visible:outline-none focus:ring-2 disabled:cursor-not-allowed disabled:bg-[var(--canvas)] disabled:text-[var(--muted)]",
            size === "sm" ? "h-8 text-[12.5px]" : "h-9 text-[13.5px]",
            invalid
              ? "border-[var(--bad)] focus:border-[var(--bad)] focus:ring-[var(--bad-bg)]"
              : "border-[var(--border)] hover:border-[var(--muted)]/50 focus:border-[var(--primary)] focus:ring-[var(--primary-soft)]",
            effectiveOpen &&
              (invalid
                ? "border-[var(--bad)] ring-2 ring-[var(--bad-bg)]"
                : "border-[var(--primary)] ring-2 ring-[var(--primary-soft)]"),
            className
          )}
        >
          <span
            className={cn(
              "min-w-0 truncate",
              selectedOption ? "text-[var(--fg)]" : "text-[var(--faint)]"
            )}
          >
            {selectedOption ? selectedOption.label : placeholder}
          </span>
          <ChevronDown
            size={15}
            aria-hidden="true"
            className={cn(
              "shrink-0 text-[var(--muted)] transition-transform duration-150",
              effectiveOpen && "rotate-180"
            )}
          />
        </button>
      </DropdownMenu.Trigger>

      <DropdownMenu.Portal>
        <DropdownMenu.Content
          align={align}
          sideOffset={5}
          collisionPadding={8}
          data-ui-select-content="true"
          onKeyDown={handleContentKeyDown}
          className={cn(
            "pointer-events-auto z-[75] min-w-[var(--radix-dropdown-menu-trigger-width)] max-w-[min(360px,calc(100vw-24px))] overflow-hidden rounded-[var(--radius)] border border-[var(--border)] bg-[var(--bg)] shadow-[var(--shadow-popover)] focus:outline-none",
            contentClassName
          )}
        >
          {showSearch && (
            <div className="border-b border-[var(--border-soft)] p-1.5">
              <div className="flex items-center gap-1.5 rounded-[var(--radius-md)] border border-[var(--border)] bg-[var(--canvas)] px-2 focus-within:border-[var(--primary)] focus-within:bg-[var(--bg)] focus-within:ring-2 focus-within:ring-[var(--primary-soft)]">
                <Search
                  size={13}
                  aria-hidden="true"
                  className="shrink-0 text-[var(--faint)]"
                />
                <input
                  ref={searchInputRef}
                  type="text"
                  autoFocus
                  value={query}
                  onChange={(event) => handleSearchChange(event.target.value)}
                  onKeyDown={handleSearchKeyDown}
                  placeholder={searchPlaceholder}
                  aria-label={searchPlaceholder}
                  aria-controls={listboxId}
                  aria-activedescendant={activeDescendantId}
                  className="h-7 w-full min-w-0 bg-transparent text-[12.5px] text-[var(--fg)] placeholder:text-[var(--faint)] focus:outline-none focus-visible:outline-none"
                />
              </div>
            </div>
          )}

          <div
            id={listboxId}
            role="listbox"
            aria-label={ariaLabel}
            aria-activedescendant={!showSearch ? activeDescendantId : undefined}
            className="max-h-[260px] overflow-y-auto p-1"
          >
            {filteredOptions.length === 0 ? (
              <div className="px-3 py-4 text-center text-xs text-[var(--muted)]">
                {emptyMessage}
              </div>
            ) : (
              filteredOptions.map((opt, index) => {
                const isSelected = opt.value === value;
                const isActive = index === activeIndex && !opt.disabled;
                return (
                  <button
                    key={opt.value}
                    ref={(node) => {
                      optionRefs.current[index] = node;
                    }}
                    id={`${listboxId}-opt-${index}`}
                    type="button"
                    role="option"
                    data-value={opt.value}
                    aria-selected={isSelected}
                    disabled={opt.disabled}
                    style={
                      opt.indent
                        ? { paddingLeft: `${10 + opt.indent * 14}px` }
                        : undefined
                    }
                    onMouseEnter={() => {
                      if (!opt.disabled) setActiveIndex(index);
                    }}
                    onClick={() => {
                      if (!opt.disabled) handleSelect(opt.value);
                    }}
                    className={cn(
                      "flex w-full items-center justify-between gap-2 rounded-[var(--radius-md)] px-2.5 py-1.5 text-left text-[13px] transition-colors focus:outline-none focus-visible:outline-none",
                      opt.disabled
                        ? "cursor-not-allowed text-[var(--muted)] opacity-50"
                        : isSelected
                          ? "bg-[var(--primary-soft)]/70 font-medium text-[var(--primary-ink)]"
                          : isActive
                            ? "bg-[var(--accent)] text-[var(--fg)]"
                            : "text-[var(--fg)] hover:bg-[var(--accent)]"
                    )}
                  >
                    <span className="min-w-0 flex-1">
                      <span className="block truncate">{opt.label}</span>
                      {opt.description && (
                        <span className="block truncate text-[11.5px] font-normal text-[var(--muted)]">
                          {opt.description}
                        </span>
                      )}
                    </span>

                    <span className="flex shrink-0 items-center gap-1.5">
                      {opt.badge && (
                        <span className="shrink-0 rounded-full bg-[var(--neu-bg)] px-1.5 py-0.5 text-[10.5px] font-medium text-[var(--muted)]">
                          {opt.badge}
                        </span>
                      )}
                      {isSelected && (
                        <Check
                          size={14}
                          aria-hidden="true"
                          className="shrink-0 text-[var(--primary)]"
                        />
                      )}
                    </span>
                  </button>
                );
              })
            )}
          </div>
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  );
}
