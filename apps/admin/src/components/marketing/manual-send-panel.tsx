"use client";

import { useEffect, useRef, useState } from "react";
import { useMutation, type UseQueryResult } from "@tanstack/react-query";
import * as Dialog from "@radix-ui/react-dialog";
import { Ban, Check, CheckCircle2, CircleAlert, Copy, ExternalLink, Send, X } from "lucide-react";
import { ApiError } from "../../lib/api";
import {
  computeManualSendProgress,
  formatVietnamDateTime,
  isSafeZaloUrl,
  isTerminalCampaignStatus,
  MANUAL_SEND_SKIP_PRESETS,
  MAX_SKIP_REASON_LENGTH,
  MarketingApi,
  recipientStatusLabel,
  validateSkipReason,
  type CampaignDetailView,
  type CampaignRecipientItemView,
  type CampaignRecipientPage
} from "../../lib/marketing-api";
import { Feedback, FormError, Pending } from "../ui";

async function copyTextWithFallback(text: string): Promise<boolean> {
  if (typeof navigator !== "undefined" && navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      // Fall through to execCommand fallback below.
    }
  }

  if (typeof document === "undefined") {
    return false;
  }

  const textarea = document.createElement("textarea");
  textarea.value = text;
  textarea.setAttribute("readonly", "");
  textarea.style.position = "fixed";
  textarea.style.left = "-9999px";
  document.body.appendChild(textarea);
  textarea.select();
  let ok = false;
  try {
    ok = document.execCommand("copy");
  } catch {
    ok = false;
  } finally {
    document.body.removeChild(textarea);
  }
  return ok;
}

function recipientBadgeClass(status: string): string {
  if (status === "sent") return "inventory-badge is-ok";
  if (status === "skipped") return "inventory-badge is-warning";
  return "inventory-badge";
}

export interface ManualSendPanelProps {
  campaign: CampaignDetailView;
  marketingApi: MarketingApi;
  recipientsQuery: UseQueryResult<CampaignRecipientPage>;
  statusFilter: string;
  onStatusFilterChange: (nextStatus: string) => void;
  pagination: { pageIndex: number; pageSize: number };
  onPaginationChange: (next: { pageIndex: number; pageSize: number }) => void;
  onMutated: () => Promise<void>;
}

