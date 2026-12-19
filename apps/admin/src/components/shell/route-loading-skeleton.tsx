"use client";

import type { ReactNode } from "react";
import { LoaderCircle } from "lucide-react";

/**
 * Neutral full-viewport session check state used strictly during SSR and auth/focus rechecks.
 * Contains zero auth identity, credentials, or provisioning data (T08 / T16).
 */
export function SessionPending({
  children = "Đang kiểm tra phiên làm việc…"
}: {
  children?: ReactNode;
}) {
  return (
    <div
      role="status"
      aria-live="polite"
      className="flex min-h-[60dvh] items-center justify-center gap-3 p-6 text-[var(--primary)]"
    >
      <LoaderCircle size={22} aria-hidden="true" className="shrink-0 animate-spin" />
      <p className="text-sm font-medium text-[var(--fg-2)]">{children}</p>
    </div>
  );
}

export type RouteLoadingVariant =
  | "workspace"
  | "inventory"
  | "catalog"
  | "products"
  | "list"
  | "hub"
  | "detail"
  | "dashboard";

export interface RouteLoadingSkeletonProps {
  variant?: RouteLoadingVariant;
}

export function RouteLoadingSkeleton({
  variant = "workspace"
}: RouteLoadingSkeletonProps) {
  if (variant === "dashboard") {
    return (
      <div
        role="status"
        aria-busy="true"
        aria-label="Đang tải nội dung"
        className="min-w-0 space-y-5"
      >
        <span className="sr-only">Đang tải nội dung…</span>

        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0 space-y-2">
            <div className="h-7 w-52 max-w-full animate-pulse rounded-[var(--radius-sm)] bg-[var(--accent)]" />
            <div className="h-4 w-72 max-w-full animate-pulse rounded-[var(--radius-sm)] bg-[var(--border-soft)]" />
          </div>
          <div className="h-9 w-32 animate-pulse rounded-[var(--radius)] bg-[var(--accent)]" />
        </div>

        <div className="grid min-w-0 grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
          {Array.from({ length: 4 }).map((_, index) => (
            <div
              key={index}
              className="min-w-0 space-y-2.5 rounded-[var(--radius-card)] border border-[var(--border)] bg-[var(--bg)] p-4"
            >
              <div className="h-3.5 w-28 max-w-full animate-pulse rounded bg-[var(--border-soft)]" />
              <div className="h-7 w-24 animate-pulse rounded bg-[var(--accent)]" />
              <div className="h-3 w-36 max-w-full animate-pulse rounded bg-[var(--border-soft)]" />
            </div>
          ))}
        </div>

        <div className="grid min-w-0 grid-cols-1 gap-4 lg:grid-cols-2">
          {Array.from({ length: 2 }).map((_, cardIndex) => (
            <div
              key={cardIndex}
              className="min-w-0 rounded-[var(--radius-card)] border border-[var(--border)] bg-[var(--bg)]"
            >
              <div className="flex items-center justify-between gap-3 border-b border-[var(--border-soft)] px-4 py-3">
                <div className="h-4 w-40 max-w-full animate-pulse rounded bg-[var(--accent)]" />
                <div className="h-4 w-16 shrink-0 animate-pulse rounded bg-[var(--border-soft)]" />
              </div>
              <div className="divide-y divide-[var(--border-soft)]">
                {Array.from({ length: 4 }).map((__, rowIndex) => (
                  <div
                    key={rowIndex}
                    className="flex items-center justify-between gap-3 px-4 py-3"
                  >
                    <div className="min-w-0 flex-1 space-y-1.5">
                      <div className="h-4 w-48 max-w-[75%] animate-pulse rounded bg-[var(--accent)]" />
                      <div className="h-3 w-32 max-w-[55%] animate-pulse rounded bg-[var(--border-soft)]" />
                    </div>
                    <div className="h-5 w-16 shrink-0 animate-pulse rounded-full bg-[var(--border-soft)]" />
                  </div>
                ))}
              </div>
            </div>
          ))}
        </div>
      </div>
    );
  }

  if (variant === "detail") {
    return (
      <div
        role="status"
        aria-busy="true"
        aria-label="Đang tải nội dung"
        className="min-w-0 space-y-4"
      >
        <span className="sr-only">Đang tải nội dung…</span>

        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0 space-y-2">
            <div className="flex flex-wrap items-center gap-2">
              <div className="h-7 w-52 max-w-full animate-pulse rounded-[var(--radius-sm)] bg-[var(--accent)]" />
              <div className="h-5 w-24 animate-pulse rounded-full bg-[var(--border-soft)]" />
            </div>
            <div className="h-4 w-80 max-w-full animate-pulse rounded-[var(--radius-sm)] bg-[var(--border-soft)]" />
          </div>
          <div className="flex items-center gap-2">
            <div className="h-9 w-24 animate-pulse rounded-[var(--radius)] bg-[var(--border-soft)]" />
            <div className="h-9 w-32 animate-pulse rounded-[var(--radius)] bg-[var(--accent)]" />
          </div>
        </div>

        <div className="grid min-w-0 grid-cols-1 gap-4 xl:grid-cols-[minmax(0,1fr)_340px]">
          <div className="min-w-0 space-y-4">
            <div className="rounded-[var(--radius-card)] border border-[var(--border)] bg-[var(--bg)]">
              <div className="border-b border-[var(--border-soft)] px-4 py-3">
                <div className="h-4 w-40 animate-pulse rounded bg-[var(--accent)]" />
              </div>
              <div className="grid grid-cols-1 gap-4 p-4 sm:grid-cols-2">
                {Array.from({ length: 4 }).map((_, index) => (
                  <div key={index} className="min-w-0 space-y-2">
                    <div className="h-3 w-24 animate-pulse rounded bg-[var(--border-soft)]" />
                    <div className="h-9 w-full animate-pulse rounded-[var(--radius)] bg-[var(--accent)]" />
                  </div>
                ))}
              </div>
            </div>

            <div className="rounded-[var(--radius-card)] border border-[var(--border)] bg-[var(--bg)]">
              <div className="border-b border-[var(--border-soft)] px-4 py-3">
                <div className="h-4 w-36 animate-pulse rounded bg-[var(--accent)]" />
              </div>
              <div className="divide-y divide-[var(--border-soft)]">
                {Array.from({ length: 3 }).map((_, index) => (
                  <div
                    key={index}
                    className="flex items-center justify-between gap-4 px-4 py-3.5"
                  >
                    <div className="min-w-0 flex-1 space-y-1.5">
                      <div className="h-4 w-56 max-w-[75%] animate-pulse rounded bg-[var(--accent)]" />
                      <div className="h-3 w-36 max-w-[50%] animate-pulse rounded bg-[var(--border-soft)]" />
                    </div>
                    <div className="h-4 w-20 shrink-0 animate-pulse rounded bg-[var(--accent)]" />
                  </div>
                ))}
              </div>
            </div>
          </div>

          <div className="min-w-0 space-y-4">
            {Array.from({ length: 2 }).map((_, cardIndex) => (
              <div
                key={cardIndex}
                className="rounded-[var(--radius-card)] border border-[var(--border)] bg-[var(--bg)] p-4"
              >
                <div className="mb-3 h-4 w-32 animate-pulse rounded bg-[var(--accent)]" />
                <div className="space-y-2.5">
                  <div className="h-3.5 w-full animate-pulse rounded bg-[var(--border-soft)]" />
                  <div className="h-3.5 w-4/5 animate-pulse rounded bg-[var(--border-soft)]" />
                  <div className="h-3.5 w-2/3 animate-pulse rounded bg-[var(--border-soft)]" />
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>
    );
  }

  const showHeader =
    variant === "workspace" ||
    variant === "products" ||
    variant === "list" ||
    variant === "hub";
  const showTabs = variant === "hub";
  const showSummary =
    variant === "workspace" ||
    variant === "inventory" ||
    variant === "products" ||
    variant === "list";
  const rowCount = variant === "catalog" || variant === "hub" ? 5 : 6;

  return (
    <div
      role="status"
      aria-busy="true"
      aria-label="Đang tải nội dung"
      className="min-w-0 space-y-4"
    >
      <span className="sr-only">Đang tải nội dung…</span>

      {showHeader && (
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0 space-y-2">
            <div className="h-7 w-48 max-w-full animate-pulse rounded-[var(--radius-sm)] bg-[var(--accent)]" />
            <div className="h-4 w-72 max-w-full animate-pulse rounded-[var(--radius-sm)] bg-[var(--border-soft)]" />
          </div>
          <div className="h-9 w-36 animate-pulse rounded-[var(--radius)] bg-[var(--accent)]" />
        </div>
      )}

      {showTabs && (
        <div className="flex flex-wrap items-center gap-2 rounded-[var(--radius-card)] border border-[var(--border)] bg-[var(--bg)] p-2">
          {Array.from({ length: 4 }).map((_, index) => (
            <div
              key={index}
              className="h-8 w-28 animate-pulse rounded-[var(--radius-md)] bg-[var(--border-soft)]"
            />
          ))}
        </div>
      )}

      {showSummary && (
        <div className="grid grid-cols-2 gap-3 rounded-[var(--radius-card)] border border-[var(--border)] bg-[var(--bg)] p-4 sm:grid-cols-4">
          {Array.from({ length: 4 }).map((_, index) => (
            <div key={index} className="min-w-0 space-y-2">
              <div className="h-3 w-20 animate-pulse rounded bg-[var(--border-soft)]" />
              <div className="h-6 w-16 animate-pulse rounded bg-[var(--accent)]" />
            </div>
          ))}
        </div>
      )}

      <div className="rounded-[var(--radius-card)] border border-[var(--border)] bg-[var(--bg)]">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--border-soft)] px-4 py-3">
          <div className="h-9 w-64 max-w-full animate-pulse rounded-[var(--radius)] bg-[var(--accent)]" />
          <div className="flex items-center gap-2">
            <div className="h-9 w-28 animate-pulse rounded-[var(--radius)] bg-[var(--border-soft)]" />
            <div className="h-9 w-24 animate-pulse rounded-[var(--radius)] bg-[var(--border-soft)]" />
          </div>
        </div>

        <div className="divide-y divide-[var(--border-soft)]">
          {Array.from({ length: rowCount }).map((_, index) => (
            <div
              key={index}
              className="flex items-center justify-between gap-4 px-4 py-3.5"
            >
              <div className="flex min-w-0 flex-1 items-center gap-3">
                <div className="h-9 w-9 shrink-0 animate-pulse rounded-[var(--radius-sm)] bg-[var(--accent)]" />
                <div className="min-w-0 flex-1 space-y-1.5">
                  <div className="h-4 w-48 max-w-[70%] animate-pulse rounded bg-[var(--accent)]" />
                  <div className="h-3 w-32 max-w-[50%] animate-pulse rounded bg-[var(--border-soft)]" />
                </div>
              </div>
              <div className="hidden h-5 w-20 shrink-0 animate-pulse rounded-full bg-[var(--border-soft)] sm:block" />
              <div className="h-4 w-16 shrink-0 animate-pulse rounded bg-[var(--accent)]" />
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
