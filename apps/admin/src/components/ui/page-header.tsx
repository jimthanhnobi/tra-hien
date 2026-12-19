import type { ReactNode } from "react";
import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import { cn } from "../../lib/cn";

export interface PageHeaderProps {
  title: string;
  description?: ReactNode;
  backHref?: string;
  backLabel?: string;
  badge?: ReactNode;
  actions?: ReactNode;
  meta?: ReactNode;
  className?: string;
}

export function PageHeader({
  title,
  description,
  backHref,
  backLabel = "Quay lại",
  badge,
  actions,
  meta,
  className
}: PageHeaderProps) {
  return (
    <header
      className={cn(
        "flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between",
        className
      )}
    >
      <div className="flex min-w-0 items-start gap-3">
        {backHref && (
          <Link
            href={backHref}
            aria-label={backLabel}
            title={backLabel}
            className="mt-0.5 inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-[var(--radius)] border border-[var(--border)] bg-[var(--bg)] text-[var(--fg-2)] shadow-[var(--shadow-xs)] transition-colors hover:bg-[var(--accent)] hover:text-[var(--fg)]"
          >
            <ArrowLeft size={16} aria-hidden="true" />
          </Link>
        )}

        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="break-words text-[22px] font-semibold leading-tight tracking-[-0.02em] text-[var(--fg)] sm:text-[24px]">
              {title}
            </h1>
            {badge}
          </div>

          {description && (
            <div className="mt-1 text-[13px] leading-5 text-[var(--muted)]">
              {description}
            </div>
          )}

          {meta && (
            <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-[var(--faint)]">
              {meta}
            </div>
          )}
        </div>
      </div>

      {actions && (
        <div className="flex shrink-0 flex-wrap items-center gap-2 sm:pt-0.5">
          {actions}
        </div>
      )}
    </header>
  );
}
