"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { ColumnDef } from "@tanstack/react-table";
import QRCode from "qrcode";
import { Check, Copy, Download, ExternalLink, Pencil, Plus, QrCode, Trash2 } from "lucide-react";
import type { Auth } from "../../lib/api";
import {
  buildTrackingLinkUrl,
  formatVietnamDateTime,
  MarketingApi,
  marketingQueryKeys,
  TRACKING_CHANNELS,
  trackingChannelLabel,
  validateTrackingLinkForm,
  type TrackingChannel,
  type TrackingLinkFormValues,
  type TrackingLinkPage,
  type TrackingLinkView
} from "../../lib/marketing-api";
import { keepListWarm } from "../../lib/query-cache";
import { useAdmin } from "../providers";
import {
  Alert,
  Badge,
  Button,
  buttonClassName,
  CheckboxField,
  ConfirmDialog,
  CopyableText,
  copyTextToClipboard,
  DataTable,
  DateTimePicker,
  FormErrorBanner,
  FormField,
  InlineLoading,
  Input,
  Modal,
  PageHeader,
  paginationParams,
  RowContextMenuButton,
  SegmentedTabs,
  Select,
  StatusBadge,
  useToast,
  type RowContextMenuItem,
  type SegmentedTabItem,
  type SelectOption
} from "../ui/index";
import { CampaignsTab } from "./campaigns-tab";
import { ReferralsTab } from "./referrals-tab";
import { VouchersTab } from "./vouchers-tab";

type MarketingTabId = "campaigns" | "tracking-links" | "referrals" | "vouchers";

const TRACKING_CHANNEL_FILTER_OPTIONS: readonly SelectOption[] = [
  { value: "", label: "Tất cả kênh" },
  ...TRACKING_CHANNELS.map((ch) => ({ value: ch.value, label: ch.label }))
];

const TRACKING_CHANNEL_FORM_OPTIONS: readonly SelectOption[] = [
  { value: "", label: "Không gắn kênh" },
  ...TRACKING_CHANNELS.map((ch) => ({ value: ch.value, label: ch.label }))
];

function emptyForm(): TrackingLinkFormValues {
  return {
    targetPath: "/",
    channel: "zalo_personal",
    label: "",
    code: "",
    expiresAt: ""
  };
}

