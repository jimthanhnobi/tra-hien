import type { ButtonHTMLAttributes, Ref } from "react";
import { cn } from "../../lib/cn";

export type ButtonVariant = "primary" | "outline" | "ghost" | "danger";
export type ButtonSize = "sm" | "md" | "lg" | "icon" | "icon-sm";

const VARIANT_CLASSES: Record<ButtonVariant, string> = {
  primary:
    "bg-[var(--primary)] text-white border border-transparent shadow-[var(--shadow-xs)] hover:bg-[var(--primary-hover)] active:bg-[var(--primary-ink)]",
  outline:
    "bg-[var(--bg)] text-[var(--fg)] border border-[var(--border)] shadow-[var(--shadow-xs)] hover:bg-[var(--accent)]",
  ghost:
    "bg-transparent text-[var(--fg-2)] border border-transparent hover:bg-[var(--accent)] hover:text-[var(--fg)]",
  danger:
    "bg-[var(--bad-fg)] text-white border border-transparent shadow-[var(--shadow-xs)] hover:bg-[#a61f24]"
};

const SIZE_CLASSES: Record<ButtonSize, string> = {
  sm: "h-7 max-md:h-10 px-2.5 text-xs font-medium gap-1.5 rounded-[var(--radius-md)]",
  md: "h-8 max-md:h-10 px-3 text-[13px] font-medium gap-1.5 rounded-[var(--radius)]",
  lg: "h-9 max-md:h-10 px-3.5 text-sm font-medium gap-2 rounded-[var(--radius)]",
  icon: "h-8 w-8 max-md:h-10 max-md:w-10 p-0 rounded-[var(--radius)]",
  "icon-sm": "h-7 w-7 max-md:h-10 max-md:w-10 p-0 rounded-[var(--radius-md)]"
};

export function buttonClassName({
  variant = "outline",
  size = "md",
  className
}: {
  variant?: ButtonVariant;
  size?: ButtonSize;
  className?: string;
} = {}): string {
  return cn(
    "inline-flex items-center justify-center whitespace-nowrap transition-colors select-none disabled:pointer-events-none disabled:opacity-55",
    VARIANT_CLASSES[variant],
    SIZE_CLASSES[size],
    className
  );
}

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  size?: ButtonSize;
  ref?: Ref<HTMLButtonElement>;
}

export function Button({
  variant = "outline",
  size = "md",
  type = "button",
  className,
  ref,
  ...props
}: ButtonProps) {
  return (
    <button
      ref={ref}
      type={type}
      className={buttonClassName({ variant, size, className })}
      {...props}
    />
  );
}
