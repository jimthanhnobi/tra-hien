"use client";

import { useMemo, useRef, useState } from "react";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import {
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Loader2,
  Lock,
  MessageSquarePlus,
  Pencil
} from "lucide-react";
import {
  CustomersApi,
  customerInteractionsKey,
  customerOrdersKey,
  type CustomerInteraction
} from "../../lib/customers-api";
import {
  buildCreateInteractionPayload,
  buildPatchInteractionPayload,
  canCompleteFollowUp,
  canEditInteraction,
  formatVnDateTime,
  interactionChannelLabels,
  interactionChannels,
  interactionKindLabels,
  manualInteractionKinds,
  toVnDateTimeLocal,
  validateFollowUpResult,
  type InteractionChannel,
  type InteractionFormDraft,
  type InteractionFormErrors,
  type ManualInteractionKind
} from "../../lib/customers-forms";
import { useAdmin } from "../providers";
import {
  Badge,
  Button,
  CopyableText,
  DateTimePicker,
  EmptyState,
  FormErrorBanner,
  FormField,
  InlineLoading,
  Modal,
  SectionCard,
  SectionCardBody,
  SectionCardFooter,
  SectionCardHeader,
  Select,
  Textarea,
  useToast,
  type SelectOption
} from "../ui/index";

const emptyInteractionDraft: InteractionFormDraft = {
  channel: "zalo_personal",
  kind: "consultation",
  content: "",
  occurredAt: "",
  followUpAt: "",
  orderId: ""
};

const CHANNEL_OPTIONS: readonly SelectOption[] = interactionChannels.map((ch) => ({
  value: ch,
  label: interactionChannelLabels[ch]
}));

const MANUAL_KIND_OPTIONS: readonly SelectOption[] = manualInteractionKinds.map((k) => ({
  value: k,
  label: interactionKindLabels[k]
}));

const PAGE_SIZE_OPTIONS: readonly SelectOption[] = [10, 20, 50, 100].map((size) => ({
  value: String(size),
  label: String(size)
}));

function draftFromInteraction(item: CustomerInteraction): InteractionFormDraft {
  const safeKind: ManualInteractionKind = manualInteractionKinds.includes(
    item.kind as ManualInteractionKind
  )
    ? (item.kind as ManualInteractionKind)
    : "note";
  return {
    channel: item.channel,
    kind: safeKind,
    content: item.content,
    occurredAt: toVnDateTimeLocal(item.occurredAt),
    followUpAt: toVnDateTimeLocal(item.followUpAt),
    orderId: item.orderId ?? ""
  };
}

