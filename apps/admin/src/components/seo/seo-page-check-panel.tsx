"use client";

import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import type { components } from "@teapremium/api-client";
import {
  ChevronDown,
  ChevronUp,
  CircleCheck,
  Globe,
  Loader2,
  RefreshCw,
  Share2
} from "lucide-react";
import { cn } from "../../lib/cn";
import { resolveStorePublicBaseUrl, storePublicHostLabel } from "../../lib/marketing-api";
import { useAdmin } from "../providers";
import {
  Badge,
  Button,
  FormErrorBanner,
  InlineLoading,
  SEO_LEVEL_BADGE,
  SectionCard,
  SectionCardBody,
  SectionCardHeader,
  StatusBadge,
  type BadgeTone
} from "../ui/index";

type Schema = components["schemas"];
export type SeoPageCheckResult = Schema["SeoPageCheckResult"];
export type SeoAuditIssue = Schema["SeoAuditIssue"];

export type SeoPageEntityType =
  | "product"
  | "category"
  | "collection"
  | "landing"
  | "material"
  | "artisan"
  | "article"
  | "author"
  | "page";

export interface SeoPageLivePreview {
  title?: string | null;
  description?: string | null;
  path?: string | null;
  imageUrl?: string | null;
  imageAlt?: string | null;
  ogType?: "product" | "article" | "website";
}

export interface SeoPageCheckPanelProps {
  entityType: SeoPageEntityType;
  entityId?: string;
  rowVersion?: string;
  livePreview?: SeoPageLivePreview;
  variant?: "default" | "rail";
}

const gradeLabels: Record<string, { label: string; badgeTone: BadgeTone }> = {
  good: { label: "Tốt", badgeTone: "ok" },
  needs_improvement: { label: "Cần cải thiện", badgeTone: "warn" },
  poor: { label: "Cần xử lý gấp", badgeTone: "bad" }
};

function isSafeImageUrl(url: string | null | undefined): url is string {
  return Boolean(url && !url.includes("\\") && (/^(?:https:\/\/|blob:)/i.test(url) || /^\/(?!\/)/.test(url)));
}

