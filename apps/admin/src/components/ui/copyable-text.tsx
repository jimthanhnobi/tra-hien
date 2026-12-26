"use client";

import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type FocusEvent,
  type MouseEvent,
  type ReactNode
} from "react";
import { createPortal } from "react-dom";
import { Check, Copy } from "lucide-react";
import { copyTextToClipboard } from "../../lib/clipboard";
import { cn } from "../../lib/cn";
import { useToast } from "./toast";

export interface TooltipProps {
  content: ReactNode;
  side?: "top" | "bottom";
  delayMs?: number;
  disabled?: boolean;
  children: ReactNode;
  className?: string;
}

const TOOLTIP_GAP = 6;
const VIEWPORT_MARGIN = 8;
const useIsomorphicLayoutEffect =
  typeof window !== "undefined" ? useLayoutEffect : useEffect;

export function Tooltip({
  content,
  side = "top",
  delayMs = 120,
  disabled = false,
  children,
  className
}: TooltipProps) {
  const [open, setOpen] = useState(false);
  const triggerRef = useRef<HTMLSpanElement | null>(null);
  const tooltipRef = useRef<HTMLDivElement | null>(null);
  const timerRef = useRef<number | null>(null);

  const clearTimer = useCallback(() => {
    if (timerRef.current !== null) {
      window.clearTimeout(timerRef.current);
      timerRef.current = null;
    }
  }, []);

  const close = useCallback(() => {
    clearTimer();
    setOpen(false);
  }, [clearTimer]);

  const scheduleOpen = useCallback(() => {
    if (disabled) return;
    clearTimer();
    if (delayMs <= 0) {
      setOpen(true);
      return;
    }
    timerRef.current = window.setTimeout(() => {
      timerRef.current = null;
      setOpen(true);
    }, delayMs);
  }, [clearTimer, delayMs, disabled]);

  const handleFocus = useCallback(() => {
    if (disabled) return;
    clearTimer();
    setOpen(true);
  }, [clearTimer, disabled]);

  const handleBlur = useCallback(
    (event: FocusEvent<HTMLSpanElement>) => {
      if (
        event.relatedTarget instanceof Node &&
        event.currentTarget.contains(event.relatedTarget)
      ) {
        return;
      }
      close();
    },
    [close]
  );

  useEffect(() => clearTimer, [clearTimer]);

  const isVisible = open && !disabled && Boolean(content);

  useIsomorphicLayoutEffect(() => {
    if (!isVisible) return;
    const triggerEl = triggerRef.current;
    const tooltipEl = tooltipRef.current;
    if (!triggerEl || !tooltipEl) return;

    const triggerRect = triggerEl.getBoundingClientRect();
    const tooltipRect = tooltipEl.getBoundingClientRect();
    const vw = window.innerWidth;
    const vh = window.innerHeight;

    let resolvedSide = side;
    if (side === "top" && triggerRect.top - tooltipRect.height - TOOLTIP_GAP < VIEWPORT_MARGIN) {
      resolvedSide = "bottom";
    } else if (
      side === "bottom" &&
      triggerRect.bottom + tooltipRect.height + TOOLTIP_GAP > vh - VIEWPORT_MARGIN &&
      triggerRect.top - tooltipRect.height - TOOLTIP_GAP >= VIEWPORT_MARGIN
    ) {
      resolvedSide = "top";
    }

    const rawTop =
      resolvedSide === "top"
        ? triggerRect.top - tooltipRect.height - TOOLTIP_GAP
        : triggerRect.bottom + TOOLTIP_GAP;
    const top = Math.max(
      VIEWPORT_MARGIN,
      Math.min(rawTop, vh - tooltipRect.height - VIEWPORT_MARGIN)
    );

    const rawLeft = triggerRect.left + triggerRect.width / 2 - tooltipRect.width / 2;
    const maxLeft = Math.max(VIEWPORT_MARGIN, vw - tooltipRect.width - VIEWPORT_MARGIN);
    const left = Math.max(VIEWPORT_MARGIN, Math.min(rawLeft, maxLeft));

    tooltipEl.style.left = `${left}px`;
    tooltipEl.style.top = `${top}px`;
    tooltipEl.style.visibility = "visible";
  }, [content, isVisible, side]);

  useEffect(() => {
    if (!isVisible) return;

    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") {
        close();
      }
    }

    function handleViewportChange() {
      close();
    }

    document.addEventListener("keydown", handleKeyDown);
    window.addEventListener("scroll", handleViewportChange, true);
    window.addEventListener("resize", handleViewportChange);

    return () => {
      document.removeEventListener("keydown", handleKeyDown);
      window.removeEventListener("scroll", handleViewportChange, true);
      window.removeEventListener("resize", handleViewportChange);
    };
  }, [close, isVisible]);

  return (
    <>
      <span
        ref={triggerRef}
        className={cn("inline-flex max-w-full items-center", className)}
        onMouseEnter={scheduleOpen}
        onMouseLeave={close}
        onFocus={handleFocus}
        onBlur={handleBlur}
      >
        {children}
      </span>

      {isVisible &&
        typeof document !== "undefined" &&
        createPortal(
          <div
            ref={tooltipRef}
            role="tooltip"
            data-ui-tooltip="true"
            style={{ left: -9999, top: -9999, visibility: "hidden" }}
            className="pointer-events-none fixed z-[70] max-w-[min(280px,calc(100vw-16px))] rounded-[6px] bg-[var(--fg)] px-2 py-1 text-[11px] font-medium leading-4 text-white shadow-[var(--shadow-popover)]"
          >
            {content}
          </div>,
          document.body
        )}
    </>
  );
}

