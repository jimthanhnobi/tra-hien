import type { HTMLAttributes } from "react";
import { cn } from "@/lib/cn";

export type BadgeVariant =
  | "zisha"
  | "tea"
  | "softTea"
  | "jade"
  | "sale"
  | "neutral"
  | "sold";

const BADGE_BASE_CLASS =
  "inline-flex items-center gap-1 rounded-[var(--radius-card)] px-2.5 py-0.5 text-xs font-semibold leading-5 tracking-wide whitespace-nowrap";

const BADGE_VARIANT_CLASSES: Record<BadgeVariant, string> = {
  zisha: "bg-[var(--primary)] text-white",
  tea: "bg-[var(--tea-btn)] text-white",
  softTea:
    "border border-[var(--s-line)] bg-[var(--tea-soft)] text-[var(--tea)]",
  jade: "border border-[#BCE2D4] bg-[var(--ok-bg)] text-[var(--ok-fg)]",
  sale: "bg-[var(--price)] text-white",
  neutral:
    "border border-[var(--s-line)] bg-[var(--s-soft)] text-[var(--s-ink)]",
  sold: "bg-[var(--s-body)] text-white"
};

export interface BadgeProps extends HTMLAttributes<HTMLSpanElement> {
  variant?: BadgeVariant;
}

export function Badge({
  variant = "neutral",
  className,
  ...props
}: BadgeProps) {
  return (
    <span
      className={cn(BADGE_BASE_CLASS, BADGE_VARIANT_CLASSES[variant], className)}
      {...props}
    />
  );
}
