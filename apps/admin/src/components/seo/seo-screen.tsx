"use client";

import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { components } from "@teapremium/api-client";
import { useAdmin } from "../providers";
import { DataTable, paginationParams } from "../data-table";
import { Feedback, FormError, Pending } from "../ui";

type Schema = components["schemas"];
type SeoAuditReport = Schema["SeoAuditReport"];
type NotFoundLogEntry = Schema["NotFoundLogEntry"];
type NotFoundLogList = Schema["NotFoundLogList"];

const entityTypeLabels: Record<string, string> = {
  product: "Sản phẩm",
  category: "Danh mục",
  collection: "Bộ sưu tập",
  landing: "Trang chủ đề",
  material: "Chất liệu",
  artisan: "Nghệ nhân",
  article: "Bài viết",
  author: "Tác giả",
  page: "Trang tĩnh",
  redirect: "Chuyển hướng",
  sitemap: "Sitemap"
};

function formatDateTime(value?: string | null) {
  if (!value) return "—";
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime()) ? value : parsed.toLocaleString("vi-VN");
}

export function SeoScreen({ permissions }: { permissions: readonly string[] }) {
  const canManageNotFound = permissions.includes("content.write");
  const [tab, setTab] = useState<"audit" | "not-found">("audit");
  const activeTab = canManageNotFound ? tab : "audit";

  return (
    <section className="seo-workspace">
      <div className="page-heading">
        <span className="eyebrow">TỐI ƯU TÌM KIẾM</span>
        <h1>Kiểm tra SEO &amp; Lỗi 404</h1>
      </div>

      <div className="customer-segmented" role="tablist" aria-label="Khu vực SEO">
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === "audit"}
          className={`customer-segment-button ${activeTab === "audit" ? "is-active" : ""}`}
          onClick={() => setTab("audit")}
        >
          SEO Audit
        </button>
        {canManageNotFound && (
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === "not-found"}
            className={`customer-segment-button ${activeTab === "not-found" ? "is-active" : ""}`}
            onClick={() => setTab("not-found")}
          >
            Lỗi 404
          </button>
        )}
      </div>

      {activeTab === "audit" ? <SeoAuditTab /> : <NotFoundLogsTab />}
    </section>
  );
}

