"use client";

import { useCallback, useMemo, useState } from "react";
import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { ColumnDef } from "@tanstack/react-table";
import { Check, Eye, Lock, Package, Pencil, Plus, Users } from "lucide-react";
import { isConcurrencyConflict, type Auth } from "../../lib/api";
import { cn } from "../../lib/cn";
import {
  allowedNextCampaignStatuses,
  buildCampaignFilterPayload,
  CAMPAIGN_KINDS,
  CAMPAIGN_STATUSES,
  campaignKindLabel,
  campaignStatusLabel,
  exclusionReasonLabel,
  formatVietnamDateTime,
  isTerminalCampaignStatus,
  MarketingApi,
  marketingQueryKeys,
  TRACKING_CHANNELS,
  trackingChannelLabel,
  validateCampaignForm,
  type CampaignAudienceFilterDraft,
  type CampaignDetailView,
  type CampaignFormValues,
  type CampaignKind,
  type CampaignPage,
  type CampaignRecipientPage,
  type CampaignRecipientPreviewView,
  type CampaignStatus,
  type CampaignSummaryView,
  type TrackingChannel
} from "../../lib/marketing-api";
import { ProductsApi } from "../../lib/products-api";
import { CustomersApi, customerTagsKey } from "../../lib/customers-api";
import { keepListWarm } from "../../lib/query-cache";
import { useAdmin } from "../providers";
import {
  Alert,
  Badge,
  Button,
  CAMPAIGN_STATUS_BADGE,
  ConfirmDialog,
  CopyableText,
  CUSTOMER_GROUP_BADGE,
  DataTable,
  DateTimePicker,
  FormErrorBanner,
  FormField,
  InlineLoading,
  PanelLoading,
  Input,
  Modal,
  paginationParams,
  RowContextMenuButton,
  SectionCard,
  SectionCardBody,
  SectionCardHeader,
  Select,
  StatusBadge,
  Textarea,
  useToast,
  type RowContextMenuItem,
  type SelectOption
} from "../ui/index";
import { CampaignMetricsPanel } from "./campaign-metrics-panel";
import { ManualSendPanel } from "./manual-send-panel";

const CUSTOMER_GROUP_OPTIONS = [
  { value: "retail", label: "Khách lẻ" },
  { value: "wholesale", label: "Khách sỉ" },
  { value: "reseller", label: "Đại lý / Cộng tác viên" }
] as const;

const CAMPAIGN_STATUS_FILTER_OPTIONS: readonly SelectOption[] = [
  { value: "", label: "Tất cả trạng thái" },
  ...CAMPAIGN_STATUSES.map((item) => ({ value: item.value, label: item.label }))
];

const CAMPAIGN_KIND_FILTER_OPTIONS: readonly SelectOption[] = [
  { value: "", label: "Tất cả loại chiến dịch" },
  ...CAMPAIGN_KINDS.map((item) => ({ value: item.value, label: item.label }))
];

const CAMPAIGN_CHANNEL_FILTER_OPTIONS: readonly SelectOption[] = [
  { value: "", label: "Tất cả kênh" },
  ...TRACKING_CHANNELS.map((item) => ({ value: item.value, label: item.label }))
];

const CAMPAIGN_KIND_FORM_OPTIONS: readonly SelectOption[] = CAMPAIGN_KINDS.map((item) => ({
  value: item.value,
  label: item.label
}));

const CAMPAIGN_CHANNEL_FORM_OPTIONS: readonly SelectOption[] = TRACKING_CHANNELS.map((item) => ({
  value: item.value,
  label: item.label
}));

const VIP_FILTER_OPTIONS: readonly SelectOption[] = [
  { value: "", label: "Tất cả khách hàng" },
  { value: "true", label: "Chỉ khách VIP" },
  { value: "false", label: "Không phải VIP" }
];

function emptyCampaignForm(): CampaignFormValues {
  return {
    code: "",
    name: "",
    kind: "new_arrival",
    channel: "zalo_personal",
    landingPath: "/",
    messageTemplate: "Chào {ten}, Trà Tâm Giao vừa về {san_pham}. Mời bạn xem chi tiết tại {link}",
    startsAt: "",
    endsAt: "",
    budgetVnd: ""
  };
}

function emptyFilterDraft(): CampaignAudienceFilterDraft {
  return {
    customerGroups: [],
    vipFilter: "",
    tagIds: [],
    purchasedWithinDays: "",
    notPurchasedForDays: "",
    minLtvVnd: "",
    maxLtvVnd: ""
  };
}

