import Link from "next/link";
import { ChevronRight } from "@/components/ui/store-icons";
import { cn } from "@/lib/cn";

export interface SectionHeadingProps {
  id?: string;
  eyebrow?: string;
  title: string;
  description?: string;
  align?: "left" | "center";
  actionHref?: string;
  actionLabel?: string;
  className?: string;
}

export function SectionHeading({
  id,
  eyebrow,
  title,
  description,
  align = "center",
  actionHref,
  actionLabel,
  className
}: SectionHeadingProps) {
  const isCentered = align === "center";

  if (isCentered) {
    return (
      <div className={cn("text-center", className)}>
        {eyebrow ? (
          <p className="mb-1 text-xs font-semibold uppercase tracking-[0.12em] text-[var(--tea)]">
            {eyebrow}
          </p>
        ) : null}
        <h2
          id={id}
          className="text-xl font-bold uppercase tracking-wide text-[var(--primary)] transition-colors duration-300 sm:text-[24px]"
        >
          {actionHref ? (
            <Link
              href={actionHref}
              aria-label={actionLabel ? `${title} — ${actionLabel}` : undefined}
              className="inline-flex items-center justify-center gap-1.5 transition-colors hover:text-[var(--tea-btn)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--tea-btn)]"
            >
              <span>{title}</span>
              <ChevronRight
                className="h-5 w-5 text-[#474747]"
                aria-hidden="true"
              />
            </Link>
          ) : (
            title
          )}
        </h2>
        <div
          aria-hidden="true"
          className="mx-auto mt-2 h-[2px] w-36 bg-[var(--th-heading-rule)] transition-colors duration-300"
        />
        {description ? (
          <p className="mx-auto mt-2.5 max-w-2xl text-sm leading-relaxed text-[var(--s-muted)]">
            {description}
          </p>
        ) : null}
      </div>
    );
  }

  const leftActionLink =
    actionHref && actionLabel ? (
      <Link
        href={actionHref}
        className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap pb-2 text-xs font-semibold text-[var(--tea)] transition-colors hover:text-[var(--primary)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--tea-btn)] sm:text-sm"
      >
        <span>{actionLabel}</span>
        <ChevronRight className="h-4 w-4" aria-hidden="true" />
      </Link>
    ) : null;

  const headingBar = (
    <div
      className={cn(
        "flex items-end justify-between gap-4 border-b border-[var(--s-line)]",
        !eyebrow && !description && className
      )}
    >
      <h2
        id={id}
        className="-mb-px inline-block border-b-2 border-[var(--tea-btn)] pb-2 text-lg font-bold uppercase tracking-wide text-[var(--primary)] transition-colors duration-300 sm:text-xl"
      >
        {actionHref && !actionLabel ? (
          <Link
            href={actionHref}
            className="inline-flex items-center gap-1.5 transition-colors hover:text-[var(--tea-btn)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--tea-btn)]"
          >
            <span>{title}</span>
            <ChevronRight className="h-4 w-4 text-[#474747]" aria-hidden="true" />
          </Link>
        ) : (
          title
        )}
      </h2>
      {leftActionLink}
    </div>
  );

  if (!eyebrow && !description) {
    return headingBar;
  }

  return (
    <div className={className}>
      {eyebrow ? (
        <p className="mb-1 text-xs font-semibold uppercase tracking-[0.12em] text-[var(--tea)]">
          {eyebrow}
        </p>
      ) : null}
      {headingBar}
      {description ? (
        <p className="mt-2 text-sm leading-relaxed text-[var(--s-muted)]">
          {description}
        </p>
      ) : null}
    </div>
  );
}