export function SeoPageCheckPanel({
  entityType,
  entityId,
  rowVersion,
  livePreview,
  variant = "default"
}: SeoPageCheckPanelProps) {
  const { api } = useAdmin();
  const hasSavedId = Boolean(entityId && entityId !== "new");
  const [previewMode, setPreviewMode] = useState<"serp" | "og">("serp");
  const [issuesOpen, setIssuesOpen] = useState(false);
  const [failedOgUrl, setFailedOgUrl] = useState<string>();

  const query = useQuery<SeoPageCheckResult>({
    queryKey: ["seo", "page-check", entityType, entityId ?? "", rowVersion ?? ""],
    enabled: hasSavedId,
    refetchOnWindowFocus: false,
    queryFn: async ({ signal }) => {
      const response = await api.client.GET("/api/v1/admin/seo/page-check", {
        params: { query: { type: entityType, id: entityId! } },
        signal
      });
      if (!response.data) {
        throw new Error("Không tải được kết quả kiểm tra SEO.");
      }
      return response.data;
    }
  });

  const data = query.data;
  const serpTitle = livePreview?.title?.trim() || data?.serpPreview.title || "Chưa có tiêu đề SEO";
  const serpDesc = livePreview?.description?.trim() || data?.serpPreview.description || "Chưa có mô tả meta";
  const serpPath = livePreview?.path?.trim() || data?.serpPreview.urlPath || "/";
  const ogTitle = livePreview?.title?.trim() || data?.ogPreview.title || serpTitle;
  const ogDesc = livePreview?.description?.trim() || data?.ogPreview.description || serpDesc;
  const ogImageUrl = livePreview?.imageUrl ?? data?.ogPreview.imageUrl ?? null;
  const ogImageAlt = livePreview?.imageAlt ?? data?.ogPreview.imageAlt ?? ogTitle;
  const ogType = livePreview?.ogType ?? data?.ogPreview.ogType ?? "website";
  const score = data ? Number(data.score) : null;
  const gradeInfo = data ? (gradeLabels[data.grade] ?? gradeLabels.needs_improvement) : null;
  const issues = data?.issues ?? [];

  if (variant === "rail") {
    const titleLength = Array.from(serpTitle).length;
    const descLength = Array.from(serpDesc).length;
    const errorCount = issues.filter((issue) => issue.level === "error").length;
    const warnCount = issues.length - errorCount;
    const safeOgImage = isSafeImageUrl(ogImageUrl) && failedOgUrl !== ogImageUrl ? ogImageUrl : null;

    return (
      <SectionCard aria-label="Xem trước trên Google và điểm SEO">
        <SectionCardHeader className="py-2.5">
          <div className="flex min-w-0 items-center gap-2">
            <h2 className="truncate text-[14px] font-semibold text-[var(--fg)]">
              Xem trước trên Google
            </h2>
          </div>

          <div className="flex shrink-0 items-center gap-1.5">
            {hasSavedId && data && score !== null && (
              <Badge
                tone={gradeInfo?.badgeTone ?? "warn"}
                data-testid="seo-score-badge"
                title={`Điểm SEO: ${score}/100 · ${gradeInfo?.label ?? ""}`}
              >
                SEO {score}
              </Badge>
            )}
            {hasSavedId && (
              <Button
                variant="ghost"
                size="icon-sm"
                disabled={query.isFetching}
                aria-label="Kiểm tra lại SEO"
                title="Kiểm tra lại SEO"
                onClick={() => {
                  void query.refetch();
                }}
              >
                <RefreshCw
                  size={14}
                  aria-hidden="true"
                  className={cn(query.isFetching && "animate-spin")}
                />
              </Button>
            )}
          </div>
        </SectionCardHeader>

        <SectionCardBody className="space-y-3 p-3.5">
          <div
            role="tablist"
            aria-label="Chế độ xem trước SEO"
            className="grid grid-cols-2 gap-1 rounded-[var(--radius-md)] bg-[var(--accent)] p-0.5"
          >
            <button
              type="button"
              role="tab"
              aria-selected={previewMode === "serp"}
              onClick={() => setPreviewMode("serp")}
              className={cn(
                "inline-flex h-7 items-center justify-center gap-1.5 rounded-[6px] px-2 text-xs transition-colors",
                previewMode === "serp"
                  ? "bg-[var(--bg)] font-semibold text-[var(--fg)] shadow-[var(--shadow-xs)]"
                  : "font-medium text-[var(--muted)] hover:text-[var(--fg)]"
              )}
            >
              <Globe size={12} aria-hidden="true" />
              <span>Google</span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={previewMode === "og"}
              onClick={() => setPreviewMode("og")}
              className={cn(
                "inline-flex h-7 items-center justify-center gap-1.5 rounded-[6px] px-2 text-xs transition-colors",
                previewMode === "og"
                  ? "bg-[var(--bg)] font-semibold text-[var(--fg)] shadow-[var(--shadow-xs)]"
                  : "font-medium text-[var(--muted)] hover:text-[var(--fg)]"
              )}
            >
              <Share2 size={12} aria-hidden="true" />
              <span>MXH (OG)</span>
            </button>
          </div>

          {previewMode === "serp" ? (
            <div
              aria-label="Xem trước kết quả Google"
              className="space-y-1 rounded-[var(--radius)] border border-[var(--border-soft)] bg-[var(--canvas)]/70 p-3"
            >
              <p className="truncate text-[11px] leading-4 text-[var(--muted)]">
                {storePublicHostLabel()}{serpPath}
              </p>
              <p className="line-clamp-2 break-words text-[14px] font-medium leading-snug text-[#1a0dab]">
                {serpTitle}
              </p>
              <p className="line-clamp-3 break-words text-[12px] leading-relaxed text-[#4d5156]">
                {serpDesc}
              </p>
              <div className="flex flex-wrap items-center justify-between gap-1 pt-1.5 text-[11px] text-[var(--faint)] tabular-nums">
                <span>
                  Tiêu đề {titleLength}/60 · Mô tả {descLength}/160
                </span>
                {hasSavedId && data && (
                  <Badge tone={data.indexable ? "ok" : "neu"} className="px-1.5 py-0 text-[10px]">
                    {data.indexable ? "Index" : "Noindex"}
                  </Badge>
                )}
              </div>
            </div>
          ) : (
            <div
              aria-label="Xem trước chia sẻ mạng xã hội (OG)"
              className="overflow-hidden rounded-[var(--radius)] border border-[var(--border)] bg-[var(--bg)]"
            >
              <div className="relative aspect-[1.91/1] w-full bg-[var(--canvas)]">
                {safeOgImage ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img
                    src={safeOgImage}
                    alt={ogImageAlt || ogTitle}
                    referrerPolicy="no-referrer"
                    onError={() => setFailedOgUrl(safeOgImage)}
                    className="h-full w-full object-cover"
                  />
                ) : (
                  <div className="flex h-full w-full items-center justify-center px-4 text-center text-xs text-[var(--faint)]">
                    Chưa có ảnh OG / ảnh bìa
                  </div>
                )}
              </div>
              <div className="space-y-0.5 border-t border-[var(--border-soft)] p-2.5">
                <p className="truncate text-[11px] uppercase tracking-wide text-[var(--faint)]">
                  {storePublicHostLabel()} · {ogType}
                </p>
                <p className="line-clamp-2 break-words text-[13px] font-semibold leading-snug text-[var(--fg)]">
                  {ogTitle}
                </p>
                <p className="line-clamp-2 break-words text-[11.5px] leading-relaxed text-[var(--muted)]">
                  {ogDesc}
                </p>
              </div>
            </div>
          )}

          {hasSavedId && query.isPending && (
            <div role="status" className="flex items-center gap-2 text-xs text-[var(--muted)]">
              <Loader2 size={13} className="animate-spin text-[var(--primary)]" aria-hidden="true" />
              <span>Đang chấm điểm SEO…</span>
            </div>
          )}

          {hasSavedId && query.isError && (
            <FormErrorBanner
              error={query.error}
              onReload={() => {
                void query.refetch();
              }}
              reloadLabel="Thử lại"
            />
          )}

          {hasSavedId && data && (
            <div className="border-t border-[var(--border-soft)] pt-2.5">
              {issues.length === 0 ? (
                <p
                  role="status"
                  className="flex items-center gap-1.5 text-xs font-medium text-[var(--ok-fg)]"
                >
                  <CircleCheck size={14} aria-hidden="true" className="shrink-0 text-[var(--ok)]" />
                  <span>Đạt chuẩn SEO cơ bản, không có cảnh báo.</span>
                </p>
              ) : (
                <div className="space-y-2">
                  <button
                    type="button"
                    aria-expanded={issuesOpen}
                    onClick={() => setIssuesOpen((open) => !open)}
                    className="flex w-full items-center justify-between gap-2 rounded-[var(--radius-sm)] px-1 py-0.5 text-left text-xs font-medium text-[var(--fg-2)] transition-colors hover:bg-[var(--accent)]"
                  >
                    <span className="flex flex-wrap items-center gap-1.5">
                      <span>Kiểm tra SEO</span>
                      {errorCount > 0 && (
                        <Badge tone="bad" className="px-1.5 py-0 text-[10.5px]">
                          {errorCount} lỗi
                        </Badge>
                      )}
                      {warnCount > 0 && (
                        <Badge tone="warn" className="px-1.5 py-0 text-[10.5px]">
                          {warnCount} cảnh báo
                        </Badge>
                      )}
                    </span>
                    {issuesOpen ? (
                      <ChevronUp size={14} aria-hidden="true" className="text-[var(--muted)]" />
                    ) : (
                      <ChevronDown size={14} aria-hidden="true" className="text-[var(--muted)]" />
                    )}
                  </button>

                  {issuesOpen && (
                    <ul className="space-y-1.5">
                      {issues.map((issue, idx) => (
                        <li
                          key={`${issue.code}-${idx}`}
                          className="rounded-[var(--radius-sm)] border border-[var(--border-soft)] bg-[var(--canvas)]/70 px-2.5 py-2 text-xs"
                        >
                          <div className="flex items-start gap-1.5">
                            <Badge
                              tone={issue.level === "error" ? "bad" : "warn"}
                              className="mt-0.5 shrink-0 px-1.5 py-0 text-[10px]"
                            >
                              {issue.level === "error" ? "Lỗi" : "Cảnh báo"}
                            </Badge>
                            <div className="min-w-0 flex-1 space-y-0.5">
                              <p className="font-medium leading-snug text-[var(--fg)]">
                                {issue.message}
                              </p>
                              {issue.detail && (
                                <p className="text-[11px] leading-relaxed text-[var(--muted)]">
                                  {issue.detail}
                                </p>
                              )}
                            </div>
                          </div>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              )}
            </div>
          )}
        </SectionCardBody>
      </SectionCard>
    );
  }

  const safeDefaultOgImage =
    isSafeImageUrl(ogImageUrl) && failedOgUrl !== ogImageUrl ? ogImageUrl : null;
  const defaultTitleLength = Array.from(serpTitle).length;
  const defaultDescLength = Array.from(serpDesc).length;

  return (
    <SectionCard aria-label="Kiểm tra điểm SEO">
      <SectionCardHeader>
        <div className="min-w-0 flex-1 space-y-1.5">
          <h4 className="text-[14.5px] font-semibold leading-5 text-[var(--fg)]">
            Điểm SEO (BR-SEO-61)
          </h4>
          {hasSavedId && data ? (
            <div className="flex flex-wrap items-center gap-2">
              <Badge
                tone={gradeInfo?.badgeTone ?? "warn"}
                data-testid="seo-score-badge"
              >
                Điểm SEO: {score}/100 · {gradeInfo?.label}
              </Badge>
              <Badge tone={data.indexable ? "ok" : "neu"}>
                {data.indexable ? "Đủ điều kiện index" : "Đang noindex"}
              </Badge>
            </div>
          ) : (
            <p className="text-xs leading-relaxed text-[var(--muted)]">
              {hasSavedId
                ? "Đang chấm điểm SEO theo bộ quy tắc hệ thống…"
                : "Lưu trang để hệ thống chấm điểm SEO đầy đủ (trùng tiêu đề, từ khóa, liên kết nội bộ)."}
            </p>
          )}
        </div>

        {hasSavedId && (
          <div className="shrink-0">
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={query.isFetching}
              onClick={() => {
                void query.refetch();
              }}
            >
              <RefreshCw
                size={13}
                aria-hidden="true"
                className={cn(query.isFetching && "animate-spin")}
              />
              <span>{query.isFetching ? "Đang kiểm tra…" : "Kiểm tra lại SEO"}</span>
            </Button>
          </div>
        )}
      </SectionCardHeader>

      <SectionCardBody className="min-w-0 space-y-4">
        {hasSavedId && query.isPending && (
          <InlineLoading label="Đang phân tích SEO cho trang…" className="py-4" />
        )}
        {hasSavedId && query.isError && (
          <FormErrorBanner
            error={query.error}
            onReload={() => {
              void query.refetch();
            }}
            reloadLabel="Thử lại"
          />
        )}

        {hasSavedId && data && (
          <div className="min-w-0 space-y-2.5">
            <h5 className="text-[13px] font-semibold text-[var(--fg)]">
              Danh sách kiểm tra ({issues.length} vấn đề)
            </h5>
            {issues.length === 0 ? (
              <p
                role="status"
                className="flex items-center gap-2 rounded-[var(--radius)] border border-[var(--primary-border)] bg-[var(--ok-bg)] px-3 py-2 text-xs font-medium text-[var(--ok-fg)]"
              >
                <CircleCheck size={14} aria-hidden="true" className="shrink-0 text-[var(--ok)]" />
                <span>Trang hiện đạt chuẩn SEO cơ bản, không có lỗi hay cảnh báo.</span>
              </p>
            ) : (
              <ul className="space-y-2">
                {issues.map((issue, idx) => {
                  const levelMeta = SEO_LEVEL_BADGE[issue.level] ?? {
                    label: issue.level === "error" ? "Lỗi" : "Cảnh báo",
                    tone: issue.level === "error" ? ("bad" as const) : ("warn" as const)
                  };
                  return (
                    <li
                      key={`${issue.code}-${idx}`}
                      className="flex min-w-0 items-start gap-2.5 rounded-[var(--radius)] border border-[var(--border-soft)] bg-[var(--canvas)]/70 px-3 py-2.5"
                    >
                      <div className="shrink-0 pt-0.5">
                        <StatusBadge label={levelMeta.label} tone={levelMeta.tone} />
                      </div>
                      <div className="min-w-0 flex-1 space-y-0.5">
                        <p className="break-words text-[13px] font-medium leading-snug text-[var(--fg)]">
                          {issue.message}
                        </p>
                        {issue.detail && (
                          <p className="break-words text-xs leading-relaxed text-[var(--muted)]">
                            {issue.detail}
                          </p>
                        )}
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        )}

        <div className="grid min-w-0 grid-cols-1 gap-4 lg:grid-cols-2">
          <div
            aria-label="Xem trước kết quả Google"
            className="min-w-0 space-y-2 rounded-[var(--radius)] border border-[var(--border)] bg-[var(--canvas)]/60 p-3.5"
          >
            <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wide text-[var(--muted)]">
              <Globe size={12} aria-hidden="true" />
              <span>Xem trước Google (SERP)</span>
            </span>
            <p className="truncate text-xs leading-4 text-[var(--muted)]">
              {resolveStorePublicBaseUrl()}{serpPath}
            </p>
            <p className="line-clamp-2 break-words text-[15px] font-medium leading-snug text-[#1a0dab]">
              {serpTitle}
            </p>
            <p className="line-clamp-3 break-words text-[12.5px] leading-relaxed text-[#4d5156]">
              {serpDesc}
            </p>
            <p className="pt-1 text-[11.5px] text-[var(--faint)] tabular-nums">
              Tiêu đề: {defaultTitleLength} ký tự (10–60) · Mô tả: {defaultDescLength} ký tự (50–160)
            </p>
          </div>

          <div
            aria-label="Xem trước chia sẻ mạng xã hội (OG)"
            className="min-w-0 space-y-2 rounded-[var(--radius)] border border-[var(--border)] bg-[var(--canvas)]/60 p-3.5"
          >
            <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wide text-[var(--muted)]">
              <Share2 size={12} aria-hidden="true" />
              <span>Xem trước chia sẻ (Open Graph · {ogType})</span>
            </span>
            <div className="overflow-hidden rounded-[var(--radius-md)] border border-[var(--border)] bg-[var(--bg)]">
              <div className="relative aspect-[1.91/1] w-full bg-[var(--canvas)]">
                {safeDefaultOgImage ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img
                    src={safeDefaultOgImage}
                    alt={ogImageAlt || ogTitle}
                    referrerPolicy="no-referrer"
                    onError={() => setFailedOgUrl(safeDefaultOgImage)}
                    className="h-full w-full object-cover"
                  />
                ) : (
                  <div
                    aria-hidden="true"
                    className="flex h-full w-full items-center justify-center px-4 text-center text-xs text-[var(--faint)]"
                  >
                    Chưa có ảnh OG / ảnh bìa
                  </div>
                )}
              </div>
              <div className="min-w-0 space-y-1 border-t border-[var(--border-soft)] p-3">
                <p className="truncate text-[11px] uppercase tracking-wide text-[var(--faint)]">
                  {storePublicHostLabel()}{serpPath}
                </p>
                <p className="line-clamp-2 break-words text-[13.5px] font-semibold leading-snug text-[var(--fg)]">
                  {ogTitle}
                </p>
                <p className="line-clamp-2 break-words text-xs leading-relaxed text-[var(--muted)]">
                  {ogDesc}
                </p>
              </div>
            </div>
          </div>
        </div>
      </SectionCardBody>
    </SectionCard>
  );
}
