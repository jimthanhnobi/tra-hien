import {
  forwardRef,
  type InputHTMLAttributes,
  type ReactNode,
  type TextareaHTMLAttributes
} from "react";
import { cn } from "../../lib/cn";

export type InputSize = "sm" | "md";

export interface InputClassNameOptions {
  invalid?: boolean;
  size?: InputSize;
  className?: string;
}

const CONTROL_BASE =
  "w-full rounded-[10px] border bg-[var(--bg)] text-[13.5px] text-[var(--fg)] placeholder:text-[var(--faint)] transition-colors focus:outline-none focus:ring-2 disabled:cursor-not-allowed disabled:bg-[var(--canvas)] disabled:text-[var(--muted)]";

function controlStateClasses(invalid: boolean): string {
  return invalid
    ? "border-[var(--bad)] focus:border-[var(--bad)] focus:ring-[var(--bad-bg)]"
    : "border-[var(--border)] focus:border-[var(--primary)] focus:ring-[var(--primary-soft)]";
}

function sizeHeightClass(size: InputSize): string {
  return size === "sm" ? "h-8 max-md:min-h-[44px]" : "h-9 max-md:min-h-[44px]";
}

function isAriaInvalid(
  invalid: boolean | undefined,
  ariaInvalid: InputHTMLAttributes<HTMLElement>["aria-invalid"]
): boolean {
  return Boolean(invalid || ariaInvalid === true || ariaInvalid === "true");
}

export function inputClassName({
  invalid = false,
  size = "md",
  className
}: InputClassNameOptions = {}): string {
  return cn(
    CONTROL_BASE,
    sizeHeightClass(size),
    "px-3",
    controlStateClasses(invalid),
    className
  );
}

export interface InputProps
  extends Omit<InputHTMLAttributes<HTMLInputElement>, "size"> {
  invalid?: boolean;
  size?: InputSize;
  leadingIcon?: ReactNode;
  trailingAddon?: ReactNode;
  wrapperClassName?: string;
}

export const Input = forwardRef<HTMLInputElement, InputProps>(function Input(
  {
    invalid,
    size = "md",
    leadingIcon,
    trailingAddon,
    wrapperClassName,
    className,
    disabled,
    "aria-invalid": ariaInvalid,
    ...props
  },
  ref
) {
  const effectiveInvalid = isAriaInvalid(invalid, ariaInvalid);
  const effectiveAriaInvalid = effectiveInvalid ? true : ariaInvalid;

  if (!leadingIcon && !trailingAddon) {
    return (
      <input
        ref={ref}
        disabled={disabled}
        aria-invalid={effectiveAriaInvalid}
        className={inputClassName({ invalid: effectiveInvalid, size, className })}
        {...props}
      />
    );
  }

  return (
    <div
      className={cn(
        "relative flex w-full items-center overflow-hidden rounded-[10px] border bg-[var(--bg)] transition-colors focus-within:ring-2",
        sizeHeightClass(size),
        effectiveInvalid
          ? "border-[var(--bad)] focus-within:border-[var(--bad)] focus-within:ring-[var(--bad-bg)]"
          : "border-[var(--border)] focus-within:border-[var(--primary)] focus-within:ring-[var(--primary-soft)]",
        disabled && "cursor-not-allowed bg-[var(--canvas)] text-[var(--muted)]",
        wrapperClassName
      )}
    >
      {leadingIcon && (
        <span
          aria-hidden="true"
          className="pointer-events-none flex shrink-0 items-center pl-3 text-[var(--muted)]"
        >
          {leadingIcon}
        </span>
      )}
      <input
        ref={ref}
        disabled={disabled}
        aria-invalid={effectiveAriaInvalid}
        className={cn(
          "h-full min-w-0 flex-1 border-0 bg-transparent text-[13.5px] text-[var(--fg)] placeholder:text-[var(--faint)] focus:outline-none focus-visible:outline-none disabled:cursor-not-allowed disabled:text-[var(--muted)]",
          leadingIcon ? "pl-2" : "pl-3",
          trailingAddon ? "pr-2" : "pr-3",
          className
        )}
        {...props}
      />
      {trailingAddon && (
        <span className="flex shrink-0 items-center pr-2.5 text-xs text-[var(--muted)]">
          {trailingAddon}
        </span>
      )}
    </div>
  );
});

export interface TextareaProps
  extends TextareaHTMLAttributes<HTMLTextAreaElement> {
  invalid?: boolean;
}

export const Textarea = forwardRef<HTMLTextAreaElement, TextareaProps>(
  function Textarea(
    { invalid, className, "aria-invalid": ariaInvalid, ...props },
    ref
  ) {
    const effectiveInvalid = isAriaInvalid(invalid, ariaInvalid);
    return (
      <textarea
        ref={ref}
        aria-invalid={effectiveInvalid ? true : ariaInvalid}
        className={cn(
          CONTROL_BASE,
          "min-h-[88px] resize-y px-3 py-2 leading-relaxed",
          controlStateClasses(effectiveInvalid),
          className
        )}
        {...props}
      />
    );
  }
);