function SeoAuditTab() {
  const { api } = useAdmin();
  const queryClient = useQueryClient();
  const [level, setLevel] = useState<string>("");
  const [type, setType] = useState<string>("");
  const [notice, setNotice] = useState("");

  const auditQuery = useQuery<SeoAuditReport>({
    queryKey: ["seo", "audit", level, type],
    queryFn: async ({ signal }) => {
      const response = await api.client.GET("/api/v1/admin/seo/audit", {
        params: {
          query: {
            level: level || undefined,
            type: type || undefined
          }
        },
        signal
      });
      if (!response.data) {
        throw new Error("Không tải được báo cáo SEO Audit.");
      }
      return response.data;
    }
  });

  const runMutation = useMutation({
    mutationFn: async () => {
      const response = await api.client.POST("/api/v1/admin/seo/audit/run", {});
      if (!response.data) {
        throw new Error("Không chạy được SEO Audit.");
      }
      return response.data;
    },
    onSuccess: async () => {
      setNotice("Đã chạy kiểm tra SEO Audit mới nhất.");
      await queryClient.invalidateQueries({ queryKey: ["seo", "audit"] });
    }
  });

  const report = auditQuery.data;

  return (
    <div className="seo-tab-panel" role="tabpanel" aria-label="Báo cáo SEO Audit">
      <div className="seo-toolbar">
        <div>
          <h2>Tổng quan SEO Audit</h2>
          {report && (
            <p className="hint">
              Lần chạy gần nhất: {formatDateTime(report.ranAt)} · SITE_INDEXABLE:{" "}
              <strong>{report.siteIndexable ? "Bật (true)" : "Tắt (false)"}</strong>
            </p>
          )}
        </div>
        <button
          type="button"
          className="button"
          disabled={runMutation.isPending}
          onClick={() => {
            setNotice("");
            runMutation.mutate();
          }}
        >
          {runMutation.isPending ? "Đang chạy kiểm tra…" : "Chạy kiểm tra ngay"}
        </button>
      </div>

      {notice && <Feedback>{notice}</Feedback>}
      {(auditQuery.error || runMutation.error) && <FormError error={auditQuery.error ?? runMutation.error} />}

      {auditQuery.isPending && !report ? (
        <Pending>Đang tải kết quả SEO Audit…</Pending>
      ) : report ? (
        <>
          <div className="inventory-summary-grid">
            <div className="inventory-stat-card">
              <span>Trang đã kiểm tra</span>
              <strong>{report.summary.auditedPages}</strong>
            </div>
            <div className={`inventory-stat-card ${Number(report.summary.totalErrors) > 0 ? "is-danger" : ""}`}>
              <span>Lỗi (mức Lỗi)</span>
              <strong>{report.summary.totalErrors}</strong>
            </div>
            <div className="inventory-stat-card">
              <span>Cảnh báo</span>
              <strong>{report.summary.totalWarnings}</strong>
            </div>
          </div>

          <div className="catalog-filters">
            <label>
              Mức độ
              <select value={level} onChange={e => setLevel(e.target.value)}>
                <option value="">Tất cả mức độ</option>
                <option value="error">Lỗi (error)</option>
                <option value="warning">Cảnh báo (warning)</option>
              </select>
            </label>
            <label>
              Loại đối tượng
              <select value={type} onChange={e => setType(e.target.value)}>
                <option value="">Tất cả loại</option>
                {Object.entries(entityTypeLabels).map(([key, label]) => (
                  <option key={key} value={key}>
                    {label}
                  </option>
                ))}
              </select>
            </label>
          </div>

          {report.items.length === 0 ? (
            <p className="seo-all-good" role="status">
              Không phát hiện lỗi hay cảnh báo SEO nào trong bộ lọc hiện tại.
            </p>
          ) : (
            <div className="table-wrap">
              <table>
                <caption className="sr-only">Danh sách vấn đề SEO Audit</caption>
                <thead>
                  <tr>
                    <th scope="col">Mức độ</th>
                    <th scope="col">Loại</th>
                    <th scope="col">Đường dẫn</th>
                    <th scope="col">Trang / Đối tượng</th>
                    <th scope="col">Mô tả vấn đề</th>
                  </tr>
                </thead>
                <tbody>
                  {report.items.map((item, idx) => (
                    <tr key={`${item.code}-${item.path}-${idx}`}>
                      <td>
                        <span className={`inventory-badge ${item.level === "error" ? "is-danger" : "is-warning"}`}>
                          {item.level === "error" ? "Lỗi" : "Cảnh báo"}
                        </span>
                      </td>
                      <td>{entityTypeLabels[item.entityType] ?? item.entityType}</td>
                      <td>
                        <code>{item.path}</code>
                      </td>
                      <td>{item.title}</td>
                      <td>
                        <div>{item.message}</div>
                        {item.detail && <small className="hint">{item.detail}</small>}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </>
      ) : null}
    </div>
  );
}

function NotFoundLogsTab() {
  const { api } = useAdmin();
  const queryClient = useQueryClient();
  const [resolved, setResolved] = useState(false);
  const [pagination, setPagination] = useState({ pageIndex: 0, pageSize: 20 });
  const [redirectPath, setRedirectPath] = useState<string | null>(null);
  const [targetPath, setTargetPath] = useState("");
  const [notice, setNotice] = useState("");

  const listQuery = useQuery<NotFoundLogList>({
    queryKey: ["seo", "not-found", resolved, pagination],
    queryFn: async ({ signal }) => {
      const response = await api.client.GET("/api/v1/admin/seo/not-found", {
        params: {
          query: {
            resolved,
            ...paginationParams(pagination)
          }
        },
        signal
      });
      if (!response.data) {
        throw new Error("Không tải được danh sách lỗi 404.");
      }
      return response.data;
    }
  });

  const resolveMutation = useMutation({
    mutationFn: async (input: { path: string; targetPath: string | null }) => {
      const response = await api.client.POST("/api/v1/admin/seo/not-found/resolve", {
        body: input
      });
      if (!response.data) {
        throw new Error("Không xử lý được đường dẫn 404.");
      }
      return response.data;
    },
    onSuccess: async result => {
      setRedirectPath(null);
      setTargetPath("");
      setNotice(
        result.redirectTargetPath
          ? `Đã tạo chuyển hướng 301 từ ${result.path} sang ${result.redirectTargetPath}.`
          : `Đã đánh dấu bỏ qua đường dẫn ${result.path}.`
      );
      await queryClient.invalidateQueries({ queryKey: ["seo", "not-found"] });
    }
  });

  return (
    <div className="seo-tab-panel" role="tabpanel" aria-label="Danh sách lỗi 404">
      <div className="seo-toolbar">
        <div>
          <h2>Log 404 (sắp theo lượt truy cập)</h2>
          <p className="hint">Xử lý các đường dẫn bị lỗi 404 bằng cách tạo chuyển hướng 301 hoặc bỏ qua.</p>
        </div>
        <div className="catalog-actions">
          <button
            type="button"
            className={`button ${!resolved ? "" : "secondary"}`}
            onClick={() => {
              setResolved(false);
              setPagination(p => ({ ...p, pageIndex: 0 }));
            }}
          >
            Chưa xử lý
          </button>
          <button
            type="button"
            className={`button ${resolved ? "" : "secondary"}`}
            onClick={() => {
              setResolved(true);
              setPagination(p => ({ ...p, pageIndex: 0 }));
            }}
          >
            Đã xử lý
          </button>
        </div>
      </div>

      {notice && <Feedback>{notice}</Feedback>}
      {resolveMutation.error && <FormError error={resolveMutation.error} />}

      {redirectPath && (
        <form
          className="seo-redirect-form"
          aria-label="Tạo redirect 301 từ lỗi 404"
          onSubmit={event => {
            event.preventDefault();
            if (!targetPath.trim()) return;
            setNotice("");
            resolveMutation.mutate({ path: redirectPath, targetPath: targetPath.trim() });
          }}
        >
          <h3>Tạo chuyển hướng 301 cho {redirectPath}</h3>
          <label>
            Đích chuyển hướng (path nội bộ, ví dụ /danh-muc/am-tu-sa)
            <input
              name="targetPath"
              value={targetPath}
              onChange={e => setTargetPath(e.target.value)}
              placeholder="/danh-muc/am-tu-sa"
              required
            />
          </label>
          <div className="catalog-actions">
            <button type="submit" className="button" disabled={resolveMutation.isPending || !targetPath.trim()}>
              {resolveMutation.isPending ? "Đang lưu…" : "Xác nhận tạo redirect"}
            </button>
            <button
              type="button"
              className="button secondary"
              disabled={resolveMutation.isPending}
              onClick={() => {
                setRedirectPath(null);
                setTargetPath("");
                resolveMutation.reset();
              }}
            >
              Hủy
            </button>
          </div>
        </form>
      )}

      <DataTable<NotFoundLogEntry>
        caption="Danh sách lỗi 404"
        data={listQuery.data?.items ?? []}
        totalItems={Number(listQuery.data?.totalItems ?? 0)}
        pagination={pagination}
        onPaginationChange={setPagination}
        loading={listQuery.isPending}
        error={listQuery.error}
        onRetry={() => {
          void listQuery.refetch();
        }}
        getRowId={row => row.path}
        columns={[
          {
            accessorKey: "path",
            header: "Đường dẫn",
            cell: ({ row }) => <code>{row.original.path}</code>
          },
          { accessorKey: "hits", header: "Lượt" },
          { accessorKey: "botHits", header: "Bot" },
          {
            accessorKey: "lastReferrerHost",
            header: "Nguồn giới thiệu",
            cell: ({ row }) => row.original.lastReferrerHost || "—"
          },
          {
            accessorKey: "lastSeenAt",
            header: "Gần nhất",
            cell: ({ row }) => formatDateTime(row.original.lastSeenAt)
          },
          {
            id: "actions",
            header: "Thao tác",
            cell: ({ row }) =>
              row.original.resolved ? (
                <span className="inventory-badge is-ok">Đã xử lý</span>
              ) : (
                <div className="catalog-actions">
                  <button
                    type="button"
                    className="button secondary"
                    disabled={resolveMutation.isPending}
                    onClick={() => {
                      setNotice("");
                      resolveMutation.reset();
                      setRedirectPath(row.original.path);
                      setTargetPath("");
                    }}
                  >
                    Tạo redirect
                  </button>
                  <button
                    type="button"
                    className="button secondary"
                    disabled={resolveMutation.isPending}
                    onClick={() => {
                      setNotice("");
                      resolveMutation.mutate({ path: row.original.path, targetPath: null });
                    }}
                  >
                    Bỏ qua
                  </button>
                </div>
              )
          }
        ]}
      />
    </div>
  );
}
