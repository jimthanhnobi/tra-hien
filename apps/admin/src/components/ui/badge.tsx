import type { HTMLAttributes } from "react";
import { cn } from "../../lib/cn";

export type BadgeTone = "ok" | "warn" | "bad" | "info" | "neu" | "tea" | "primary";

const TONE_CLASSES: Record<BadgeTone, { pill: string; dot: string }> = {
  ok: {
    pill: "bg-[var(--ok-bg)] text-[var(--ok-fg)]",
    dot: "bg-[var(--ok)]"
  },
  warn: {
    pill: "bg-[var(--warn-bg)] text-[var(--warn-fg)]",
    dot: "bg-[var(--warn)]"
  },
  bad: {
    pill: "bg-[var(--bad-bg)] text-[var(--bad-fg)]",
    dot: "bg-[var(--bad)]"
  },
  info: {
    pill: "bg-[var(--info-bg)] text-[var(--info-fg)]",
    dot: "bg-[var(--info)]"
  },
  neu: {
    pill: "bg-[var(--neu-bg)] text-[var(--neu-fg)]",
    dot: "bg-[var(--neu)]"
  },
  tea: {
    pill: "bg-[var(--tea-soft)] text-[var(--tea)]",
    dot: "bg-[var(--tea)]"
  },
  primary: {
    pill: "bg-[var(--primary-soft)] text-[var(--primary-ink)]",
    dot: "bg-[var(--primary)]"
  }
};

export interface BadgeProps extends HTMLAttributes<HTMLSpanElement> {
  tone?: BadgeTone;
  showDot?: boolean;
}

export function Badge({
  tone = "neu",
  showDot = false,
  className,
  children,
  ...props
}: BadgeProps) {
  const styles = TONE_CLASSES[tone];
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-xs font-semibold leading-4 whitespace-nowrap",
        styles.pill,
        className
      )}
      {...props}
    >
      {showDot && (
        <span
          aria-hidden="true"
          className={cn("h-1.5 w-1.5 shrink-0 rounded-full", styles.dot)}
        />
      )}
      {children}
    </span>
  );
}
