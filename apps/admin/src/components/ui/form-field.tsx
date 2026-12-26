import type { ReactNode } from "react";
import { cn } from "../../lib/cn";

export interface FormFieldProps {
  id?: string;
  label: string;
  required?: boolean;
  hint?: string;
  error?: string;
  labelAction?: ReactNode;
  className?: string;
  children: ReactNode;
}

export function FormField({
  id,
  label,
  required = false,
  hint,
  error,
  labelAction,
  className,
  children
}: FormFieldProps) {
  return (
    <div className={cn("flex min-w-0 flex-col gap-1.5", className)}>
      <div className="flex items-center justify-between gap-2">
        <label
          htmlFor={id}
          className="text-[13px] font-medium leading-5 text-[var(--fg)]"
        >
          {label}
          {required && (
            <span aria-hidden="true" className="ml-0.5 text-[var(--bad)]">
              *
            </span>
          )}
        </label>
        {labelAction && <div className="shrink-0">{labelAction}</div>}
      </div>

      {children}

      {hint && (
        <p
          id={id ? `${id}-hint` : undefined}
          className="text-[12px] leading-relaxed text-[var(--muted)]"
        >
          {hint}
        </p>
      )}

      {error && (
        <p
          id={id ? `${id}-error` : undefined}
          role="alert"
          className="text-[12px] font-medium leading-relaxed text-[var(--bad-fg)]"
        >
          {error}
        </p>
      )}
    </div>
  );
}

export interface CheckboxFieldProps {
  id: string;
  label: string;
  description?: string;
  checked: boolean;
  disabled?: boolean;
  onChange: (checked: boolean) => void;
  className?: string;
  ariaDescribedBy?: string;
}

export function CheckboxField({
  id,
  label,
  description,
  checked,
  disabled = false,
  onChange,
  className,
  ariaDescribedBy
}: CheckboxFieldProps) {
  const descriptionId = description ? `${id}-desc` : undefined;
  const describedBy =
    [ariaDescribedBy, descriptionId].filter(Boolean).join(" ") || undefined;

  return (
    <div
      className={cn(
        "flex items-start gap-2.5",
        disabled && "opacity-60",
        className
      )}
    >
      <input
        id={id}
        type="checkbox"
        checked={checked}
        disabled={disabled}
        aria-describedby={describedBy}
        onChange={(event) => onChange(event.target.checked)}
        className="mt-0.5 h-4 w-4 shrink-0 cursor-pointer rounded-[4px] border border-[var(--border)] accent-[#208368] disabled:cursor-not-allowed"
      />
      <div className="min-w-0 flex-1">
        <label
          htmlFor={id}
          className={cn(
            "block text-[13.5px] font-medium leading-5 text-[var(--fg)]",
            disabled ? "cursor-not-allowed" : "cursor-pointer"
          )}
        >
          {label}
        </label>
        {description && (
          <p
            id={descriptionId}
            className="mt-0.5 text-[12px] leading-relaxed text-[var(--muted)]"
          >
            {description}
          </p>
        )}
      </div>
    </div>
  );
}

export type SwitchTone = "primary" | "warn";

export interface SwitchFieldProps {
  id: string;
  label: string;
  description?: string;
  checked: boolean;
  disabled?: boolean;
  onChange: (checked: boolean) => void;
  className?: string;
  tone?: SwitchTone;
}

export function SwitchField({
  id,
  label,
  description,
  checked,
  disabled = false,
  onChange,
  className,
  tone = "primary"
}: SwitchFieldProps) {
  const labelId = `${id}-label`;
  const descriptionId = description ? `${id}-desc` : undefined;

  return (
    <div
      className={cn(
        "flex items-start justify-between gap-3",
        disabled && "opacity-60",
        className
      )}
    >
      <div className="min-w-0 flex-1">
        <label
          id={labelId}
          htmlFor={id}
          className={cn(
            "block text-[13.5px] font-medium leading-5 text-[var(--fg)]",
            disabled ? "cursor-not-allowed" : "cursor-pointer"
          )}
        >
          {label}
        </label>
        {description && (
          <p
            id={descriptionId}
            className="mt-0.5 text-[12px] leading-relaxed text-[var(--muted)]"
          >
            {description}
          </p>
        )}
      </div>

      <button
        id={id}
        type="button"
        role="switch"
        aria-checked={checked}
        aria-labelledby={labelId}
        aria-describedby={descriptionId}
        disabled={disabled}
        onClick={() => onChange(!checked)}
        // On phones the button is 44px high to be easy to tap; the drawn track keeps its size and line.
        className="mt-0.5 inline-flex shrink-0 items-center rounded-full disabled:cursor-not-allowed max-md:-mt-2.5 max-md:-mb-3 max-md:min-h-[44px]"
      >
        <span
          aria-hidden="true"
          data-switch-track=""
          className={cn(
            "pointer-events-none flex h-5 w-9 items-center rounded-full p-0.5 transition-colors",
            checked
              ? tone === "warn"
                ? "bg-[var(--warn)]"
                : "bg-[var(--primary)]"
              : "bg-[var(--border)]"
          )}
        >
          <span
            className={cn(
              "block h-4 w-4 rounded-full bg-white shadow-[0_1px_2px_rgba(26,33,30,0.2)] transition-transform duration-150",
              checked ? "translate-x-4" : "translate-x-0"
            )}
          />
        </span>
      </button>
    </div>
  );
}
