"use client";

import { useQuery } from "@tanstack/react-query";
import type { components } from "@teapremium/api-client";
import { useAdmin } from "../providers";
import { FormError, Pending } from "../ui";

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
}

const gradeLabels: Record<string, { label: string; tone: string }> = {
  good: { label: "Tốt", tone: "is-ok" },
  needs_improvement: { label: "Cần cải thiện", tone: "is-warning" },
  poor: { label: "Cần xử lý gấp", tone: "is-danger" }
};

export function SeoPageCheckPanel({
  entityType,
  entityId,
  rowVersion,
  livePreview
}: SeoPageCheckPanelProps) {
  const { api } = useAdmin();
  const hasSavedId = Boolean(entityId && entityId !== "new");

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

  return (
    <section className="seo-page-check" aria-label="Kiểm tra điểm SEO">
      <div className="seo-panel-header">
        <div>
          <h4>Điểm SEO (BR-SEO-61)</h4>
          {hasSavedId && data ? (
            <div className="inventory-badges">
              <span className={`inventory-badge ${gradeInfo?.tone ?? "is-muted"}`} data-testid="seo-score-badge">
                Điểm SEO: {score}/100 · {gradeInfo?.label}
              </span>
              <span className={`inventory-badge ${data.indexable ? "is-ok" : "is-muted"}`}>
                {data.indexable ? "Đủ điều kiện index" : "Đang noindex"}
              </span>
            </div>
          ) : (
            <p className="hint">
              {hasSavedId
                ? "Đang chấm điểm SEO theo bộ quy tắc hệ thống…"
                : "Lưu trang để hệ thống chấm điểm SEO đầy đủ (trùng tiêu đề, từ khóa, liên kết nội bộ)."}
            </p>
          )}
        </div>
        {hasSavedId && (
          <button
            type="button"
            className="button secondary"
            disabled={query.isFetching}
            onClick={() => {
              void query.refetch();
            }}
          >
            {query.isFetching ? "Đang kiểm tra…" : "Kiểm tra lại SEO"}
          </button>
        )}
      </div>

      {hasSavedId && query.isPending && <Pending>Đang phân tích SEO cho trang…</Pending>}
      {hasSavedId && query.isError && <FormError error={query.error} />}

      {hasSavedId && data && (
        <div className="seo-issues-block">
          <h5>Danh sách kiểm tra ({issues.length} vấn đề)</h5>
          {issues.length === 0 ? (
            <p className="seo-all-good" role="status">
              Trang hiện đạt chuẩn SEO cơ bản, không có lỗi hay cảnh báo.
            </p>
          ) : (
            <ul className="seo-issue-list">
              {issues.map((issue, idx) => (
                <li
                  key={`${issue.code}-${idx}`}
                  className={`seo-issue-item ${issue.level === "error" ? "is-error" : "is-warning"}`}
                >
                  <span className={`inventory-badge ${issue.level === "error" ? "is-danger" : "is-warning"}`}>
                    {issue.level === "error" ? "Lỗi" : "Cảnh báo"}
                  </span>
                  <div className="seo-issue-text">
                    <strong>{issue.message}</strong>
                    {issue.detail && <small>{issue.detail}</small>}
                  </div>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}

      <div className="seo-preview-grid">
        <div className="seo-serp-card" aria-label="Xem trước kết quả Google">
          <span className="seo-preview-label">Xem trước Google (SERP)</span>
          <p className="seo-serp-url">https://shop.trahien.vn{serpPath}</p>
          <p className="seo-serp-title">{serpTitle}</p>
          <p className="seo-serp-desc">{serpDesc}</p>
          <small className="hint">
            Tiêu đề: {Array.from(serpTitle).length} ký tự (10–60) · Mô tả: {Array.from(serpDesc).length} ký tự (50–160)
          </small>
        </div>

        <div className="seo-og-card" aria-label="Xem trước chia sẻ mạng xã hội (OG)">
          <span className="seo-preview-label">Xem trước chia sẻ (Open Graph · {ogType})</span>
          <div className="seo-og-box">
            {ogImageUrl ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={ogImageUrl} alt={ogImageAlt || ogTitle} className="seo-og-image" />
            ) : (
              <div className="seo-og-placeholder" aria-hidden="true">
                Chưa có ảnh OG / ảnh bìa
              </div>
            )}
            <div className="seo-og-body">
              <small>shop.trahien.vn{serpPath}</small>
              <strong>{ogTitle}</strong>
              <p>{ogDesc}</p>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
