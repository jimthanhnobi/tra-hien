"use client";

import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { components } from "@teapremium/api-client";
import { useAdmin } from "../providers";
import { Feedback, FormError, Pending } from "../ui";
import { required } from "./content-utils";

type ReviewItem = components["schemas"]["AdminProductReviewItem"];

const REVIEW_STATUS_LABELS: Record<string, string> = {
  pending: "Chờ duyệt",
  approved: "Đã duyệt",
  rejected: "Từ chối"
};

const PAGE_SIZE = 20;

export function ReviewsPanel() {
  const { api } = useAdmin();
  const cache = useQueryClient();
  const [statusFilter, setStatusFilter] = useState<string>("pending");
  const [page, setPage] = useState<number>(1);
  const [rejectingId, setRejectingId] = useState<string | null>(null);
  const [rejectReason, setRejectReason] = useState<string>("");
  const [actionNotice, setActionNotice] = useState<string | null>(null);

  const query = useQuery({
    queryKey: ["content", "reviews", statusFilter, page],
    queryFn: async ({ signal }) =>
      required(
        (
          await api.client.GET("/api/v1/admin/reviews", {
            params: {
              query: {
                status: statusFilter || undefined,
                page,
                pageSize: PAGE_SIZE
              }
            },
            signal
          })
        ).data
      )
  });

  const refresh = () => cache.invalidateQueries({ queryKey: ["content", "reviews"] });

  const approve = useMutation({
    mutationFn: async (reviewId: string) =>
      required(
        (
          await api.client.POST("/api/v1/admin/reviews/{id}/approve", {
            params: { path: { id: reviewId } }
          })
        ).data
      ),
    onSuccess: async () => {
      setActionNotice("Đã duyệt đánh giá và gửi yêu cầu làm mới trang sản phẩm.");
      setRejectingId(null);
      await refresh();
    }
  });

  const reject = useMutation({
    mutationFn: async ({ reviewId, reason }: { reviewId: string; reason: string }) =>
      required(
        (
          await api.client.POST("/api/v1/admin/reviews/{id}/reject", {
            params: { path: { id: reviewId } },
            body: { reason }
          })
        ).data
      ),
    onSuccess: async () => {
      setActionNotice("Đã từ chối đánh giá.");
      setRejectingId(null);
      setRejectReason("");
      await refresh();
    }
  });

  const busy = approve.isPending || reject.isPending;

  return (
    <section aria-label="Đánh giá sản phẩm" className="catalog-card">
      <header className="section-heading">
        <h2>Đánh giá sản phẩm</h2>
        <div className="catalog-actions" role="group" aria-label="Lọc trạng thái đánh giá">
          {[
            ["pending", "Chờ duyệt"],
            ["approved", "Đã duyệt"],
            ["rejected", "Từ chối"],
            ["", "Tất cả"]
          ].map(([value, label]) => (
            <button
              key={value || "all"}
              type="button"
              className={"button " + (statusFilter === value ? "" : "secondary")}
              aria-pressed={statusFilter === value}
              onClick={() => {
                setStatusFilter(value);
                setPage(1);
                setActionNotice(null);
              }}
            >
              {label}
            </button>
          ))}
        </div>
      </header>

      {actionNotice && <Feedback>{actionNotice}</Feedback>}
      {approve.isError && <FormError error={approve.error} />}
      {reject.isError && <FormError error={reject.error} />}

      {query.isPending ? (
        <Pending>Đang tải danh sách đánh giá…</Pending>
      ) : query.isError ? (
        <FormError error={query.error} />
      ) : (
        <>
          {!query.data.items.length ? (
            <p>Không có đánh giá nào trong mục này.</p>
          ) : (
            <ul className="catalog-image-list">
              {query.data.items.map((item: ReviewItem) => (
                <li key={item.id} className="catalog-card">
                  <div>
                    <strong>{item.productName}</strong> · Đơn <code>{item.orderCode}</code> ·{" "}
                    <span>{item.displayName}</span> · <strong>{item.rating}/5 ★</strong> ·{" "}
                    <span>{REVIEW_STATUS_LABELS[item.status] ?? item.status}</span>
                  </div>
                  <p>{item.content}</p>
                  {item.rejectReason && (
                    <p>
                      <em>Lý do từ chối: {item.rejectReason}</em>
                    </p>
                  )}
                  {item.media.length > 0 && (
                    <div className="catalog-actions">
                      {item.media.map((photo) => (
                        <a
                          key={photo.assetId}
                          href={photo.url}
                          target="_blank"
                          rel="noopener noreferrer"
                        >
                          {/* eslint-disable-next-line @next/next/no-img-element */}
                          <img
                            src={photo.url}
                            alt={photo.alt}
                            width={72}
                            height={72}
                            style={{ objectFit: "cover", borderRadius: 6 }}
                          />
                        </a>
                      ))}
                    </div>
                  )}
                  <div className="catalog-actions">
                    {item.status !== "approved" && (
                      <button
                        type="button"
                        className="button"
                        disabled={busy}
                        onClick={() => approve.mutate(item.id)}
                      >
                        Duyệt hiển thị
                      </button>
                    )}
                    {item.status !== "rejected" && (
                      <button
                        type="button"
                        className="button secondary"
                        disabled={busy}
                        onClick={() => {
                          setRejectingId(rejectingId === item.id ? null : item.id);
                          setRejectReason("");
                        }}
                      >
                        {rejectingId === item.id ? "Đóng lý do" : "Từ chối"}
                      </button>
                    )}
                  </div>
                  {rejectingId === item.id && (
                    <form
                      onSubmit={(event) => {
                        event.preventDefault();
                        const trimmed = rejectReason.trim();
                        if (trimmed.length < 3) return;
                        reject.mutate({ reviewId: item.id, reason: trimmed });
                      }}
                    >
                      <label>
                        Lý do từ chối (tối thiểu 3 ký tự)
                        <input
                          type="text"
                          value={rejectReason}
                          minLength={3}
                          maxLength={500}
                          required
                          onChange={(e) => setRejectReason(e.target.value)}
                          placeholder="Ví dụ: Spam hoặc chứa số điện thoại cá nhân"
                        />
                      </label>
                      <button
                        type="submit"
                        className="button danger"
                        disabled={busy || rejectReason.trim().length < 3}
                      >
                        Xác nhận từ chối
                      </button>
                    </form>
                  )}
                </li>
              ))}
            </ul>
          )}

          <div className="catalog-actions">
            <button
              type="button"
              className="button secondary"
              disabled={page === 1}
              onClick={() => setPage(page - 1)}
            >
              Trang trước
            </button>
            <span>Trang {page}</span>
            <button
              type="button"
              className="button secondary"
              disabled={page * PAGE_SIZE >= Number(query.data.totalItems)}
              onClick={() => setPage(page + 1)}
            >
              Trang sau
            </button>
          </div>
        </>
      )}
    </section>
  );
}