function toDatetimeLocalValue(iso: string | null | undefined): string {
  if (!iso) return "";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

function formFromLink(link: TrackingLinkView): TrackingLinkFormValues {
  return {
    targetPath: link.targetPath,
    channel: link.channel ?? "",
    label: link.label ?? "",
    code: link.code,
    expiresAt: toDatetimeLocalValue(link.expiresAt)
  };
}

export function MarketingScreen({ user }: { user: Auth["user"] }) {
  const { api } = useAdmin();
  const marketingApi = useMemo(() => new MarketingApi(api, user.id), [api, user.id]);
  const canManageVouchers = user.permissions.includes("pricing.write");
  const queryClient = useQueryClient();
  const toast = useToast();

  const [activeTab, setActiveTab] = useState<MarketingTabId>("campaigns");
  const [channelFilter, setChannelFilter] = useState("");
  const [includeExpired, setIncludeExpired] = useState(true);
  const [pagination, setPagination] = useState({ pageIndex: 0, pageSize: 20 });
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const copyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    return () => {
      if (copyTimerRef.current !== null) {
        clearTimeout(copyTimerRef.current);
      }
    };
  }, []);

  // Create / Edit modal state
  const [editorOpen, setEditorOpen] = useState(false);
  const [editingLink, setEditingLink] = useState<TrackingLinkView | null>(null);
  const [formValues, setFormValues] = useState<TrackingLinkFormValues>(() => emptyForm());
  const [fieldErrors, setFieldErrors] = useState<
    Partial<Record<keyof TrackingLinkFormValues, string>>
  >({});

  // QR modal state
  const [qrLink, setQrLink] = useState<TrackingLinkView | null>(null);
  const [qrDataUrl, setQrDataUrl] = useState<string | null>(null);
  const [qrError, setQrError] = useState("");

  // Delete confirmation state
  const [deletingLink, setDeletingLink] = useState<TrackingLinkView | null>(null);

  const pageParams = paginationParams(pagination);

  const linksQuery = useQuery<TrackingLinkPage>({
    queryKey: marketingQueryKeys.trackingLinks(
      channelFilter,
      includeExpired,
      pageParams.page,
      pageParams.pageSize
    ),
    queryFn: ({ signal }) =>
      marketingApi.listTrackingLinks(
        {
          channel: channelFilter || undefined,
          includeExpired,
          page: pageParams.page,
          pageSize: pageParams.pageSize
        },
        signal
      ),
    enabled: activeTab === "tracking-links",
    ...keepListWarm,
    staleTime: 15_000,
    placeholderData: keepPreviousData,
    refetchOnWindowFocus: false
  });

  useEffect(() => {
    let active = true;
    if (!qrLink) {
      return;
    }
    const fullUrl = buildTrackingLinkUrl(qrLink.code);
    QRCode.toDataURL(fullUrl, { width: 256, margin: 2, errorCorrectionLevel: "M" })
      .then((url) => {
        if (active) {
          setQrError("");
          setQrDataUrl(url);
        }
      })
      .catch(() => {
        if (active) {
          setQrDataUrl(null);
          setQrError("Không thể tạo mã QR cho liên kết này.");
        }
      });
    return () => {
      active = false;
    };
  }, [qrLink]);

  const invalidateMarketing = async () => {
    await queryClient.invalidateQueries({ queryKey: marketingQueryKeys.root });
  };

  const createMutation = useMutation({
    mutationFn: (values: TrackingLinkFormValues) =>
      marketingApi.createTrackingLink({
        targetPath: values.targetPath.trim(),
        channel: (values.channel.trim() || null) as TrackingChannel | null,
        label: values.label.trim() || null,
        code: values.code.trim() || null,
        expiresAt: values.expiresAt.trim() ? new Date(values.expiresAt.trim()).toISOString() : null
      }),
    onSuccess: async (created) => {
      setEditorOpen(false);
      setEditingLink(null);
      toast.success(`Đã tạo liên kết theo dõi /r/${created.code}`);
      await invalidateMarketing();
    }
  });

  const updateMutation = useMutation({
    mutationFn: ({ id, values }: { id: string; values: TrackingLinkFormValues }) =>
      marketingApi.updateTrackingLink(id, {
        targetPath: values.targetPath.trim(),
        channel: (values.channel.trim() || null) as TrackingChannel | null,
        label: values.label.trim() || null,
        expiresAt: values.expiresAt.trim() ? new Date(values.expiresAt.trim()).toISOString() : null
      }),
    onSuccess: async (updated) => {
      setEditorOpen(false);
      setEditingLink(null);
      toast.success(`Đã cập nhật liên kết /r/${updated.code}`);
      await invalidateMarketing();
    }
  });

  const deleteMutation = useMutation({
    mutationFn: (id: string) => marketingApi.deleteTrackingLink(id),
    onSuccess: async () => {
      const code = deletingLink?.code ?? "";
      setDeletingLink(null);
      toast.success(code ? `Đã xóa liên kết /r/${code}` : "Đã xóa liên kết theo dõi");
      await invalidateMarketing();
    }
  });

  const openCreateDialog = useCallback(() => {
    setFieldErrors({});
    createMutation.reset();
    updateMutation.reset();
    setEditingLink(null);
    setFormValues(emptyForm());
    setEditorOpen(true);
  }, [createMutation, updateMutation]);

  const openEditDialog = useCallback(
    (link: TrackingLinkView) => {
      setFieldErrors({});
      createMutation.reset();
      updateMutation.reset();
      setEditingLink(link);
      setFormValues(formFromLink(link));
      setEditorOpen(true);
    },
    [createMutation, updateMutation]
  );

  const openQrDialog = useCallback((link: TrackingLinkView) => {
    setQrDataUrl(null);
    setQrError("");
    setQrLink(link);
  }, []);

  const openDeleteDialog = useCallback(
    (link: TrackingLinkView) => {
      deleteMutation.reset();
      setDeletingLink(link);
    },
    [deleteMutation]
  );

  const handleSubmit = (event: React.FormEvent) => {
    event.preventDefault();
    const mode = editingLink ? "edit" : "create";
    const validation = validateTrackingLinkForm(formValues, mode);
    if (!validation.ok) {
      setFieldErrors(validation.errors);
      return;
    }
    setFieldErrors({});
    if (editingLink) {
      updateMutation.mutate({ id: editingLink.id, values: formValues });
    } else {
      createMutation.mutate(formValues);
    }
  };

  const handleCopyUrl = useCallback(
    async (link: TrackingLinkView) => {
      const fullUrl = buildTrackingLinkUrl(link.code);
      const ok = await copyTextToClipboard(fullUrl);
      if (copyTimerRef.current !== null) {
        clearTimeout(copyTimerRef.current);
        copyTimerRef.current = null;
      }
      if (ok) {
        setCopiedId(link.id);
        toast.success(`Đã sao chép liên kết /r/${link.code}`, fullUrl);
        copyTimerRef.current = setTimeout(() => {
          setCopiedId((prev) => (prev === link.id ? null : prev));
          copyTimerRef.current = null;
        }, 2000);
      } else {
        toast.error(
          "Không thể sao chép liên kết",
          "Trình duyệt chặn truy cập bộ nhớ tạm."
        );
      }
    },
    [toast]
  );

  const tabItems = useMemo<SegmentedTabItem[]>(() => {
    const base: SegmentedTabItem[] = [
      { value: "campaigns", label: "Chiến dịch tiếp thị" },
      { value: "tracking-links", label: "Liên kết theo dõi & mã QR" },
      { value: "referrals", label: "Giới thiệu bạn bè" }
    ];
    if (canManageVouchers) {
      base.push({ value: "vouchers", label: "Mã giảm giá (Voucher)" });
    }
    return base;
  }, [canManageVouchers]);

  const getRowContextMenu = useCallback(
    (link: TrackingLinkView): { title: string; items: RowContextMenuItem[] } => {
      const fullUrl = buildTrackingLinkUrl(link.code);
      const menuItems: RowContextMenuItem[] = [
        {
          id: "copy-full-url",
          label: "Sao chép liên kết rút gọn",
          hint: fullUrl,
          copyValue: fullUrl,
          copyLabel: `liên kết /r/${link.code}`,
          icon: <Copy size={14} aria-hidden="true" />
        },
        {
          id: "copy-code",
          label: "Sao chép mã rút gọn",
          hint: `/r/${link.code}`,
          copyValue: `/r/${link.code}`,
          copyLabel: "mã rút gọn"
        },
        {
          id: "copy-target",
          label: "Sao chép trang đích nội bộ",
          hint: link.targetPath,
          copyValue: link.targetPath,
          copyLabel: "đường dẫn đích"
        }
      ];

      if (link.label) {
        menuItems.push({
          id: "copy-label",
          label: "Sao chép nhãn mô tả",
          hint: link.label,
          copyValue: link.label,
          copyLabel: "nhãn liên kết"
        });
      }

      menuItems.push(
        {
          id: "show-qr",
          label: "Xem & tải mã QR",
          icon: <QrCode size={14} aria-hidden="true" />,
          dividerBefore: true,
          onSelect: () => openQrDialog(link)
        },
        {
          id: "edit",
          label: "Sửa liên kết",
          icon: <Pencil size={14} aria-hidden="true" />,
          onSelect: () => openEditDialog(link)
        },
        {
          id: "delete",
          label: "Xóa liên kết",
          icon: <Trash2 size={14} aria-hidden="true" />,
          tone: "danger",
          onSelect: () => openDeleteDialog(link)
        }
      );

      return { title: `/r/${link.code}`, items: menuItems };
    },
    [openDeleteDialog, openEditDialog, openQrDialog]
  );

  const trackingColumns = useMemo<ColumnDef<TrackingLinkView>[]>(
    () => [
      {
        id: "code",
        header: "Mã rút gọn",
        cell: ({ row }) => {
          const link = row.original;
          return (
            <div className="min-w-0 space-y-1">
              <CopyableText
                value={buildTrackingLinkUrl(link.code)}
                displayText={`/r/${link.code}`}
                label={`liên kết /r/${link.code}`}
                variant="code-badge"
                tone="primary"
              />
              {link.label && (
                <CopyableText
                  value={link.label}
                  label="nhãn liên kết"
                  variant="inline-hover"
                  size="xs"
                  textClassName="text-[var(--muted)]"
                />
              )}
            </div>
          );
        }
      },
      {
        id: "targetPath",
        header: "Trang đích nội bộ",
        cell: ({ row }) => (
          <CopyableText
            value={row.original.targetPath}
            label="trang đích nội bộ"
            variant="code-badge"
            size="xs"
          />
        )
      },
      {
        id: "channel",
        header: "Kênh",
        cell: ({ row }) => (
          <Badge tone="neu">{trackingChannelLabel(row.original.channel)}</Badge>
        )
      },
      {
        id: "clickCount",
        header: "Lượt bấm",
        meta: { align: "right" as const },
        cell: ({ row }) => (
          <strong className="font-semibold tabular-nums text-[var(--fg)]">
            {Number(row.original.clickCount).toLocaleString("vi-VN")}
          </strong>
        )
      },
      {
        id: "status",
        header: "Trạng thái",
        cell: ({ row }) => {
          const link = row.original;
          return (
            <div className="space-y-0.5">
              <StatusBadge
                label={link.isExpired ? "Hết hạn" : "Đang hoạt động"}
                tone={link.isExpired ? "warn" : "ok"}
              />
              {link.expiresAt && (
                <div className="text-[11.5px] text-[var(--muted)] tabular-nums">
                  Hết hạn: {formatVietnamDateTime(link.expiresAt)}
                </div>
              )}
            </div>
          );
        }
      },
      {
        id: "createdAt",
        header: "Ngày tạo",
        cell: ({ row }) => (
          <span className="text-xs tabular-nums text-[var(--muted)]">
            {formatVietnamDateTime(row.original.createdAt)}
          </span>
        )
      },
      {
        id: "actions",
        header: "Thao tác",
        cell: ({ row }) => {
          const link = row.original;
          const isCopied = copiedId === link.id;
          return (
            <div className="flex flex-wrap items-center gap-1.5">
              <Button
                variant="outline"
                size="sm"
                onClick={() => void handleCopyUrl(link)}
                aria-label={`Sao chép liên kết /r/${link.code}`}
              >
                {isCopied ? (
                  <Check size={14} aria-hidden="true" className="text-[var(--ok)]" />
                ) : (
                  <Copy size={14} aria-hidden="true" />
                )}
                <span>{isCopied ? "Đã chép" : "Sao chép"}</span>
              </Button>
              <Button
                variant="outline"
                size="sm"
                onClick={() => openQrDialog(link)}
                aria-label={`Xem mã QR của /r/${link.code}`}
              >
                <QrCode size={14} aria-hidden="true" />
                <span>Mã QR</span>
              </Button>
              <Button
                variant="outline"
                size="sm"
                onClick={() => openEditDialog(link)}
                aria-label={`Sửa liên kết /r/${link.code}`}
              >
                <Pencil size={14} aria-hidden="true" />
                <span>Sửa</span>
              </Button>
              <Button
                variant="ghost"
                size="sm"
                onClick={() => openDeleteDialog(link)}
                aria-label={`Xóa liên kết /r/${link.code}`}
                className="text-[var(--bad-fg)] hover:bg-[var(--bad-bg)] hover:text-[var(--bad-fg)]"
              >
                <Trash2 size={14} aria-hidden="true" />
                <span>Xóa</span>
              </Button>
            </div>
          );
        }
      }
    ],
    [copiedId, handleCopyUrl, openDeleteDialog, openEditDialog, openQrDialog]
  );

  const isSaving = createMutation.isPending || updateMutation.isPending;
  const activeError = editingLink ? updateMutation.error : createMutation.error;
  const items = linksQuery.data?.items ?? [];
  const totalItems = Number(linksQuery.data?.totalItems ?? 0);

  return (
    <section className="min-w-0 space-y-5" aria-label="Quản lý Tiếp thị và Chiến dịch">
      <PageHeader
        title="Quản lý Tiếp thị & Chiến dịch"
        badge={<Badge tone="primary">Tiếp thị &amp; Phân bổ nguồn</Badge>}
        description={
          <>
            Điều phối chiến dịch gửi khách cũ tuân thủ Consent Gate (BR-MKT-01 / BR-CRM-09) và tạo
            liên kết rút gọn{" "}
            <code className="rounded bg-[var(--accent)] px-1 py-0.5 font-mono text-[11.5px]">
              /r/&#123;code&#125;
            </code>{" "}
            kèm mã QR in.
          </>
        }
      />

      <div className="min-w-0">
        <SegmentedTabs
          items={tabItems}
          value={activeTab}
          onChange={(next) => setActiveTab(next as MarketingTabId)}
          ariaLabel="Các mục tiếp thị"
        />
      </div>

      {activeTab === "campaigns" ? (
        <CampaignsTab user={user} marketingApi={marketingApi} />
      ) : activeTab === "referrals" ? (
        <ReferralsTab marketingApi={marketingApi} />
      ) : activeTab === "vouchers" && canManageVouchers ? (
        <VouchersTab marketingApi={marketingApi} />
      ) : (
        <div
          className="min-w-0 space-y-4"
          role="tabpanel"
          id="marketing-panel-tracking-links"
          aria-label="Liên kết theo dõi và mã QR"
        >
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="min-w-0 flex-1 space-y-1">
              <h2 className="text-[16px] font-semibold text-[var(--fg)]">
                Liên kết theo dõi &amp; mã QR
              </h2>
              <p className="max-w-3xl text-[13px] leading-relaxed text-[var(--muted)]">
                Tạo liên kết rút gọn{" "}
                <code className="rounded bg-[var(--accent)] px-1 py-0.5 font-mono text-[11.5px]">
                  /r/&#123;code&#125;
                </code>{" "}
                và mã QR in cho bài đăng, thẻ cảm ơn hoặc kênh Zalo/Facebook. Hệ thống tự ghi nhận
                nguồn đơn hàng trong 30 ngày (không lưu IP, lọc bot và chống bấm trùng 5 phút).
              </p>
            </div>
            <div className="shrink-0">
              <Button variant="primary" size="md" onClick={openCreateDialog}>
                <Plus size={16} aria-hidden="true" />
                <span>Tạo liên kết mới</span>
              </Button>
            </div>
          </div>

          {linksQuery.isError && items.length > 0 && (
            <FormErrorBanner error={linksQuery.error} onReload={() => void linksQuery.refetch()} />
          )}

          <DataTable<TrackingLinkView>
            caption="Danh sách liên kết theo dõi"
            data={items}
            totalItems={totalItems}
            pagination={pagination}
            onPaginationChange={setPagination}
            loading={linksQuery.isPending}
            fetching={linksQuery.isFetching && !linksQuery.isPending}
            error={linksQuery.error}
            onRetry={() => void linksQuery.refetch()}
            onRefresh={() => void linksQuery.refetch()}
            getRowId={(row) => row.id}
            showRowNumbers
            itemUnitLabel="liên kết"
            emptyMessage="Chưa có liên kết theo dõi nào khớp bộ lọc."
            getRowContextMenu={getRowContextMenu}
            toolbarFilters={
              <div className="flex w-full flex-wrap items-center gap-3 sm:w-auto">
                <div className="w-full sm:w-52">
                  <Select
                    id="marketing-channel-filter"
                    ariaLabel="Lọc theo kênh tiếp thị"
                    size="sm"
                    value={channelFilter}
                    options={TRACKING_CHANNEL_FILTER_OPTIONS}
                    onValueChange={(next) => {
                      setChannelFilter(next);
                      setPagination((prev) => ({ ...prev, pageIndex: 0 }));
                    }}
                  />
                </div>
                <CheckboxField
                  id="marketing-include-expired"
                  label="Hiển thị cả liên kết đã hết hạn"
                  checked={includeExpired}
                  onChange={(checked) => {
                    setIncludeExpired(checked);
                    setPagination((prev) => ({ ...prev, pageIndex: 0 }));
                  }}
                />
              </div>
            }
            columns={trackingColumns}
            renderMobileCard={(link, meta) => {
              const isCopied = copiedId === link.id;
              return (
                <div className="min-w-0 space-y-2.5">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0 flex-1 space-y-1">
                      <CopyableText
                        value={buildTrackingLinkUrl(link.code)}
                        displayText={`/r/${link.code}`}
                        label={`liên kết /r/${link.code}`}
                        variant="code-badge"
                        tone="primary"
                      />
                      {link.label && (
                        <CopyableText
                          value={link.label}
                          label="nhãn liên kết"
                          variant="inline-hover"
                          size="xs"
                          textClassName="text-[var(--muted)]"
                        />
                      )}
                    </div>
                    <div className="flex shrink-0 items-center gap-1">
                      <StatusBadge
                        label={link.isExpired ? "Hết hạn" : "Đang hoạt động"}
                        tone={link.isExpired ? "warn" : "ok"}
                      />
                      {meta.openContextMenu && (
                        <RowContextMenuButton
                          ariaLabel={`Tùy chọn cho liên kết /r/${link.code}`}
                          onOpen={meta.openContextMenu}
                        />
                      )}
                    </div>
                  </div>

                  <div className="grid grid-cols-1 gap-1.5 rounded-[var(--radius)] border border-[var(--border-soft)] bg-[var(--canvas)]/70 p-2.5 text-xs">
                    <div className="flex flex-wrap items-center justify-between gap-1.5">
                      <span className="text-[var(--muted)]">Trang đích:</span>
                      <CopyableText
                        value={link.targetPath}
                        label="trang đích nội bộ"
                        variant="code-badge"
                        size="xs"
                      />
                    </div>
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[var(--muted)]">Kênh:</span>
                      <Badge tone="neu">{trackingChannelLabel(link.channel)}</Badge>
                    </div>
                    <div className="flex items-center justify-between gap-2 tabular-nums">
                      <span className="text-[var(--muted)]">Lượt bấm:</span>
                      <strong className="font-semibold text-[var(--fg)]">
                        {Number(link.clickCount).toLocaleString("vi-VN")}
                      </strong>
                    </div>
                    <div className="flex items-center justify-between gap-2 tabular-nums">
                      <span className="text-[var(--muted)]">Ngày tạo:</span>
                      <span className="text-[var(--fg-2)]">
                        {formatVietnamDateTime(link.createdAt)}
                      </span>
                    </div>
                    {link.expiresAt && (
                      <div className="flex items-center justify-between gap-2 tabular-nums">
                        <span className="text-[var(--muted)]">Hết hạn:</span>
                        <span className="text-[var(--fg-2)]">
                          {formatVietnamDateTime(link.expiresAt)}
                        </span>
                      </div>
                    )}
                  </div>

                  <div className="flex flex-wrap items-center gap-1.5">
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() => void handleCopyUrl(link)}
                    >
                      {isCopied ? (
                        <Check size={14} aria-hidden="true" className="text-[var(--ok)]" />
                      ) : (
                        <Copy size={14} aria-hidden="true" />
                      )}
                      <span>{isCopied ? "Đã chép" : "Sao chép"}</span>
                    </Button>
                    <Button variant="outline" size="sm" onClick={() => openQrDialog(link)}>
                      <QrCode size={14} aria-hidden="true" />
                      <span>Mã QR</span>
                    </Button>
                    <Button variant="outline" size="sm" onClick={() => openEditDialog(link)}>
                      <Pencil size={14} aria-hidden="true" />
                      <span>Sửa</span>
                    </Button>
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={() => openDeleteDialog(link)}
                      className="text-[var(--bad-fg)] hover:bg-[var(--bad-bg)] hover:text-[var(--bad-fg)]"
                    >
                      <Trash2 size={14} aria-hidden="true" />
                      <span>Xóa</span>
                    </Button>
                  </div>
                </div>
              );
            }}
          />

          {/* Create / Edit Tracking Link Centered Modal (z-50) */}
          <Modal
            open={editorOpen}
            onOpenChange={(open) => {
              if (!isSaving) {
                setEditorOpen(open);
                if (!open) setEditingLink(null);
              }
            }}
            title={
              editingLink ? `Sửa liên kết /r/${editingLink.code}` : "Tạo liên kết theo dõi mới"
            }
            subtitle="Đường dẫn đích phải là trang nội bộ trên cửa hàng (bắt đầu bằng /) để chống chuyển hướng độc hại."
            size="lg"
            footer={
              <>
                <Button
                  variant="outline"
                  size="md"
                  disabled={isSaving}
                  onClick={() => {
                    setEditorOpen(false);
                    setEditingLink(null);
                  }}
                >
                  Hủy
                </Button>
                <Button
                  variant="primary"
                  size="md"
                  type="submit"
                  form="tracking-link-editor-form"
                  disabled={isSaving}
                >
                  {isSaving ? "Đang lưu…" : editingLink ? "Lưu thay đổi" : "Tạo liên kết"}
                </Button>
              </>
            }
          >
            <form
              id="tracking-link-editor-form"
              className="min-w-0 space-y-4"
              onSubmit={handleSubmit}
              noValidate
            >
              <FormErrorBanner error={activeError} />

              <FormField
                id="tracking-target-path"
                label="Đường dẫn đích"
                required
                error={fieldErrors.targetPath}
              >
                <Input
                  id="tracking-target-path"
                  name="targetPath"
                  type="text"
                  required
                  placeholder="/san-pham/am-tu-sa"
                  value={formValues.targetPath}
                  invalid={Boolean(fieldErrors.targetPath)}
                  disabled={isSaving}
                  onChange={(event) =>
                    setFormValues((prev) => ({ ...prev, targetPath: event.target.value }))
                  }
                />
              </FormField>

              <FormField
                id="tracking-channel"
                label="Kênh tiếp thị"
                error={fieldErrors.channel}
              >
                <Select
                  id="tracking-channel"
                  ariaLabel="Kênh tiếp thị"
                  value={formValues.channel}
                  options={TRACKING_CHANNEL_FORM_OPTIONS}
                  invalid={Boolean(fieldErrors.channel)}
                  disabled={isSaving}
                  onValueChange={(value) =>
                    setFormValues((prev) => ({ ...prev, channel: value }))
                  }
                />
              </FormField>

              <FormField
                id="tracking-label"
                label="Nhãn mô tả (nội bộ)"
                error={fieldErrors.label}
              >
                <Input
                  id="tracking-label"
                  name="label"
                  type="text"
                  maxLength={160}
                  placeholder="Ví dụ: QR thẻ cảm ơn tháng 12"
                  value={formValues.label}
                  invalid={Boolean(fieldErrors.label)}
                  disabled={isSaving}
                  onChange={(event) =>
                    setFormValues((prev) => ({ ...prev, label: event.target.value }))
                  }
                />
              </FormField>

              {!editingLink && (
                <FormField
                  id="tracking-code"
                  label="Mã rút gọn tùy chọn"
                  hint="Để trống để hệ thống tự sinh 8 ký tự (hoặc nhập 6–12 ký tự chữ/số)."
                  error={fieldErrors.code}
                >
                  <Input
                    id="tracking-code"
                    name="code"
                    type="text"
                    maxLength={12}
                    placeholder="Ví dụ: TamGiao12"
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
                id="tracking-expires-at"
                label="Thời điểm hết hạn (tùy chọn)"
                error={fieldErrors.expiresAt}
              >
                <DateTimePicker
                  id="tracking-expires-at"
                  name="expiresAt"
                  ariaLabel="Thời điểm hết hạn"
                  ariaDescribedBy={fieldErrors.expiresAt ? "tracking-expires-at-error" : undefined}
                  value={formValues.expiresAt}
                  clearable
                  invalid={Boolean(fieldErrors.expiresAt)}
                  disabled={isSaving}
                  onValueChange={(value) =>
                    setFormValues((prev) => ({ ...prev, expiresAt: value }))
                  }
                />
              </FormField>
            </form>
          </Modal>

          {/* QR Code Centered Modal (z-50) */}
          <Modal
            open={qrLink !== null}
            onOpenChange={(open) => {
              if (!open) {
                setQrLink(null);
                setQrDataUrl(null);
                setQrError("");
              }
            }}
            title={`Mã QR — /r/${qrLink?.code ?? ""}`}
            subtitle="Quét mã QR hoặc sao chép liên kết để sử dụng cho bài đăng, bao bì hoặc thẻ cảm ơn."
            size="lg"
            footer={
              qrLink ? (
                <>
                  <Button
                    variant="outline"
                    size="md"
                    onClick={() => void handleCopyUrl(qrLink)}
                  >
                    <Copy size={15} aria-hidden="true" />
                    <span>Sao chép liên kết</span>
                  </Button>
                  <a
                    className={buttonClassName({ variant: "outline", size: "md" })}
                    href={buildTrackingLinkUrl(qrLink.code)}
                    target="_blank"
                    rel="noopener noreferrer"
                  >
                    <ExternalLink size={15} aria-hidden="true" />
                    <span>Mở thử</span>
                  </a>
                  {qrDataUrl && (
                    <a
                      className={buttonClassName({ variant: "primary", size: "md" })}
                      href={qrDataUrl}
                      download={`qr-${qrLink.code}.png`}
                    >
                      <Download size={15} aria-hidden="true" />
                      <span>Tải ảnh PNG</span>
                    </a>
                  )}
                </>
              ) : undefined
            }
          >
            {qrLink && (
              <div className="flex min-w-0 flex-col items-center gap-4 py-2 text-center">
                {qrDataUrl ? (
                  <div className="rounded-[var(--radius-card)] border border-[var(--border)] bg-[var(--bg)] p-3 shadow-[var(--shadow-xs)]">
                    {/* Local data URI only, no remote QR service or image optimization. */}
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img
                      src={qrDataUrl}
                      alt={`Mã QR cho liên kết /r/${qrLink.code}`}
                      width={256}
                      height={256}
                      className="block aspect-square h-64 w-64 rounded-[var(--radius-md)] object-contain"
                    />
                  </div>
                ) : qrError ? (
                  <Alert tone="bad" role="alert">
                    {qrError}
                  </Alert>
                ) : (
                  <InlineLoading label="Đang tạo mã QR…" />
                )}

                <div className="flex max-w-full flex-col items-center gap-1.5">
                  <CopyableText
                    value={buildTrackingLinkUrl(qrLink.code)}
                    label="liên kết rút gọn"
                    variant="code-badge"
                    tone="primary"
                    className="max-w-full"
                  />
                  <p className="text-xs text-[var(--muted)]">
                    Đích:{" "}
                    <code className="rounded bg-[var(--accent)] px-1 py-0.5 font-mono text-[11.5px] text-[var(--fg-2)]">
                      {qrLink.targetPath}
                    </code>{" "}
                    · Kênh: <strong className="text-[var(--fg-2)]">{trackingChannelLabel(qrLink.channel)}</strong>
                  </p>
                </div>
              </div>
            )}
          </Modal>

          {/* Delete Tracking Link Confirmation Dialog (z-[80]) */}
          <ConfirmDialog
            open={deletingLink !== null}
            onOpenChange={(open) => {
              if (!open && !deleteMutation.isPending) {
                setDeletingLink(null);
                deleteMutation.reset();
              }
            }}
            title={`Xóa liên kết /r/${deletingLink?.code ?? ""}?`}
            description={
              <div className="space-y-3">
                <p>
                  Hành động này xóa vĩnh viễn liên kết rút gọn và lịch sử lượt bấm đi kèm. Liên kết
                  đã gắn vào đơn hàng hoặc chiến dịch sẽ được bảo vệ không thể xóa.
                </p>
                <FormErrorBanner error={deleteMutation.error} />
              </div>
            }
            confirmLabel={deleteMutation.isPending ? "Đang xóa…" : "Xác nhận xóa"}
            cancelLabel="Quay lại"
            tone="danger"
            busy={deleteMutation.isPending}
            onConfirm={() => {
              if (deletingLink) {
                deleteMutation.mutate(deletingLink.id);
              }
            }}
          />
        </div>
      )}
    </section>
  );
}
