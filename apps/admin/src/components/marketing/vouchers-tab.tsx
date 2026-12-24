"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { ColumnDef } from "@tanstack/react-table";
import { Pencil, Plus, Power } from "lucide-react";
import { isConcurrencyConflict } from "../../lib/api";
import {
  buildCreateVoucherPayload,
  buildPatchVoucherPayload,
  formatVietnamDateTime,
  formatVoucherDiscount,
  MarketingApi,
  marketingQueryKeys,
  setVoucherDiscountType,
  validateVoucherForm,
  VOUCHER_DISCOUNT_TYPES,
  VOUCHER_KINDS,
  VOUCHER_STATUSES,
  voucherKindLabel,
  voucherStatusLabel,
  type VoucherDiscountType,
  type VoucherFormValues,
  type VoucherPage,
  type VoucherStatus,
  type VoucherView
} from "../../lib/marketing-api";
import { keepListWarm } from "../../lib/query-cache";
import {
  Alert,
  Badge,
  Button,
  CopyableText,
  DataTable,
  DateTimePicker,
  FormErrorBanner,
  FormField,
  Input,
  Modal,
  paginationParams,
  RowContextMenuButton,
  Select,
  StatusBadge,
  useToast,
  VOUCHER_STATUS_BADGE,
  type RowContextMenuItem,
  type SelectOption
} from "../ui/index";