function toDatetimeLocalValue(iso: string | null | undefined): string {
  if (!iso) return "";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

function formFromCampaign(detail: CampaignDetailView): CampaignFormValues {
  return {
    code: detail.code,
    name: detail.name,
    kind: detail.kind as CampaignKind,
    channel: detail.channel as TrackingChannel,
    landingPath: detail.landingPath ?? "",
    messageTemplate: detail.messageTemplate ?? "",
    startsAt: toDatetimeLocalValue(detail.startsAt),
    endsAt: toDatetimeLocalValue(detail.endsAt),
    budgetVnd: detail.budgetVnd != null ? String(detail.budgetVnd) : ""
  };
}

function formatVnd(amount: number | null | undefined): string {
  if (amount == null) return "Chưa đặt";
  return `${Number(amount).toLocaleString("vi-VN")} ₫`;
}

export function CampaignsTab({
  user,
  marketingApi
}: {
  user: Auth["user"];
  marketingApi: MarketingApi;
}) {
  const { api: adminApi } = useAdmin();
  const queryClient = useQueryClient();
  const toast = useToast();

  const canReadCatalog = user.permissions.includes("catalog.read");
  const canReadTags = user.permissions.includes("customers.write");
  const productsApi = useMemo(() => new ProductsApi(adminApi), [adminApi]);
  const customersApi = useMemo(() => new CustomersApi(adminApi), [adminApi]);

  const [statusFilter, setStatusFilter] = useState("");
  const [kindFilter, setKindFilter] = useState("");
  const [channelFilter, setChannelFilter] = useState("");
  const [pagination, setPagination] = useState({ pageIndex: 0, pageSize: 20 });
  const [selectedCampaignId, setSelectedCampaignId] = useState<string | null>(null);

  // Create / Edit campaign modal
  const [editorOpen, setEditorOpen] = useState(false);
  const [editingCampaign, setEditingCampaign] = useState<CampaignDetailView | null>(null);
  const [formValues, setFormValues] = useState<CampaignFormValues>(() => emptyCampaignForm());
  const [fieldErrors, setFieldErrors] = useState<
    Partial<Record<keyof CampaignFormValues, string>>
  >({});
  const [conflictActive, setConflictActive] = useState(false);

  // Confirm irreversible terminal status transition
  const [pendingTransition, setPendingTransition] = useState<{
    id: string;
    name: string;
    rowVersion: string;
    status: CampaignStatus;
  } | null>(null);

  // Selected campaign products & audience state
  const [selectedProductIds, setSelectedProductIds] = useState<string[] | null>(null);
  const [filterDraft, setFilterDraft] = useState<CampaignAudienceFilterDraft>(() =>
    emptyFilterDraft()
  );
  const [filterError, setFilterError] = useState("");
  const [previewResult, setPreviewResult] = useState<CampaignRecipientPreviewView | null>(null);
  const [recipientStatusFilter, setRecipientStatusFilter] = useState("");
  const [recipientPagination, setRecipientPagination] = useState({ pageIndex: 0, pageSize: 20 });

  const pageParams = paginationParams(pagination);
  const recipientPageParams = paginationParams(recipientPagination);

  const campaignsQuery = useQuery<CampaignPage>({
    queryKey: marketingQueryKeys.campaigns(
      statusFilter,
      kindFilter,
      channelFilter,
      pageParams.page,
      pageParams.pageSize
    ),
    queryFn: ({ signal }) =>
      marketingApi.listCampaigns(
        {
          status: statusFilter || undefined,
          kind: kindFilter || undefined,
          channel: channelFilter || undefined,
          page: pageParams.page,
          pageSize: pageParams.pageSize
        },
        signal
      ),
    ...keepListWarm,
    staleTime: 15_000,
    placeholderData: keepPreviousData,
    refetchOnWindowFocus: false
  });

  const detailQuery = useQuery<CampaignDetailView>({
    queryKey: marketingQueryKeys.campaignDetail(selectedCampaignId ?? "none"),
    queryFn: ({ signal }) => marketingApi.getCampaign(selectedCampaignId!, signal),
    enabled: selectedCampaignId !== null,
    staleTime: 15_000,
    refetchOnWindowFocus: false
  });

  const recipientsQuery = useQuery<CampaignRecipientPage>({
    queryKey: marketingQueryKeys.campaignRecipients(
      selectedCampaignId ?? "none",
      recipientStatusFilter,
      recipientPageParams.page,
      recipientPageParams.pageSize
    ),
    queryFn: ({ signal }) =>
      marketingApi.listCampaignRecipients(
        selectedCampaignId!,
        {
          status: recipientStatusFilter || undefined,
          page: recipientPageParams.page,
          pageSize: recipientPageParams.pageSize
        },
        signal
      ),
    enabled: selectedCampaignId !== null,
    staleTime: 15_000,
    placeholderData: keepPreviousData,
    refetchOnWindowFocus: false
  });

  const productsQuery = useQuery({
    queryKey: ["marketing", "catalog-products-picker"],
    queryFn: ({ signal }) => productsApi.list({ page: 1, pageSize: 100 }, signal),
    enabled: selectedCampaignId !== null && canReadCatalog,
    staleTime: 5 * 60_000,
    refetchOnWindowFocus: false
  });

  const tagsQuery = useQuery({
    queryKey: customerTagsKey,
    queryFn: ({ signal }) => customersApi.listTags(signal),
    enabled: selectedCampaignId !== null && canReadTags,
    staleTime: 5 * 60_000,
    refetchOnWindowFocus: false
  });

  const invalidateMarketing = useCallback(async () => {
    await queryClient.invalidateQueries({ queryKey: marketingQueryKeys.root });
  }, [queryClient]);

  const createMutation = useMutation({
    mutationFn: (values: CampaignFormValues) =>
      marketingApi.createCampaign({
        code: values.code.trim(),
        name: values.name.trim(),
        kind: values.kind,
        channel: values.channel,
        landingPath: values.landingPath.trim() || null,
        messageTemplate: values.messageTemplate.trim() || null,
        startsAt: values.startsAt.trim() ? new Date(values.startsAt.trim()).toISOString() : null,
        endsAt: values.endsAt.trim() ? new Date(values.endsAt.trim()).toISOString() : null,
        budgetVnd: values.budgetVnd.trim() ? Number(values.budgetVnd.trim()) : null
      }),
    onSuccess: async (created) => {
      setEditorOpen(false);
      setEditingCampaign(null);
      setSelectedCampaignId(created.id);
      setSelectedProductIds(null);
      setPreviewResult(null);
      toast.success(
        `Đã tạo chiến dịch "${created.name}"`,
        `Mã ${created.code} — khởi tạo ở trạng thái Nháp.`
      );
      await invalidateMarketing();
    }
  });

  const patchMutation = useMutation({
    mutationFn: ({
      id,
      rowVersion,
      values
    }: {
      id: string;
      rowVersion: string;
      values: CampaignFormValues;
    }) =>
      marketingApi.patchCampaign(id, {
        rowVersion,
        name: values.name.trim(),
        kind: values.kind,
        channel: values.channel,
        landingPath: values.landingPath.trim() || null,
        messageTemplate: values.messageTemplate.trim() || null,
        startsAt: values.startsAt.trim() ? new Date(values.startsAt.trim()).toISOString() : null,
        endsAt: values.endsAt.trim() ? new Date(values.endsAt.trim()).toISOString() : null,
        budgetVnd: values.budgetVnd.trim() ? Number(values.budgetVnd.trim()) : null
      }),
    onSuccess: async (updated) => {
      setEditorOpen(false);
      setEditingCampaign(null);
      setConflictActive(false);
      toast.success(`Đã cập nhật chiến dịch "${updated.name}"`);
      await invalidateMarketing();
    },
    onError: (error) => {
      if (isConcurrencyConflict(error)) {
        setConflictActive(true);
      }
    }
  });

  const reloadFreshCampaignMutation = useMutation({
    mutationFn: (id: string) => marketingApi.getCampaign(id),
    onSuccess: (fresh) => {
      setEditingCampaign(fresh);
      setFormValues(formFromCampaign(fresh));
      setFieldErrors({});
      setConflictActive(false);
      patchMutation.reset();
      toast.info(
        "Đã tải phiên bản chiến dịch mới nhất",
        "Vui lòng kiểm tra lại thông tin rồi lưu."
      );
    }
  });

  const statusTransitionMutation = useMutation({
    mutationFn: ({
      id,
      rowVersion,
      status
    }: {
      id: string;
      rowVersion: string;
      status: CampaignStatus;
    }) => marketingApi.patchCampaign(id, { rowVersion, status }),
    onSuccess: async (updated) => {
      setPendingTransition(null);
      toast.success(
        `Đã chuyển trạng thái chiến dịch "${updated.name}"`,
        `Trạng thái mới: ${campaignStatusLabel(updated.status)}.`
      );
      await invalidateMarketing();
    }
  });

  const putProductsMutation = useMutation({
    mutationFn: ({
      id,
      productIds,
      rowVersion
    }: {
      id: string;
      productIds: string[];
      rowVersion: string;
    }) => marketingApi.putCampaignProducts(id, { productIds, rowVersion }),
    onSuccess: async (updated) => {
      setSelectedProductIds(null);
      toast.success(
        `Đã cập nhật ${updated.products.length} sản phẩm gắn chiến dịch`,
        updated.name
      );
      await invalidateMarketing();
    }
  });

  const previewMutation = useMutation({
    mutationFn: async ({ id, draft }: { id: string; draft: CampaignAudienceFilterDraft }) => {
      const built = buildCampaignFilterPayload(draft);
      if (!built.ok) {
        setFilterError(built.error);
        throw new Error("CLIENT_VALIDATION");
      }
      setFilterError("");
      return marketingApi.previewCampaignRecipients(id, built.payload);
    },
    onSuccess: (result) => {
      setPreviewResult(result);
    }
  });

  const generateMutation = useMutation({
    mutationFn: async ({ id, draft }: { id: string; draft: CampaignAudienceFilterDraft }) => {
      const built = buildCampaignFilterPayload(draft);
      if (!built.ok) {
        setFilterError(built.error);
        throw new Error("CLIENT_VALIDATION");
      }
      setFilterError("");
      return marketingApi.generateCampaignRecipients(id, built.payload);
    },
    onSuccess: async (result) => {
      setPreviewResult(null);
      toast.success(
        `Đã sinh ${Number(result.createdCount).toLocaleString("vi-VN")} người nhận & liên kết cá nhân hóa`,
        `Tổng danh sách chiến dịch hiện có ${Number(result.totalRecipientsCount).toLocaleString("vi-VN")} người nhận.`
      );
      await invalidateMarketing();
    }
  });

  const openCreateDialog = () => {
    setFieldErrors({});
    setConflictActive(false);
    createMutation.reset();
    patchMutation.reset();
    reloadFreshCampaignMutation.reset();
    setEditingCampaign(null);
    setFormValues(emptyCampaignForm());
    setEditorOpen(true);
  };

  const openEditDialog = (detail: CampaignDetailView) => {
    setFieldErrors({});
    setConflictActive(false);
    createMutation.reset();
    patchMutation.reset();
    reloadFreshCampaignMutation.reset();
    setEditingCampaign(detail);
    setFormValues(formFromCampaign(detail));
    setEditorOpen(true);
  };

  const selectCampaign = useCallback(
    (campaignId: string) => {
      setSelectedCampaignId(campaignId);
      setSelectedProductIds(null);
      setPreviewResult(null);
      setFilterError("");
      setRecipientPagination({ pageIndex: 0, pageSize: 20 });
      statusTransitionMutation.reset();
      putProductsMutation.reset();
      previewMutation.reset();
      generateMutation.reset();
    },
    [generateMutation, previewMutation, putProductsMutation, statusTransitionMutation]
  );

  const handleSubmitCampaign = (event: React.FormEvent) => {
    event.preventDefault();
    const mode = editingCampaign ? "edit" : "create";
    const checked = validateCampaignForm(formValues, mode);
    if (!checked.ok) {
      setFieldErrors(checked.errors);
      return;
    }
    setFieldErrors({});
    if (editingCampaign) {
      patchMutation.mutate({
        id: editingCampaign.id,
        rowVersion: editingCampaign.rowVersion,
        values: formValues
      });
    } else {
      createMutation.mutate(formValues);
    }
  };

  const activeDetail = detailQuery.data ?? null;
  const activeProductIds =
    selectedProductIds ?? (activeDetail ? activeDetail.products.map((p) => p.productId) : []);
  const detailIsTerminal = activeDetail ? isTerminalCampaignStatus(activeDetail.status) : false;
  const nextStatuses = activeDetail
    ? allowedNextCampaignStatuses(activeDetail.status as CampaignStatus)
    : [];

  const isSaving = createMutation.isPending || patchMutation.isPending;
  const activeEditorError = editingCampaign ? patchMutation.error : createMutation.error;

  const previewMutationError =
    previewMutation.error instanceof Error && previewMutation.error.message === "CLIENT_VALIDATION"
      ? null
      : previewMutation.error;
  const generateMutationError =
    generateMutation.error instanceof Error &&
    generateMutation.error.message === "CLIENT_VALIDATION"
      ? null
      : generateMutation.error;

  const toggleGroup = (group: string) => {
    setFilterDraft((prev) => ({
      ...prev,
      customerGroups: prev.customerGroups.includes(group)
        ? prev.customerGroups.filter((g) => g !== group)
        : [...prev.customerGroups, group]
    }));
  };

  const toggleTag = (tagId: string) => {
    setFilterDraft((prev) => ({
      ...prev,
      tagIds: prev.tagIds.includes(tagId)
        ? prev.tagIds.filter((id) => id !== tagId)
        : [...prev.tagIds, tagId]
    }));
  };

  const toggleProduct = (productId: string) => {
    setSelectedProductIds((prev) => {
      const base = prev ?? (activeDetail ? activeDetail.products.map((p) => p.productId) : []);
      return base.includes(productId)
        ? base.filter((id) => id !== productId)
        : [...base, productId];
    });
  };

  const catalogProducts = productsQuery.data?.items ?? [];
  const campaignItems = campaignsQuery.data?.items ?? [];
  const totalCampaigns = Number(campaignsQuery.data?.totalItems ?? 0);

  const getRowContextMenu = useCallback(
    (c: CampaignSummaryView): { title: string; items: RowContextMenuItem[] } => ({
      title: `${c.name} (${c.code})`,
      items: [
        {
          id: "copy-code",
          label: "Sao chép mã chiến dịch",
          hint: c.code,
          copyValue: c.code,
          copyLabel: "mã chiến dịch"
        },
        {
          id: "copy-name",
          label: "Sao chép tên chiến dịch",
          hint: c.name,
          copyValue: c.name,
          copyLabel: "tên chiến dịch"
        },
        {
          id: "manage",
          label: "Mở quản lý chiến dịch",
          icon: <Eye size={14} aria-hidden="true" />,
          dividerBefore: true,
          onSelect: () => selectCampaign(c.id)
        }
      ]
    }),
    [selectCampaign]
  );

  const columns = useMemo<ColumnDef<CampaignSummaryView>[]>(
    () => [
      {
        id: "name",
        header: "Chiến dịch",
        cell: ({ row }) => {
          const c = row.original;
          const isSelected = selectedCampaignId === c.id;
          return (
            <div className="min-w-0 space-y-1">
              <div className="flex min-w-0 items-center gap-1.5">
                <CopyableText
                  value={c.name}
                  label="tên chiến dịch"
                  variant="inline-hover"
                  textClassName={cn(
                    "font-semibold",
                    isSelected ? "text-[var(--primary-hover)]" : "text-[var(--fg)]"
                  )}
                />
                {isSelected && <Badge tone="primary">Đang mở</Badge>}
              </div>
              <CopyableText
                value={c.code}
                label="mã chiến dịch"
                variant="code-badge"
                size="xs"
              />
            </div>
          );
        }
      },
      {
        id: "kind",
        header: "Loại / Kênh",
        cell: ({ row }) => (
          <div className="space-y-1">
            <div className="text-[13px] font-medium text-[var(--fg-2)]">
              {campaignKindLabel(row.original.kind)}
            </div>
            <Badge tone="neu">{trackingChannelLabel(row.original.channel)}</Badge>
          </div>
        )
      },
      {
        id: "status",
        header: "Trạng thái",
        cell: ({ row }) => {
          const meta = CAMPAIGN_STATUS_BADGE[row.original.status] ?? {
            label: campaignStatusLabel(row.original.status),
            tone: "neu" as const
          };
          return <StatusBadge label={meta.label} tone={meta.tone} />;
        }
      },
      {
        id: "counts",
        header: "Sản phẩm / Người nhận",
        cell: ({ row }) => (
          <div className="space-y-0.5 text-xs tabular-nums">
            <div className="font-medium text-[var(--fg)]">
              {Number(row.original.productCount).toLocaleString("vi-VN")} sản phẩm
            </div>
            <div className="text-[var(--muted)]">
              {Number(row.original.recipientCount).toLocaleString("vi-VN")} người nhận ·{" "}
              {Number(row.original.sentCount).toLocaleString("vi-VN")} đã gửi
            </div>
          </div>
        )
      },
      {
        id: "budget",
        header: "Ngân sách",
        meta: { align: "right" as const },
        cell: ({ row }) => (
          <span className="text-[13px] font-medium tabular-nums text-[var(--fg-2)]">
            {formatVnd(row.original.budgetVnd)}
          </span>
        )
      },
      {
        id: "actions",
        header: "Thao tác",
        cell: ({ row }) => {
          const isSelected = selectedCampaignId === row.original.id;
          return (
            <Button
              variant={isSelected ? "primary" : "outline"}
              size="sm"
              onClick={() => selectCampaign(row.original.id)}
            >
              <Eye size={14} aria-hidden="true" />
              <span>{isSelected ? "Đang xem" : "Quản lý"}</span>
            </Button>
          );
        }
      }
    ],
    [selectCampaign, selectedCampaignId]
  );

  return (
    <div
      className="min-w-0 space-y-5"
      role="tabpanel"
      id="marketing-panel-campaigns"
      aria-label="Chiến dịch tiếp thị"
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 flex-1 space-y-1 max-sm:basis-full">
          <h2 className="text-[16px] font-semibold text-[var(--fg)]">
            Chiến dịch tiếp thị &amp; Consent Gate
          </h2>
          <p className="max-w-3xl text-[13px] leading-relaxed text-[var(--muted)]">
            Tạo chiến dịch, gắn sản phẩm, lọc tập khách hàng qua cổng Consent Gate (BR-MKT-01 /
            BR-CRM-09), xem rõ lý do loại trừ và sinh liên kết theo dõi cá nhân hóa cho từng người
            nhận.
          </p>
        </div>
        <div className="shrink-0">
          <Button variant="primary" size="md" onClick={openCreateDialog}>
            <Plus size={16} aria-hidden="true" />
            <span>Tạo chiến dịch mới</span>
          </Button>
        </div>
      </div>

      {campaignsQuery.isError && campaignItems.length > 0 && (
        <FormErrorBanner
          error={campaignsQuery.error}
          onReload={() => void campaignsQuery.refetch()}
        />
      )}

      <DataTable<CampaignSummaryView>
        caption="Danh sách chiến dịch marketing"
        data={campaignItems}
        totalItems={totalCampaigns}
        pagination={pagination}
        onPaginationChange={setPagination}
        loading={campaignsQuery.isPending}
        fetching={campaignsQuery.isFetching && !campaignsQuery.isPending}
        error={campaignsQuery.error}
        onRetry={() => void campaignsQuery.refetch()}
        onRefresh={() => void campaignsQuery.refetch()}
        getRowId={(row) => row.id}
        showRowNumbers
        itemUnitLabel="chiến dịch"
        emptyMessage="Chưa có chiến dịch marketing nào khớp bộ lọc."
        getRowContextMenu={getRowContextMenu}
        toolbarFilters={
          <div className="flex w-full flex-wrap items-center gap-2 sm:w-auto">
            <div className="w-full sm:w-44">
              <Select
                id="campaigns-status-filter"
                ariaLabel="Lọc theo trạng thái chiến dịch"
                size="sm"
                value={statusFilter}
                options={CAMPAIGN_STATUS_FILTER_OPTIONS}
                onValueChange={(next) => {
                  setStatusFilter(next);
                  setPagination((prev) => ({ ...prev, pageIndex: 0 }));
                }}
              />
            </div>
            <div className="w-full sm:w-48">
              <Select
                id="campaigns-kind-filter"
                ariaLabel="Lọc theo loại chiến dịch"
                size="sm"
                value={kindFilter}
                options={CAMPAIGN_KIND_FILTER_OPTIONS}
                onValueChange={(next) => {
                  setKindFilter(next);
                  setPagination((prev) => ({ ...prev, pageIndex: 0 }));
                }}
              />
            </div>
            <div className="w-full sm:w-48">
              <Select
                id="campaigns-channel-filter"
                ariaLabel="Lọc theo kênh chiến dịch"
                size="sm"
                value={channelFilter}
                options={CAMPAIGN_CHANNEL_FILTER_OPTIONS}
                onValueChange={(next) => {
                  setChannelFilter(next);
                  setPagination((prev) => ({ ...prev, pageIndex: 0 }));
                }}
              />
            </div>
          </div>
        }
        columns={columns}
        renderMobileCard={(c, meta) => {
          const statusMeta = CAMPAIGN_STATUS_BADGE[c.status] ?? {
            label: campaignStatusLabel(c.status),
            tone: "neu" as const
          };
          const isSelected = selectedCampaignId === c.id;
          return (
            <div className="min-w-0 space-y-2.5">
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0 flex-1 space-y-1">
                  <CopyableText
                    value={c.name}
                    label="tên chiến dịch"
                    variant="inline-hover"
                    textClassName="font-semibold text-[var(--fg)]"
                  />
                  <CopyableText
                    value={c.code}
                    label="mã chiến dịch"
                    variant="code-badge"
                    size="xs"
                  />
                </div>
                <div className="flex shrink-0 items-center gap-1">
                  <StatusBadge label={statusMeta.label} tone={statusMeta.tone} />
                  {meta.openContextMenu && (
                    <RowContextMenuButton
                      ariaLabel={`Tùy chọn cho chiến dịch ${c.code}`}
                      onOpen={meta.openContextMenu}
                    />
                  )}
                </div>
              </div>

              <div className="grid grid-cols-1 gap-1.5 rounded-[var(--radius)] border border-[var(--border-soft)] bg-[var(--canvas)]/70 p-2.5 text-xs">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-[var(--muted)]">Loại / Kênh:</span>
                  <span className="font-medium text-[var(--fg-2)]">
                    {campaignKindLabel(c.kind)} · {trackingChannelLabel(c.channel)}
                  </span>
                </div>
                <div className="flex items-center justify-between gap-2 tabular-nums">
                  <span className="text-[var(--muted)]">Sản phẩm / Người nhận:</span>
                  <span className="text-[var(--fg-2)]">
                    {Number(c.productCount).toLocaleString("vi-VN")} SP ·{" "}
                    {Number(c.recipientCount).toLocaleString("vi-VN")} người nhận (
                    {Number(c.sentCount).toLocaleString("vi-VN")} đã gửi)
                  </span>
                </div>
                <div className="flex items-center justify-between gap-2 tabular-nums">
                  <span className="text-[var(--muted)]">Ngân sách:</span>
                  <strong className="font-semibold text-[var(--fg)]">
                    {formatVnd(c.budgetVnd)}
                  </strong>
                </div>
              </div>

              <div className="flex items-center gap-2">
                <Button
                  variant={isSelected ? "primary" : "outline"}
                  size="sm"
                  onClick={() => selectCampaign(c.id)}
                >
                  <Eye size={14} aria-hidden="true" />
                  <span>{isSelected ? "Đang quản lý" : "Quản lý chiến dịch"}</span>
                </Button>
              </div>
            </div>
          );
        }}
      />

      {/* Selected Campaign Detail Workspace */}
      {selectedCampaignId && (
        <div className="min-w-0 space-y-4" aria-labelledby="campaign-workspace-heading">
          {detailQuery.isPending ? (
            <SectionCard>
              <SectionCardBody>
                <PanelLoading label="Đang tải chi tiết chiến dịch…" rows={5} />
              </SectionCardBody>
            </SectionCard>
          ) : detailQuery.isError || !activeDetail ? (
            <FormErrorBanner
              error={detailQuery.error}
              onReload={() => void detailQuery.refetch()}
            />
          ) : (
            <>
              {/* Campaign Summary & Status Header Card */}
              <SectionCard className="min-w-0">
                <SectionCardHeader>
                  <div className="min-w-0 flex-1 space-y-1.5">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-[11px] font-semibold uppercase tracking-wider text-[var(--faint)]">
                        Chi tiết chiến dịch
                      </span>
                      <StatusBadge
                        {...(CAMPAIGN_STATUS_BADGE[activeDetail.status] ?? {
                          label: campaignStatusLabel(activeDetail.status),
                          tone: "neu" as const
                        })}
                      />
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      <h3
                        id="campaign-workspace-heading"
                        className="text-[17px] font-semibold text-[var(--fg)]"
                      >
                        {activeDetail.name}
                      </h3>
                      <CopyableText
                        value={activeDetail.code}
                        label="mã chiến dịch"
                        variant="code-badge"
                        tone="primary"
                        size="xs"
                      />
                    </div>
                    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-[var(--muted)]">
                      <span>
                        Loại:{" "}
                        <strong className="font-medium text-[var(--fg-2)]">
                          {campaignKindLabel(activeDetail.kind)}
                        </strong>
                      </span>
                      <span>
                        Kênh:{" "}
                        <strong className="font-medium text-[var(--fg-2)]">
                          {trackingChannelLabel(activeDetail.channel)}
                        </strong>
                      </span>
                      <span className="inline-flex items-center gap-1">
                        Đích:
                        <CopyableText
                          value={activeDetail.landingPath ?? "/"}
                          label="đường dẫn đích"
                          variant="code-badge"
                          size="xs"
                        />
                      </span>
                      <span className="tabular-nums">
                        Ngân sách:{" "}
                        <strong className="font-medium text-[var(--fg-2)]">
                          {formatVnd(activeDetail.budgetVnd)}
                        </strong>
                      </span>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() => openEditDialog(activeDetail)}
                    >
                      <Pencil size={14} aria-hidden="true" />
                      <span>Sửa thông tin</span>
                    </Button>
                    {nextStatuses.map((nextStatus) => {
                      const isTerminalNext = isTerminalCampaignStatus(nextStatus);
                      return (
                        <Button
                          key={nextStatus}
                          variant={
                            nextStatus === "cancelled"
                              ? "danger"
                              : nextStatus === "active"
                                ? "primary"
                                : "outline"
                          }
                          size="sm"
                          disabled={statusTransitionMutation.isPending}
                          onClick={() => {
                            if (isTerminalNext) {
                              statusTransitionMutation.reset();
                              setPendingTransition({
                                id: activeDetail.id,
                                name: activeDetail.name,
                                rowVersion: activeDetail.rowVersion,
                                status: nextStatus
                              });
                            } else {
                              statusTransitionMutation.mutate({
                                id: activeDetail.id,
                                rowVersion: activeDetail.rowVersion,
                                status: nextStatus
                              });
                            }
                          }}
                        >
                          {nextStatus === "active"
                            ? "Kích hoạt chiến dịch"
                            : nextStatus === "completed"
                              ? "Đánh dấu hoàn tất"
                              : "Hủy chiến dịch"}
                        </Button>
                      );
                    })}
                    {detailIsTerminal && (
                      <Badge tone="neu">
                        <Lock size={12} aria-hidden="true" />
                        <span>Trạng thái cuối — khóa thêm người nhận</span>
                      </Badge>
                    )}
                  </div>
                </SectionCardHeader>

                <SectionCardBody className="min-w-0 space-y-4">
                  {statusTransitionMutation.error && !pendingTransition && (
                    <FormErrorBanner error={statusTransitionMutation.error} />
                  )}

                  <div className="grid min-w-0 grid-cols-2 gap-3 lg:grid-cols-4">
                    <div className="rounded-[var(--radius)] border border-[var(--border)] bg-[var(--canvas)]/60 p-3">
                      <p className="text-xs text-[var(--muted)]">Tổng người nhận</p>
                      <p className="mt-1 text-lg font-bold tabular-nums text-[var(--fg)]">
                        {Number(activeDetail.recipientStats.total).toLocaleString("vi-VN")}
                      </p>
                    </div>
                    <div className="rounded-[var(--radius)] border border-[var(--border)] bg-[var(--canvas)]/60 p-3">
                      <p className="text-xs text-[var(--muted)]">Chờ gửi</p>
                      <p className="mt-1 text-lg font-bold tabular-nums text-[var(--warn-fg)]">
                        {Number(activeDetail.recipientStats.selected).toLocaleString("vi-VN")}
                      </p>
                    </div>
                    <div className="rounded-[var(--radius)] border border-[var(--primary-border)] bg-[var(--primary-soft)]/45 p-3">
                      <p className="text-xs text-[var(--primary-ink)]">Đã gửi</p>
                      <p className="mt-1 text-lg font-bold tabular-nums text-[var(--ok-fg)]">
                        {Number(activeDetail.recipientStats.sent).toLocaleString("vi-VN")}
                      </p>
                    </div>
                    <div className="rounded-[var(--radius)] border border-[var(--border)] bg-[var(--canvas)]/60 p-3">
                      <p className="text-xs text-[var(--muted)]">Bỏ qua</p>
                      <p className="mt-1 text-lg font-bold tabular-nums text-[var(--muted)]">
                        {Number(activeDetail.recipientStats.skipped).toLocaleString("vi-VN")}
                      </p>
                    </div>
                  </div>
                </SectionCardBody>
              </SectionCard>

              {/* P5-04 Campaign Effectiveness Metrics (BR-MKT-10, GAP-P5-08) */}
              <CampaignMetricsPanel
                key={`metrics-${activeDetail.id}`}
                campaign={activeDetail}
                user={user}
                marketingApi={marketingApi}
              />

              {/* Campaign Products */}
              <SectionCard aria-labelledby="campaign-products-heading" className="min-w-0">
                <SectionCardHeader>
                  <div className="min-w-0 flex-1 space-y-1">
                    <h4
                      id="campaign-products-heading"
                      className="flex items-center gap-2 text-[14.5px] font-semibold text-[var(--fg)]"
                    >
                      <Package
                        size={16}
                        aria-hidden="true"
                        className="shrink-0 text-[var(--primary)]"
                      />
                      <span>Sản phẩm gắn chiến dịch ({activeDetail.products.length})</span>
                    </h4>
                    <p className="text-xs text-[var(--muted)]">
                      Sản phẩm gắn chiến dịch dùng cho biến{" "}
                      <code className="rounded bg-[var(--accent)] px-1 py-0.5 font-mono text-[11px]">
                        &#123;san_pham&#125;
                      </code>{" "}
                      trong mẫu tin nhắn.
                    </p>
                  </div>
                  {canReadCatalog && !detailIsTerminal && (
                    <Button
                      variant="outline"
                      size="sm"
                      disabled={putProductsMutation.isPending}
                      onClick={() =>
                        putProductsMutation.mutate({
                          id: activeDetail.id,
                          productIds: activeProductIds,
                          rowVersion: activeDetail.rowVersion
                        })
                      }
                    >
                      <Check size={14} aria-hidden="true" />
                      <span>
                        {putProductsMutation.isPending ? "Đang lưu…" : "Lưu sản phẩm chiến dịch"}
                      </span>
                    </Button>
                  )}
                </SectionCardHeader>

                <SectionCardBody className="min-w-0 space-y-3">
                  {putProductsMutation.error && (
                    <FormErrorBanner error={putProductsMutation.error} />
                  )}

                  {canReadCatalog ? (
                    productsQuery.isPending ? (
                      <InlineLoading label="Đang tải danh sách sản phẩm…" />
                    ) : catalogProducts.length === 0 ? (
                      <p className="text-xs text-[var(--muted)]">
                        Chưa có sản phẩm nào trong danh mục.
                      </p>
                    ) : (
                      <div
                        className="flex flex-wrap gap-2"
                        role="group"
                        aria-label="Chọn sản phẩm gắn chiến dịch"
                      >
                        {catalogProducts
                          .filter(
                            (product): product is typeof product & { id: string } =>
                              Boolean(product.id)
                          )
                          .map((product) => {
                            const checked = activeProductIds.includes(product.id);
                            return (
                              <label
                                key={product.id}
                                className={cn(
                                  "inline-flex cursor-pointer items-center gap-2 rounded-[var(--radius-md)] border px-2.5 py-1.5 text-xs font-medium transition-colors",
                                  checked
                                    ? "border-[var(--primary-border)] bg-[var(--primary-soft)] text-[var(--primary-ink)]"
                                    : "border-[var(--border)] bg-[var(--bg)] text-[var(--fg-2)] hover:bg-[var(--canvas)]",
                                  (detailIsTerminal || putProductsMutation.isPending) &&
                                    "cursor-not-allowed opacity-60"
                                )}
                              >
                                <input
                                  type="checkbox"
                                  disabled={detailIsTerminal || putProductsMutation.isPending}
                                  checked={checked}
                                  onChange={() => toggleProduct(product.id)}
                                  className="h-3.5 w-3.5 rounded border-[var(--border)] accent-[var(--primary)]"
                                />
                                <span>{product.name}</span>
                              </label>
                            );
                          })}
                      </div>
                    )
                  ) : activeDetail.products.length === 0 ? (
                    <p className="text-xs text-[var(--muted)]">
                      Chưa gắn sản phẩm nào (cần quyền{" "}
                      <code className="font-mono">catalog.read</code> để duyệt danh mục sản phẩm).
                    </p>
                  ) : (
                    <ul className="flex flex-wrap gap-1.5">
                      {activeDetail.products.map((p) => (
                        <li key={p.productId}>
                          <Badge tone="neu">{p.name}</Badge>
                        </li>
                      ))}
                    </ul>
                  )}
                </SectionCardBody>
              </SectionCard>

              {/* Audience Filter & Consent Gate Preview */}
              <SectionCard aria-labelledby="campaign-audience-heading" className="min-w-0">
                <SectionCardHeader>
                  <div className="min-w-0 flex-1 space-y-1">
                    <h4
                      id="campaign-audience-heading"
                      className="flex items-center gap-2 text-[14.5px] font-semibold text-[var(--fg)]"
                    >
                      <Users
                        size={16}
                        aria-hidden="true"
                        className="shrink-0 text-[var(--primary)]"
                      />
                      <span>Bộ lọc khách hàng &amp; Cổng Consent Gate (BR-MKT-01 / BR-CRM-09)</span>
                    </h4>
                    <p className="text-xs leading-relaxed text-[var(--muted)]">
                      Hệ thống tự động loại khách{" "}
                      <code className="rounded bg-[var(--accent)] px-1 py-0.5 font-mono text-[11px]">
                        do_not_contact
                      </code>
                      ,{" "}
                      <code className="rounded bg-[var(--accent)] px-1 py-0.5 font-mono text-[11px]">
                        erased
                      </code>
                      , đã gộp, thiếu kênh liên hệ, chưa có hoặc đã rút đồng ý nhận tin (Consent
                      Gate), và khách vừa nhận tin trong thời gian giãn cách.
                    </p>
                  </div>
                </SectionCardHeader>

                <SectionCardBody className="min-w-0 space-y-4">
                  {filterError && (
                    <Alert tone="bad" role="alert">
                      {filterError}
                    </Alert>
                  )}
                  {previewMutationError && <FormErrorBanner error={previewMutationError} />}
                  {generateMutationError && <FormErrorBanner error={generateMutationError} />}

                  <div className="space-y-1.5">
                    <span className="block text-[13px] font-medium text-[var(--fg)]">
                      Nhóm khách hàng
                    </span>
                    <div
                      className="flex flex-wrap gap-2"
                      role="group"
                      aria-label="Lọc theo nhóm khách hàng"
                    >
                      {CUSTOMER_GROUP_OPTIONS.map((opt) => {
                        const checked = filterDraft.customerGroups.includes(opt.value);
                        return (
                          <label
                            key={opt.value}
                            className={cn(
                              "inline-flex cursor-pointer items-center gap-2 rounded-[var(--radius-md)] border px-2.5 py-1.5 text-xs font-medium transition-colors",
                              checked
                                ? "border-[var(--primary-border)] bg-[var(--primary-soft)] text-[var(--primary-ink)]"
                                : "border-[var(--border)] bg-[var(--bg)] text-[var(--fg-2)] hover:bg-[var(--canvas)]"
                            )}
                          >
                            <input
                              type="checkbox"
                              checked={checked}
                              onChange={() => toggleGroup(opt.value)}
                              className="h-3.5 w-3.5 rounded border-[var(--border)] accent-[var(--primary)]"
                            />
                            <span>{opt.label}</span>
                          </label>
                        );
                      })}
                    </div>
                  </div>

                  <div className="grid min-w-0 grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
                    <FormField id="campaign-filter-vip" label="Khách hàng VIP">
                      <Select
                        id="campaign-filter-vip"
                        ariaLabel="Lọc theo khách hàng VIP"
                        value={filterDraft.vipFilter}
                        options={VIP_FILTER_OPTIONS}
                        onValueChange={(value) =>
                          setFilterDraft((prev) => ({
                            ...prev,
                            vipFilter: value as "" | "true" | "false"
                          }))
                        }
                      />
                    </FormField>

                    <FormField id="campaign-filter-within" label="Đã mua trong X ngày">
                      <Input
                        id="campaign-filter-within"
                        type="number"
                        min={1}
                        max={36500}
                        placeholder="Ví dụ: 90"
                        value={filterDraft.purchasedWithinDays}
                        onChange={(event) =>
                          setFilterDraft((prev) => ({
                            ...prev,
                            purchasedWithinDays: event.target.value
                          }))
                        }
                      />
                    </FormField>

                    <FormField id="campaign-filter-not-for" label="Chưa mua từ Y ngày">
                      <Input
                        id="campaign-filter-not-for"
                        type="number"
                        min={1}
                        max={36500}
                        placeholder="Ví dụ: 60"
                        value={filterDraft.notPurchasedForDays}
                        onChange={(event) =>
                          setFilterDraft((prev) => ({
                            ...prev,
                            notPurchasedForDays: event.target.value
                          }))
                        }
                      />
                    </FormField>

                    <FormField id="campaign-filter-min-ltv" label="Chi tiêu tối thiểu (VND)">
                      <Input
                        id="campaign-filter-min-ltv"
                        type="number"
                        min={0}
                        placeholder="Ví dụ: 1000000"
                        value={filterDraft.minLtvVnd}
                        onChange={(event) =>
                          setFilterDraft((prev) => ({ ...prev, minLtvVnd: event.target.value }))
                        }
                      />
                    </FormField>

                    <FormField id="campaign-filter-max-ltv" label="Chi tiêu tối đa (VND)">
                      <Input
                        id="campaign-filter-max-ltv"
                        type="number"
                        min={0}
                        placeholder="Để trống nếu không giới hạn"
                        value={filterDraft.maxLtvVnd}
                        onChange={(event) =>
                          setFilterDraft((prev) => ({ ...prev, maxLtvVnd: event.target.value }))
                        }
                      />
                    </FormField>
                  </div>

                  {canReadTags && (tagsQuery.data?.length ?? 0) > 0 && (
                    <div className="space-y-1.5">
                      <span className="block text-[13px] font-medium text-[var(--fg)]">
                        Lọc theo nhãn (Tags)
                      </span>
                      <div
                        className="flex flex-wrap gap-2"
                        role="group"
                        aria-label="Lọc theo nhãn khách hàng"
                      >
                        {(tagsQuery.data ?? []).map((tag) => {
                          const checked = filterDraft.tagIds.includes(tag.id);
                          return (
                            <label
                              key={tag.id}
                              className={cn(
                                "inline-flex cursor-pointer items-center gap-2 rounded-[var(--radius-md)] border px-2.5 py-1.5 text-xs font-medium transition-colors",
                                checked
                                  ? "border-[var(--primary-border)] bg-[var(--primary-soft)] text-[var(--primary-ink)]"
                                  : "border-[var(--border)] bg-[var(--bg)] text-[var(--fg-2)] hover:bg-[var(--canvas)]"
                              )}
                            >
                              <input
                                type="checkbox"
                                checked={checked}
                                onChange={() => toggleTag(tag.id)}
                                className="h-3.5 w-3.5 rounded border-[var(--border)] accent-[var(--primary)]"
                              />
                              <span>{tag.name}</span>
                            </label>
                          );
                        })}
                      </div>
                    </div>
                  )}

                  <div className="flex flex-wrap items-center gap-2 pt-1">
                    <Button
                      variant="outline"
                      size="md"
                      disabled={previewMutation.isPending}
                      onClick={() =>
                        previewMutation.mutate({ id: activeDetail.id, draft: filterDraft })
                      }
                    >
                      {previewMutation.isPending
                        ? "Đang tính toán…"
                        : "Xem trước & Kiểm Consent Gate"}
                    </Button>
                    <Button
                      variant="primary"
                      size="md"
                      disabled={detailIsTerminal || generateMutation.isPending}
                      onClick={() =>
                        generateMutation.mutate({ id: activeDetail.id, draft: filterDraft })
                      }
                    >
                      {generateMutation.isPending
                        ? "Đang sinh danh sách…"
                        : "Sinh người nhận & Tracking Links"}
                    </Button>
                  </div>

                  {previewResult && (
                    <div
                      className="min-w-0 space-y-4 rounded-[var(--radius)] border border-[var(--border)] bg-[var(--canvas)]/60 p-4"
                      aria-label="Kết quả xem trước người nhận"
                    >
                      <div className="grid min-w-0 grid-cols-1 gap-3 sm:grid-cols-3">
                        <div className="rounded-[var(--radius)] border border-[var(--border)] bg-[var(--bg)] p-3">
                          <p className="text-xs text-[var(--muted)]">Khớp bộ lọc</p>
                          <p className="mt-1 text-lg font-bold tabular-nums text-[var(--fg)]">
                            {Number(previewResult.matchedCount).toLocaleString("vi-VN")}
                          </p>
                        </div>
                        <div className="rounded-[var(--radius)] border border-[var(--primary-border)] bg-[var(--primary-soft)]/50 p-3">
                          <p className="text-xs text-[var(--primary-ink)]">Đủ điều kiện gửi</p>
                          <p className="mt-1 text-lg font-bold tabular-nums text-[var(--ok-fg)]">
                            {Number(previewResult.eligibleCount).toLocaleString("vi-VN")}
                          </p>
                        </div>
                        <div className="rounded-[var(--radius)] border border-[var(--border)] bg-[var(--bg)] p-3">
                          <p className="text-xs text-[var(--muted)]">Bị loại trừ</p>
                          <p className="mt-1 text-lg font-bold tabular-nums text-[var(--warn-fg)]">
                            {Number(
                              previewResult.matchedCount - previewResult.eligibleCount
                            ).toLocaleString("vi-VN")}
                          </p>
                        </div>
                      </div>

                      {Object.keys(previewResult.excluded).length > 0 && (
                        <div className="space-y-1.5">
                          <h5 className="text-xs font-semibold uppercase tracking-wide text-[var(--muted)]">
                            Chi tiết lý do loại trừ
                          </h5>
                          <ul className="space-y-1 text-xs text-[var(--fg-2)]">
                            {Object.entries(previewResult.excluded).map(([reason, count]) => (
                              <li key={reason} className="flex flex-wrap items-center gap-1.5">
                                <Badge tone="warn" className="tabular-nums">
                                  {Number(count).toLocaleString("vi-VN")} khách
                                </Badge>
                                <span>{exclusionReasonLabel(reason)}</span>
                                <code className="rounded bg-[var(--accent)] px-1 py-0.5 font-mono text-[11px] text-[var(--muted)]">
                                  {reason}
                                </code>
                              </li>
                            ))}
                          </ul>
                        </div>
                      )}

                      {previewResult.sample.length > 0 && (
                        <div
                          className="w-full overflow-x-auto rounded-[var(--radius)] border border-[var(--border)] bg-[var(--bg)]"
                          role="region"
                          aria-label="Mẫu khách hàng đủ điều kiện"
                          tabIndex={0}
                        >
                          <table className="w-full border-collapse text-left text-xs">
                            <caption className="border-b border-[var(--border-soft)] bg-[var(--head)] px-3 py-2 text-left text-xs font-medium text-[var(--muted)]">
                              Mẫu tối đa 20 khách hàng đủ điều kiện
                            </caption>
                            <thead>
                              <tr className="border-b border-[var(--border)] bg-[var(--head)] text-[var(--fg)]">
                                <th scope="col" className="w-12 px-3 py-2 text-center font-medium">
                                  STT
                                </th>
                                <th scope="col" className="px-3 py-2 font-medium">
                                  Mã KH
                                </th>
                                <th scope="col" className="px-3 py-2 font-medium">
                                  Khách hàng
                                </th>
                                <th scope="col" className="px-3 py-2 font-medium">
                                  Nhóm
                                </th>
                                <th scope="col" className="px-3 py-2 text-right font-medium">
                                  LTV
                                </th>
                                <th scope="col" className="px-3 py-2 font-medium">
                                  Mua gần nhất
                                </th>
                              </tr>
                            </thead>
                            <tbody className="divide-y divide-[var(--border-soft)]">
                              {previewResult.sample.map((item, idx) => {
                                const groupMeta = CUSTOMER_GROUP_BADGE[item.customerGroup];
                                return (
                                  <tr
                                    key={item.customerId}
                                    className="hover:bg-[var(--canvas)]"
                                  >
                                    <td className="px-3 py-2 text-center tabular-nums text-[var(--muted)]">
                                      {idx + 1}
                                    </td>
                                    <td className="px-3 py-2">
                                      <CopyableText
                                        value={item.customerCode}
                                        label="mã khách hàng"
                                        variant="code-badge"
                                        size="xs"
                                      />
                                    </td>
                                    <td className="px-3 py-2">
                                      <div className="flex flex-wrap items-center gap-1.5">
                                        <span className="font-medium text-[var(--fg)]">
                                          {item.fullName}
                                        </span>
                                        {item.isVip && <Badge tone="ok">VIP</Badge>}
                                      </div>
                                    </td>
                                    <td className="px-3 py-2">
                                      {groupMeta ? (
                                        <Badge tone={groupMeta.tone}>{groupMeta.label}</Badge>
                                      ) : (
                                        <Badge tone="neu">{item.customerGroup}</Badge>
                                      )}
                                    </td>
                                    <td className="px-3 py-2 text-right font-medium tabular-nums text-[var(--fg)]">
                                      {formatVnd(item.lifetimeValueVnd)}
                                    </td>
                                    <td className="px-3 py-2 tabular-nums text-[var(--muted)]">
                                      {formatVietnamDateTime(item.lastDeliveredAt)}
                                    </td>
                                  </tr>
                                );
                              })}
                            </tbody>
                          </table>
                        </div>
                      )}
                    </div>
                  )}
                </SectionCardBody>
              </SectionCard>

              {/* P5-03 Manual Send Screen & Personalized Tracking Links */}
              <ManualSendPanel
                key={activeDetail.id}
                campaign={activeDetail}
                marketingApi={marketingApi}
                recipientsQuery={recipientsQuery}
                statusFilter={recipientStatusFilter}
                onStatusFilterChange={setRecipientStatusFilter}
                pagination={recipientPagination}
                onPaginationChange={setRecipientPagination}
                onMutated={invalidateMarketing}
              />
            </>
          )}
        </div>
      )}

      {/* Create / Edit Campaign Centered Modal (z-50) */}
      <Modal
        open={editorOpen}
        onOpenChange={(open) => {
          if (!isSaving) {
            setEditorOpen(open);
            if (!open) setEditingCampaign(null);
          }
        }}
        title={
          editingCampaign
            ? `Sửa chiến dịch ${editingCampaign.code}`
            : "Tạo chiến dịch marketing mới"
        }
        subtitle="Chiến dịch mới khởi tạo ở trạng thái Nháp (draft). Kiểm soát xung đột chỉnh sửa đồng thời bằng phiên bản xmin."
        size="xl"
        footer={
          <>
            <Button
              variant="outline"
              size="md"
              disabled={isSaving}
              onClick={() => {
                setEditorOpen(false);
                setEditingCampaign(null);
              }}
            >
              Hủy
            </Button>
            <Button
              variant="primary"
              size="md"
              type="submit"
              form="campaign-editor-form"
              disabled={isSaving}
            >
              {isSaving ? "Đang lưu…" : editingCampaign ? "Lưu thay đổi" : "Tạo chiến dịch"}
            </Button>
          </>
        }
      >
        <form
          id="campaign-editor-form"
          className="min-w-0 space-y-4"
          onSubmit={handleSubmitCampaign}
          noValidate
        >
          {conflictActive && editingCampaign && (
            <Alert
              tone="warn"
              role="alert"
              title="Xung đột phiên bản (409)"
              action={
                <Button
                  variant="outline"
                  size="sm"
                  disabled={reloadFreshCampaignMutation.isPending}
                  onClick={() => reloadFreshCampaignMutation.mutate(editingCampaign.id)}
                >
                  {reloadFreshCampaignMutation.isPending ? "Đang tải…" : "Tải lại bản mới nhất"}
                </Button>
              }
            >
              Chiến dịch vừa bị cập nhật ở nơi khác. Hãy tải bản mới nhất trước khi lưu.
            </Alert>
          )}

          {activeEditorError && <FormErrorBanner error={activeEditorError} />}
          {reloadFreshCampaignMutation.error && (
            <FormErrorBanner error={reloadFreshCampaignMutation.error} />
          )}

          <div className="grid min-w-0 grid-cols-1 gap-4 sm:grid-cols-2">
            {!editingCampaign && (
              <FormField
                id="campaign-code"
                label="Mã chiến dịch"
                required
                hint="3–40 ký tự chữ thường, số hoặc dấu gạch ngang."
                error={fieldErrors.code}
              >
                <Input
                  id="campaign-code"
                  type="text"
                  required
                  maxLength={40}
                  placeholder="am-tu-sa-tet-2026"
                  value={formValues.code}
                  invalid={Boolean(fieldErrors.code)}
                  disabled={isSaving}
                  onChange={(event) =>
                    setFormValues((prev) => ({ ...prev, code: event.target.value }))
                  }
                />
              </FormField>
            )}

            <FormField
              id="campaign-name"
              label="Tên chiến dịch"
              required
              error={fieldErrors.name}
            >
              <Input
                id="campaign-name"
                type="text"
                required
                maxLength={200}
                placeholder="Giới thiệu lô Ấm Tử Sa Chu Nê"
                value={formValues.name}
                invalid={Boolean(fieldErrors.name)}
                disabled={isSaving}
                onChange={(event) =>
                  setFormValues((prev) => ({ ...prev, name: event.target.value }))
                }
              />
            </FormField>

            <FormField
              id="campaign-kind"
              label="Loại chiến dịch"
              required
              error={fieldErrors.kind}
            >
              <Select
                id="campaign-kind"
                ariaLabel="Loại chiến dịch"
                value={formValues.kind}
                options={CAMPAIGN_KIND_FORM_OPTIONS}
                invalid={Boolean(fieldErrors.kind)}
                disabled={isSaving}
                onValueChange={(value) =>
                  setFormValues((prev) => ({ ...prev, kind: value as CampaignKind }))
                }
              />
            </FormField>

            <FormField
              id="campaign-channel"
              label="Kênh gửi"
              required
              error={fieldErrors.channel}
            >
              <Select
                id="campaign-channel"
                ariaLabel="Kênh gửi chiến dịch"
                value={formValues.channel}
                options={CAMPAIGN_CHANNEL_FORM_OPTIONS}
                invalid={Boolean(fieldErrors.channel)}
                disabled={isSaving}
                onValueChange={(value) =>
                  setFormValues((prev) => ({ ...prev, channel: value as TrackingChannel }))
                }
              />
            </FormField>

            <FormField
              id="campaign-landing-path"
              label="Đường dẫn đích nội bộ"
              error={fieldErrors.landingPath}
            >
              <Input
                id="campaign-landing-path"
                type="text"
                maxLength={500}
                placeholder="/san-pham/am-tu-sa"
                value={formValues.landingPath}
                invalid={Boolean(fieldErrors.landingPath)}
                disabled={isSaving}
                onChange={(event) =>
                  setFormValues((prev) => ({ ...prev, landingPath: event.target.value }))
                }
              />
            </FormField>

            <FormField
              id="campaign-budget"
              label="Ngân sách dự kiến (VND)"
              error={fieldErrors.budgetVnd}
            >
              <Input
                id="campaign-budget"
                type="number"
                min={0}
                step={1}
                placeholder="2000000"
                value={formValues.budgetVnd}
                invalid={Boolean(fieldErrors.budgetVnd)}
                disabled={isSaving}
                onChange={(event) =>
                  setFormValues((prev) => ({ ...prev, budgetVnd: event.target.value }))
                }
              />
            </FormField>

            <FormField id="campaign-starts-at" label="Bắt đầu" error={fieldErrors.startsAt}>
              <DateTimePicker
                id="campaign-starts-at"
                ariaLabel="Thời điểm bắt đầu"
                ariaDescribedBy={fieldErrors.startsAt ? "campaign-starts-at-error" : undefined}
                value={formValues.startsAt}
                clearable
                invalid={Boolean(fieldErrors.startsAt)}
                disabled={isSaving}
                onValueChange={(value) =>
                  setFormValues((prev) => ({ ...prev, startsAt: value }))
                }
              />
            </FormField>

            <FormField id="campaign-ends-at" label="Kết thúc" error={fieldErrors.endsAt}>
              <DateTimePicker
                id="campaign-ends-at"
                ariaLabel="Thời điểm kết thúc"
                ariaDescribedBy={fieldErrors.endsAt ? "campaign-ends-at-error" : undefined}
                value={formValues.endsAt}
                min={formValues.startsAt || undefined}
                clearable
                invalid={Boolean(fieldErrors.endsAt)}
                disabled={isSaving}
                onValueChange={(value) =>
                  setFormValues((prev) => ({ ...prev, endsAt: value }))
                }
              />
            </FormField>
          </div>

          <FormField
            id="campaign-template"
            label="Mẫu tin nhắn"
            hint="Hỗ trợ các biến tự ghép: {ten}, {link}, {san_pham}."
            error={fieldErrors.messageTemplate}
          >
            <Textarea
              id="campaign-template"
              rows={3}
              maxLength={4000}
              value={formValues.messageTemplate}
              invalid={Boolean(fieldErrors.messageTemplate)}
              disabled={isSaving}
              onChange={(event) =>
                setFormValues((prev) => ({ ...prev, messageTemplate: event.target.value }))
              }
            />
          </FormField>
        </form>
      </Modal>

      {/* Confirm Terminal Campaign Status Transition (z-[80]) */}
      <ConfirmDialog
        open={pendingTransition !== null}
        onOpenChange={(open) => {
          if (!open && !statusTransitionMutation.isPending) {
            setPendingTransition(null);
            statusTransitionMutation.reset();
          }
        }}
        title={
          pendingTransition?.status === "cancelled"
            ? `Hủy chiến dịch "${pendingTransition.name}"?`
            : `Đánh dấu hoàn tất "${pendingTransition?.name ?? ""}"?`
        }
        description={
          <div className="space-y-3">
            <p>
              {pendingTransition?.status === "cancelled"
                ? "Hành động này đưa chiến dịch về trạng thái cuối (Đã hủy), khóa thêm người nhận và không thể kích hoạt lại."
                : "Hành động này đóng chiến dịch ở trạng thái Hoàn tất, khóa thêm người nhận và thao tác gửi tay."}
            </p>
            {statusTransitionMutation.error && (
              <FormErrorBanner error={statusTransitionMutation.error} />
            )}
          </div>
        }
        confirmLabel={
          pendingTransition?.status === "cancelled" ? "Xác nhận hủy" : "Xác nhận hoàn tất"
        }
        cancelLabel="Quay lại"
        tone={pendingTransition?.status === "cancelled" ? "danger" : "primary"}
        busy={statusTransitionMutation.isPending}
        onConfirm={() => {
          if (pendingTransition) {
            statusTransitionMutation.mutate({
              id: pendingTransition.id,
              rowVersion: pendingTransition.rowVersion,
              status: pendingTransition.status
            });
          }
        }}
      />
    </div>
  );
}