export function CustomerInteractionsPanel({
  customerId,
  canEdit,
  onMutated
}: {
  customerId: string;
  canEdit: boolean;
  onMutated: () => Promise<void>;
}) {
  const { api: admin } = useAdmin();
  const api = useMemo(() => new CustomersApi(admin), [admin]);
  const toast = useToast();

  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(20);

  const [formMode, setFormMode] = useState<"closed" | "create" | "edit">("closed");
  const [editingItem, setEditingItem] = useState<CustomerInteraction | null>(null);
  const [draft, setDraft] = useState<InteractionFormDraft>(emptyInteractionDraft);
  const [fieldErrors, setFieldErrors] = useState<InteractionFormErrors>({});
  const [formServerError, setFormServerError] = useState<unknown>();

  const [completingItem, setCompletingItem] = useState<CustomerInteraction | null>(null);
  const [followUpResult, setFollowUpResult] = useState("");
  const [followUpResultError, setFollowUpResultError] = useState<string | null>(null);
  const [completeServerError, setCompleteServerError] = useState<unknown>();

  const [pending, setPending] = useState(false);
  const busy = useRef(false);

  const formOpen = canEdit && formMode !== "closed";

  const interactionsQuery = useQuery({
    queryKey: [...customerInteractionsKey(customerId), { page, pageSize }],
    queryFn: ({ signal }) => api.listInteractions(customerId, { page, pageSize }, signal),
    placeholderData: keepPreviousData,
    staleTime: 15_000,
    refetchOnWindowFocus: false
  });

  // Load recent customer orders only when the editor opens create/edit modal to pick an optional linked order.
  const ordersForSelectQuery = useQuery({
    queryKey: [...customerOrdersKey(customerId), { page: 1, pageSize: 20 }],
    queryFn: ({ signal }) => api.listOrders(customerId, { page: 1, pageSize: 20 }, signal),
    enabled: formOpen,
    staleTime: 60_000,
    refetchOnWindowFocus: false
  });

  const items = interactionsQuery.data?.items ?? [];
  const totalItems = Number(interactionsQuery.data?.totalItems ?? 0);
  const totalPages = Math.max(1, Math.ceil(totalItems / pageSize));
  const selectableOrders = useMemo(
    () => ordersForSelectQuery.data?.items ?? [],
    [ordersForSelectQuery.data]
  );

  const orderOptions = useMemo<SelectOption[]>(() => {
    const opts: SelectOption[] = [{ value: "", label: "Không gắn đơn hàng" }];
    if (
      formMode === "edit" &&
      editingItem?.orderId &&
      !selectableOrders.some((o) => o.id === editingItem.orderId)
    ) {
      opts.push({
        value: editingItem.orderId,
        label: editingItem.orderCode ?? editingItem.orderId
      });
    }
    for (const ord of selectableOrders) {
      opts.push({
        value: ord.id,
        label: `${ord.code} (${formatVnDateTime(ord.placedAt)})`,
        keywords: ord.code
      });
    }
    return opts;
  }, [formMode, editingItem, selectableOrders]);

  function openCreate() {
    setFormMode("create");
    setEditingItem(null);
    setDraft(emptyInteractionDraft);
    setFieldErrors({});
    setFormServerError(undefined);
  }

  function openEdit(item: CustomerInteraction) {
    if (!canEditInteraction(item)) return;
    setFormMode("edit");
    setEditingItem(item);
    setDraft(draftFromInteraction(item));
    setFieldErrors({});
    setFormServerError(undefined);
  }

  function closeForm() {
    if (pending) return;
    setFormMode("closed");
    setEditingItem(null);
    setFieldErrors({});
    setFormServerError(undefined);
  }

  function openComplete(item: CustomerInteraction) {
    setCompletingItem(item);
    setFollowUpResult("");
    setFollowUpResultError(null);
    setCompleteServerError(undefined);
  }

  function closeComplete() {
    if (pending) return;
    setCompletingItem(null);
    setFollowUpResult("");
    setFollowUpResultError(null);
    setCompleteServerError(undefined);
  }

  async function handleSubmitForm(event: React.FormEvent) {
    event.preventDefault();
    if (busy.current) return;
    setFormServerError(undefined);

    if (formMode === "create") {
      const { payload, errors } = buildCreateInteractionPayload(draft);
      if (errors || !payload) {
        setFieldErrors(errors ?? {});
        return;
      }
      setFieldErrors({});
      busy.current = true;
      setPending(true);
      try {
        await api.createInteraction(customerId, payload);
        setFormMode("closed");
        setDraft(emptyInteractionDraft);
        setPage(1);
        toast.success("Đã ghi nhận tương tác mới");
        await onMutated();
        await interactionsQuery.refetch();
      } catch (error) {
        setFormServerError(error);
      } finally {
        busy.current = false;
        setPending(false);
      }
      return;
    }

    if (formMode === "edit" && editingItem) {
      const { payload, errors } = buildPatchInteractionPayload(editingItem, draft);
      if (errors || !payload) {
        setFieldErrors(errors ?? {});
        return;
      }
      setFieldErrors({});
      busy.current = true;
      setPending(true);
      try {
        await api.patchInteraction(customerId, editingItem.id, payload);
        setFormMode("closed");
        setEditingItem(null);
        toast.success("Đã cập nhật tương tác");
        await onMutated();
        await interactionsQuery.refetch();
      } catch (error) {
        setFormServerError(error);
      } finally {
        busy.current = false;
        setPending(false);
      }
    }
  }

  async function handleComplete(event: React.FormEvent) {
    event.preventDefault();
    if (busy.current || !completingItem) return;
    const validation = validateFollowUpResult(followUpResult);
    if (validation) {
      setFollowUpResultError(validation);
      return;
    }
    setFollowUpResultError(null);
    setCompleteServerError(undefined);
    busy.current = true;
    setPending(true);
    try {
      await api.completeFollowUp(customerId, completingItem.id, {
        result: followUpResult.trim()
      });
      setCompletingItem(null);
      setFollowUpResult("");
      toast.success("Đã hoàn thành lịch hẹn chăm sóc");
      await onMutated();
      await interactionsQuery.refetch();
    } catch (error) {
      setCompleteServerError(error);
    } finally {
      busy.current = false;
      setPending(false);
    }
  }

  const isEdit = formMode === "edit";
  const followUpLocked = isEdit && editingItem?.followUpDoneAt !== null;

  return (
    <div className="min-w-0 space-y-4">
      <SectionCard>
        <SectionCardHeader>
          <div className="min-w-0">
            <h2 className="text-[15px] font-semibold text-[var(--fg)]">
              Lịch sử tương tác &amp; hẹn chăm sóc ({totalItems})
            </h2>
            <p className="text-xs text-[var(--muted)]">
              Mọi mốc thời gian hiển thị theo giờ Việt Nam (Asia/Ho_Chi_Minh). Tương tác chiến dịch được hệ thống ghi tự động và chỉ đọc.
            </p>
          </div>
          {canEdit && (
            <Button variant="primary" size="sm" onClick={openCreate}>
              <MessageSquarePlus size={14} aria-hidden="true" />
              <span>Ghi tương tác mới</span>
            </Button>
          )}
        </SectionCardHeader>

        <SectionCardBody className="space-y-3">
          {interactionsQuery.isPending ? (
            <InlineLoading label="Đang tải lịch sử tương tác…" />
          ) : interactionsQuery.isError ? (
            <FormErrorBanner
              error={interactionsQuery.error}
              onReload={() => void interactionsQuery.refetch()}
              reloadLabel="Thử tải lại"
            />
          ) : items.length === 0 ? (
            <EmptyState
              icon={<MessageSquarePlus size={22} aria-hidden="true" />}
              title="Chưa có lịch sử tương tác"
              description="Ghi nhận cuộc gọi, tin nhắn Zalo hoặc hẹn chăm sóc để đội ngũ cùng nắm bối cảnh khách hàng."
              action={
                canEdit ? (
                  <Button variant="outline" size="sm" onClick={openCreate}>
                    <MessageSquarePlus size={14} aria-hidden="true" />
                    <span>Ghi tương tác đầu tiên</span>
                  </Button>
                ) : undefined
              }
            />
          ) : (
            <ol
              className={`space-y-3 transition-opacity ${
                interactionsQuery.isFetching ? "opacity-60" : ""
              }`}
              aria-label="Dòng thời gian tương tác khách hàng"
            >
              {items.map((item) => {
                const isCampaign = !canEditInteraction(item);
                const followUpPending = canCompleteFollowUp(item);

                return (
                  <li
                    key={item.id}
                    className={`rounded-[var(--radius)] border p-3.5 ${
                      isCampaign
                        ? "border-[#f2d080]/80 bg-[var(--warn-bg)]/25"
                        : "border-[var(--border)] bg-[var(--bg)]"
                    }`}
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <Badge tone={isCampaign ? "warn" : "ok"} showDot>
                          {interactionKindLabels[item.kind] ?? item.kind}
                        </Badge>
                        <Badge tone="neu">
                          {interactionChannelLabels[item.channel] ?? item.channel}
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
                      <span className="text-xs text-[var(--muted)] tabular-nums">
                        {formatVnDateTime(item.occurredAt)}
                        {item.staffDisplayName ? ` · ${item.staffDisplayName}` : ""}
                      </span>
                    </div>

                    <p className="mt-2.5 whitespace-pre-wrap break-words text-[13.5px] leading-relaxed text-[var(--fg)]">
                      {item.content}
                    </p>

                    {item.followUpAt && (
                      <div
                        className={`mt-3 rounded-[var(--radius-md)] border px-3 py-2 text-xs ${
                          item.followUpDoneAt
                            ? "border-[var(--primary-border)] bg-[var(--ok-bg)]/60 text-[var(--ok-fg)]"
                            : "border-[#f2d080] bg-[var(--warn-bg)]/70 text-[var(--warn-fg)]"
                        }`}
                      >
                        <div className="flex flex-wrap items-center gap-2">
                          <Badge tone={item.followUpDoneAt ? "ok" : "warn"} showDot>
                            {item.followUpDoneAt ? "Đã hoàn thành hẹn" : "Đang hẹn chăm sóc"}
                          </Badge>
                          <span className="tabular-nums">
                            Hẹn lúc: <strong>{formatVnDateTime(item.followUpAt)}</strong>
                          </span>
                        </div>
                        {item.followUpDoneAt && (
                          <p className="mt-1.5 text-[12px] leading-relaxed text-[var(--fg-2)]">
                            Hoàn thành lúc {formatVnDateTime(item.followUpDoneAt)}
                            {item.followUpResult ? ` — Kết quả: ${item.followUpResult}` : ""}
                          </p>
                        )}
                      </div>
                    )}

                    {isCampaign && (
                      <p className="mt-2.5 inline-flex items-center gap-1.5 text-xs text-[var(--muted)]">
                        <Lock size={13} aria-hidden="true" />
                        <span>Tương tác chiến dịch tự động — không chỉnh sửa nội dung</span>
                      </p>
                    )}

                    {canEdit && (!isCampaign || followUpPending) && (
                      <div className="mt-3 flex flex-wrap items-center gap-2 border-t border-[var(--border-soft)] pt-2.5">
                        {!isCampaign && (
                          <Button
                            variant="outline"
                            size="sm"
                            onClick={() => openEdit(item)}
                          >
                            <Pencil size={13} aria-hidden="true" />
                            <span>Chỉnh sửa</span>
                          </Button>
                        )}
                        {followUpPending && (
                          <Button
                            variant="primary"
                            size="sm"
                            onClick={() => openComplete(item)}
                          >
                            <CheckCircle2 size={14} aria-hidden="true" />
                            <span>Hoàn thành hẹn</span>
                          </Button>
                        )}
                      </div>
                    )}
                  </li>
                );
              })}
            </ol>
          )}
        </SectionCardBody>

        {totalItems > 0 && (totalPages > 1 || pageSize !== 20) && (
          <SectionCardFooter className="text-xs">
            <p role="status" className="text-[var(--muted)] tabular-nums">
              Trang {page} / {totalPages} · {totalItems} tương tác
            </p>
            <div className="flex flex-wrap items-center gap-3">
              <div className="inline-flex items-center gap-1.5 font-medium text-[var(--fg)]">
                <span className="whitespace-nowrap">Mỗi trang</span>
                <div className="w-[74px] shrink-0">
                  <Select
                    size="sm"
                    searchable={false}
                    align="end"
                    ariaLabel="Số tương tác mỗi trang"
                    value={String(pageSize)}
                    options={PAGE_SIZE_OPTIONS}
                    onValueChange={(next) => {
                      setPageSize(Number(next));
                      setPage(1);
                    }}
                  />
                </div>
              </div>
              <div className="flex items-center gap-1.5">
                <Button
                  variant="outline"
                  size="sm"
                  disabled={page <= 1}
                  onClick={() => setPage((prev) => Math.max(1, prev - 1))}
                >
                  <ChevronLeft size={14} aria-hidden="true" />
                  <span>Trước</span>
                </Button>
                <Button
                  variant="outline"
                  size="sm"
                  disabled={page >= totalPages}
                  onClick={() => setPage((prev) => Math.min(totalPages, prev + 1))}
                >
                  <span>Sau</span>
                  <ChevronRight size={14} aria-hidden="true" />
                </Button>
              </div>
            </div>
          </SectionCardFooter>
        )}
      </SectionCard>

      <Modal
        open={formOpen}
        onOpenChange={(nextOpen) => {
          if (!nextOpen) closeForm();
        }}
        size="lg"
        title={formMode === "create" ? "Ghi nhận tương tác mới" : "Chỉnh sửa tương tác"}
        subtitle="Mọi mốc thời gian sử dụng giờ Việt Nam (UTC+7)."
        footer={
          <>
            <Button variant="outline" size="md" disabled={pending} onClick={closeForm}>
              Hủy
            </Button>
            <Button
              type="submit"
              form="customer-interaction-form"
              variant="primary"
              size="md"
              disabled={pending}
            >
              {pending && <Loader2 size={14} aria-hidden="true" className="animate-spin" />}
              <span>
                {pending
                  ? "Đang lưu…"
                  : formMode === "create"
                    ? "Lưu tương tác"
                    : "Lưu thay đổi"}
              </span>
            </Button>
          </>
        }
      >
        <form
          id="customer-interaction-form"
          onSubmit={(event) => void handleSubmitForm(event)}
          noValidate
          className="min-w-0 space-y-4"
        >
          <FormErrorBanner error={formServerError} />

          <div className="grid min-w-0 grid-cols-1 gap-4 sm:grid-cols-2">
            <FormField id="ix-channel" label="Kênh liên hệ" required>
              <Select
                id="ix-channel"
                searchable={false}
                disabled={pending}
                ariaLabel="Kênh liên hệ"
                value={draft.channel}
                options={CHANNEL_OPTIONS}
                onValueChange={(next) =>
                  setDraft((prev) => ({ ...prev, channel: next as InteractionChannel }))
                }
              />
            </FormField>

            <FormField id="ix-kind" label="Loại tương tác" required>
              <Select
                id="ix-kind"
                searchable={false}
                disabled={pending}
                ariaLabel="Loại tương tác"
                value={draft.kind}
                options={MANUAL_KIND_OPTIONS}
                onValueChange={(next) =>
                  setDraft((prev) => ({ ...prev, kind: next as ManualInteractionKind }))
                }
              />
            </FormField>

            <FormField
              id="ix-occurred"
              label={
                formMode === "create"
                  ? "Thời điểm tương tác (để trống = hiện tại)"
                  : "Thời điểm tương tác (giờ VN)"
              }
              error={fieldErrors.occurredAt}
            >
              <DateTimePicker
                id="ix-occurred"
                clearable={!isEdit}
                disabled={pending}
                invalid={Boolean(fieldErrors.occurredAt)}
                ariaLabel="Thời điểm tương tác"
                ariaDescribedBy={fieldErrors.occurredAt ? "ix-occurred-error" : undefined}
                value={draft.occurredAt}
                onValueChange={(next) => setDraft((prev) => ({ ...prev, occurredAt: next }))}
              />
            </FormField>

            <FormField
              id="ix-followup"
              label="Hẹn chăm sóc lại (giờ VN, tùy chọn)"
              hint={
                followUpLocked
                  ? "Lịch hẹn đã hoàn thành — không thể thay đổi thời điểm hẹn."
                  : undefined
              }
              error={fieldErrors.followUpAt}
            >
              <DateTimePicker
                id="ix-followup"
                clearable
                align="end"
                disabled={pending || followUpLocked}
                invalid={Boolean(fieldErrors.followUpAt)}
                ariaLabel="Hẹn chăm sóc lại"
                ariaDescribedBy={
                  [
                    followUpLocked ? "ix-followup-hint" : null,
                    fieldErrors.followUpAt ? "ix-followup-error" : null
                  ]
                    .filter(Boolean)
                    .join(" ") || undefined
                }
                value={draft.followUpAt}
                onValueChange={(next) => setDraft((prev) => ({ ...prev, followUpAt: next }))}
              />
            </FormField>
          </div>

          <FormField
            id="ix-order"
            label="Đơn hàng liên kết (tùy chọn)"
            error={fieldErrors.orderId}
          >
            <Select
              id="ix-order"
              searchable="auto"
              searchPlaceholder="Tìm mã đơn hàng…"
              disabled={pending}
              invalid={Boolean(fieldErrors.orderId)}
              ariaLabel="Đơn hàng liên kết"
              value={draft.orderId}
              options={orderOptions}
              onValueChange={(next) => setDraft((prev) => ({ ...prev, orderId: next }))}
            />
          </FormField>

          <FormField
            id="ix-content"
            label="Nội dung trao đổi"
            required
            error={fieldErrors.content}
          >
            <Textarea
              id="ix-content"
              rows={4}
              maxLength={4000}
              required
              disabled={pending}
              invalid={Boolean(fieldErrors.content)}
              value={draft.content}
              onChange={(e) => setDraft((prev) => ({ ...prev, content: e.target.value }))}
              placeholder="Ghi ngắn gọn nhu cầu khách, mẫu ấm/trà đang quan tâm, cam kết gọi lại…"
            />
          </FormField>
        </form>
      </Modal>

      <Modal
        open={Boolean(completingItem)}
        onOpenChange={(nextOpen) => {
          if (!nextOpen) closeComplete();
        }}
        size="md"
        title="Hoàn thành lịch hẹn chăm sóc"
        subtitle={
          completingItem?.followUpAt
            ? `Lịch hẹn lúc ${formatVnDateTime(completingItem.followUpAt)}`
            : undefined
        }
        footer={
          <>
            <Button variant="outline" size="md" disabled={pending} onClick={closeComplete}>
              Hủy
            </Button>
            <Button
              type="submit"
              form="ix-complete-followup-form"
              variant="primary"
              size="md"
              disabled={pending}
            >
              {pending ? (
                <Loader2 size={14} aria-hidden="true" className="animate-spin" />
              ) : (
                <CheckCircle2 size={14} aria-hidden="true" />
              )}
              <span>{pending ? "Đang lưu…" : "Xác nhận hoàn thành"}</span>
            </Button>
          </>
        }
      >
        <form
          id="ix-complete-followup-form"
          onSubmit={(event) => void handleComplete(event)}
          noValidate
          className="min-w-0 space-y-3"
        >
          <FormErrorBanner error={completeServerError} />
          <FormField
            id="ix-complete-result"
            label="Kết quả chăm sóc"
            required
            error={followUpResultError ?? undefined}
          >
            <Textarea
              id="ix-complete-result"
              rows={3}
              maxLength={4000}
              disabled={pending}
              invalid={Boolean(followUpResultError)}
              value={followUpResult}
              onChange={(e) => {
                setFollowUpResult(e.target.value);
                if (followUpResultError) setFollowUpResultError(null);
              }}
              placeholder="Nhập kết quả trao đổi với khách…"
            />
          </FormField>
        </form>
      </Modal>
    </div>
  );
}