export type CopyableTextVariant = "inline-hover" | "code-badge";
export type CopyableTextTone = "neutral" | "tea" | "primary";
export type CopyableTextSize = "xs" | "sm";

export interface CopyableTextProps {
  value: string;
  label?: string;
  displayText?: ReactNode;
  variant?: CopyableTextVariant;
  tone?: CopyableTextTone;
  size?: CopyableTextSize;
  stopPropagation?: boolean;
  showToast?: boolean;
  tooltipText?: string;
  className?: string;
  textClassName?: string;
}

const CODE_BADGE_TONE_CLASSES: Record<CopyableTextTone, string> = {
  neutral:
    "border-[var(--border)] bg-[var(--canvas)] text-[var(--fg)] hover:border-[var(--primary-border)] hover:bg-[var(--primary-soft)]/55 hover:text-[var(--primary-ink)]",
  tea: "border-[var(--tea)]/25 bg-[var(--tea-soft)] text-[var(--tea)] hover:border-[var(--tea)]/55",
  primary:
    "border-[var(--primary-border)] bg-[var(--primary-soft)]/70 text-[var(--primary-ink)] hover:border-[var(--primary)]"
};

export function CopyableText({
  value,
  label = "nội dung",
  displayText,
  variant = "inline-hover",
  tone = "neutral",
  size = "sm",
  stopPropagation = true,
  showToast = true,
  tooltipText,
  className,
  textClassName
}: CopyableTextProps) {
  const toast = useToast();
  const [copied, setCopied] = useState(false);
  const timerRef = useRef<number | null>(null);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      if (timerRef.current !== null) {
        window.clearTimeout(timerRef.current);
        timerRef.current = null;
      }
    };
  }, []);

  const handleCopy = useCallback(
    async (event: MouseEvent<HTMLButtonElement>) => {
      if (stopPropagation) {
        event.stopPropagation();
      }
      event.preventDefault();

      const ok = await copyTextToClipboard(value);
      if (!mountedRef.current) return;

      if (ok) {
        if (timerRef.current !== null) {
          window.clearTimeout(timerRef.current);
        }
        setCopied(true);
        timerRef.current = window.setTimeout(() => {
          timerRef.current = null;
          if (mountedRef.current) {
            setCopied(false);
          }
        }, 1800);
        if (showToast) {
          toast.success(`Đã sao chép ${label}`, value);
        }
      } else if (showToast) {
        toast.error(
          `Không thể sao chép ${label}`,
          "Trình duyệt chặn truy cập bộ nhớ tạm."
        );
      }
    },
    [label, showToast, stopPropagation, toast, value]
  );

  if (!value) {
    return (
      <span className={cn("min-w-0 truncate", textClassName, className)}>
        {displayText ?? ""}
      </span>
    );
  }

  if (variant === "code-badge") {
    const accessibleValue =
      typeof displayText === "string" && displayText.trim()
        ? displayText
        : value;
    return (
      <Tooltip
        content={copied ? "Đã sao chép!" : (tooltipText ?? `Bấm để sao chép ${label}`)}
      >
        <button
          type="button"
          data-copyable-variant="code-badge"
          data-copied={copied ? "true" : undefined}
          aria-label={`Sao chép ${label} ${accessibleValue}`}
          onClick={handleCopy}
          className={cn(
            "inline-flex max-w-full cursor-pointer items-center gap-1.5 rounded-[var(--radius-sm)] border font-mono font-semibold transition-colors",
            size === "xs"
              ? "px-1.5 py-0.5 text-[11px] leading-4"
              : "px-2 py-0.5 text-[11.5px] leading-4",
            copied
              ? "border-[var(--primary)] bg-[var(--primary-soft)] text-[var(--primary-ink)]"
              : CODE_BADGE_TONE_CLASSES[tone],
            className
          )}
        >
          <span className={cn("truncate", textClassName)}>{displayText ?? value}</span>
          {copied ? (
            <Check size={11} aria-hidden="true" className="shrink-0 text-[var(--primary)]" />
          ) : (
            <Copy size={11} aria-hidden="true" className="shrink-0 opacity-65" />
          )}
        </button>
      </Tooltip>
    );
  }

  return (
    <span
      className={cn(
        "group/copy inline-flex max-w-full min-w-0 items-center gap-1",
        className
      )}
    >
      <span className={cn("min-w-0 truncate", textClassName)}>
        {displayText ?? value}
      </span>
      <Tooltip
        content={copied ? "Đã sao chép!" : (tooltipText ?? `Sao chép ${label}`)}
      >
        <button
          type="button"
          data-copyable-variant="inline-hover"
          data-copied={copied ? "true" : undefined}
          aria-label={`Sao chép ${label}: ${value}`}
          onClick={handleCopy}
          className={cn(
            "inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-[5px] transition-all focus-visible:opacity-100",
            copied
              ? "bg-[var(--primary-soft)] text-[var(--primary)] opacity-100"
              : "text-[var(--muted)] opacity-75 [@media(hover:none)]:opacity-75 hover:bg-[var(--primary-soft)] hover:text-[var(--primary-hover)] md:opacity-0 md:group-hover/row:opacity-65 md:group-hover/copy:opacity-100 md:group-focus-within/copy:opacity-100"
          )}
        >
          {copied ? (
            <Check size={12} aria-hidden="true" />
          ) : (
            <Copy size={12} aria-hidden="true" />
          )}
        </button>
      </Tooltip>
    </span>
  );
}
