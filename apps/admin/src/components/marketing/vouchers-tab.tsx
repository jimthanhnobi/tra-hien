"use client";

import { useState } from "react";
import Link from "next/link";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import * as Dialog from "@radix-ui/react-dialog";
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
import { DataTable, paginationParams } from "../data-table";
import { Feedback, FormError } from "../ui";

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
    maxDiscountVnd: v.discountType === "percent" && v.maxDiscountVnd != null ? String(v.maxDiscountVnd) : "",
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

export function VouchersTab({ marketingApi }: { marketingApi: MarketingApi }) {
  const queryClient = useQueryClient();

  const [statusFilter, setStatusFilter] = useState("");
  const [kindFilter, setKindFilter] = useState("");
  const [searchQuery, setSearchQuery] = useState("");
  const [pagination, setPagination] = useState({ pageIndex: 0, pageSize: 20 });
  const [notice, setNotice] = useState("");
  const [conflictActive, setConflictActive] = useState(false);

  const [editorOpen, setEditorOpen] = useState(false);
  const [editingVoucher, setEditingVoucher] = useState<VoucherView | null>(null);
  const [formValues, setFormValues] = useState<VoucherFormValues>(() => emptyVoucherForm());
  const [fieldErrors, setFieldErrors] = useState<Partial<Record<keyof VoucherFormValues, string>>>({});

  const pageParams = paginationParams(pagination);

  const vouchersQuery = useQuery<VoucherPage>({
    queryKey: marketingQueryKeys.vouchers(
      statusFilter,
      kindFilter,
      searchQuery.trim(),
      pageParams.page,
      pageParams.pageSize
    ),
    queryFn: ({ signal }) =>
      marketingApi.listVouchers(
        {
          status: statusFilter || undefined,
          kind: kindFilter || undefined,
          q: searchQuery.trim() || undefined,
          page: pageParams.page,
          pageSize: pageParams.pageSize
        },
        signal
      )
  });

  const invalidateVouchers = async () => {
    await queryClient.invalidateQueries({ queryKey: ["marketing", "vouchers"] });
  };

  const createMutation = useMutation({
    mutationFn: (values: VoucherFormValues) =>
      marketingApi.createVoucher(buildCreateVoucherPayload(values)),
    onSuccess: async created => {
      setEditorOpen(false);
      setEditingVoucher(null);
      setConflictActive(false);
      setNotice(`Đã tạo mã giảm giá ${created.code}.`);
      await invalidateVouchers();
    }
  });

  const patchMutation = useMutation({
    mutationFn: ({ id, rowVersion, values }: { id: string; rowVersion: string; values: VoucherFormValues }) =>
      marketingApi.patchVoucher(id, buildPatchVoucherPayload(rowVersion, values)),
    onSuccess: async updated => {
      setEditorOpen(false);
      setEditingVoucher(null);
      setConflictActive(false);
      setNotice(`Đã cập nhật mã giảm giá ${updated.code}.`);
      await invalidateVouchers();
    },
    onError: error => {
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
    onSuccess: async updated => {
      setConflictActive(false);
      setNotice(
        updated.status === "active"
          ? `Đã kích hoạt lại mã giảm giá ${updated.code}.`
          : `Đã tạm tắt mã giảm giá ${updated.code}.`
      );
      await invalidateVouchers();
    },
    onError: error => {
      if (isConcurrencyConflict(error)) {
        setConflictActive(true);
      }
    }
  });

  const openCreateDialog = () => {
    setNotice("");
    setFieldErrors({});
    setConflictActive(false);
    createMutation.reset();
    patchMutation.reset();
    setEditingVoucher(null);
    setFormValues(emptyVoucherForm());
    setEditorOpen(true);
  };

  const openEditDialog = (voucher: VoucherView) => {
    setNotice("");
    setFieldErrors({});
    setConflictActive(false);
    createMutation.reset();
    patchMutation.reset();
    setEditingVoucher(voucher);
    setFormValues(formFromVoucher(voucher));
    setEditorOpen(true);
  };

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

  return (
    <div
      className="inventory-stack"
      role="tabpanel"
      id="marketing-panel-vouchers"
      aria-labelledby="marketing-tab-vouchers"
    >
      <div className="finance-section-head">
        <div>
          <h2>Mã giảm giá (Voucher)</h2>
          <p className="hint">
            Quản lý mã giảm giá thủ công và theo dõi voucher thưởng giới thiệu (yêu cầu quyền <code>pricing.write</code>). Voucher chỉ áp tối đa 1 mã/đơn và giảm theo phần trăm tối đa 50%.
          </p>
        </div>
        <div className="finance-actions">
          <button type="button" className="button" onClick={openCreateDialog}>
            <Plus size={17} aria-hidden="true" />
            <span>Tạo voucher mới</span>
          </button>
        </div>
      </div>

      {notice && <Feedback>{notice}</Feedback>}
      {conflictActive && (
        <div className="inventory-conflict-bar" role="alert">
          <span>Voucher vừa được người khác cập nhật. Hãy tải lại danh sách để lấy phiên bản mới nhất.</span>
          <button
            type="button"
            className="button secondary"
            onClick={() => {
              setConflictActive(false);
              void vouchersQuery.refetch();
            }}
          >
            Tải lại danh sách
          </button>
        </div>
      )}
      {vouchersQuery.isError && <FormError error={vouchersQuery.error} />}
      {toggleStatusMutation.isError && <FormError error={toggleStatusMutation.error} />}

      <div className="toolbar" role="search" aria-label="Lọc mã giảm giá">
        <div className="field">
          <label htmlFor="voucher-search-code">Tìm theo mã</label>
          <input
            id="voucher-search-code"
            type="text"
            placeholder="Ví dụ: TET2026"
            value={searchQuery}
            onChange={event => {
              setSearchQuery(event.target.value);
              setPagination(prev => ({ ...prev, pageIndex: 0 }));
            }}
          />
        </div>

        <div className="field">
          <label htmlFor="voucher-status-filter">Trạng thái</label>
          <select
            id="voucher-status-filter"
            value={statusFilter}
            onChange={event => {
              setStatusFilter(event.target.value);
              setPagination(prev => ({ ...prev, pageIndex: 0 }));
            }}
          >
            <option value="">Tất cả trạng thái</option>
            {VOUCHER_STATUSES.map(item => (
              <option key={item.value} value={item.value}>
                {item.label}
              </option>
            ))}
          </select>
        </div>

        <div className="field">
          <label htmlFor="voucher-kind-filter">Loại voucher</label>
          <select
            id="voucher-kind-filter"
            value={kindFilter}
            onChange={event => {
              setKindFilter(event.target.value);
              setPagination(prev => ({ ...prev, pageIndex: 0 }));
            }}
          >
            <option value="">Tất cả loại</option>
            {VOUCHER_KINDS.map(item => (
              <option key={item.value} value={item.value}>
                {item.label}
              </option>
            ))}
          </select>
        </div>
      </div>

      <DataTable<VoucherView>
        caption="Danh sách mã giảm giá"
        data={items}
        totalItems={totalItems}
        pagination={pagination}
        onPaginationChange={setPagination}
        loading={vouchersQuery.isPending}
        error={vouchersQuery.error}
        onRetry={() => void vouchersQuery.refetch()}
        getRowId={row => row.id}
        columns={[
          {
            id: "code",
            header: "Mã voucher",
            cell: ({ row }) => {
              const v = row.original;
              return (
                <div>
                  <code>{v.code}</code>
                  <div className="hint">{voucherKindLabel(v.kind)}</div>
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
                <div>
                  <strong>{formatVoucherDiscount(v)}</strong>
                  <div className="hint">Đơn tối thiểu: {formatVnd(v.minOrderVnd)}</div>
                </div>
              );
            }
          },
          {
            id: "usage",
            header: "Lượt dùng",
            cell: ({ row }) => {
              const v = row.original;
              return (
                <div>
                  <strong>
                    {v.usedCount} / {v.usageLimit != null ? v.usageLimit : "∞"}
                  </strong>
                  <div className="hint">Mỗi khách: {v.perCustomerLimit}</div>
                </div>
              );
            }
          },
          {
            id: "boundCustomer",
            header: "Khách gắn riêng",
            cell: ({ row }) => {
              const v = row.original;
              if (!v.boundCustomerId) return <span className="hint">Dùng chung</span>;
              return (
                <div>
                  <Link className="product-link-button" href={`/customers/${v.boundCustomerId}`}>
                    {v.boundCustomerName ?? v.boundCustomerCode ?? v.boundCustomerId}
                  </Link>
                  {v.boundCustomerCode && (
                    <div className="hint">
                      <code>{v.boundCustomerCode}</code>
                    </div>
                  )}
                </div>
              );
            }
          },
          {
            id: "validity",
            header: "Hiệu lực",
            cell: ({ row }) => (
              <div>
                <div>Từ: {formatVietnamDateTime(row.original.startsAt)}</div>
                <div className="hint">Đến: {formatVietnamDateTime(row.original.endsAt)}</div>
              </div>
            )
          },
          {
            id: "status",
            header: "Trạng thái",
            cell: ({ row }) => (
              <span className={`badge ${row.original.status === "active" ? "success" : "warning"}`}>
                {voucherStatusLabel(row.original.status)}
              </span>
            )
          },
          {
            id: "actions",
            header: "Thao tác",
            cell: ({ row }) => {
              const v = row.original;
              return (
                <div className="row-actions">
                  <button
                    type="button"
                    className="button secondary small"
                    onClick={() => openEditDialog(v)}
                    aria-label={`Sửa voucher ${v.code}`}
                  >
                    <Pencil size={15} aria-hidden="true" />
                    <span>Sửa</span>
                  </button>
                  <button
                    type="button"
                    className="button secondary small"
                    disabled={toggleStatusMutation.isPending}
                    onClick={() => toggleStatusMutation.mutate(v)}
                    aria-label={v.status === "active" ? `Tạm tắt voucher ${v.code}` : `Kích hoạt voucher ${v.code}`}
                  >
                    <Power size={15} aria-hidden="true" />
                    <span>{v.status === "active" ? "Tạm tắt" : "Kích hoạt"}</span>
                  </button>
                </div>
              );
            }
          }
        ]}
      />

      <Dialog.Root
        open={editorOpen}
        onOpenChange={open => {
          if (!isSaving) {
            setEditorOpen(open);
            if (!open) setEditingVoucher(null);
          }
        }}
      >
        <Dialog.Portal>
          <Dialog.Overlay className="overlay" />
          <Dialog.Content className="dialog">
            <Dialog.Title>
              {editingVoucher ? `Cập nhật voucher ${editingVoucher.code}` : "Tạo mã giảm giá (Voucher) mới"}
            </Dialog.Title>
            <Dialog.Description>
              {editingVoucher
                ? "Cập nhật thông số mã giảm giá (đồng bộ lạc quan theo rowVersion). Mã đã sử dụng không thể đổi loại hoặc giá trị giảm."
                : "Tạo voucher thủ công cho chiến dịch hoặc chăm sóc khách hàng."}
            </Dialog.Description>

            <form onSubmit={handleSubmit} noValidate>
              <FormError error={activeError} />

              {!editingVoucher && (
                <div className="field">
                  <label htmlFor="voucher-code">Mã voucher *</label>
                  <input
                    id="voucher-code"
                    name="code"
                    type="text"
                    required
                    maxLength={20}
                    placeholder="Ví dụ: TET2026"
                    value={formValues.code}
                    aria-invalid={!!fieldErrors.code}
                    onChange={event =>
                      setFormValues(prev => ({ ...prev, code: event.target.value.toUpperCase() }))
                    }
                  />
                  {fieldErrors.code && <p className="field-error">{fieldErrors.code}</p>}
                </div>
              )}

              <div className="field">
                <label htmlFor="voucher-discount-type">Loại giảm giá *</label>
                <select
                  id="voucher-discount-type"
                  name="discountType"
                  value={formValues.discountType}
                  aria-invalid={!!fieldErrors.discountType}
                  onChange={event => {
                    const nextType = event.target.value as VoucherDiscountType;
                    setFormValues(prev => setVoucherDiscountType(prev, nextType));
                    if (nextType === "fixed") {
                      setFieldErrors(prev => ({ ...prev, maxDiscountVnd: undefined }));
                    }
                  }}
                >
                  {VOUCHER_DISCOUNT_TYPES.map(item => (
                    <option key={item.value} value={item.value}>
                      {item.label}
                    </option>
                  ))}
                </select>
                {fieldErrors.discountType && <p className="field-error">{fieldErrors.discountType}</p>}
              </div>

              <div className="field">
                <label htmlFor="voucher-discount-value">
                  {formValues.discountType === "percent" ? "Phần trăm giảm (1–50%) *" : "Số tiền giảm (VND) *"}
                </label>
                <input
                  id="voucher-discount-value"
                  name="discountValue"
                  type="number"
                  min={1}
                  max={formValues.discountType === "percent" ? 50 : undefined}
                  required
                  value={formValues.discountValue}
                  aria-invalid={!!fieldErrors.discountValue}
                  onChange={event => setFormValues(prev => ({ ...prev, discountValue: event.target.value }))}
                />
                {fieldErrors.discountValue && <p className="field-error">{fieldErrors.discountValue}</p>}
              </div>

              {formValues.discountType === "percent" && (
                <div className="field">
                  <label htmlFor="voucher-max-discount">Mức giảm tối đa (VND, tùy chọn)</label>
                  <input
                    id="voucher-max-discount"
                    name="maxDiscountVnd"
                    type="number"
                    min={1}
                    placeholder="Ví dụ: 300000"
                    value={formValues.maxDiscountVnd}
                    aria-invalid={!!fieldErrors.maxDiscountVnd}
                    onChange={event => setFormValues(prev => ({ ...prev, maxDiscountVnd: event.target.value }))}
                  />
                  {fieldErrors.maxDiscountVnd && <p className="field-error">{fieldErrors.maxDiscountVnd}</p>}
                </div>
              )}

              <div className="field">
                <label htmlFor="voucher-min-order">Giá trị đơn tối thiểu (VND) *</label>
                <input
                  id="voucher-min-order"
                  name="minOrderVnd"
                  type="number"
                  min={0}
                  value={formValues.minOrderVnd}
                  aria-invalid={!!fieldErrors.minOrderVnd}
                  onChange={event => setFormValues(prev => ({ ...prev, minOrderVnd: event.target.value }))}
                />
                {fieldErrors.minOrderVnd && <p className="field-error">{fieldErrors.minOrderVnd}</p>}
              </div>

              <div className="field">
                <label htmlFor="voucher-usage-limit">Tổng số lượt dùng (để trống = không giới hạn)</label>
                <input
                  id="voucher-usage-limit"
                  name="usageLimit"
                  type="number"
                  min={1}
                  placeholder="Không giới hạn"
                  value={formValues.usageLimit}
                  aria-invalid={!!fieldErrors.usageLimit}
                  onChange={event => setFormValues(prev => ({ ...prev, usageLimit: event.target.value }))}
                />
                {fieldErrors.usageLimit && <p className="field-error">{fieldErrors.usageLimit}</p>}
              </div>

              <div className="field">
                <label htmlFor="voucher-per-customer-limit">Số lượt dùng mỗi khách *</label>
                <input
                  id="voucher-per-customer-limit"
                  name="perCustomerLimit"
                  type="number"
                  min={1}
                  required
                  value={formValues.perCustomerLimit}
                  aria-invalid={!!fieldErrors.perCustomerLimit}
                  onChange={event => setFormValues(prev => ({ ...prev, perCustomerLimit: event.target.value }))}
                />
                {fieldErrors.perCustomerLimit && <p className="field-error">{fieldErrors.perCustomerLimit}</p>}
              </div>

              <div className="field">
                <label htmlFor="voucher-bound-customer">UUID khách hàng gắn riêng (tùy chọn)</label>
                <input
                  id="voucher-bound-customer"
                  name="boundCustomerId"
                  type="text"
                  placeholder="Để trống nếu mọi khách đều dùng được"
                  value={formValues.boundCustomerId}
                  aria-invalid={!!fieldErrors.boundCustomerId}
                  onChange={event => setFormValues(prev => ({ ...prev, boundCustomerId: event.target.value }))}
                />
                {fieldErrors.boundCustomerId && <p className="field-error">{fieldErrors.boundCustomerId}</p>}
              </div>

              <div className="field">
                <label htmlFor="voucher-starts-at">Bắt đầu hiệu lực *</label>
                <input
                  id="voucher-starts-at"
                  name="startsAt"
                  type="datetime-local"
                  required
                  value={formValues.startsAt}
                  aria-invalid={!!fieldErrors.startsAt}
                  onChange={event => setFormValues(prev => ({ ...prev, startsAt: event.target.value }))}
                />
                {fieldErrors.startsAt && <p className="field-error">{fieldErrors.startsAt}</p>}
              </div>

              <div className="field">
                <label htmlFor="voucher-ends-at">Kết thúc hiệu lực *</label>
                <input
                  id="voucher-ends-at"
                  name="endsAt"
                  type="datetime-local"
                  required
                  value={formValues.endsAt}
                  aria-invalid={!!fieldErrors.endsAt}
                  onChange={event => setFormValues(prev => ({ ...prev, endsAt: event.target.value }))}
                />
                {fieldErrors.endsAt && <p className="field-error">{fieldErrors.endsAt}</p>}
              </div>

              <div className="field">
                <label htmlFor="voucher-status">Trạng thái *</label>
                <select
                  id="voucher-status"
                  name="status"
                  value={formValues.status}
                  aria-invalid={!!fieldErrors.status}
                  onChange={event =>
                    setFormValues(prev => ({ ...prev, status: event.target.value as VoucherStatus }))
                  }
                >
                  {VOUCHER_STATUSES.map(item => (
                    <option key={item.value} value={item.value}>
                      {item.label}
                    </option>
                  ))}
                </select>
                {fieldErrors.status && <p className="field-error">{fieldErrors.status}</p>}
              </div>

              <div className="dialog-actions">
                <Dialog.Close asChild>
                  <button type="button" className="button secondary" disabled={isSaving}>
                    Hủy
                  </button>
                </Dialog.Close>
                <button type="submit" className="button" disabled={isSaving}>
                  {isSaving ? "Đang lưu…" : editingVoucher ? "Lưu thay đổi" : "Tạo voucher"}
                </button>
              </div>
            </form>
          </Dialog.Content>
        </Dialog.Portal>
      </Dialog.Root>
    </div>
  );
}
