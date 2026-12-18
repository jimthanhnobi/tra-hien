import type { ButtonHTMLAttributes } from "react";
import { cn } from "@/lib/cn";

export type ButtonVariant =
  | "primary"
  | "bronze"
  | "outline"
  | "heroOutline"
  | "subtle"
  | "ghost";

export type ButtonSize = "sm" | "md" | "lg";

export interface ButtonVariantOptions {
  variant?: ButtonVariant;
  size?: ButtonSize;
  className?: string;
}

const BUTTON_BASE_CLASS =
  "inline-flex items-center justify-center gap-2 rounded-[var(--radius-control)] font-semibold transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--tea-btn)] disabled:pointer-events-none disabled:opacity-50";

const BUTTON_VARIANT_CLASSES: Record<ButtonVariant, string> = {
  primary: "bg-[var(--primary)] text-white hover:bg-[var(--primary-hover)]",
  bronze: "bg-[var(--tea-btn)] text-white hover:bg-[var(--tea-btn-hover)]",
  outline:
    "border border-[var(--primary)] bg-[var(--s-surface)] text-[var(--primary)] hover:bg-[var(--primary)] hover:text-white",
  heroOutline:
    "border border-white/75 bg-[var(--primary-ink)]/45 text-white hover:bg-white hover:text-[var(--primary)] focus-visible:outline-[var(--tea-gold)]",
  subtle:
    "border border-[var(--s-line)] bg-[var(--s-surface)] text-[var(--s-ink)] hover:border-[var(--primary)] hover:text-[var(--primary)]",
  ghost:
    "text-[var(--s-ink)] hover:bg-[var(--primary-soft)] hover:text-[var(--primary)]"
};

const BUTTON_SIZE_CLASSES: Record<ButtonSize, string> = {
  sm: "h-9 px-3.5 text-xs",
  md: "h-10 px-5 text-sm",
  lg: "h-11 px-6 text-sm"
};

export function buttonVariants({
  variant = "primary",
  size = "md",
  className
}: ButtonVariantOptions = {}): string {
  return cn(
    BUTTON_BASE_CLASS,
    BUTTON_VARIANT_CLASSES[variant],
    BUTTON_SIZE_CLASSES[size],
    className
  );
}

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  size?: ButtonSize;
}

export function Button({
  variant = "primary",
  size = "md",
  type = "button",
  className,
  ...props
}: ButtonProps) {
  return (
    <button
      type={type}
      className={buttonVariants({ variant, size, className })}
      {...props}
    />
  );
}
