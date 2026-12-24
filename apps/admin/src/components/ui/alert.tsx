import type { ReactNode } from "react";
import {
  CircleAlert,
  CircleCheck,
  Info,
  Loader2,
  TriangleAlert
} from "lucide-react";
import { ApiError } from "../../lib/api";
import { cn } from "../../lib/cn";
import { OFFLINE_MESSAGE } from "../../lib/lost-answer";
import { Button } from "./button";

export type AlertTone = "ok" | "warn" | "bad" | "info" | "neu";

const ALERT_TONE_CLASSES: Record<AlertTone, string> = {
  ok: "border-[var(--primary-border)] bg-[var(--ok-bg)] text-[var(--ok-fg)]",
  warn: "border-[#f2d080] bg-[var(--warn-bg)] text-[var(--warn-fg)]",
  bad: "border-[#f5c2c4] bg-[var(--bad-bg)] text-[var(--bad-fg)]",
  info: "border-[#b7ddfc] bg-[var(--info-bg)] text-[var(--info-fg)]",
  neu: "border-[var(--border)] bg-[var(--neu-bg)] text-[var(--neu-fg)]"
};

function DefaultAlertIcon({ tone }: { tone: AlertTone }) {
  switch (tone) {
    case "ok":
      return <CircleCheck size={17} aria-hidden="true" />;
    case "warn":
      return <TriangleAlert size={17} aria-hidden="true" />;
    case "bad":
      return <CircleAlert size={17} aria-hidden="true" />;
    case "info":
    case "neu":
    default:
      return <Info size={17} aria-hidden="true" />;
  }
}

export interface AlertProps {
  tone?: AlertTone;
  title?: string;
  description?: ReactNode;
  icon?: ReactNode;
  action?: ReactNode;
  children?: ReactNode;
  role?: "alert" | "status";
  className?: string;
}

export function Alert({
  tone = "info",
  title,
  description,
  icon,
  action,
  children,
  role,
  className
}: AlertProps) {
  return (
    <div
      role={role}
      tabIndex={role === "alert" ? -1 : undefined}
      className={cn(
        "flex flex-wrap items-start gap-2.5 rounded-[var(--radius)] border px-3.5 py-3 text-[13px] leading-relaxed break-words",
        ALERT_TONE_CLASSES[tone],
        className
      )}
    >
      <span aria-hidden="true" className="mt-0.5 shrink-0">
        {icon ?? <DefaultAlertIcon tone={tone} />}
      </span>
      {/* The minimum lets a wide action drop to its own line instead of squeezing the message. */}
      <div className="min-w-[min(12rem,calc(100%-1.75rem))] flex-1 space-y-1">
        {title && <p className="font-semibold leading-5">{title}</p>}
        {description && <div>{description}</div>}
        {children}
      </div>
      {action && <div className="shrink-0 self-center">{action}</div>}
    </div>
  );
}

export interface FormErrorBannerProps {
  error: unknown;
  title?: string;
  onReload?: () => void;
  reloadLabel?: string;
  className?: string;
}

export function FormErrorBanner({
  error,
  title,
  onReload,
  reloadLabel = "Tải bản mới",
  className
}: FormErrorBannerProps) {
  if (!error) return null;

  // The browser reports a dropped connection (TypeError) or a timeout (DOMException) in its own English words.
  const message =
    error instanceof Error && error.message && !(error instanceof TypeError || error instanceof DOMException)
      ? error.message
      : OFFLINE_MESSAGE;

  const fieldMessages =
    error instanceof ApiError
      ? [...new Set(Object.values(error.fieldTexts).flat())].filter((text) => text && text !== message)
      : [];

  return (
    <Alert
      tone="bad"
      role="alert"
      title={title}
      action={
        onReload ? (
          <Button variant="outline" size="sm" onClick={onReload}>
            {reloadLabel}
          </Button>
        ) : undefined
      }
      className={className}
    >
      <p>{message}</p>
      {fieldMessages.length > 0 && (
        <ul className="mt-1 list-disc space-y-0.5 pl-4 text-[12.5px]">
          {fieldMessages.map((text, index) => (
            <li key={`${index}-${text}`}>{text}</li>
          ))}
        </ul>
      )}
    </Alert>
  );
}

export interface EmptyStateProps {
  icon?: ReactNode;
  title: string;
  description?: string;
  action?: ReactNode;
  /** "h1" when this block is the whole page. */
  headingAs?: "h1" | "h3";
  className?: string;
}

export function EmptyState({
  icon,
  title,
  headingAs: Heading = "h3",
  description,
  action,
  className
}: EmptyStateProps) {
  return (
    <div
      className={cn(
        "flex flex-col items-center justify-center rounded-[var(--radius-card)] border border-[var(--border)] bg-[var(--bg)] px-6 py-10 text-center",
        className
      )}
    >
      {icon && (
        <div
          aria-hidden="true"
          className="mb-3 inline-flex h-11 w-11 items-center justify-center rounded-full bg-[var(--accent)] text-[var(--muted)]"
        >
          {icon}
        </div>
      )}
      <Heading className="text-[15px] font-semibold text-[var(--fg)]">{title}</Heading>
      {description && (
        <p className="mt-1 max-w-md text-[13px] leading-relaxed text-[var(--muted)]">
          {description}
        </p>
      )}
      {action && (
        <div className="mt-4 flex flex-wrap items-center justify-center gap-2">
          {action}
        </div>
      )}
    </div>
  );
}

export interface InlineLoadingProps {
  label?: string;
  className?: string;
}

export function InlineLoading({
  label = "Đang tải dữ liệu…",
  className
}: InlineLoadingProps) {
  return (
    <div
      role="status"
      className={cn(
        "flex items-center justify-center gap-2.5 py-8 text-[13px] font-medium text-[var(--muted)]",
        className
      )}
    >
      <Loader2
        size={17}
        aria-hidden="true"
        className="animate-spin text-[var(--primary)]"
      />
      <span>{label}</span>
    </div>
  );
}

export interface PanelLoadingProps {
  label?: string;
  /** How many grey rows stand for the content; pick about the height of what is coming. */
  rows?: number;
  className?: string;
}

/** Waiting state of a whole panel or form: the same grey blocks as the page and table skeletons. */
export function PanelLoading({ label = "Đang tải dữ liệu…", rows = 4, className }: PanelLoadingProps) {
  return (
    <div role="status" aria-busy="true" className={cn("min-w-0 space-y-4 py-2", className)}>
      <span className="sr-only">{label}</span>
      {Array.from({ length: rows }).map((_, index) => (
        <div key={index} className="space-y-2">
          <div className="h-3 w-24 animate-pulse rounded bg-[var(--border-soft)]" />
          <div className="h-9 w-full animate-pulse rounded-[var(--radius)] bg-[var(--accent)]" />
        </div>
      ))}
    </div>
  );
}
