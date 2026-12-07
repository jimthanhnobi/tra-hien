"use client";

import { useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import * as Dialog from "@radix-ui/react-dialog";
import { Check, Eye, Lock, Package, Pencil, Plus, Users, X } from "lucide-react";
import { isConcurrencyConflict, type Auth } from "../../lib/api";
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
  recipientStatusLabel,
  TRACKING_CHANNELS,
  trackingChannelLabel,
  validateCampaignForm,
  type CampaignAudienceFilterDraft,
  type CampaignDetailView,
  type CampaignFormValues,
  type CampaignKind,
  type CampaignPage,
  type CampaignRecipientItemView,
  type CampaignRecipientPage,
  type CampaignRecipientPreviewView,
  type CampaignStatus,
  type CampaignSummaryView,
  type TrackingChannel
} from "../../lib/marketing-api";
import { ProductsApi } from "../../lib/products-api";
import { CustomersApi, customerTagsKey } from "../../lib/customers-api";
import { useAdmin } from "../providers";
import { DataTable, paginationParams } from "../data-table";
import { Feedback, FormError, Pending } from "../ui";

const CUSTOMER_GROUP_OPTIONS = [
  { value: "retail", label: "Khách lẻ" },
  { value: "wholesale", label: "Khách sỉ" },
  { value: "reseller", label: "Đại lý / Cộng tác viên" }
] as const;

