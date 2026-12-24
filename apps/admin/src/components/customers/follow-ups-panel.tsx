"use client";

import { useCallback, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import type { ColumnDef, PaginationState } from "@tanstack/react-table";
import {
  CheckCircle2,
  ClockAlert,
  ExternalLink,
  Loader2,
  UserRound
} from "lucide-react";
import {
  CustomersApi,
  customersRootKey,
  followUpsKey,
  type FollowUpItem
} from "../../lib/customers-api";
import {
  buildSafeZaloUrl,
  followUpDueLabels,
  formatPhoneDisplay,
  formatVnDateTime,
  interactionChannelLabels,
  interactionKindLabels,
  toLocalPhone,
  validateFollowUpResult,
  type FollowUpDueMode
} from "../../lib/customers-forms";
import { keepListWarm } from "../../lib/query-cache";
import { useAdmin } from "../providers";
import {
  Alert,
  Badge,
  Button,
  CopyableText,
  DataTable,
  FormErrorBanner,
  FormField,
  Modal,
  RowContextMenuButton,
  SegmentedTabs,
  Textarea,
  buttonClassName,
  paginationParams,
  useToast,
  type RowContextMenuItem,
  type SegmentedTabItem
} from "../ui/index";
import { ContactStatusBadge, CustomerGroupBadge } from "./customer-badges";

const DUE_TAB_ITEMS: readonly SegmentedTabItem[] = [
  { value: "today", label: followUpDueLabels.today },
  { value: "overdue", label: followUpDueLabels.overdue },
  { value: "week", label: followUpDueLabels.week }
];

const FOLLOWUP_COLUMN_LABELS: Readonly<Record<string, string>> = {
  customer: "Khách hàng",
  contact: "Liên hệ",
  content: "Nội dung & Kênh",
  followUpAt: "Hẹn lúc (VN)",
  actions: "Thao tác"
};

export function FollowUpsPanel({ canWrite }: { canWrite: boolean }) {
  const { api: admin, queries } = useAdmin();
  const api = useMemo(() => new CustomersApi(admin), [admin]);
  const toast = useToast();

  const [due, setDue] = useState<FollowUpDueMode>("today");
  const [pagination, setPagination] = useState<PaginationState>({ pageIndex: 0, pageSize: 20 });

  const [completingItem, setCompletingItem] = useState<FollowUpItem | null>(null);
  const [resultText, setResultText] = useState("");
  const [resultError, setResultError] = useState<string | null>(null);
  const [submitError, setSubmitError] = useState<unknown>();
  const [submitPending, setSubmitPending] = useState(false);
  const busy = useRef(false);

  const pageParams = paginationParams(pagination);
  const followUpsQuery = useQuery({
    queryKey: [...followUpsKey, { due, page: pageParams.page, pageSize: pageParams.pageSize }],
    queryFn: ({ signal }) =>
      api.listFollowUps({ due, page: pageParams.page, pageSize: pageParams.pageSize }, signal),
    placeholderData: keepPreviousData,
    ...keepListWarm,
    staleTime: 15_000,
    refetchOnWindowFocus: false
  });

  const openComplete = useCallback((item: FollowUpItem) => {
    setCompletingItem(item);
    setResultText("");
    setResultError(null);
    setSubmitError(undefined);
  }, []);

  const closeComplete = useCallback(() => {
    if (submitPending) return;
    setCompletingItem(null);
    setResultText("");
    setResultError(null);
    setSubmitError(undefined);
  }, [submitPending]);

  async function handleComplete(event: React.FormEvent) {
    event.preventDefault();
    if (busy.current || !completingItem) return;
    const validation = validateFollowUpResult(resultText);
    if (validation) {
      setResultError(validation);
      return;
    }
    setResultError(null);
    setSubmitError(undefined);
    busy.current = true;
    setSubmitPending(true);
    const target = completingItem;
    try {
      await api.completeFollowUp(target.customerId, target.interactionId, {
        result: resultText.trim()
      });
      setCompletingItem(null);
      setResultText("");
      toast.success(
        "Đã hoàn thành hẹn chăm sóc",
        `${target.customerFullName} (${target.customerCode})`
      );
      await queries.invalidateQueries({ queryKey: customersRootKey });
    } catch (error) {
      setSubmitError(error);
    } finally {
      busy.current = false;
      setSubmitPending(false);
    }
  }

  const getRowContextMenu = useCallback(
    (item: FollowUpItem) => {
      const localPhone = toLocalPhone(item.customerPhoneE164);
      const zaloUrl = buildSafeZaloUrl(item.customerPhoneE164);
      const items: RowContextMenuItem[] = [
        {
          id: "copy-name",
          label: "Sao chép tên khách hàng",
          copyValue: item.customerFullName,
          copyLabel: "tên khách hàng"
        },
        {
          id: "copy-code",
          label: "Sao chép mã khách hàng",
          hint: item.customerCode,
          copyValue: item.customerCode,
          copyLabel: "mã khách hàng"
        },
        ...(localPhone
          ? [
              {
                id: "copy-phone",
                label: "Sao chép số điện thoại",
                hint: formatPhoneDisplay(item.customerPhoneE164),
                copyValue: localPhone,
                copyLabel: "số điện thoại"
              }
            ]
          : []),
        ...(item.customerZaloName
          ? [
              {
                id: "copy-zalo",
                label: "Sao chép tên Zalo",
                hint: item.customerZaloName,
                copyValue: item.customerZaloName,
                copyLabel: "tên Zalo"
              }
            ]
          : []),
        ...(item.orderCode
          ? [
              {
                id: "copy-order",
                label: "Sao chép mã đơn hàng",
                hint: item.orderCode,
                copyValue: item.orderCode,
                copyLabel: "mã đơn hàng"
              }
            ]
          : []),
        {
          id: "open-profile",
          label: "Mở hồ sơ 360°",
          href: `/customers/${item.customerId}`,
          icon: <UserRound size={14} aria-hidden="true" />,
          dividerBefore: true
        },
        ...(zaloUrl
          ? [
              {
                id: "open-zalo",
                label: "Mở Zalo khách hàng",
                icon: <ExternalLink size={14} aria-hidden="true" />,
                onSelect: () => {
                  window.open(zaloUrl, "_blank", "noopener,noreferrer");
                }
              }
            ]
          : []),
        ...(canWrite
          ? [
              {
                id: "complete-followup",
                label: "Hoàn thành hẹn chăm sóc",
                icon: <CheckCircle2 size={14} aria-hidden="true" />,
                onSelect: () => openComplete(item),
                dividerBefore: true
              }
            ]
          : [])
      ];
      return {
        title: `${item.customerCode} · ${item.customerFullName}`,
        items
      };
    },
    [canWrite, openComplete]
  );

  const columns = useMemo<ColumnDef<FollowUpItem>[]>(
    () => [
      {
        id: "customer",
        header: "Khách hàng",
        cell: ({ row: { original: item } }) => (
          <div className="min-w-[190px] max-w-[270px] space-y-1.5 py-0.5">
            <div className="flex flex-wrap items-center gap-1.5">
              <CopyableText
                variant="inline-hover"
                value={item.customerFullName}
                label="tên khách hàng"
                displayText={
                  <Link
                    href={`/customers/${item.customerId}`}
                    className="font-semibold text-[var(--fg)] transition-colors hover:text-[var(--primary-hover)] hover:underline"
                  >
                    {item.customerFullName}
                  </Link>
                }
              />
              <CopyableText
                variant="code-badge"
                size="xs"
                value={item.customerCode}
                label="mã khách hàng"
              />
            </div>
            <div className="flex flex-wrap items-center gap-1.5">
              {item.isOverdue ? (
                <Badge tone="bad" showDot>
                  <ClockAlert size={11} aria-hidden="true" />
                  <span>Quá hạn</span>
                </Badge>
              ) : (
                <Badge tone="warn" showDot>
                  Đến hạn
                </Badge>
              )}
              <CustomerGroupBadge group={item.customerGroup} isVip={item.customerIsVip} />
              {item.customerContactStatus === "do_not_contact" && (
                <ContactStatusBadge status={item.customerContactStatus} />
              )}
            </div>
          </div>
        )
      },
      {
        id: "contact",
        header: "Liên hệ",
        cell: ({ row: { original: item } }) => {
          const localPhone = toLocalPhone(item.customerPhoneE164);
          const zaloUrl = buildSafeZaloUrl(item.customerPhoneE164);
          return (
            <div className="flex min-w-[150px] flex-col items-start gap-1">
              {localPhone ? (
                <div className="flex flex-wrap items-center gap-1.5">
                  <CopyableText
                    variant="code-badge"
                    size="xs"
                    tone="primary"
                    value={localPhone}
                    displayText={formatPhoneDisplay(item.customerPhoneE164)}
                    label="số điện thoại"
                  />
                  {zaloUrl && (
                    <a
                      href={zaloUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      aria-label={`Mở Zalo ${localPhone}`}
                      className="inline-flex h-6 items-center gap-1 rounded-[var(--radius-sm)] border border-[var(--border)] bg-[var(--bg)] px-1.5 text-[11px] font-medium text-[var(--fg-2)] transition-colors hover:bg-[var(--accent)] hover:text-[var(--fg)]"
                    >
                      <ExternalLink size={11} aria-hidden="true" />
                      <span>Zalo</span>
                    </a>
                  )}
                </div>
              ) : (
                <span className="text-xs text-[var(--muted)]">Chưa có SĐT</span>
              )}
              {item.customerZaloName && (
                <CopyableText
                  variant="inline-hover"
                  size="xs"
                  value={item.customerZaloName}
                  label="tên Zalo"
                  displayText={
                    <span className="text-xs text-[var(--fg-2)]">
                      Zalo: {item.customerZaloName}
                    </span>
                  }
                />
              )}
            </div>
          );
        }
      },
      {
        id: "content",
        header: "Nội dung & Kênh",
        cell: ({ row: { original: item } }) => (
          <div className="min-w-[220px] max-w-[380px] space-y-1.5 py-0.5">
            <div className="flex flex-wrap items-center gap-1">
              <Badge tone="neu">
                {interactionChannelLabels[item.channel] ?? item.channel}
              </Badge>
              <Badge tone="neu">
                {interactionKindLabels[item.kind] ?? item.kind}
              </Badge>
              {item.orderCode && (
                <CopyableText
                  variant="code-badge"
                  size="xs"
                  value={item.orderCode}
                  displayText={`Đơn: ${item.orderCode}`}
                  label="mã đơn hàng"
                />
              )}
            </div>
            <p className="line-clamp-3 whitespace-pre-wrap break-words text-[13px] leading-snug text-[var(--fg)]">
              {item.content}
            </p>
            <p className="text-[11.5px] text-[var(--muted)] tabular-nums">
              Ghi nhận: {formatVnDateTime(item.occurredAt)}
              {item.staffDisplayName ? ` · ${item.staffDisplayName}` : ""}
            </p>
            {item.customerContactStatus === "do_not_contact" && (
              <p className="text-[11.5px] font-medium text-[var(--warn-fg)]" role="note">
                Lưu ý DNC: chỉ liên hệ phục vụ đơn hàng/dịch vụ, không gửi tin tiếp thị.
              </p>
            )}
          </div>
        )
      },
      {
        id: "followUpAt",
        header: "Hẹn lúc (VN)",
        cell: ({ row: { original: item } }) => (
          <div className="whitespace-nowrap text-xs tabular-nums">
            <strong
              className={
                item.isOverdue
                  ? "font-semibold text-[var(--bad-fg)]"
                  : "font-semibold text-[var(--fg)]"
              }
            >
              {formatVnDateTime(item.followUpAt)}
            </strong>
          </div>
        )
      },
      {
        id: "actions",
        header: "Thao tác",
        enableHiding: false,
        meta: { align: "right" as const },
        cell: ({ row: { original: item } }) => (
          <div className="flex items-center justify-end gap-1.5">
            {canWrite && (
              <Button variant="primary" size="sm" onClick={() => openComplete(item)}>
                <CheckCircle2 size={13} aria-hidden="true" />
                <span>Hoàn thành</span>
              </Button>
            )}
            <Link
              className={buttonClassName({ variant: "outline", size: "sm" })}
              href={`/customers/${item.customerId}`}
            >
              Hồ sơ 360°
            </Link>
          </div>
        )
      }
    ],
    [canWrite, openComplete]
  );

  return (
    <section className="min-w-0 space-y-3" aria-label="Hàng đợi hẹn chăm sóc">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <SegmentedTabs
          items={DUE_TAB_ITEMS}
          value={due}
          onChange={(next) => {
            setDue(next as FollowUpDueMode);
            setPagination((prev) => ({ ...prev, pageIndex: 0 }));
            setCompletingItem(null);
          }}
          ariaLabel="Lọc hạn chăm sóc"
        />
        <p className="text-xs text-[var(--muted)]">
          Theo múi giờ Việt Nam (UTC+7), ưu tiên lịch hẹn quá hạn hiển thị trước.
        </p>
      </div>

      <DataTable<FollowUpItem>
        caption="Danh sách hẹn chăm sóc khách hàng"
        data={followUpsQuery.data?.items ?? []}
        columns={columns}
        totalItems={Number(followUpsQuery.data?.totalItems ?? 0)}
        pagination={pagination}
        onPaginationChange={setPagination}
        loading={followUpsQuery.isPending}
        fetching={followUpsQuery.isFetching && !followUpsQuery.isPending}
        error={followUpsQuery.error}
        onRetry={() => void followUpsQuery.refetch()}
        onRefresh={() => void followUpsQuery.refetch()}
        getRowId={(row) => row.interactionId}
        showRowNumbers={true}
        enableColumnVisibility={true}
        columnLabels={FOLLOWUP_COLUMN_LABELS}
        getRowContextMenu={getRowContextMenu}
        itemUnitLabel="lịch hẹn"
        emptyMessage={`Không có lịch hẹn chăm sóc nào trong khung thời gian "${followUpDueLabels[due]}".`}
        renderMobileCard={(item, meta) => {
          const localPhone = toLocalPhone(item.customerPhoneE164);
          const zaloUrl = buildSafeZaloUrl(item.customerPhoneE164);
          return (
            <div className="min-w-0 space-y-2.5">
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0 flex-1 space-y-1">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <CopyableText
                      variant="inline-hover"
                      value={item.customerFullName}
                      label="tên khách hàng"
                      displayText={
                        <Link
                          href={`/customers/${item.customerId}`}
                          className="text-[14px] font-semibold text-[var(--fg)] hover:text-[var(--primary-hover)]"
                        >
                          {item.customerFullName}
                        </Link>
                      }
                    />
                    <CopyableText
                      variant="code-badge"
                      size="xs"
                      value={item.customerCode}
                      label="mã khách hàng"
                    />
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5">
                    {item.isOverdue ? (
                      <Badge tone="bad" showDot>Quá hạn</Badge>
                    ) : (
                      <Badge tone="warn" showDot>Đến hạn</Badge>
                    )}
                    <CustomerGroupBadge group={item.customerGroup} isVip={item.customerIsVip} />
                    {item.customerContactStatus === "do_not_contact" && (
                      <ContactStatusBadge status={item.customerContactStatus} />
                    )}
                  </div>
                </div>

                {meta.openContextMenu && (
                  <RowContextMenuButton
                    ariaLabel={`Sao chép & thao tác cho ${item.customerFullName}`}
                    onOpen={meta.openContextMenu}
                  />
                )}
              </div>

              <div className="text-xs tabular-nums">
                <span className="text-[var(--muted)]">Hẹn lúc (VN): </span>
                <strong
                  className={
                    item.isOverdue
                      ? "font-semibold text-[var(--bad-fg)]"
                      : "font-semibold text-[var(--fg)]"
                  }
                >
                  {formatVnDateTime(item.followUpAt)}
                </strong>
              </div>

              <div className="flex flex-wrap items-center gap-2 text-xs">
                {localPhone ? (
                  <>
                    <CopyableText
                      variant="code-badge"
                      size="xs"
                      tone="primary"
                      value={localPhone}
                      displayText={formatPhoneDisplay(item.customerPhoneE164)}
                      label="số điện thoại"
                    />
                    {zaloUrl && (
                      <a
                        href={zaloUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className={buttonClassName({ variant: "outline", size: "sm" })}
                      >
                        <ExternalLink size={12} aria-hidden="true" />
                        <span>Mở Zalo</span>
                      </a>
                    )}
                  </>
                ) : (
                  <span className="text-[var(--muted)]">Chưa có SĐT</span>
                )}
                {item.customerZaloName && (
                  <CopyableText
                    variant="inline-hover"
                    size="xs"
                    value={item.customerZaloName}
                    label="tên Zalo"
                    displayText={<span>Zalo: {item.customerZaloName}</span>}
                  />
                )}
              </div>

              {item.customerContactStatus === "do_not_contact" && (
                <Alert tone="warn" role="status">
                  Khách đang bật trạng thái Không liên hệ (DNC) — chỉ liên hệ phục vụ đơn hàng/dịch vụ.
                </Alert>
              )}

              <div className="space-y-1 rounded-[var(--radius-md)] border border-[var(--border-soft)] bg-[var(--canvas)] p-2.5 text-xs">
                <div className="flex flex-wrap items-center gap-1">
                  <Badge tone="neu">
                    {interactionChannelLabels[item.channel] ?? item.channel}
                  </Badge>
                  <Badge tone="neu">
                    {interactionKindLabels[item.kind] ?? item.kind}
                  </Badge>
                  {item.orderCode && (
                    <CopyableText
                      variant="code-badge"
                      size="xs"
                      value={item.orderCode}
                      displayText={`Đơn: ${item.orderCode}`}
                      label="mã đơn hàng"
                    />
                  )}
                </div>
                <p className="whitespace-pre-wrap break-words text-[13px] text-[var(--fg)]">
                  {item.content}
                </p>
                <p className="text-[11px] text-[var(--muted)] tabular-nums">
                  Ghi nhận lúc {formatVnDateTime(item.occurredAt)}
                  {item.staffDisplayName ? ` bởi ${item.staffDisplayName}` : ""}
                </p>
              </div>

              <div className="flex flex-wrap items-center justify-end gap-2 border-t border-[var(--border-soft)] pt-2">
                <Link
                  className={buttonClassName({ variant: "outline", size: "sm" })}
                  href={`/customers/${item.customerId}`}
                >
                  Hồ sơ 360°
                </Link>
                {canWrite && (
                  <Button variant="primary" size="sm" onClick={() => openComplete(item)}>
                    <CheckCircle2 size={13} aria-hidden="true" />
                    <span>Hoàn thành hẹn</span>
                  </Button>
                )}
              </div>
            </div>
          );
        }}
      />

      <Modal
        open={Boolean(completingItem)}
        onOpenChange={(nextOpen) => {
          if (!nextOpen) closeComplete();
        }}
        size="md"
        title="Hoàn thành lịch hẹn chăm sóc"
        subtitle={
          completingItem
            ? `${completingItem.customerFullName} (${completingItem.customerCode}) · Hẹn lúc ${formatVnDateTime(completingItem.followUpAt)}`
            : undefined
        }
        footer={
          <>
            <Button
              variant="outline"
              size="md"
              disabled={submitPending}
              onClick={closeComplete}
            >
              Hủy
            </Button>
            <Button
              type="submit"
              form="followup-complete-form"
              variant="primary"
              size="md"
              disabled={submitPending}
            >
              {submitPending ? (
                <Loader2 size={14} aria-hidden="true" className="animate-spin" />
              ) : (
                <CheckCircle2 size={14} aria-hidden="true" />
              )}
              <span>{submitPending ? "Đang lưu…" : "Xác nhận hoàn thành"}</span>
            </Button>
          </>
        }
      >
        <form
          id="followup-complete-form"
          onSubmit={(event) => void handleComplete(event)}
          noValidate
          className="min-w-0 space-y-3"
        >
          <FormErrorBanner error={submitError} />
          <FormField
            id="followup-complete-result"
            label="Kết quả chăm sóc"
            required
            error={resultError ?? undefined}
          >
            <Textarea
              id="followup-complete-result"
              rows={3}
              maxLength={4000}
              disabled={submitPending}
              invalid={Boolean(resultError)}
              value={resultText}
              onChange={(e) => {
                setResultText(e.target.value);
                if (resultError) setResultError(null);
              }}
              placeholder="Ví dụ: Đã gọi Zalo, khách hẹn cuối tuần ghé xem ấm mới…"
            />
          </FormField>
        </form>
      </Modal>
    </section>
  );
}