export function ManualSendPanel({
  campaign,
  marketingApi,
  recipientsQuery,
  statusFilter,
  onStatusFilterChange,
  pagination,
  onPaginationChange,
  onMutated
}: ManualSendPanelProps) {
  const [notice, setNotice] = useState("");
  const [copyError, setCopyError] = useState("");
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [actionError, setActionError] = useState<{ recipientId: string; error: unknown } | null>(null);
  const copyResetTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    return () => {
      if (copyResetTimerRef.current !== null) {
        clearTimeout(copyResetTimerRef.current);
      }
    };
  }, []);

  // Skip modal state
  const [skippingRecipient, setSkippingRecipient] = useState<CampaignRecipientItemView | null>(null);
  const [skipReason, setSkipReason] = useState("");
  const [skipValidationError, setSkipValidationError] = useState("");

  const isActive = campaign.status === "active";
  const isTerminal = isTerminalCampaignStatus(campaign.status);
  const progress = computeManualSendProgress(campaign.recipientStats);

  const markSentMutation = useMutation({
    mutationFn: (recipient: CampaignRecipientItemView) =>
      marketingApi.markRecipientSent(campaign.id, recipient.id),
    onMutate: () => {
      setActionError(null);
      setCopyError("");
      setNotice("");
    },
    onSuccess: async updated => {
      setActionError(null);
      setNotice(`Đã đánh dấu đã gửi cho ${updated.fullName} và tự động ghi nhận tương tác CRM.`);
      await onMutated();
    },
    onError: async (error, recipient) => {
      setActionError({ recipientId: recipient.id, error });
      if (error instanceof ApiError && error.status === 409) {
        await onMutated();
      }
    }
  });

  const skipMutation = useMutation({
    mutationFn: ({ recipient, reason }: { recipient: CampaignRecipientItemView; reason: string }) =>
      marketingApi.skipRecipient(campaign.id, recipient.id, { reason }),
    onMutate: () => {
      setActionError(null);
      setCopyError("");
      setNotice("");
    },
    onSuccess: async updated => {
      setSkippingRecipient(null);
      setSkipReason("");
      setSkipValidationError("");
      setActionError(null);
      setNotice(`Đã bỏ qua người nhận ${updated.fullName}.`);
      await onMutated();
    },
    onError: async error => {
      if (error instanceof ApiError && error.status === 409) {
        await onMutated();
      }
    }
  });

  const handleCopy = async (key: string, text: string, label: string) => {
    const ok = await copyTextWithFallback(text);
    if (copyResetTimerRef.current !== null) {
      clearTimeout(copyResetTimerRef.current);
      copyResetTimerRef.current = null;
    }

    if (ok) {
      setCopyError("");
      setCopiedKey(key);
      setNotice(`Đã sao chép ${label}.`);
      copyResetTimerRef.current = setTimeout(() => {
        setCopiedKey(prev => (prev === key ? null : prev));
        copyResetTimerRef.current = null;
      }, 2200);
      return;
    }

    setCopiedKey(prev => (prev === key ? null : prev));
    setNotice("");
    setCopyError(`Không thể tự sao chép ${label} — vui lòng bôi đen nội dung trong khung để sao chép thủ công.`);
  };

  const openSkipDialog = (recipient: CampaignRecipientItemView) => {
    setSkipValidationError("");
    setSkipReason("");
    skipMutation.reset();
    setSkippingRecipient(recipient);
  };

  const handleConfirmSkip = (event: React.FormEvent) => {
    event.preventDefault();
    if (!skippingRecipient) return;
    const checked = validateSkipReason(skipReason);
    if (!checked.ok) {
      setSkipValidationError(checked.error);
      return;
    }
    setSkipValidationError("");
    skipMutation.mutate({ recipient: skippingRecipient, reason: checked.reason });
  };

  const items = recipientsQuery.data?.items ?? [];
  const totalItems = Number(recipientsQuery.data?.totalItems ?? 0);
  const totalPages = Math.max(1, Math.ceil(totalItems / pagination.pageSize));
  const currentPage = pagination.pageIndex + 1;

  return (
    <section className="inventory-stack" aria-labelledby="campaign-manual-send-heading">
      <div className="inventory-section-header">
        <div>
          <h4 id="campaign-manual-send-heading">
            <Send size={16} aria-hidden="true" /> Màn hình gửi tay chiến dịch (DEC-17) &amp; Danh sách người nhận
          </h4>
          <p className="hint">
            Gửi tay an toàn 100% qua Zalo cá nhân (0 gửi tự động): sao chép tin nhắn đã ghép sẵn biến{" "}
            <code>&#123;ten&#125;</code>, <code>&#123;san_pham&#125;</code>, <code>&#123;link&#125;</code>, mở Zalo gửi cho khách,
            rồi xác nhận <strong>Đã gửi</strong> hoặc <strong>Bỏ qua</strong>.
          </p>
        </div>
        <div className="field" style={{ marginBottom: 0 }}>
          <label htmlFor="campaign-recipient-status-filter">Lọc trạng thái người nhận</label>
          <select
            id="campaign-recipient-status-filter"
            value={statusFilter}
            onChange={event => {
              onStatusFilterChange(event.target.value);
              onPaginationChange({ ...pagination, pageIndex: 0 });
            }}
          >
            <option value="">Tất cả</option>
            <option value="selected">Chờ gửi</option>
            <option value="sent">Đã gửi</option>
            <option value="skipped">Đã bỏ qua</option>
          </select>
        </div>
      </div>

      {/* Progress summary */}
      <div className="manual-send-progress-card">
        <div className="manual-send-progress-head">
          <strong>
            Tiến độ gửi tay: {progress.processed.toLocaleString("vi-VN")} / {progress.total.toLocaleString("vi-VN")} ({progress.percent}%)
          </strong>
          <span className="manual-send-progress-counts">
            Chờ gửi: <strong>{progress.selected.toLocaleString("vi-VN")}</strong> · Đã gửi:{" "}
            <strong>{progress.sent.toLocaleString("vi-VN")}</strong> · Bỏ qua:{" "}
            <strong>{progress.skipped.toLocaleString("vi-VN")}</strong>
          </span>
        </div>
        <div
          className="manual-send-progress-track"
          role="progressbar"
          aria-label="Tiến độ gửi tay chiến dịch"
          aria-valuemin={0}
          aria-valuemax={progress.total}
          aria-valuenow={progress.processed}
        >
          <div className="manual-send-progress-fill" style={{ width: `${progress.percent}%` }} />
        </div>
        {!isActive && (
          <p className="manual-send-status-note">
            {isTerminal
              ? "Chiến dịch đã đóng (hoàn tất/đã hủy) — các nút Đã gửi và Bỏ qua đã được khóa."
              : "Chiến dịch đang ở trạng thái Nháp — hãy bấm Kích hoạt chiến dịch ở trên trước khi đánh dấu Đã gửi hoặc Bỏ qua."}
          </p>
        )}
      </div>

      {notice && <Feedback>{notice}</Feedback>}
      {copyError && (
        <div className="alert" role="alert">
          <CircleAlert size={19} aria-hidden="true" />
          <div>
            <p>{copyError}</p>
          </div>
        </div>
      )}
      {actionError && <FormError error={actionError.error} />}
      {recipientsQuery.isError && <FormError error={recipientsQuery.error} />}

      {recipientsQuery.isPending ? (
        <Pending>Đang tải danh sách người nhận…</Pending>
      ) : items.length === 0 ? (
        <p className="hint">
          {statusFilter
            ? "Không có người nhận nào khớp trạng thái đang lọc."
            : "Chưa có người nhận nào. Hãy dùng bộ lọc Consent Gate ở trên để sinh danh sách người nhận."}
        </p>
      ) : (
        <>
          <div className="manual-send-list" aria-label="Thẻ gửi tay từng người nhận">
            {items.map(recipient => {
              const safeZaloUrl = isSafeZaloUrl(recipient.zaloUrl) ? recipient.zaloUrl : null;
              const copyMsgKey = `msg:${recipient.id}`;
              const copyZaloKey = `zalo:${recipient.id}`;
              const isMarkingThis =
                markSentMutation.isPending && markSentMutation.variables?.id === recipient.id;
              const isSelected = recipient.status === "selected";
              const copyPayload = recipient.renderedMessage || recipient.trackingUrl;
              const hasTemplateText = recipient.renderedMessage.trim().length > 0;

              return (
                <article
                  key={recipient.id}
                  className={`manual-send-card is-${recipient.status}`}
                  aria-label={`Người nhận ${recipient.fullName}`}
                >
                  <div className="manual-send-card-head">
                    <div>
                      <div className="manual-send-customer-row">
                        <strong>{recipient.fullName}</strong>
                        <code className="manual-send-code">{recipient.customerCode}</code>
                        {recipient.zaloName && (
                          <span className="section-tag">Zalo: {recipient.zaloName}</span>
                        )}
                      </div>
                      <div className="hint">
                        Liên kết: <code>/r/{recipient.trackingLinkCode}</code> · Đích:{" "}
                        <code>{recipient.targetPath}</code> · Lượt bấm:{" "}
                        <strong>{Number(recipient.clickCount).toLocaleString("vi-VN")}</strong>
                      </div>
                    </div>
                    <span className={recipientBadgeClass(recipient.status)}>
                      {recipientStatusLabel(recipient.status)}
                    </span>
                  </div>

                  <div className="manual-send-message-box">
                    <div className="manual-send-message-label">
                      {hasTemplateText ? "Nội dung tin nhắn đã ghép sẵn" : "Chưa có mẫu tin nhắn — dùng liên kết cá nhân hóa"}
                    </div>
                    <pre className="manual-send-message">
                      {hasTemplateText ? recipient.renderedMessage : recipient.trackingUrl}
                    </pre>
                  </div>

                  <div className="manual-send-actions">
                    <button
                      type="button"
                      className="button secondary small"
                      onClick={() =>
                        void handleCopy(
                          copyMsgKey,
                          copyPayload,
                          `nội dung tin nhắn cho ${recipient.fullName}`
                        )
                      }
                      aria-label={
                        copiedKey === copyMsgKey
                          ? `Đã chép tin nhắn cho ${recipient.fullName}`
                          : `Sao chép tin nhắn cho ${recipient.fullName}`
                      }
                    >
                      {copiedKey === copyMsgKey ? (
                        <Check size={15} aria-hidden="true" />
                      ) : (
                        <Copy size={15} aria-hidden="true" />
                      )}
                      <span>{copiedKey === copyMsgKey ? "Đã chép" : "Sao chép tin nhắn"}</span>
                    </button>

                    {safeZaloUrl ? (
                      <a
                        className="button secondary small"
                        href={safeZaloUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        aria-label={`Mở Zalo cho ${recipient.fullName}`}
                      >
                        <ExternalLink size={15} aria-hidden="true" />
                        <span>Mở Zalo</span>
                      </a>
                    ) : (
                      <>
                        <span className="manual-send-no-phone" role="note">
                          Không có SĐT hợp lệ để mở link Zalo
                        </span>
                        {recipient.zaloName && (
                          <button
                            type="button"
                            className="button secondary small"
                            onClick={() =>
                              void handleCopy(
                                copyZaloKey,
                                recipient.zaloName!,
                                `tên Zalo ${recipient.zaloName}`
                              )
                            }
                            aria-label={
                              copiedKey === copyZaloKey
                                ? `Đã chép tên Zalo của ${recipient.fullName}`
                                : `Sao chép tên Zalo của ${recipient.fullName}`
                            }
                          >
                            {copiedKey === copyZaloKey ? (
                              <Check size={15} aria-hidden="true" />
                            ) : (
                              <Copy size={15} aria-hidden="true" />
                            )}
                            <span>{copiedKey === copyZaloKey ? "Đã chép tên Zalo" : "Sao chép tên Zalo"}</span>
                          </button>
                        )}
                      </>
                    )}

                    {isSelected && (
                      <div className="manual-send-decision-actions">
                        <button
                          type="button"
                          className="button small"
                          disabled={!isActive || markSentMutation.isPending || skipMutation.isPending}
                          onClick={() => markSentMutation.mutate(recipient)}
                          aria-label={
                            isMarkingThis
                              ? `Đang xác nhận… cho ${recipient.fullName}`
                              : `Đã gửi cho ${recipient.fullName}`
                          }
                        >
                          <CheckCircle2 size={15} aria-hidden="true" />
                          <span>{isMarkingThis ? "Đang xác nhận…" : "Đã gửi"}</span>
                        </button>
                        <button
                          type="button"
                          className="button secondary small"
                          disabled={!isActive || markSentMutation.isPending || skipMutation.isPending}
                          onClick={() => openSkipDialog(recipient)}
                          aria-label={`Bỏ qua người nhận ${recipient.fullName}`}
                        >
                          <Ban size={15} aria-hidden="true" />
                          <span>Bỏ qua</span>
                        </button>
                      </div>
                    )}
                  </div>

                  {recipient.status === "sent" && recipient.sentAt && (
                    <p className="manual-send-meta">
                      Đã gửi lúc <strong>{formatVietnamDateTime(recipient.sentAt)}</strong> (đã tự động ghi lịch sử tương tác CRM).
                    </p>
                  )}
                  {recipient.status === "skipped" && recipient.skipReason && (
                    <p className="manual-send-meta">
                      Lý do bỏ qua: <strong>{recipient.skipReason}</strong>
                    </p>
                  )}
                </article>
              );
            })}
          </div>

          {totalPages > 1 && (
            <nav className="manual-send-pagination" aria-label="Phân trang người nhận chiến dịch">
              <span className="hint">
                Trang {currentPage} / {totalPages} (tổng {totalItems.toLocaleString("vi-VN")} người nhận)
              </span>
              <div className="row-actions">
                <button
                  type="button"
                  className="button secondary small"
                  disabled={pagination.pageIndex <= 0}
                  onClick={() =>
                    onPaginationChange({ ...pagination, pageIndex: Math.max(0, pagination.pageIndex - 1) })
                  }
                >
                  Trang trước
                </button>
                <button
                  type="button"
                  className="button secondary small"
                  disabled={currentPage >= totalPages}
                  onClick={() =>
                    onPaginationChange({ ...pagination, pageIndex: pagination.pageIndex + 1 })
                  }
                >
                  Trang sau
                </button>
              </div>
            </nav>
          )}
        </>
      )}

      {/* Skip Recipient Dialog */}
      <Dialog.Root
        open={skippingRecipient !== null}
        onOpenChange={open => {
          if (!open && !skipMutation.isPending) {
            setSkippingRecipient(null);
            setSkipReason("");
            setSkipValidationError("");
            skipMutation.reset();
          }
        }}
      >
        <Dialog.Portal>
          <Dialog.Overlay className="overlay" />
          <Dialog.Content className="dialog">
            <Dialog.Title>Bỏ qua người nhận — {skippingRecipient?.fullName}</Dialog.Title>
            <Dialog.Description>
              Ghi rõ lý do bỏ qua (bắt buộc, tối đa {MAX_SKIP_REASON_LENGTH} ký tự). Hệ thống lưu trạng thái{" "}
              <code>skipped</code> và ẩn lý do trong nhật ký audit bảo vệ PII.
            </Dialog.Description>

            <FormError error={skipMutation.error} />

            <form className="finance-form" onSubmit={handleConfirmSkip} noValidate>
              <div className="manual-send-presets" role="group" aria-label="Gợi ý lý do bỏ qua nhanh">
                {MANUAL_SEND_SKIP_PRESETS.map(preset => (
                  <button
                    key={preset}
                    type="button"
                    className="button secondary small"
                    disabled={skipMutation.isPending}
                    onClick={() => {
                      setSkipReason(preset);
                      setSkipValidationError("");
                    }}
                  >
                    {preset}
                  </button>
                ))}
              </div>

              <div className="product-field">
                <label htmlFor="skip-recipient-reason">Lý do bỏ qua *</label>
                <textarea
                  id="skip-recipient-reason"
                  rows={3}
                  maxLength={MAX_SKIP_REASON_LENGTH}
                  required
                  placeholder="Ví dụ: Khách vừa nhắn xin ngừng nhận tin hàng mới"
                  value={skipReason}
                  aria-invalid={!!skipValidationError}
                  disabled={skipMutation.isPending}
                  onChange={event => {
                    setSkipReason(event.target.value);
                    if (skipValidationError) setSkipValidationError("");
                  }}
                />
                {skipValidationError && <p className="field-error">{skipValidationError}</p>}
              </div>

              <div className="dialog-actions">
                <Dialog.Close asChild>
                  <button type="button" className="button secondary" disabled={skipMutation.isPending}>
                    Hủy
                  </button>
                </Dialog.Close>
                <button type="submit" className="button" disabled={skipMutation.isPending}>
                  {skipMutation.isPending ? "Đang lưu…" : "Xác nhận bỏ qua"}
                </button>
              </div>
            </form>

            <Dialog.Close
              className="close-button"
              aria-label="Đóng hộp thoại bỏ qua người nhận"
              disabled={skipMutation.isPending}
            >
              <X size={20} />
            </Dialog.Close>
          </Dialog.Content>
        </Dialog.Portal>
      </Dialog.Root>
    </section>
  );
}