function toDatetimeLocalValue(iso: string | null | undefined): string {
  if (!iso) return "";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

function emptyVoucherForm(): VoucherFormValues {
  const now = new Date();
  const nextMonth = new Date(now.getTime() + 30 * 24 * 60 * 60 * 1000);
  return {
    code: "",
    discountType: "fixed",
    discountValue: "100000",
    maxDiscountVnd: "",
    minOrderVnd: "500000",
    usageLimit: "",
    perCustomerLimit: "1",
    boundCustomerId: "",
    startsAt: toDatetimeLocalValue(now.toISOString()),
    endsAt: toDatetimeLocalValue(nextMonth.toISOString()),
    status: "active"
  };
}

function formFromVoucher(v: VoucherView): VoucherFormValues {
  return {
    code: v.code,
    discountType: v.discountType,
    discountValue: String(v.discountValue),
    maxDiscountVnd:
      v.discountType === "percent" && v.maxDiscountVnd != null ? String(v.maxDiscountVnd) : "",
    minOrderVnd: String(v.minOrderVnd),
    usageLimit: v.usageLimit != null ? String(v.usageLimit) : "",
    perCustomerLimit: String(v.perCustomerLimit),
    boundCustomerId: v.boundCustomerId ?? "",
    startsAt: toDatetimeLocalValue(v.startsAt),
    endsAt: toDatetimeLocalValue(v.endsAt),
    status: v.status
  };
}

function formatVnd(amount: number): string {
  return `${Number(amount).toLocaleString("vi-VN")} ₫`;
}

const VOUCHER_STATUS_FILTER_OPTIONS: readonly SelectOption[] = [
  { value: "", label: "Tất cả trạng thái" },
  ...VOUCHER_STATUSES.map((item) => ({ value: item.value, label: item.label }))
];

const VOUCHER_KIND_FILTER_OPTIONS: readonly SelectOption[] = [
  { value: "", label: "Tất cả loại voucher" },
  ...VOUCHER_KINDS.map((item) => ({ value: item.value, label: item.label }))
];

const VOUCHER_DISCOUNT_TYPE_OPTIONS: readonly SelectOption[] = VOUCHER_DISCOUNT_TYPES.map(
  (item) => ({ value: item.value, label: item.label })
);

const VOUCHER_FORM_STATUS_OPTIONS: readonly SelectOption[] = VOUCHER_STATUSES.map((item) => ({
  value: item.value,
  label: item.label
}));

export function VouchersTab({ marketingApi }: { marketingApi: MarketingApi }) {
  const queryClient = useQueryClient();
  const toast = useToast();

  const [statusFilter, setStatusFilter] = useState("");
  const [kindFilter, setKindFilter] = useState("");
  const [searchInput, setSearchInput] = useState("");
  const [debouncedSearch, setDebouncedSearch] = useState("");
  const [pagination, setPagination] = useState({ pageIndex: 0, pageSize: 20 });
  const [conflictActive, setConflictActive] = useState(false);

  const [editorOpen, setEditorOpen] = useState(false);
  const [editingVoucher, setEditingVoucher] = useState<VoucherView | null>(null);
  const [formValues, setFormValues] = useState<VoucherFormValues>(() => emptyVoucherForm());
  const [fieldErrors, setFieldErrors] = useState<
    Partial<Record<keyof VoucherFormValues, string>>
  >({});

  // 450ms debounce for typing; 0ms immediate clear handled in onSearchChange
  useEffect(() => {
    const trimmed = searchInput.trim();
    if (trimmed === "") return;
    const timer = window.setTimeout(() => {
      setDebouncedSearch(trimmed);
    }, 450);
    return () => window.clearTimeout(timer);
  }, [searchInput]);

  const pageParams = paginationParams(pagination);

  const vouchersQuery = useQuery<VoucherPage>({
    queryKey: marketingQueryKeys.vouchers(
      statusFilter,
      kindFilter,
      debouncedSearch,
      pageParams.page,
      pageParams.pageSize
    ),
    queryFn: ({ signal }) =>
      marketingApi.listVouchers(
        {
          status: statusFilter || undefined,
          kind: kindFilter || undefined,
          q: debouncedSearch || undefined,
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

  const invalidateVouchers = async () => {
    await queryClient.invalidateQueries({ queryKey: ["marketing", "vouchers"] });
  };

  const createMutation = useMutation({
    mutationFn: (values: VoucherFormValues) =>
      marketingApi.createVoucher(buildCreateVoucherPayload(values)),
    onSuccess: async (created) => {
      setEditorOpen(false);
      setEditingVoucher(null);
      setConflictActive(false);
      toast.success(`Đã tạo mã giảm giá ${created.code}`);
      await invalidateVouchers();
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
      values: VoucherFormValues;
    }) => marketingApi.patchVoucher(id, buildPatchVoucherPayload(rowVersion, values)),
    onSuccess: async (updated) => {
      setEditorOpen(false);
      setEditingVoucher(null);
      setConflictActive(false);
      toast.success(`Đã cập nhật mã giảm giá ${updated.code}`);
      await invalidateVouchers();
    },
    onError: (error) => {
      if (isConcurrencyConflict(error)) {
        setConflictActive(true);
      }
    }
  });

  const toggleStatusMutation = useMutation({
    mutationFn: (voucher: VoucherView) =>
      marketingApi.patchVoucher(voucher.id, {
        rowVersion: voucher.rowVersion,
        status: voucher.status === "active" ? "disabled" : "active"
      }),
    onSuccess: async (updated) => {
      setConflictActive(false);
      toast.success(
        updated.status === "active"
          ? `Đã kích hoạt lại mã giảm giá ${updated.code}`
          : `Đã tạm tắt mã giảm giá ${updated.code}`
      );
      await invalidateVouchers();
    },
    onError: (error) => {
      if (isConcurrencyConflict(error)) {
        setConflictActive(true);
      }
    }
  });

  const openCreateDialog = useCallback(() => {
    setFieldErrors({});
    setConflictActive(false);
    createMutation.reset();
    patchMutation.reset();
    setEditingVoucher(null);
    setFormValues(emptyVoucherForm());
    setEditorOpen(true);
  }, [createMutation, patchMutation]);

  const openEditDialog = useCallback(
    (voucher: VoucherView) => {
      setFieldErrors({});
      setConflictActive(false);
      createMutation.reset();
      patchMutation.reset();
      setEditingVoucher(voucher);
      setFormValues(formFromVoucher(voucher));
      setEditorOpen(true);
    },
    [createMutation, patchMutation]
  );

  const handleSubmit = (event: React.FormEvent) => {
    event.preventDefault();
    const mode = editingVoucher ? "edit" : "create";
    const validation = validateVoucherForm(formValues, mode);
    if (!validation.ok) {
      setFieldErrors(validation.errors);
      return;
    }
    setFieldErrors({});
    if (editingVoucher) {
      patchMutation.mutate({
        id: editingVoucher.id,
        rowVersion: editingVoucher.rowVersion,
        values: formValues
      });
    } else {
      createMutation.mutate(formValues);
    }
  };

  const isSaving = createMutation.isPending || patchMutation.isPending;
  const activeError = editingVoucher ? patchMutation.error : createMutation.error;
  const items = vouchersQuery.data?.items ?? [];
  const totalItems = Number(vouchersQuery.data?.totalItems ?? 0);

  const getRowContextMenu = useCallback(
    (v: VoucherView): { title: string; items: RowContextMenuItem[] } => {
      const menuItems: RowContextMenuItem[] = [
        {
          id: "copy-code",
          label: "Sao chép mã voucher",
          hint: v.code,
          copyValue: v.code,
          copyLabel: "mã voucher"
        },
        {
          id: "copy-discount",
          label: "Sao chép mức giảm",
          hint: formatVoucherDiscount(v),
          copyValue: `${v.code} — Giảm ${formatVoucherDiscount(v)}`,
          copyLabel: "thông tin ưu đãi voucher"
        }
      ];

      if (v.boundCustomerCode) {
        menuItems.push({
          id: "copy-customer",
          label: "Sao chép mã khách gắn riêng",
          hint: v.boundCustomerCode,
          copyValue: v.boundCustomerCode,
          copyLabel: "mã khách hàng"
        });
      }

      menuItems.push(
        {
          id: "edit",
          label: "Sửa voucher",
          icon: <Pencil size={14} aria-hidden="true" />,
          dividerBefore: true,
          onSelect: () => openEditDialog(v)
        },
        {
          id: "toggle-status",
          label: v.status === "active" ? "Tạm tắt voucher" : "Kích hoạt lại voucher",
          icon: <Power size={14} aria-hidden="true" />,
          tone: v.status === "active" ? "danger" : "default",
          disabled: toggleStatusMutation.isPending,
          onSelect: () => toggleStatusMutation.mutate(v)
        }
      );

      return { title: `Voucher ${v.code}`, items: menuItems };
    },
    [openEditDialog, toggleStatusMutation]
  );

  const columns = useMemo<ColumnDef<VoucherView>[]>(
    () => [
      {
        id: "code",
        header: "Mã voucher",
        cell: ({ row }) => {
          const v = row.original;
          return (
            <div className="min-w-0 space-y-1">
              <CopyableText
                value={v.code}
                label="mã voucher"
                variant="code-badge"
                tone="primary"
              />
              <div className="text-xs text-[var(--muted)]">{voucherKindLabel(v.kind)}</div>
            </div>
          );
        }
      },
      {
        id: "discount",
        header: "Mức giảm",
        cell: ({ row }) => {
          const v = row.original;
          return (
            <div className="min-w-0 space-y-0.5">
              <div className="font-semibold tabular-nums text-[var(--fg)]">
                {formatVoucherDiscount(v)}
              </div>
              <div className="text-xs text-[var(--muted)] tabular-nums">
                Đơn tối thiểu: {formatVnd(v.minOrderVnd)}
              </div>
            </div>
          );
        }
      },
      {
        id: "usage",
        header: "Lượt dùng",
        meta: { align: "right" as const },
        cell: ({ row }) => {
          const v = row.original;
          return (
            <div className="space-y-0.5 tabular-nums">
              <div className="font-semibold text-[var(--fg)]">
                {v.usedCount} / {v.usageLimit != null ? v.usageLimit : "∞"}
              </div>
              <div className="text-xs text-[var(--muted)]">Mỗi khách: {v.perCustomerLimit}</div>
            </div>
          );
        }
      },
      {
        id: "boundCustomer",
        header: "Khách gắn riêng",
        cell: ({ row }) => {
          const v = row.original;
          if (!v.boundCustomerId) {
            return <Badge tone="neu">Dùng chung</Badge>;
          }
          return (
            <div className="min-w-0 space-y-1">
              <Link
                href={`/customers/${v.boundCustomerId}`}
                className="block truncate text-[13px] font-medium text-[var(--primary)] hover:underline"
              >
                {v.boundCustomerName ?? v.boundCustomerCode ?? v.boundCustomerId}
              </Link>
              {v.boundCustomerCode && (
                <CopyableText
                  value={v.boundCustomerCode}
                  label="mã khách hàng"
                  variant="code-badge"
                  size="xs"
                />
              )}
            </div>
          );
        }
      },
      {
        id: "validity",
        header: "Hiệu lực",
        cell: ({ row }) => (
          <div className="space-y-0.5 text-xs tabular-nums">
            <div className="text-[var(--fg-2)]">Từ: {formatVietnamDateTime(row.original.startsAt)}</div>
            <div className="text-[var(--muted)]">Đến: {formatVietnamDateTime(row.original.endsAt)}</div>
          </div>
        )
      },
      {
        id: "status",
        header: "Trạng thái",
        cell: ({ row }) => {
          const meta = VOUCHER_STATUS_BADGE[row.original.status] ?? {
            label: voucherStatusLabel(row.original.status),
            tone: "neu" as const
          };
          return <StatusBadge label={meta.label} tone={meta.tone} />;
        }
      },
      {
        id: "actions",
        header: "Thao tác",
        cell: ({ row }) => {
          const v = row.original;
          return (
            <div className="flex flex-wrap items-center gap-1.5">
              <Button
                variant="outline"
                size="sm"
                onClick={() => openEditDialog(v)}
                aria-label={`Sửa voucher ${v.code}`}
              >
                <Pencil size={14} aria-hidden="true" />
                <span>Sửa</span>
              </Button>
              <Button
                variant="outline"
                size="sm"
                disabled={toggleStatusMutation.isPending}
                onClick={() => toggleStatusMutation.mutate(v)}
                aria-label={
                  v.status === "active"
                    ? `Tạm tắt voucher ${v.code}`
                    : `Kích hoạt voucher ${v.code}`
                }
              >
                <Power size={14} aria-hidden="true" />
                <span>{v.status === "active" ? "Tạm tắt" : "Kích hoạt"}</span>
              </Button>
            </div>
          );
        }
      }
    ],
    [openEditDialog, toggleStatusMutation]
  );

  return (
    <div
      className="min-w-0 space-y-4"
      role="tabpanel"
      id="marketing-panel-vouchers"
      aria-label="Mã giảm giá (Voucher)"
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 flex-1 space-y-1">
          <h2 className="text-[16px] font-semibold text-[var(--fg)]">Mã giảm giá (Voucher)</h2>
          <p className="max-w-3xl text-[13px] leading-relaxed text-[var(--muted)]">
            Quản lý mã giảm giá thủ công và theo dõi voucher thưởng giới thiệu (yêu cầu quyền{" "}
            <code className="rounded bg-[var(--accent)] px-1 py-0.5 font-mono text-[11.5px]">
              pricing.write
            </code>
            ). Voucher chỉ áp tối đa 1 mã/đơn và giảm theo phần trăm tối đa 50%.
          </p>
        </div>
        <div className="shrink-0">
          <Button variant="primary" size="md" onClick={openCreateDialog}>
            <Plus size={16} aria-hidden="true" />
            <span>Tạo voucher mới</span>
          </Button>
        </div>
      </div>

      {conflictActive && (
        <Alert
          tone="warn"
          role="alert"
          title="Xung đột phiên bản (409)"
          action={
            <Button
              variant="outline"
              size="sm"
              onClick={() => {
                setConflictActive(false);
                void vouchersQuery.refetch();
              }}
            >
              Tải lại danh sách
            </Button>
          }
        >
          Voucher vừa được người khác cập nhật. Hãy tải lại danh sách để lấy phiên bản mới nhất.
        </Alert>
      )}
      {vouchersQuery.isError && items.length > 0 && (
        <FormErrorBanner
          error={vouchersQuery.error}
          onReload={() => void vouchersQuery.refetch()}
        />
      )}
      {toggleStatusMutation.isError && <FormErrorBanner error={toggleStatusMutation.error} />}

      <DataTable<VoucherView>
        caption="Danh sách mã giảm giá"
        data={items}
        totalItems={totalItems}
        pagination={pagination}
        onPaginationChange={setPagination}
        loading={vouchersQuery.isPending}
        fetching={vouchersQuery.isFetching && !vouchersQuery.isPending}
        searchLoading={searchInput.trim() !== debouncedSearch}
        error={vouchersQuery.error}
        onRetry={() => void vouchersQuery.refetch()}
        onRefresh={() => void vouchersQuery.refetch()}
        getRowId={(row) => row.id}
        showRowNumbers
        itemUnitLabel="voucher"
        emptyMessage="Chưa có mã giảm giá nào khớp bộ lọc."
        searchValue={searchInput}
        onSearchChange={(next) => {
          setSearchInput(next);
          if (next.trim() === "") {
            setDebouncedSearch("");
          }
          setPagination((prev) => ({ ...prev, pageIndex: 0 }));
        }}
        searchPlaceholder="Tìm theo mã voucher (VD: TET2026)…"
        searchLabel="Tìm theo mã voucher"
        getRowContextMenu={getRowContextMenu}
        toolbarFilters={
          <div className="flex w-full flex-wrap items-center gap-2 sm:w-auto">
            <div className="w-full sm:w-44">
              <Select
                id="voucher-status-filter"
                ariaLabel="Lọc theo trạng thái voucher"
                size="sm"
                value={statusFilter}
                options={VOUCHER_STATUS_FILTER_OPTIONS}
                onValueChange={(next) => {
                  setStatusFilter(next);
                  setPagination((prev) => ({ ...prev, pageIndex: 0 }));
                }}
              />
            </div>
            <div className="w-full sm:w-48">
              <Select
                id="voucher-kind-filter"
                ariaLabel="Lọc theo loại voucher"
                size="sm"
                value={kindFilter}
                options={VOUCHER_KIND_FILTER_OPTIONS}
                onValueChange={(next) => {
                  setKindFilter(next);
                  setPagination((prev) => ({ ...prev, pageIndex: 0 }));
                }}
              />
            </div>
          </div>
        }
        columns={columns}
        renderMobileCard={(v, meta) => {
          const statusMeta = VOUCHER_STATUS_BADGE[v.status] ?? {
            label: voucherStatusLabel(v.status),
            tone: "neu" as const
          };
          return (
            <div className="min-w-0 space-y-2.5">
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0 flex-1 space-y-1">
                  <CopyableText
                    value={v.code}
                    label="mã voucher"
                    variant="code-badge"
                    tone="primary"
                  />
                  <p className="text-xs text-[var(--muted)]">{voucherKindLabel(v.kind)}</p>
                </div>
                <div className="flex shrink-0 items-center gap-1">
                  <StatusBadge label={statusMeta.label} tone={statusMeta.tone} />
                  {meta.openContextMenu && (
                    <RowContextMenuButton
                      ariaLabel={`Tùy chọn cho voucher ${v.code}`}
                      onOpen={meta.openContextMenu}
                    />
                  )}
                </div>
              </div>

              <div className="grid grid-cols-1 gap-1.5 rounded-[var(--radius)] border border-[var(--border-soft)] bg-[var(--canvas)]/70 p-2.5 text-xs">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[var(--muted)]">Mức giảm:</span>
                  <strong className="font-semibold tabular-nums text-[var(--fg)]">
                    {formatVoucherDiscount(v)}
                  </strong>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[var(--muted)]">Đơn tối thiểu:</span>
                  <span className="tabular-nums text-[var(--fg-2)]">{formatVnd(v.minOrderVnd)}</span>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[var(--muted)]">Lượt dùng:</span>
                  <span className="tabular-nums text-[var(--fg-2)]">
                    {v.usedCount} / {v.usageLimit != null ? v.usageLimit : "∞"} (mỗi khách:{" "}
                    {v.perCustomerLimit})
                  </span>
                </div>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-[var(--muted)]">Khách gắn riêng:</span>
                  {v.boundCustomerId ? (
                    <Link
                      href={`/customers/${v.boundCustomerId}`}
                      className="font-medium text-[var(--primary)] hover:underline"
                    >
                      {v.boundCustomerName ?? v.boundCustomerCode ?? v.boundCustomerId}
                    </Link>
                  ) : (
                    <span className="text-[var(--muted)]">Dùng chung</span>
                  )}
                </div>
                <div className="flex items-center justify-between gap-2 tabular-nums">
                  <span className="text-[var(--muted)]">Hiệu lực:</span>
                  <span className="text-right text-[var(--fg-2)]">
                    {formatVietnamDateTime(v.startsAt)} → {formatVietnamDateTime(v.endsAt)}
                  </span>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-1.5">
                <Button variant="outline" size="sm" onClick={() => openEditDialog(v)}>
                  <Pencil size={14} aria-hidden="true" />
                  <span>Sửa</span>
                </Button>
                <Button
                  variant="outline"
                  size="sm"
                  disabled={toggleStatusMutation.isPending}
                  onClick={() => toggleStatusMutation.mutate(v)}
                >
                  <Power size={14} aria-hidden="true" />
                  <span>{v.status === "active" ? "Tạm tắt" : "Kích hoạt"}</span>
                </Button>
              </div>
            </div>
          );
        }}
      />

      {/* Create / Edit Voucher Centered Modal (z-50) */}
      <Modal
        open={editorOpen}
        onOpenChange={(open) => {
          if (!isSaving) {
            setEditorOpen(open);
            if (!open) setEditingVoucher(null);
          }
        }}
        title={
          editingVoucher
            ? `Cập nhật voucher ${editingVoucher.code}`
            : "Tạo mã giảm giá (Voucher) mới"
        }
        subtitle={
          editingVoucher
            ? "Cập nhật thông số mã giảm giá (đồng bộ lạc quan theo rowVersion). Mã đã sử dụng không thể đổi loại hoặc giá trị giảm."
            : "Tạo voucher thủ công cho chiến dịch hoặc chăm sóc khách hàng."
        }
        size="xl"
        footer={
          <>
            <Button
              variant="outline"
              size="md"
              disabled={isSaving}
              onClick={() => {
                setEditorOpen(false);
                setEditingVoucher(null);
              }}
            >
              Hủy
            </Button>
            <Button
              variant="primary"
              size="md"
              type="submit"
              form="voucher-editor-form"
              disabled={isSaving}
            >
              {isSaving ? "Đang lưu…" : editingVoucher ? "Lưu thay đổi" : "Tạo voucher"}
            </Button>
          </>
        }
      >
        <form
          id="voucher-editor-form"
          className="min-w-0 space-y-4"
          onSubmit={handleSubmit}
          noValidate
        >
          <FormErrorBanner error={activeError} />

          <div className="grid min-w-0 grid-cols-1 gap-4 sm:grid-cols-2">
            {!editingVoucher && (
              <FormField
                id="voucher-code"
                label="Mã voucher"
                required
                error={fieldErrors.code}
                hint="4–20 ký tự chữ in hoa hoặc số (A-Z, 0-9)."
              >
                <Input
                  id="voucher-code"
                  name="code"
                  type="text"
                  required
                  maxLength={20}
                  placeholder="Ví dụ: TET2026"
                  value={formValues.code}
                  invalid={Boolean(fieldErrors.code)}
                  disabled={isSaving}
                  onChange={(event) =>
                    setFormValues((prev) => ({ ...prev, code: event.target.value.toUpperCase() }))
                  }
                />
              </FormField>
            )}

            <FormField
              id="voucher-discount-type"
              label="Loại giảm giá"
              required
              error={fieldErrors.discountType}
            >
              <Select
                id="voucher-discount-type"
                ariaLabel="Loại giảm giá"
                value={formValues.discountType}
                options={VOUCHER_DISCOUNT_TYPE_OPTIONS}
                invalid={Boolean(fieldErrors.discountType)}
                disabled={isSaving}
                onValueChange={(value) => {
                  const nextType = value as VoucherDiscountType;
                  setFormValues((prev) => setVoucherDiscountType(prev, nextType));
                  if (nextType === "fixed") {
                    setFieldErrors((prev) => ({ ...prev, maxDiscountVnd: undefined }));
                  }
                }}
              />
            </FormField>

            <FormField
              id="voucher-discount-value"
              label={
                formValues.discountType === "percent"
                  ? "Phần trăm giảm (1–50%)"
                  : "Số tiền giảm (VND)"
              }
              required
              error={fieldErrors.discountValue}
            >
              <Input
                id="voucher-discount-value"
                name="discountValue"
                type="number"
                min={1}
                max={formValues.discountType === "percent" ? 50 : undefined}
                required
                value={formValues.discountValue}
                invalid={Boolean(fieldErrors.discountValue)}
                disabled={isSaving}
                onChange={(event) =>
                  setFormValues((prev) => ({ ...prev, discountValue: event.target.value }))
                }
              />
            </FormField>

            {formValues.discountType === "percent" && (
              <FormField
                id="voucher-max-discount"
                label="Mức giảm tối đa (VND, tùy chọn)"
                error={fieldErrors.maxDiscountVnd}
              >
                <Input
                  id="voucher-max-discount"
                  name="maxDiscountVnd"
                  type="number"
                  min={1}
                  placeholder="Ví dụ: 300000"
                  value={formValues.maxDiscountVnd}
                  invalid={Boolean(fieldErrors.maxDiscountVnd)}
                  disabled={isSaving}
                  onChange={(event) =>
                    setFormValues((prev) => ({ ...prev, maxDiscountVnd: event.target.value }))
                  }
                />
              </FormField>
            )}

            <FormField
              id="voucher-min-order"
              label="Giá trị đơn tối thiểu (VND)"
              required
              error={fieldErrors.minOrderVnd}
            >
              <Input
                id="voucher-min-order"
                name="minOrderVnd"
                type="number"
                min={0}
                value={formValues.minOrderVnd}
                invalid={Boolean(fieldErrors.minOrderVnd)}
                disabled={isSaving}
                onChange={(event) =>
                  setFormValues((prev) => ({ ...prev, minOrderVnd: event.target.value }))
                }
              />
            </FormField>

            <FormField
              id="voucher-usage-limit"
              label="Tổng số lượt dùng"
              hint="Để trống nếu không giới hạn."
              error={fieldErrors.usageLimit}
            >
              <Input
                id="voucher-usage-limit"
                name="usageLimit"
                type="number"
                min={1}
                placeholder="Không giới hạn"
                value={formValues.usageLimit}
                invalid={Boolean(fieldErrors.usageLimit)}
                disabled={isSaving}
                onChange={(event) =>
                  setFormValues((prev) => ({ ...prev, usageLimit: event.target.value }))
                }
              />
            </FormField>

            <FormField
              id="voucher-per-customer-limit"
              label="Số lượt dùng mỗi khách"
              required
              error={fieldErrors.perCustomerLimit}
            >
              <Input
                id="voucher-per-customer-limit"
                name="perCustomerLimit"
                type="number"
                min={1}
                required
                value={formValues.perCustomerLimit}
                invalid={Boolean(fieldErrors.perCustomerLimit)}
                disabled={isSaving}
                onChange={(event) =>
                  setFormValues((prev) => ({ ...prev, perCustomerLimit: event.target.value }))
                }
              />
            </FormField>

            <FormField
              id="voucher-status"
              label="Trạng thái"
              required
              error={fieldErrors.status}
            >
              <Select
                id="voucher-status"
                ariaLabel="Trạng thái voucher"
                value={formValues.status}
                options={VOUCHER_FORM_STATUS_OPTIONS}
                invalid={Boolean(fieldErrors.status)}
                disabled={isSaving}
                onValueChange={(value) =>
                  setFormValues((prev) => ({ ...prev, status: value as VoucherStatus }))
                }
              />
            </FormField>

            <FormField
              id="voucher-starts-at"
              label="Bắt đầu hiệu lực"
              required
              error={fieldErrors.startsAt}
            >
              <DateTimePicker
                id="voucher-starts-at"
                name="startsAt"
                ariaLabel="Bắt đầu hiệu lực"
                ariaDescribedBy={fieldErrors.startsAt ? "voucher-starts-at-error" : undefined}
                required
                clearable={false}
                value={formValues.startsAt}
                invalid={Boolean(fieldErrors.startsAt)}
                disabled={isSaving}
                onValueChange={(value) =>
                  setFormValues((prev) => ({ ...prev, startsAt: value }))
                }
              />
            </FormField>

            <FormField
              id="voucher-ends-at"
              label="Kết thúc hiệu lực"
              required
              error={fieldErrors.endsAt}
            >
              <DateTimePicker
                id="voucher-ends-at"
                name="endsAt"
                ariaLabel="Kết thúc hiệu lực"
                ariaDescribedBy={fieldErrors.endsAt ? "voucher-ends-at-error" : undefined}
                required
                clearable={false}
                value={formValues.endsAt}
                min={formValues.startsAt || undefined}
                invalid={Boolean(fieldErrors.endsAt)}
                disabled={isSaving}
                onValueChange={(value) =>
                  setFormValues((prev) => ({ ...prev, endsAt: value }))
                }
              />
            </FormField>
          </div>

          <FormField
            id="voucher-bound-customer"
            label="UUID khách hàng gắn riêng (tùy chọn)"
            hint="Để trống nếu mọi khách hàng đều có thể áp dụng."
            error={fieldErrors.boundCustomerId}
          >
            <Input
              id="voucher-bound-customer"
              name="boundCustomerId"
              type="text"
              placeholder="Ví dụ: 0195a3d4-..."
              value={formValues.boundCustomerId}
              invalid={Boolean(fieldErrors.boundCustomerId)}
              disabled={isSaving}
              onChange={(event) =>
                setFormValues((prev) => ({ ...prev, boundCustomerId: event.target.value }))
              }
            />
          </FormField>
        </form>
      </Modal>
    </div>
  );
}
