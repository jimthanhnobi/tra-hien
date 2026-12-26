"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useMutation, type UseQueryResult } from "@tanstack/react-query";
import type { ColumnDef } from "@tanstack/react-table";
import {
  Ban,
  Check,
  CheckCircle2,
  Copy,
  ExternalLink,
  Phone,
  Send
} from "lucide-react";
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
import {
  Alert,
  Badge,
  Button,
  buttonClassName,
  CopyableText,
  copyTextToClipboard,
  DataTable,
  FormErrorBanner,
  FormField,
  Modal,
  RowContextMenuButton,
  SectionCard,
  SectionCardBody,
  SectionCardHeader,
  Select,
  StatusBadge,
  Textarea,
  useToast,
  type RowContextMenuItem,
  type SelectOption,
  type StatusMeta
} from "../ui/index";

const RECIPIENT_STATUS_BADGE: Readonly<Record<string, StatusMeta>> = {
  selected: { label: "Chờ gửi", tone: "warn" },
  sent: { label: "Đã gửi", tone: "ok" },
  skipped: { label: "Đã bỏ qua", tone: "neu" }
};

const RECIPIENT_STATUS_OPTIONS: readonly SelectOption[] = [
  { value: "", label: "Tất cả trạng thái" },
  { value: "selected", label: "Chờ gửi" },
  { value: "sent", label: "Đã gửi" },
  { value: "skipped", label: "Đã bỏ qua" }
];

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
  const toast = useToast();
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [actionError, setActionError] = useState<{ recipientId: string; error: unknown } | null>(
    null
  );
  const copyResetTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastCopyToastIdRef = useRef<string | null>(null);

  useEffect(() => {
    return () => {
      if (copyResetTimerRef.current !== null) {
        clearTimeout(copyResetTimerRef.current);
        copyResetTimerRef.current = null;
      }
      if (lastCopyToastIdRef.current !== null) {
        toast.dismiss(lastCopyToastIdRef.current);
        lastCopyToastIdRef.current = null;
      }
    };
  }, [campaign.id, toast]);

  // Skip modal state
  const [skippingRecipient, setSkippingRecipient] = useState<CampaignRecipientItemView | null>(
    null
  );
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
    },
    onSuccess: async (updated) => {
      setActionError(null);
      toast.success(
        `Đã đánh dấu đã gửi cho ${updated.fullName}`,
        "Đã tự động ghi nhận lịch sử tương tác CRM."
      );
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
    },
    onSuccess: async (updated) => {
      setSkippingRecipient(null);
      setSkipReason("");
      setSkipValidationError("");
      setActionError(null);
      toast.success(`Đã bỏ qua người nhận ${updated.fullName}`);
      await onMutated();
    },
    onError: async (error) => {
      if (error instanceof ApiError && error.status === 409) {
        await onMutated();
      }
    }
  });

  const handleCopy = useCallback(
    async (key: string, text: string, label: string) => {
      const ok = await copyTextToClipboard(text);
      if (copyResetTimerRef.current !== null) {
        clearTimeout(copyResetTimerRef.current);
        copyResetTimerRef.current = null;
      }

      if (lastCopyToastIdRef.current !== null) {
        toast.dismiss(lastCopyToastIdRef.current);
        lastCopyToastIdRef.current = null;
      }

      if (ok) {
        setCopiedKey(key);
        lastCopyToastIdRef.current = toast.success(`Đã sao chép ${label}`);
        copyResetTimerRef.current = setTimeout(() => {
          setCopiedKey((prev) => (prev === key ? null : prev));
          copyResetTimerRef.current = null;
        }, 2200);
        return;
      }

      setCopiedKey((prev) => (prev === key ? null : prev));
      lastCopyToastIdRef.current = toast.error(
        `Không thể tự sao chép ${label}`,
        "Vui lòng bôi đen nội dung trong khung để sao chép thủ công."
      );
    },
    [toast]
  );

  const openSkipDialog = useCallback(
    (recipient: CampaignRecipientItemView) => {
      setSkipValidationError("");
      setSkipReason("");
      skipMutation.reset();
      setSkippingRecipient(recipient);
    },
    [skipMutation]
  );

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

  const getRowContextMenu = useCallback(
    (recipient: CampaignRecipientItemView): { title: string; items: RowContextMenuItem[] } => {
      const safeZaloUrl = isSafeZaloUrl(recipient.zaloUrl) ? recipient.zaloUrl : null;
      const safePhone = safeZaloUrl ? safeZaloUrl.replace("https://zalo.me/", "") : null;
      const copyPayload = recipient.renderedMessage || recipient.trackingUrl;
      const isSelected = recipient.status === "selected";

      const sendItems: RowContextMenuItem[] = [
        {
          id: "copy-message",
          label: "Sao chép tin nhắn mẫu",
          copyValue: copyPayload,
          copyLabel: `tin nhắn cho ${recipient.fullName}`,
          icon: <Copy size={14} aria-hidden="true" />
        },
        {
          id: "copy-tracking-url",
          label: "Sao chép liên kết theo dõi",
          hint: `/r/${recipient.trackingLinkCode}`,
          copyValue: recipient.trackingUrl,
          copyLabel: `liên kết /r/${recipient.trackingLinkCode}`
        }
      ];
      const menuItems: RowContextMenuItem[] = [
        ...(recipient.contactable ? sendItems : []),
        {
          id: "copy-customer-code",
          label: "Sao chép mã khách hàng",
          hint: recipient.customerCode,
          copyValue: recipient.customerCode,
          copyLabel: "mã khách hàng"
        }
      ];

      if (safePhone) {
        menuItems.push({
          id: "copy-zalo-phone",
          label: "Sao chép SĐT Zalo",
          hint: safePhone,
          copyValue: safePhone,
          copyLabel: "SĐT Zalo",
          icon: <Phone size={14} aria-hidden="true" />
        });
      }

      if (recipient.zaloName) {
        menuItems.push({
          id: "copy-zalo-name",
          label: "Sao chép tên Zalo",
          hint: recipient.zaloName,
          copyValue: recipient.zaloName,
          copyLabel: "tên Zalo"
        });
      }

      if (isSelected && isActive) {
        if (recipient.contactable) {
          menuItems.push({
            id: "mark-sent",
            label: "Đánh dấu đã gửi",
            icon: <CheckCircle2 size={14} aria-hidden="true" />,
            dividerBefore: true,
            disabled: markSentMutation.isPending || skipMutation.isPending,
            onSelect: () => markSentMutation.mutate(recipient)
          });
        }
        menuItems.push({
          id: "skip-recipient",
          label: "Bỏ qua người nhận",
          icon: <Ban size={14} aria-hidden="true" />,
          tone: "danger",
          dividerBefore: !recipient.contactable,
          disabled: markSentMutation.isPending || skipMutation.isPending,
          onSelect: () => openSkipDialog(recipient)
        });
      }

      return {
        title: `${recipient.fullName} (${recipient.customerCode})`,
        items: menuItems
      };
    },
    [isActive, markSentMutation, openSkipDialog, skipMutation.isPending]
  );

  const columns = useMemo<ColumnDef<CampaignRecipientItemView>[]>(
    () => [
      {
        id: "customer",
        header: "Khách hàng",
        cell: ({ row }) => {
          const recipient = row.original;
          const safeZaloUrl = isSafeZaloUrl(recipient.zaloUrl) ? recipient.zaloUrl : null;
          const safePhone = safeZaloUrl ? safeZaloUrl.replace("https://zalo.me/", "") : null;
          return (
            <div className="min-w-[170px] max-w-[230px] space-y-1">
              <CopyableText
                value={recipient.fullName}
                label="tên khách hàng"
                variant="inline-hover"
                textClassName="font-semibold text-[var(--fg)]"
              />
              <div className="flex flex-wrap items-center gap-1.5">
                <CopyableText
                  value={recipient.customerCode}
                  label="mã khách hàng"
                  variant="code-badge"
                  size="xs"
                />
                {safePhone && (
                  <CopyableText
                    value={safePhone}
                    label="SĐT Zalo"
                    variant="code-badge"
                    tone="primary"
                    size="xs"
                  />
                )}
              </div>
              {recipient.zaloName && (
                <div className="flex items-center gap-1 text-xs text-[var(--muted)]">
                  <span>Zalo:</span>
                  <CopyableText
                    value={recipient.zaloName}
                    label="tên Zalo"
                    variant="inline-hover"
                    size="xs"
                    textClassName="text-[var(--fg-2)]"
                  />
                </div>
              )}
            </div>
          );
        }
      },
      {
        id: "message",
        header: "Tin nhắn mẫu & Liên kết cá nhân hóa",
        cell: ({ row }) => {
          const recipient = row.original;
          const hasTemplateText = recipient.renderedMessage.trim().length > 0;
          const messageBody = hasTemplateText ? recipient.renderedMessage : recipient.trackingUrl;
          return (
            <div className="min-w-[240px] max-w-[420px] space-y-1.5">
              <pre className="max-h-24 overflow-y-auto whitespace-pre-wrap break-words rounded-[var(--radius-md)] border border-[var(--border-soft)] bg-[var(--canvas)] px-2.5 py-2 font-sans text-xs leading-relaxed text-[var(--fg-2)]">
                {messageBody}
              </pre>
              <div className="flex flex-wrap items-center gap-2 text-[11.5px] text-[var(--muted)]">
                {recipient.contactable && (
                  <CopyableText
                    value={recipient.trackingUrl}
                    displayText={`/r/${recipient.trackingLinkCode}`}
                    label={`liên kết /r/${recipient.trackingLinkCode}`}
                    variant="code-badge"
                    tone="tea"
                    size="xs"
                  />
                )}
                <span className="truncate" title={recipient.targetPath}>
                  Đích: <code className="font-mono">{recipient.targetPath}</code>
                </span>
                <span className="tabular-nums">
                  Click: <strong className="text-[var(--fg)]">{Number(recipient.clickCount).toLocaleString("vi-VN")}</strong>
                </span>
              </div>
            </div>
          );
        }
      },
      {
        id: "status",
        header: "Trạng thái",
        cell: ({ row }) => {
          const recipient = row.original;
          const meta = RECIPIENT_STATUS_BADGE[recipient.status] ?? {
            label: recipientStatusLabel(recipient.status),
            tone: "neu" as const
          };
          return (
            <div className="min-w-[130px] max-w-[200px] space-y-1">
              <StatusBadge label={meta.label} tone={meta.tone} />
              {recipient.status === "sent" && recipient.sentAt && (
                <p className="text-[11.5px] text-[var(--muted)] tabular-nums">
                  {formatVietnamDateTime(recipient.sentAt)}
                </p>
              )}
              {recipient.status === "skipped" && recipient.skipReason && (
                <p className="text-[11.5px] leading-snug text-[var(--muted)]">
                  {recipient.skipReason}
                </p>
              )}
            </div>
          );
        }
      },
      {
        id: "actions",
        header: "Thao tác gửi tay",
        cell: ({ row }) => {
          const recipient = row.original;
          const safeZaloUrl = isSafeZaloUrl(recipient.zaloUrl) ? recipient.zaloUrl : null;
          const copyMsgKey = `msg:${recipient.id}`;
          const copyZaloKey = `zalo:${recipient.id}`;
          const isMarkingThis =
            markSentMutation.isPending && markSentMutation.variables?.id === recipient.id;
          const isSelected = recipient.status === "selected";
          const copyPayload = recipient.renderedMessage || recipient.trackingUrl;

          return (
            <div className="flex min-w-[200px] flex-wrap items-center gap-1.5">
              {recipient.contactable ? (
                <>
                  <Button
                    variant="outline"
                    size="sm"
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
                      <Check size={14} aria-hidden="true" className="text-[var(--ok)]" />
                    ) : (
                      <Copy size={14} aria-hidden="true" />
                    )}
                    <span>{copiedKey === copyMsgKey ? "Đã chép" : "Chép tin"}</span>
                  </Button>

                  {safeZaloUrl ? (
                    <a
                      className={buttonClassName({ variant: "outline", size: "sm" })}
                      href={safeZaloUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      aria-label={`Mở Zalo cho ${recipient.fullName}`}
                    >
                      <ExternalLink size={14} aria-hidden="true" />
                      <span>Mở Zalo</span>
                    </a>
                  ) : (
                    <>
                      <Badge tone="neu">Không có SĐT Zalo</Badge>
                      {recipient.zaloName && (
                        <Button
                          variant="outline"
                          size="sm"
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
                            <Check size={14} aria-hidden="true" className="text-[var(--ok)]" />
                          ) : (
                            <Copy size={14} aria-hidden="true" />
                          )}
                          <span>{copiedKey === copyZaloKey ? "Đã chép Zalo" : "Chép tên Zalo"}</span>
                        </Button>
                      )}
                    </>
                  )}
                </>
              ) : (
                <Badge tone="warn">Không còn được liên hệ</Badge>
              )}

              {isSelected && (
                <>
                  {recipient.contactable && (
                    <Button
                      variant="primary"
                      size="sm"
                      disabled={!isActive || markSentMutation.isPending || skipMutation.isPending}
                      onClick={() => markSentMutation.mutate(recipient)}
                      aria-label={
                        isMarkingThis
                          ? `Đang xác nhận… cho ${recipient.fullName}`
                          : `Đã gửi cho ${recipient.fullName}`
                      }
                    >
                      <CheckCircle2 size={14} aria-hidden="true" />
                      <span>{isMarkingThis ? "Đang lưu…" : "Đã gửi"}</span>
                    </Button>
                  )}
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={!isActive || markSentMutation.isPending || skipMutation.isPending}
                    onClick={() => openSkipDialog(recipient)}
                    aria-label={`Bỏ qua người nhận ${recipient.fullName}`}
                  >
                    <Ban size={14} aria-hidden="true" />
                    <span>Bỏ qua</span>
                  </Button>
                </>
              )}
            </div>
          );
        }
      }
    ],
    [copiedKey, handleCopy, isActive, markSentMutation, openSkipDialog, skipMutation.isPending]
  );

  return (
    <section className="min-w-0 space-y-4" aria-labelledby="campaign-manual-send-heading">
      {/* Progress & guidance header card */}
      <SectionCard className="min-w-0">
        <SectionCardHeader>
          <div className="min-w-0 flex-1 space-y-1">
            <h4
              id="campaign-manual-send-heading"
              className="flex items-center gap-2 text-[14.5px] font-semibold text-[var(--fg)]"
            >
              <Send size={16} aria-hidden="true" className="shrink-0 text-[var(--primary)]" />
              <span>Màn hình gửi tay chiến dịch (DEC-17) &amp; Danh sách người nhận</span>
            </h4>
            <p className="text-xs leading-relaxed text-[var(--muted)]">
              Gửi tay an toàn 100% qua Zalo cá nhân (0 gửi tự động): sao chép tin nhắn đã ghép sẵn
              biến{" "}
              <code className="rounded bg-[var(--accent)] px-1 py-0.5 font-mono text-[11px]">
                &#123;ten&#125;
              </code>
              ,{" "}
              <code className="rounded bg-[var(--accent)] px-1 py-0.5 font-mono text-[11px]">
                &#123;san_pham&#125;
              </code>
              ,{" "}
              <code className="rounded bg-[var(--accent)] px-1 py-0.5 font-mono text-[11px]">
                &#123;link&#125;
              </code>
              , mở Zalo gửi cho khách, rồi xác nhận <strong className="text-[var(--fg)]">Đã gửi</strong>{" "}
              hoặc <strong className="text-[var(--fg)]">Bỏ qua</strong>.
            </p>
          </div>
        </SectionCardHeader>

        <SectionCardBody className="min-w-0 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
            <strong className="font-semibold text-[var(--fg)] tabular-nums">
              Tiến độ gửi tay: {progress.processed.toLocaleString("vi-VN")} /{" "}
              {progress.total.toLocaleString("vi-VN")} ({progress.percent}%)
            </strong>
            <span className="text-[var(--muted)] tabular-nums">
              Chờ gửi: <strong className="text-[var(--fg)]">{progress.selected.toLocaleString("vi-VN")}</strong> · Đã gửi:{" "}
              <strong className="text-[var(--ok-fg)]">{progress.sent.toLocaleString("vi-VN")}</strong> · Bỏ qua:{" "}
              <strong className="text-[var(--fg-2)]">{progress.skipped.toLocaleString("vi-VN")}</strong>
            </span>
          </div>

          <div
            className="h-2.5 w-full overflow-hidden rounded-full bg-[var(--accent)]"
            role="progressbar"
            aria-label="Tiến độ gửi tay chiến dịch"
            aria-valuemin={0}
            aria-valuemax={progress.total}
            aria-valuenow={progress.processed}
          >
            <div
              className="h-full rounded-full bg-[var(--primary)] transition-all duration-300"
              style={{ width: `${progress.percent}%` }}
            />
          </div>

          {!isActive && (
            <Alert tone={isTerminal ? "neu" : "warn"}>
              {isTerminal
                ? "Chiến dịch đã đóng (hoàn tất/đã hủy) — các nút Đã gửi và Bỏ qua đã được khóa."
                : "Chiến dịch đang ở trạng thái Nháp — hãy bấm Kích hoạt chiến dịch ở trên trước khi đánh dấu Đã gửi hoặc Bỏ qua."}
            </Alert>
          )}
        </SectionCardBody>
      </SectionCard>

      {actionError && <FormErrorBanner error={actionError.error} />}
      {recipientsQuery.isError && items.length > 0 && (
        <FormErrorBanner
          error={recipientsQuery.error}
          onReload={() => void recipientsQuery.refetch()}
        />
      )}

      <DataTable<CampaignRecipientItemView>
        caption="Danh sách người nhận chiến dịch"
        data={items}
        totalItems={totalItems}
        pagination={pagination}
        onPaginationChange={(updater) => {
          const next = typeof updater === "function" ? updater(pagination) : updater;
          onPaginationChange(next);
        }}
        loading={recipientsQuery.isPending}
        fetching={recipientsQuery.isFetching && !recipientsQuery.isPending}
        error={recipientsQuery.error}
        onRetry={() => void recipientsQuery.refetch()}
        onRefresh={() => void recipientsQuery.refetch()}
        getRowId={(row) => row.id}
        showRowNumbers
        itemUnitLabel="người nhận"
        emptyMessage={
          statusFilter
            ? "Không có người nhận nào khớp trạng thái đang lọc."
            : "Chưa có người nhận nào. Hãy dùng bộ lọc Consent Gate ở trên để sinh danh sách người nhận."
        }
        getRowContextMenu={getRowContextMenu}
        toolbarFilters={
          <div className="w-full sm:w-52">
            <Select
              id="campaign-recipient-status-filter"
              ariaLabel="Lọc trạng thái người nhận"
              size="sm"
              value={statusFilter}
              options={RECIPIENT_STATUS_OPTIONS}
              onValueChange={(next) => {
                onStatusFilterChange(next);
                onPaginationChange({ ...pagination, pageIndex: 0 });
              }}
            />
          </div>
        }
        columns={columns}
        renderMobileCard={(recipient, meta) => {
          const safeZaloUrl = isSafeZaloUrl(recipient.zaloUrl) ? recipient.zaloUrl : null;
          const safePhone = safeZaloUrl ? safeZaloUrl.replace("https://zalo.me/", "") : null;
          const copyMsgKey = `msg:${recipient.id}`;
          const copyZaloKey = `zalo:${recipient.id}`;
          const isMarkingThis =
            markSentMutation.isPending && markSentMutation.variables?.id === recipient.id;
          const isSelected = recipient.status === "selected";
          const copyPayload = recipient.renderedMessage || recipient.trackingUrl;
          const hasTemplateText = recipient.renderedMessage.trim().length > 0;
          const statusMeta = RECIPIENT_STATUS_BADGE[recipient.status] ?? {
            label: recipientStatusLabel(recipient.status),
            tone: "neu" as const
          };

          return (
            <div className="min-w-0 space-y-2.5">
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0 flex-1 space-y-1">
                  <CopyableText
                    value={recipient.fullName}
                    label="tên khách hàng"
                    variant="inline-hover"
                    textClassName="font-semibold text-[var(--fg)]"
                  />
                  <div className="flex flex-wrap items-center gap-1.5">
                    <CopyableText
                      value={recipient.customerCode}
                      label="mã khách hàng"
                      variant="code-badge"
                      size="xs"
                    />
                    {safePhone && (
                      <CopyableText
                        value={safePhone}
                        label="SĐT Zalo"
                        variant="code-badge"
                        tone="primary"
                        size="xs"
                      />
                    )}
                    {recipient.zaloName && (
                      <Badge tone="neu">Zalo: {recipient.zaloName}</Badge>
                    )}
                  </div>
                </div>
                <div className="flex shrink-0 items-center gap-1">
                  <StatusBadge label={statusMeta.label} tone={statusMeta.tone} />
                  {meta.openContextMenu && (
                    <RowContextMenuButton
                      ariaLabel={`Tùy chọn gửi tay cho ${recipient.fullName}`}
                      onOpen={meta.openContextMenu}
                    />
                  )}
                </div>
              </div>

              <div className="space-y-1.5 rounded-[var(--radius)] border border-[var(--border-soft)] bg-[var(--canvas)] p-2.5">
                <p className="text-[11px] font-medium text-[var(--muted)]">
                  {hasTemplateText
                    ? "Nội dung tin nhắn đã ghép sẵn"
                    : "Chưa có mẫu tin nhắn — dùng liên kết cá nhân hóa"}
                </p>
                <pre className="whitespace-pre-wrap break-words font-sans text-xs leading-relaxed text-[var(--fg-2)]">
                  {hasTemplateText ? recipient.renderedMessage : recipient.trackingUrl}
                </pre>
                <div className="flex flex-wrap items-center gap-2 pt-1 text-[11.5px] text-[var(--muted)]">
                  {recipient.contactable && (
                    <CopyableText
                      value={recipient.trackingUrl}
                      displayText={`/r/${recipient.trackingLinkCode}`}
                      label={`liên kết /r/${recipient.trackingLinkCode}`}
                      variant="code-badge"
                      tone="tea"
                      size="xs"
                    />
                  )}
                  <span className="tabular-nums">
                    Lượt bấm:{" "}
                    <strong className="text-[var(--fg)]">
                      {Number(recipient.clickCount).toLocaleString("vi-VN")}
                    </strong>
                  </span>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-1.5">
                {recipient.contactable ? (
                  <>
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() =>
                        void handleCopy(
                          copyMsgKey,
                          copyPayload,
                          `nội dung tin nhắn cho ${recipient.fullName}`
                        )
                      }
                    >
                      {copiedKey === copyMsgKey ? (
                        <Check size={14} aria-hidden="true" className="text-[var(--ok)]" />
                      ) : (
                        <Copy size={14} aria-hidden="true" />
                      )}
                      <span>{copiedKey === copyMsgKey ? "Đã chép" : "Sao chép tin nhắn"}</span>
                    </Button>

                    {safeZaloUrl ? (
                      <a
                        className={buttonClassName({ variant: "outline", size: "sm" })}
                        href={safeZaloUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                      >
                        <ExternalLink size={14} aria-hidden="true" />
                        <span>Mở Zalo</span>
                      </a>
                    ) : (
                      <>
                        <Badge tone="neu">Không có SĐT hợp lệ</Badge>
                        {recipient.zaloName && (
                          <Button
                            variant="outline"
                            size="sm"
                            onClick={() =>
                              void handleCopy(
                                copyZaloKey,
                                recipient.zaloName!,
                                `tên Zalo ${recipient.zaloName}`
                              )
                            }
                          >
                            {copiedKey === copyZaloKey ? (
                              <Check size={14} aria-hidden="true" className="text-[var(--ok)]" />
                            ) : (
                              <Copy size={14} aria-hidden="true" />
                            )}
                            <span>{copiedKey === copyZaloKey ? "Đã chép Zalo" : "Chép tên Zalo"}</span>
                          </Button>
                        )}
                      </>
                    )}
                  </>
                ) : (
                  <Badge tone="warn">Không còn được liên hệ</Badge>
                )}

                {isSelected && (
                  <>
                    {recipient.contactable && (
                      <Button
                        variant="primary"
                        size="sm"
                        disabled={!isActive || markSentMutation.isPending || skipMutation.isPending}
                        onClick={() => markSentMutation.mutate(recipient)}
                        aria-label={isMarkingThis ? `Đang xác nhận… cho ${recipient.fullName}` : `Đã gửi cho ${recipient.fullName}`}
                      >
                        <CheckCircle2 size={14} aria-hidden="true" />
                        <span>{isMarkingThis ? "Đang lưu…" : "Đã gửi"}</span>
                      </Button>
                    )}
                    <Button
                      variant="outline"
                      size="sm"
                      disabled={!isActive || markSentMutation.isPending || skipMutation.isPending}
                      onClick={() => openSkipDialog(recipient)}
                      aria-label={`Bỏ qua người nhận ${recipient.fullName}`}
                    >
                      <Ban size={14} aria-hidden="true" />
                      <span>Bỏ qua</span>
                    </Button>
                  </>
                )}
              </div>

              {recipient.status === "sent" && recipient.sentAt && (
                <p className="text-xs text-[var(--muted)] tabular-nums">
                  Đã gửi lúc <strong className="text-[var(--fg-2)]">{formatVietnamDateTime(recipient.sentAt)}</strong> (đã tự động ghi lịch sử tương tác CRM).
                </p>
              )}
              {recipient.status === "skipped" && recipient.skipReason && (
                <p className="text-xs text-[var(--muted)]">
                  Lý do bỏ qua: <strong className="text-[var(--fg-2)]">{recipient.skipReason}</strong>
                </p>
              )}
            </div>
          );
        }}
      />

      {/* Skip Recipient Modal (Centered, z-50) */}
      <Modal
        open={skippingRecipient !== null}
        onOpenChange={(open) => {
          if (!open && !skipMutation.isPending) {
            setSkippingRecipient(null);
            setSkipReason("");
            setSkipValidationError("");
            skipMutation.reset();
          }
        }}
        title={`Bỏ qua người nhận — ${skippingRecipient?.fullName ?? ""}`}
        subtitle={`Ghi rõ lý do bỏ qua (bắt buộc, tối đa ${MAX_SKIP_REASON_LENGTH} ký tự). Hệ thống lưu trạng thái skipped và ẩn lý do trong nhật ký audit bảo vệ PII.`}
        size="lg"
        footer={
          <>
            <Button
              variant="outline"
              size="md"
              disabled={skipMutation.isPending}
              onClick={() => {
                setSkippingRecipient(null);
                setSkipReason("");
                setSkipValidationError("");
                skipMutation.reset();
              }}
            >
              Hủy
            </Button>
            <Button
              variant="danger"
              size="md"
              type="submit"
              form="skip-recipient-form"
              disabled={skipMutation.isPending}
            >
              {skipMutation.isPending ? "Đang lưu…" : "Xác nhận bỏ qua"}
            </Button>
          </>
        }
      >
        <form
          id="skip-recipient-form"
          className="min-w-0 space-y-4"
          onSubmit={handleConfirmSkip}
          noValidate
        >
          <FormErrorBanner error={skipMutation.error} />

          <div className="space-y-1.5">
            <p className="text-xs font-medium text-[var(--muted)]">Gợi ý lý do bỏ qua nhanh</p>
            <div
              className="flex flex-wrap gap-1.5"
              role="group"
              aria-label="Gợi ý lý do bỏ qua nhanh"
            >
              {MANUAL_SEND_SKIP_PRESETS.map((preset) => (
                <Button
                  key={preset}
                  variant="outline"
                  size="sm"
                  disabled={skipMutation.isPending}
                  onClick={() => {
                    setSkipReason(preset);
                    setSkipValidationError("");
                  }}
                >
                  {preset}
                </Button>
              ))}
            </div>
          </div>

          <FormField
            id="skip-recipient-reason"
            label="Lý do bỏ qua"
            required
            error={skipValidationError || undefined}
          >
            <Textarea
              id="skip-recipient-reason"
              rows={3}
              maxLength={MAX_SKIP_REASON_LENGTH}
              required
              placeholder="Ví dụ: Khách vừa nhắn xin ngừng nhận tin hàng mới"
              value={skipReason}
              invalid={Boolean(skipValidationError)}
              disabled={skipMutation.isPending}
              onChange={(event) => {
                setSkipReason(event.target.value);
                if (skipValidationError) setSkipValidationError("");
              }}
            />
          </FormField>
        </form>
      </Modal>
    </section>
  );
}