function emptyCampaignForm(): CampaignFormValues {
  return {
    code: "",
    name: "",
    kind: "new_arrival",
    channel: "zalo_personal",
    landingPath: "/",
    messageTemplate: "Chào {ten}, Trà Hiên vừa về {san_pham}. Mời bạn xem chi tiết tại {link}",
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

function statusBadgeTone(status: string): string {
  if (status === "active") return "success";
  if (status === "completed") return "muted";
  if (status === "cancelled") return "warning";
  return "";
}

function formatVnd(amount: number | null | undefined): string {
  if (amount == null) return "—";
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

  const canReadCatalog = user.permissions.includes("catalog.read");
  const canReadTags = user.permissions.includes("customers.write");
  const productsApi = useMemo(() => new ProductsApi(adminApi), [adminApi]);
  const customersApi = useMemo(() => new CustomersApi(adminApi), [adminApi]);

  const [statusFilter, setStatusFilter] = useState("");
  const [kindFilter, setKindFilter] = useState("");
  const [channelFilter, setChannelFilter] = useState("");
  const [pagination, setPagination] = useState({ pageIndex: 0, pageSize: 20 });
  const [selectedCampaignId, setSelectedCampaignId] = useState<string | null>(null);
  const [notice, setNotice] = useState("");

  // Create / Edit campaign dialog
  const [editorOpen, setEditorOpen] = useState(false);
  const [editingCampaign, setEditingCampaign] = useState<CampaignDetailView | null>(null);
  const [formValues, setFormValues] = useState<CampaignFormValues>(() => emptyCampaignForm());
  const [fieldErrors, setFieldErrors] = useState<Partial<Record<keyof CampaignFormValues, string>>>({});
  const [conflictActive, setConflictActive] = useState(false);

  // Selected campaign products & audience state
  const [selectedProductIds, setSelectedProductIds] = useState<string[] | null>(null);
  const [filterDraft, setFilterDraft] = useState<CampaignAudienceFilterDraft>(() => emptyFilterDraft());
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
      )
  });

  const detailQuery = useQuery<CampaignDetailView>({
    queryKey: marketingQueryKeys.campaignDetail(selectedCampaignId ?? "none"),
    queryFn: ({ signal }) => marketingApi.getCampaign(selectedCampaignId!, signal),
    enabled: selectedCampaignId !== null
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
    enabled: selectedCampaignId !== null
  });

  const productsQuery = useQuery({
    queryKey: ["marketing", "catalog-products-picker"],
    queryFn: ({ signal }) => productsApi.list({ page: 1, pageSize: 100 }, signal),
    enabled: selectedCampaignId !== null && canReadCatalog,
    refetchOnWindowFocus: false
  });

  const tagsQuery = useQuery({
    queryKey: customerTagsKey,
    queryFn: ({ signal }) => customersApi.listTags(signal),
    enabled: selectedCampaignId !== null && canReadTags,
    refetchOnWindowFocus: false
  });

  const invalidateMarketing = async () => {
    await queryClient.invalidateQueries({ queryKey: marketingQueryKeys.root });
  };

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
    onSuccess: async created => {
      setEditorOpen(false);
      setEditingCampaign(null);
      setSelectedCampaignId(created.id);
      setSelectedProductIds(null);
      setPreviewResult(null);
      setNotice(`Đã tạo chiến dịch "${created.name}" (${created.code}) ở trạng thái Nháp.`);
      await invalidateMarketing();
    }
  });

  const patchMutation = useMutation({
    mutationFn: ({ id, rowVersion, values }: { id: string; rowVersion: string; values: CampaignFormValues }) =>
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
    onSuccess: async updated => {
      setEditorOpen(false);
      setEditingCampaign(null);
      setConflictActive(false);
      setNotice(`Đã cập nhật chiến dịch "${updated.name}".`);
      await invalidateMarketing();
    },
    onError: error => {
      if (isConcurrencyConflict(error)) {
        setConflictActive(true);
      }
    }
  });

  const reloadFreshCampaignMutation = useMutation({
    mutationFn: (id: string) => marketingApi.getCampaign(id),
    onSuccess: fresh => {
      setEditingCampaign(fresh);
      setFormValues(formFromCampaign(fresh));
      setFieldErrors({});
      setConflictActive(false);
      patchMutation.reset();
      setNotice("Đã tải phiên bản chiến dịch mới nhất. Vui lòng kiểm tra rồi lưu lại.");
    }
  });

  const statusTransitionMutation = useMutation({
    mutationFn: ({ id, rowVersion, status }: { id: string; rowVersion: string; status: CampaignStatus }) =>
      marketingApi.patchCampaign(id, { rowVersion, status }),
    onSuccess: async updated => {
      setNotice(`Đã chuyển trạng thái chiến dịch "${updated.name}" sang ${campaignStatusLabel(updated.status)}.`);
      await invalidateMarketing();
    }
  });

  const putProductsMutation = useMutation({
    mutationFn: ({ id, productIds, rowVersion }: { id: string; productIds: string[]; rowVersion: string }) =>
      marketingApi.putCampaignProducts(id, { productIds, rowVersion }),
    onSuccess: async updated => {
      setSelectedProductIds(null);
      setNotice(`Đã cập nhật ${updated.products.length} sản phẩm gắn chiến dịch "${updated.name}".`);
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
    onSuccess: result => {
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
    onSuccess: async result => {
      setPreviewResult(null);
      setNotice(
        `Đã sinh ${Number(result.createdCount).toLocaleString("vi-VN")} người nhận và liên kết theo dõi cá nhân hóa (tổng ${Number(result.totalRecipientsCount).toLocaleString("vi-VN")} người nhận).`
      );
      await invalidateMarketing();
    }
  });

  const openCreateDialog = () => {
    setNotice("");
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
    setNotice("");
    setFieldErrors({});
    setConflictActive(false);
    createMutation.reset();
    patchMutation.reset();
    reloadFreshCampaignMutation.reset();
    setEditingCampaign(detail);
    setFormValues(formFromCampaign(detail));
    setEditorOpen(true);
  };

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
    selectedProductIds ?? (activeDetail ? activeDetail.products.map(p => p.productId) : []);
  const detailIsTerminal = activeDetail ? isTerminalCampaignStatus(activeDetail.status) : false;
  const nextStatuses = activeDetail ? allowedNextCampaignStatuses(activeDetail.status as CampaignStatus) : [];

  const isSaving = createMutation.isPending || patchMutation.isPending;
  const activeEditorError = editingCampaign ? patchMutation.error : createMutation.error;

  const previewMutationError =
    previewMutation.error instanceof Error && previewMutation.error.message === "CLIENT_VALIDATION"
      ? null
      : previewMutation.error;
  const generateMutationError =
    generateMutation.error instanceof Error && generateMutation.error.message === "CLIENT_VALIDATION"
      ? null
      : generateMutation.error;

  const toggleGroup = (group: string) => {
    setFilterDraft(prev => ({
      ...prev,
      customerGroups: prev.customerGroups.includes(group)
        ? prev.customerGroups.filter(g => g !== group)
        : [...prev.customerGroups, group]
    }));
  };

  const toggleTag = (tagId: string) => {
    setFilterDraft(prev => ({
      ...prev,
      tagIds: prev.tagIds.includes(tagId)
        ? prev.tagIds.filter(id => id !== tagId)
        : [...prev.tagIds, tagId]
    }));
  };

  const toggleProduct = (productId: string) => {
    setSelectedProductIds(prev => {
      const base = prev ?? (activeDetail ? activeDetail.products.map(p => p.productId) : []);
      return base.includes(productId) ? base.filter(id => id !== productId) : [...base, productId];
    });
  };

  const catalogProducts = productsQuery.data?.items ?? [];

  return (
    <div className="inventory-stack" role="tabpanel" id="marketing-panel-campaigns" aria-labelledby="marketing-tab-campaigns">
      <div className="finance-section-head">
        <div>
          <h2>Chiến dịch tiếp thị &amp; Consent Gate</h2>
          <p className="hint">
            Tạo chiến dịch, gắn sản phẩm, lọc tập khách hàng qua cổng Consent Gate (BR-MKT-01 / BR-CRM-09),
            xem rõ lý do loại trừ và sinh liên kết theo dõi cá nhân hóa cho từng người nhận.
          </p>
        </div>
        <div className="finance-actions">
          <button type="button" className="button" onClick={openCreateDialog}>
            <Plus size={17} aria-hidden="true" />
            <span>Tạo chiến dịch mới</span>
          </button>
        </div>
      </div>

      {notice && <Feedback>{notice}</Feedback>}
      {campaignsQuery.isError && <FormError error={campaignsQuery.error} />}

      <div className="toolbar" role="search" aria-label="Lọc danh sách chiến dịch">
        <div className="field">
          <label htmlFor="campaigns-status-filter">Trạng thái</label>
          <select
            id="campaigns-status-filter"
            value={statusFilter}
            onChange={event => {
              setStatusFilter(event.target.value);
              setPagination(prev => ({ ...prev, pageIndex: 0 }));
            }}
          >
            <option value="">Tất cả trạng thái</option>
            {CAMPAIGN_STATUSES.map(item => (
              <option key={item.value} value={item.value}>
                {item.label}
              </option>
            ))}
          </select>
        </div>

        <div className="field">
          <label htmlFor="campaigns-kind-filter">Loại chiến dịch</label>
          <select
            id="campaigns-kind-filter"
            value={kindFilter}
            onChange={event => {
              setKindFilter(event.target.value);
              setPagination(prev => ({ ...prev, pageIndex: 0 }));
            }}
          >
            <option value="">Tất cả loại</option>
            {CAMPAIGN_KINDS.map(item => (
              <option key={item.value} value={item.value}>
                {item.label}
              </option>
            ))}
          </select>
        </div>

        <div className="field">
          <label htmlFor="campaigns-channel-filter">Kênh</label>
          <select
            id="campaigns-channel-filter"
            value={channelFilter}
            onChange={event => {
              setChannelFilter(event.target.value);
              setPagination(prev => ({ ...prev, pageIndex: 0 }));
            }}
          >
            <option value="">Tất cả kênh</option>
            {TRACKING_CHANNELS.map(ch => (
              <option key={ch.value} value={ch.value}>
                {ch.label}
              </option>
            ))}
          </select>
        </div>
      </div>

      <DataTable<CampaignSummaryView>
        caption="Danh sách chiến dịch marketing"
        data={campaignsQuery.data?.items ?? []}
        totalItems={Number(campaignsQuery.data?.totalItems ?? 0)}
        pagination={pagination}
        onPaginationChange={setPagination}
        loading={campaignsQuery.isPending}
        error={campaignsQuery.error}
        onRetry={() => void campaignsQuery.refetch()}
        getRowId={row => row.id}
        columns={[
          {
            id: "name",
            header: "Chiến dịch",
            cell: ({ row }) => (
              <div>
                <strong>{row.original.name}</strong>
                <div className="hint"><code>{row.original.code}</code></div>
              </div>
            )
          },
          {
            id: "kind",
            header: "Loại / Kênh",
            cell: ({ row }) => (
              <div>
                <div>{campaignKindLabel(row.original.kind)}</div>
                <span className="section-tag">{trackingChannelLabel(row.original.channel)}</span>
              </div>
            )
          },
          {
            id: "status",
            header: "Trạng thái",
            cell: ({ row }) => (
              <span className={`badge ${statusBadgeTone(row.original.status)}`}>
                {campaignStatusLabel(row.original.status)}
              </span>
            )
          },
          {
            id: "counts",
            header: "Sản phẩm / Người nhận",
            cell: ({ row }) => (
              <div>
                <div>{Number(row.original.productCount).toLocaleString("vi-VN")} sản phẩm</div>
                <div className="hint">
                  {Number(row.original.recipientCount).toLocaleString("vi-VN")} người nhận ·{" "}
                  {Number(row.original.sentCount).toLocaleString("vi-VN")} đã gửi
                </div>
              </div>
            )
          },
          {
            id: "budget",
            header: "Ngân sách",
            cell: ({ row }) => formatVnd(row.original.budgetVnd)
          },
          {
            id: "actions",
            header: "Thao tác",
            cell: ({ row }) => (
              <div className="row-actions">
                <button
                  type="button"
                  className="button secondary small"
                  onClick={() => {
                    setSelectedCampaignId(row.original.id);
                    setSelectedProductIds(null);
                    setPreviewResult(null);
                    setFilterError("");
                    setRecipientPagination({ pageIndex: 0, pageSize: 20 });
                    statusTransitionMutation.reset();
                    putProductsMutation.reset();
                    previewMutation.reset();
                    generateMutation.reset();
                  }}
                >
                  <Eye size={15} aria-hidden="true" />
                  <span>Quản lý</span>
                </button>
              </div>
            )
          }
        ]}
      />

      {selectedCampaignId && (
        <section className="catalog-form inventory-form-card" aria-labelledby="campaign-workspace-heading">
          {detailQuery.isPending ? (
            <Pending>Đang tải chi tiết chiến dịch…</Pending>
          ) : detailQuery.isError || !activeDetail ? (
            <FormError error={detailQuery.error} />
          ) : (
            <div className="inventory-stack">
              <div className="inventory-section-header">
                <div>
                  <span className="eyebrow">CHI TIẾT CHIẾN DỊCH</span>
                  <h3 id="campaign-workspace-heading">
                    {activeDetail.name} <code>({activeDetail.code})</code>
                  </h3>
                  <p className="hint">
                    Loại: <strong>{campaignKindLabel(activeDetail.kind)}</strong> · Kênh:{" "}
                    <strong>{trackingChannelLabel(activeDetail.channel)}</strong> · Đích:{" "}
                    <code>{activeDetail.landingPath ?? "/"}</code> · Ngân sách:{" "}
                    <strong>{formatVnd(activeDetail.budgetVnd)}</strong>
                  </p>
                </div>
                <div className="finance-actions">
                  <span className={`badge ${statusBadgeTone(activeDetail.status)}`}>
                    {campaignStatusLabel(activeDetail.status)}
                  </span>
                  <button
                    type="button"
                    className="button secondary"
                    onClick={() => openEditDialog(activeDetail)}
                  >
                    <Pencil size={15} aria-hidden="true" />
                    <span>Sửa thông tin</span>
                  </button>
                  {nextStatuses.map(nextStatus => (
                    <button
                      key={nextStatus}
                      type="button"
                      className={nextStatus === "cancelled" ? "button secondary" : "button"}
                      disabled={statusTransitionMutation.isPending}
                      onClick={() =>
                        statusTransitionMutation.mutate({
                          id: activeDetail.id,
                          rowVersion: activeDetail.rowVersion,
                          status: nextStatus
                        })
                      }
                    >
                      <span>
                        {nextStatus === "active"
                          ? "Kích hoạt chiến dịch"
                          : nextStatus === "completed"
                            ? "Đánh dấu hoàn tất"
                            : "Hủy chiến dịch"}
                      </span>
                    </button>
                  ))}
                  {detailIsTerminal && (
                    <span className="customer-readonly-pill">
                      <Lock size={14} aria-hidden="true" />
                      <span>Trạng thái cuối — khóa thêm người nhận</span>
                    </span>
                  )}
                </div>
              </div>

              {statusTransitionMutation.error && <FormError error={statusTransitionMutation.error} />}

              <div className="inventory-summary-grid">
                <div className="inventory-stat-card">
                  <span>Tổng người nhận</span>
                  <strong>{Number(activeDetail.recipientStats.total).toLocaleString("vi-VN")}</strong>
                </div>
                <div className="inventory-stat-card">
                  <span>Chờ gửi</span>
                  <strong>{Number(activeDetail.recipientStats.selected).toLocaleString("vi-VN")}</strong>
                </div>
                <div className="inventory-stat-card">
                  <span>Đã gửi</span>
                  <strong>{Number(activeDetail.recipientStats.sent).toLocaleString("vi-VN")}</strong>
                </div>
                <div className="inventory-stat-card">
                  <span>Bỏ qua</span>
                  <strong>{Number(activeDetail.recipientStats.skipped).toLocaleString("vi-VN")}</strong>
                </div>
              </div>

              {/* Campaign Products */}
              <section className="inventory-stack" aria-labelledby="campaign-products-heading">
                <div className="inventory-section-header">
                  <div>
                    <h4 id="campaign-products-heading">
                      <Package size={16} aria-hidden="true" /> Sản phẩm gắn chiến dịch ({activeDetail.products.length})
                    </h4>
                    <p className="hint">
                      Sản phẩm gắn chiến dịch dùng cho biến <code>&#123;san_pham&#125;</code> trong mẫu tin nhắn.
                    </p>
                  </div>
                  {canReadCatalog && !detailIsTerminal && (
                    <button
                      type="button"
                      className="button secondary"
                      disabled={putProductsMutation.isPending}
                      onClick={() =>
                        putProductsMutation.mutate({
                          id: activeDetail.id,
                          productIds: activeProductIds,
                          rowVersion: activeDetail.rowVersion
                        })
                      }
                    >
                      <Check size={15} aria-hidden="true" />
                      <span>{putProductsMutation.isPending ? "Đang lưu…" : "Lưu sản phẩm chiến dịch"}</span>
                    </button>
                  )}
                </div>

                {putProductsMutation.error && <FormError error={putProductsMutation.error} />}

                {canReadCatalog ? (
                  productsQuery.isPending ? (
                    <Pending>Đang tải danh sách sản phẩm…</Pending>
                  ) : catalogProducts.length === 0 ? (
                    <p className="hint">Chưa có sản phẩm nào trong danh mục.</p>
                  ) : (
                    <div className="customer-tag-picker" role="group" aria-label="Chọn sản phẩm gắn chiến dịch">
                      {catalogProducts
                        .filter((product): product is typeof product & { id: string } => Boolean(product.id))
                        .map(product => (
                          <label key={product.id} className="customer-tag-option">
                            <input
                              type="checkbox"
                              disabled={detailIsTerminal || putProductsMutation.isPending}
                              checked={activeProductIds.includes(product.id)}
                              onChange={() => toggleProduct(product.id)}
                            />
                            <span>{product.name}</span>
                          </label>
                        ))}
                    </div>
                  )
                ) : activeDetail.products.length === 0 ? (
                  <p className="hint">Chưa gắn sản phẩm nào (cần quyền catalog.read để duyệt danh mục sản phẩm).</p>
                ) : (
                  <ul className="customer-tag-list">
                    {activeDetail.products.map(p => (
                      <li key={p.productId} className="section-tag">
                        {p.name}
                      </li>
                    ))}
                  </ul>
                )}
              </section>

              {/* Audience Filter & Consent Gate Preview */}
              <section className="inventory-stack" aria-labelledby="campaign-audience-heading">
                <div>
                  <h4 id="campaign-audience-heading">
                    <Users size={16} aria-hidden="true" /> Bộ lọc khách hàng &amp; Cổng Consent Gate (BR-MKT-01 / BR-CRM-09)
                  </h4>
                  <p className="hint">
                    Hệ thống tự động loại khách <code>do_not_contact</code>, <code>erased</code>, đã gộp, thiếu kênh liên hệ,
                    chưa có hoặc đã rút đồng ý nhận tin (Consent Gate), và khách vừa nhận tin trong thời gian giãn cách.
                  </p>
                </div>

                {filterError && <div className="alert" role="alert"><p>{filterError}</p></div>}
                {previewMutationError && <FormError error={previewMutationError} />}
                {generateMutationError && <FormError error={generateMutationError} />}

                <div className="catalog-fields">
                  <div className="product-field">
                    <span className="inventory-field-label">Nhóm khách hàng</span>
                    <div className="customer-tag-picker" role="group" aria-label="Lọc theo nhóm khách hàng">
                      {CUSTOMER_GROUP_OPTIONS.map(opt => (
                        <label key={opt.value} className="customer-tag-option">
                          <input
                            type="checkbox"
                            checked={filterDraft.customerGroups.includes(opt.value)}
                            onChange={() => toggleGroup(opt.value)}
                          />
                          <span>{opt.label}</span>
                        </label>
                      ))}
                    </div>
                  </div>

                  <div className="product-field">
                    <label htmlFor="campaign-filter-vip">Khách hàng VIP</label>
                    <select
                      id="campaign-filter-vip"
                      value={filterDraft.vipFilter}
                      onChange={event =>
                        setFilterDraft(prev => ({
                          ...prev,
                          vipFilter: event.target.value as "" | "true" | "false"
                        }))
                      }
                    >
                      <option value="">Tất cả</option>
                      <option value="true">Chỉ khách VIP</option>
                      <option value="false">Không phải VIP</option>
                    </select>
                  </div>

                  <div className="product-field">
                    <label htmlFor="campaign-filter-within">Đã mua trong X ngày</label>
                    <input
                      id="campaign-filter-within"
                      type="number"
                      min={1}
                      max={36500}
                      placeholder="Ví dụ: 90"
                      value={filterDraft.purchasedWithinDays}
                      onChange={event =>
                        setFilterDraft(prev => ({ ...prev, purchasedWithinDays: event.target.value }))
                      }
                    />
                  </div>

                  <div className="product-field">
                    <label htmlFor="campaign-filter-not-for">Chưa mua từ Y ngày</label>
                    <input
                      id="campaign-filter-not-for"
                      type="number"
                      min={1}
                      max={36500}
                      placeholder="Ví dụ: 60"
                      value={filterDraft.notPurchasedForDays}
                      onChange={event =>
                        setFilterDraft(prev => ({ ...prev, notPurchasedForDays: event.target.value }))
                      }
                    />
                  </div>

                  <div className="product-field">
                    <label htmlFor="campaign-filter-min-ltv">Chi tiêu tối thiểu (VND)</label>
                    <input
                      id="campaign-filter-min-ltv"
                      type="number"
                      min={0}
                      placeholder="Ví dụ: 1000000"
                      value={filterDraft.minLtvVnd}
                      onChange={event => setFilterDraft(prev => ({ ...prev, minLtvVnd: event.target.value }))}
                    />
                  </div>

                  <div className="product-field">
                    <label htmlFor="campaign-filter-max-ltv">Chi tiêu tối đa (VND)</label>
                    <input
                      id="campaign-filter-max-ltv"
                      type="number"
                      min={0}
                      placeholder="Để trống nếu không giới hạn"
                      value={filterDraft.maxLtvVnd}
                      onChange={event => setFilterDraft(prev => ({ ...prev, maxLtvVnd: event.target.value }))}
                    />
                  </div>
                </div>

                {canReadTags && (tagsQuery.data?.length ?? 0) > 0 && (
                  <div className="product-field">
                    <span className="inventory-field-label">Lọc theo nhãn (Tags)</span>
                    <div className="customer-tag-picker" role="group" aria-label="Lọc theo nhãn khách hàng">
                      {(tagsQuery.data ?? []).map(tag => (
                        <label key={tag.id} className="customer-tag-option">
                          <input
                            type="checkbox"
                            checked={filterDraft.tagIds.includes(tag.id)}
                            onChange={() => toggleTag(tag.id)}
                          />
                          <span>{tag.name}</span>
                        </label>
                      ))}
                    </div>
                  </div>
                )}

                <div className="finance-actions">
                  <button
                    type="button"
                    className="button secondary"
                    disabled={previewMutation.isPending}
                    onClick={() => previewMutation.mutate({ id: activeDetail.id, draft: filterDraft })}
                  >
                    {previewMutation.isPending ? "Đang tính toán…" : "Xem trước & Kiểm Consent Gate"}
                  </button>
                  <button
                    type="button"
                    className="button"
                    disabled={detailIsTerminal || generateMutation.isPending}
                    onClick={() => generateMutation.mutate({ id: activeDetail.id, draft: filterDraft })}
                  >
                    {generateMutation.isPending
                      ? "Đang sinh danh sách…"
                      : "Sinh người nhận & Tracking Links"}
                  </button>
                </div>

                {previewResult && (
                  <div className="finance-subpanel" aria-label="Kết quả xem trước người nhận">
                    <div className="inventory-summary-grid">
                      <div className="inventory-stat-card">
                        <span>Khớp bộ lọc</span>
                        <strong>{Number(previewResult.matchedCount).toLocaleString("vi-VN")}</strong>
                      </div>
                      <div className="inventory-stat-card">
                        <span>Đủ điều kiện gửi</span>
                        <strong>{Number(previewResult.eligibleCount).toLocaleString("vi-VN")}</strong>
                      </div>
                      <div className="inventory-stat-card">
                        <span>Bị loại trừ</span>
                        <strong>
                          {Number(previewResult.matchedCount - previewResult.eligibleCount).toLocaleString("vi-VN")}
                        </strong>
                      </div>
                    </div>

                    {Object.keys(previewResult.excluded).length > 0 && (
                      <div>
                        <h5>Chi tiết lý do loại trừ</h5>
                        <ul className="inventory-stack">
                          {Object.entries(previewResult.excluded).map(([reason, count]) => (
                            <li key={reason}>
                              <strong>{Number(count).toLocaleString("vi-VN")}</strong> khách —{" "}
                              {exclusionReasonLabel(reason)} (<code>{reason}</code>)
                            </li>
                          ))}
                        </ul>
                      </div>
                    )}

                    {previewResult.sample.length > 0 && (
                      <div className="table-scroll" role="region" aria-label="Mẫu khách hàng đủ điều kiện" tabIndex={0}>
                        <table className="finance-table">
                          <caption>Mẫu tối đa 20 khách hàng đủ điều kiện</caption>
                          <thead>
                            <tr>
                              <th scope="col">Mã KH</th>
                              <th scope="col">Khách hàng</th>
                              <th scope="col">Nhóm</th>
                              <th scope="col" className="num">LTV</th>
                              <th scope="col">Mua gần nhất</th>
                            </tr>
                          </thead>
                          <tbody>
                            {previewResult.sample.map(item => (
                              <tr key={item.customerId}>
                                <td><code>{item.customerCode}</code></td>
                                <td>
                                  {item.fullName}
                                  {item.isVip && <> <span className="badge success">VIP</span></>}
                                </td>
                                <td>{item.customerGroup}</td>
                                <td className="num">{formatVnd(item.lifetimeValueVnd)}</td>
                                <td>{formatVietnamDateTime(item.lastDeliveredAt)}</td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    )}
                  </div>
                )}
              </section>

              {/* Generated Recipients & Tracking Links */}
              <section className="inventory-stack" aria-labelledby="campaign-recipients-heading">
                <div className="inventory-section-header">
                  <h4 id="campaign-recipients-heading">Danh sách người nhận &amp; Liên kết cá nhân hóa</h4>
                  <div className="field">
                    <label htmlFor="campaign-recipient-status-filter">Lọc trạng thái người nhận</label>
                    <select
                      id="campaign-recipient-status-filter"
                      value={recipientStatusFilter}
                      onChange={event => {
                        setRecipientStatusFilter(event.target.value);
                        setRecipientPagination(prev => ({ ...prev, pageIndex: 0 }));
                      }}
                    >
                      <option value="">Tất cả</option>
                      <option value="selected">Chờ gửi</option>
                      <option value="sent">Đã gửi</option>
                      <option value="skipped">Đã bỏ qua</option>
                    </select>
                  </div>
                </div>

                <DataTable<CampaignRecipientItemView>
                  caption="Danh sách người nhận chiến dịch"
                  data={recipientsQuery.data?.items ?? []}
                  totalItems={Number(recipientsQuery.data?.totalItems ?? 0)}
                  pagination={recipientPagination}
                  onPaginationChange={setRecipientPagination}
                  loading={recipientsQuery.isPending}
                  error={recipientsQuery.error}
                  onRetry={() => void recipientsQuery.refetch()}
                  getRowId={row => row.id}
                  columns={[
                    {
                      id: "customer",
                      header: "Khách hàng",
                      cell: ({ row }) => (
                        <div>
                          <strong>{row.original.fullName}</strong>
                          <div className="hint"><code>{row.original.customerCode}</code></div>
                        </div>
                      )
                    },
                    {
                      id: "link",
                      header: "Liên kết cá nhân hóa",
                      cell: ({ row }) => (
                        <div>
                          <code>/r/{row.original.trackingLinkCode}</code>
                          <div className="hint">Đích: <code>{row.original.targetPath}</code></div>
                        </div>
                      )
                    },
                    {
                      id: "clicks",
                      header: "Lượt bấm",
                      cell: ({ row }) => Number(row.original.clickCount).toLocaleString("vi-VN")
                    },
                    {
                      id: "status",
                      header: "Trạng thái",
                      cell: ({ row }) => (
                        <span className={`badge ${row.original.status === "sent" ? "success" : "muted"}`}>
                          {recipientStatusLabel(row.original.status)}
                        </span>
                      )
                    },
                    {
                      id: "sentAt",
                      header: "Thời điểm gửi",
                      cell: ({ row }) => formatVietnamDateTime(row.original.sentAt)
                    }
                  ]}
                />
              </section>
            </div>
          )}
        </section>
      )}

      {/* Create / Edit Campaign Dialog */}
      <Dialog.Root
        open={editorOpen}
        onOpenChange={open => {
          if (!isSaving) {
            setEditorOpen(open);
            if (!open) setEditingCampaign(null);
          }
        }}
      >
        <Dialog.Portal>
          <Dialog.Overlay className="overlay" />
          <Dialog.Content className="dialog finance-dialog">
            <Dialog.Title>
              {editingCampaign ? `Sửa chiến dịch ${editingCampaign.code}` : "Tạo chiến dịch marketing mới"}
            </Dialog.Title>
            <Dialog.Description>
              Chiến dịch mới khởi tạo ở trạng thái Nháp (draft). Kiểm soát xung đột chỉnh sửa đồng thời bằng phiên bản xmin.
            </Dialog.Description>

            {conflictActive && editingCampaign && (
              <div className="inventory-conflict-bar" role="alert">
                <div>
                  <strong>Xung đột phiên bản (409):</strong> Chiến dịch vừa bị cập nhật ở nơi khác. Hãy tải bản mới nhất trước khi lưu.
                </div>
                <button
                  type="button"
                  className="button secondary"
                  disabled={reloadFreshCampaignMutation.isPending}
                  onClick={() => reloadFreshCampaignMutation.mutate(editingCampaign.id)}
                >
                  {reloadFreshCampaignMutation.isPending ? "Đang tải…" : "Tải lại bản mới nhất"}
                </button>
              </div>
            )}

            {activeEditorError && <FormError error={activeEditorError} />}
            {reloadFreshCampaignMutation.error && <FormError error={reloadFreshCampaignMutation.error} />}

            <form className="finance-form" onSubmit={handleSubmitCampaign} noValidate>
              <div className="finance-form-grid">
                {!editingCampaign && (
                  <div className="product-field">
                    <label htmlFor="campaign-code">Mã chiến dịch *</label>
                    <input
                      id="campaign-code"
                      type="text"
                      required
                      maxLength={40}
                      placeholder="am-tu-sa-tet-2026"
                      value={formValues.code}
                      aria-invalid={!!fieldErrors.code}
                      disabled={isSaving}
                      onChange={event => setFormValues(prev => ({ ...prev, code: event.target.value }))}
                    />
                    {fieldErrors.code && <p className="field-error">{fieldErrors.code}</p>}
                  </div>
                )}

                <div className="product-field">
                  <label htmlFor="campaign-name">Tên chiến dịch *</label>
                  <input
                    id="campaign-name"
                    type="text"
                    required
                    maxLength={200}
                    placeholder="Giới thiệu lô Ấm Tử Sa Chu Nê"
                    value={formValues.name}
                    aria-invalid={!!fieldErrors.name}
                    disabled={isSaving}
                    onChange={event => setFormValues(prev => ({ ...prev, name: event.target.value }))}
                  />
                  {fieldErrors.name && <p className="field-error">{fieldErrors.name}</p>}
                </div>

                <div className="product-field">
                  <label htmlFor="campaign-kind">Loại chiến dịch *</label>
                  <select
                    id="campaign-kind"
                    value={formValues.kind}
                    disabled={isSaving}
                    onChange={event =>
                      setFormValues(prev => ({ ...prev, kind: event.target.value as CampaignKind }))
                    }
                  >
                    {CAMPAIGN_KINDS.map(item => (
                      <option key={item.value} value={item.value}>
                        {item.label}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="product-field">
                  <label htmlFor="campaign-channel">Kênh gửi *</label>
                  <select
                    id="campaign-channel"
                    value={formValues.channel}
                    disabled={isSaving}
                    onChange={event =>
                      setFormValues(prev => ({ ...prev, channel: event.target.value as TrackingChannel }))
                    }
                  >
                    {TRACKING_CHANNELS.map(item => (
                      <option key={item.value} value={item.value}>
                        {item.label}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="product-field">
                  <label htmlFor="campaign-landing-path">Đường dẫn đích nội bộ</label>
                  <input
                    id="campaign-landing-path"
                    type="text"
                    maxLength={500}
                    placeholder="/san-pham/am-tu-sa"
                    value={formValues.landingPath}
                    aria-invalid={!!fieldErrors.landingPath}
                    disabled={isSaving}
                    onChange={event => setFormValues(prev => ({ ...prev, landingPath: event.target.value }))}
                  />
                  {fieldErrors.landingPath && <p className="field-error">{fieldErrors.landingPath}</p>}
                </div>

                <div className="product-field">
                  <label htmlFor="campaign-budget">Ngân sách dự kiến (VND)</label>
                  <input
                    id="campaign-budget"
                    type="number"
                    min={0}
                    step={1}
                    placeholder="2000000"
                    value={formValues.budgetVnd}
                    aria-invalid={!!fieldErrors.budgetVnd}
                    disabled={isSaving}
                    onChange={event => setFormValues(prev => ({ ...prev, budgetVnd: event.target.value }))}
                  />
                  {fieldErrors.budgetVnd && <p className="field-error">{fieldErrors.budgetVnd}</p>}
                </div>

                <div className="product-field">
                  <label htmlFor="campaign-starts-at">Bắt đầu</label>
                  <input
                    id="campaign-starts-at"
                    type="datetime-local"
                    value={formValues.startsAt}
                    aria-invalid={!!fieldErrors.startsAt}
                    disabled={isSaving}
                    onChange={event => setFormValues(prev => ({ ...prev, startsAt: event.target.value }))}
                  />
                  {fieldErrors.startsAt && <p className="field-error">{fieldErrors.startsAt}</p>}
                </div>

                <div className="product-field">
                  <label htmlFor="campaign-ends-at">Kết thúc</label>
                  <input
                    id="campaign-ends-at"
                    type="datetime-local"
                    value={formValues.endsAt}
                    aria-invalid={!!fieldErrors.endsAt}
                    disabled={isSaving}
                    onChange={event => setFormValues(prev => ({ ...prev, endsAt: event.target.value }))}
                  />
                  {fieldErrors.endsAt && <p className="field-error">{fieldErrors.endsAt}</p>}
                </div>
              </div>

              <div className="product-field">
                <label htmlFor="campaign-template">Mẫu tin nhắn (hỗ trợ &#123;ten&#125;, &#123;link&#125;, &#123;san_pham&#125;)</label>
                <textarea
                  id="campaign-template"
                  rows={3}
                  maxLength={4000}
                  value={formValues.messageTemplate}
                  aria-invalid={!!fieldErrors.messageTemplate}
                  disabled={isSaving}
                  onChange={event => setFormValues(prev => ({ ...prev, messageTemplate: event.target.value }))}
                />
                {fieldErrors.messageTemplate && <p className="field-error">{fieldErrors.messageTemplate}</p>}
              </div>

              <div className="dialog-actions">
                <Dialog.Close asChild>
                  <button type="button" className="button secondary" disabled={isSaving}>
                    Hủy
                  </button>
                </Dialog.Close>
                <button type="submit" className="button" disabled={isSaving}>
                  {isSaving ? "Đang lưu…" : editingCampaign ? "Lưu thay đổi" : "Tạo chiến dịch"}
                </button>
              </div>
            </form>

            <Dialog.Close className="close-button" aria-label="Đóng hộp thoại chiến dịch" disabled={isSaving}>
              <X size={20} />
            </Dialog.Close>
          </Dialog.Content>
        </Dialog.Portal>
      </Dialog.Root>
    </div>
  );
}
