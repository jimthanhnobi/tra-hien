"use client";

import { useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import * as Dialog from "@radix-ui/react-dialog";
import { Copy, Pencil, Plus, Trash2, X } from "lucide-react";
import { isConcurrencyConflict } from "../../lib/api";
import {
  FinanceApi,
  financeQueryKeys,
  type CopyFixedExpensesResult,
  type ExpensePage,
  type ExpenseView
} from "../../lib/finance-api";
import {
  MarketingApi,
  marketingQueryKeys,
  type CampaignPage
} from "../../lib/marketing-api";
import { useAdmin } from "../providers";
import {
  EXPENSE_CATEGORIES,
  EXPENSE_CHANNELS,
  expenseCategoryLabel,
  financeChannelLabel,
  formatCount,
  formatVietnamDate,
  formatVietnamDateTime,
  formatVietnamMonthLabel,
  formatVnd,
  getVietnamToday,
  previousVietnamMonth,
  validateExpenseForm,
  type ExpenseCategory,
  type ExpenseFormValues,
  type FinancePeriod,
  type FinancePermissions
} from "../../lib/finance-utils";
import { DataTable, paginationParams } from "../data-table";
import { Feedback, FormError } from "../ui";
import { PermissionGateNotice } from "./finance-shared";

function generateIdempotencyKey(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return "00000000-0000-4000-8000-000000000000";
}

function emptyExpenseForm(todayIso: string, defaultCategory: ExpenseCategory): ExpenseFormValues {
  return {
    category: defaultCategory,
    subcategory: "",
    amountVnd: "",
    incurredOn: defaultCategory === "fixed" ? `${todayIso.slice(0, 7)}-01` : todayIso,
    channel: defaultCategory === "marketing" ? "zalo_personal" : "",
    campaignId: "",
    description: ""
  };
}

function formFromExpense(expense: ExpenseView): ExpenseFormValues {
  return {
    category: expense.category,
    subcategory: expense.subcategory ?? "",
    amountVnd: String(expense.amountVnd),
    incurredOn: expense.incurredOn,
    channel: expense.channel ?? "",
    campaignId: expense.campaignId ?? "",
    description: expense.description
  };
}

export function ExpensesTab({
  api,
  permissions,
  period
}: {
  api: FinanceApi;
  permissions: FinancePermissions;
  period: FinancePeriod;
}) {
  const { api: adminApi } = useAdmin();
  const marketingApi = useMemo(() => new MarketingApi(adminApi, api.actorId), [adminApi, api.actorId]);
  const queryClient = useQueryClient();
  const today = getVietnamToday();

  const allowedCategories = useMemo(
    () =>
      EXPENSE_CATEGORIES.filter(item =>
        item.value === "marketing" ? permissions.canSpendMarketing : permissions.canWriteFinance
      ),
    [permissions.canSpendMarketing, permissions.canWriteFinance]
  );
  const defaultCategory: ExpenseCategory = allowedCategories[0]?.value ?? "marketing";

  const canMutateExpense = (expense: ExpenseView) =>
    expense.category === "marketing" ? permissions.canSpendMarketing : permissions.canWriteFinance;

  const [categoryFilter, setCategoryFilter] = useState("");
  const [channelFilter, setChannelFilter] = useState("");
  const expensePeriodKey = `${period.from}|${period.to}`;
  const [prevExpensePeriodKey, setPrevExpensePeriodKey] = useState(expensePeriodKey);
  const [pagination, setPagination] = useState({ pageIndex: 0, pageSize: 20 });

  if (prevExpensePeriodKey !== expensePeriodKey) {
    setPrevExpensePeriodKey(expensePeriodKey);
    if (pagination.pageIndex !== 0) {
      setPagination(prev => ({ ...prev, pageIndex: 0 }));
    }
  }
  const [notice, setNotice] = useState("");
  const [sessionCreated, setSessionCreated] = useState<ExpenseView[]>([]);

  // Create / Edit dialog state
  const [editorOpen, setEditorOpen] = useState(false);
  const [editingExpense, setEditingExpense] = useState<ExpenseView | null>(null);
  const [formValues, setFormValues] = useState<ExpenseFormValues>(() =>
    emptyExpenseForm(today.isoDate, defaultCategory)
  );
  const [fieldErrors, setFieldErrors] = useState<Partial<Record<keyof ExpenseFormValues, string>>>({});
  const [conflictActive, setConflictActive] = useState(false);

  // Delete confirmation state
  const [deletingExpense, setDeletingExpense] = useState<ExpenseView | null>(null);

  // Copy fixed expenses dialog state
  const [copyOpen, setCopyOpen] = useState(false);
  const [sourceMonth, setSourceMonth] = useState(() => previousVietnamMonth(today.ym));
  const [targetMonth, setTargetMonth] = useState(() => today.ym);
  const [copyValidationError, setCopyValidationError] = useState("");
  const [lastCopyResult, setLastCopyResult] = useState<CopyFixedExpensesResult | null>(null);

  const pageParams = paginationParams(pagination);

  const expensesQuery = useQuery<ExpensePage>({
    queryKey: financeQueryKeys.expenses(
      period.from,
      period.to,
      categoryFilter,
      channelFilter,
      pageParams.page,
      pageParams.pageSize
    ),
    queryFn: ({ signal }) =>
      api.listExpenses(
        {
          from: period.from,
          to: period.to,
          category: categoryFilter || undefined,
          channel: channelFilter || undefined,
          page: pageParams.page,
          pageSize: pageParams.pageSize
        },
        signal
      ),
    enabled: permissions.canReadFinance
  });

  const campaignsQuery = useQuery<CampaignPage>({
    queryKey: marketingQueryKeys.campaignOptions,
    queryFn: ({ signal }) => marketingApi.listCampaigns({ page: 1, pageSize: 100 }, signal),
    enabled: permissions.canWriteMarketingCampaigns && permissions.canSpendMarketing,
    refetchOnWindowFocus: false
  });
  const campaignOptions = useMemo(() => campaignsQuery.data?.items ?? [], [campaignsQuery.data?.items]);
  const campaignById = useMemo(
    () => new Map(campaignOptions.map(c => [c.id, c])),
    [campaignOptions]
  );

  const invalidateFinance = async () => {
    await queryClient.invalidateQueries({ queryKey: financeQueryKeys.root });
  };

  const createMutation = useMutation({
    mutationFn: async (values: ExpenseFormValues) => {
      const checked = validateExpenseForm(values);
      if ("errors" in checked) {
        setFieldErrors(checked.errors);
        throw new Error("CLIENT_VALIDATION");
      }
      return api.createExpense({
        category: checked.payload.category,
        subcategory: checked.payload.subcategory,
        amountVnd: checked.payload.amountVnd,
        incurredOn: checked.payload.incurredOn,
        channel: checked.payload.channel,
        campaignId: checked.payload.campaignId,
        description: checked.payload.description
      });
    },
    onSuccess: async created => {
      setEditorOpen(false);
      setEditingExpense(null);
      setFieldErrors({});
      setConflictActive(false);
      setSessionCreated(prev => [created, ...prev.slice(0, 9)]);
      setNotice(`Đã ghi nhận chi phí ${expenseCategoryLabel(created.category)} (${formatVnd(created.amountVnd)}).`);
      await invalidateFinance();
    }
  });

  const patchMutation = useMutation({
    mutationFn: async ({ expense, values }: { expense: ExpenseView; values: ExpenseFormValues }) => {
      const checked = validateExpenseForm(values);
      if ("errors" in checked) {
        setFieldErrors(checked.errors);
        throw new Error("CLIENT_VALIDATION");
      }
      return api.patchExpense(expense.id, {
        rowVersion: expense.rowVersion,
        category: checked.payload.category,
        subcategory: checked.payload.subcategory,
        amountVnd: checked.payload.amountVnd,
        incurredOn: checked.payload.incurredOn,
        channel: checked.payload.channel,
        campaignId: checked.payload.campaignId,
        description: checked.payload.description
      });
    },
    onSuccess: async updated => {
      setEditorOpen(false);
      setEditingExpense(null);
      setFieldErrors({});
      setConflictActive(false);
      setSessionCreated(prev => prev.map(item => (item.id === updated.id ? updated : item)));
      setNotice(`Đã cập nhật chi phí ${expenseCategoryLabel(updated.category)} (${formatVnd(updated.amountVnd)}).`);
      await invalidateFinance();
    },
    onError: error => {
      if (isConcurrencyConflict(error)) {
        setConflictActive(true);
      }
    }
  });

  const reloadFreshExpenseMutation = useMutation({
    mutationFn: async (id: string) => api.getExpense(id),
    onSuccess: fresh => {
      setEditingExpense(fresh);
      setFormValues(formFromExpense(fresh));
      setFieldErrors({});
      setConflictActive(false);
      patchMutation.reset();
      setNotice("Đã tải phiên bản chi phí mới nhất. Bạn có thể kiểm tra và lưu lại.");
    }
  });

  const deleteMutation = useMutation({
    mutationFn: async (expense: ExpenseView) => {
      await api.deleteExpense(expense.id, expense.rowVersion);
      return expense;
    },
    onSuccess: async deleted => {
      setDeletingExpense(null);
      setSessionCreated(prev => prev.filter(item => item.id !== deleted.id));
      setNotice(`Đã xóa khoản chi phí "${deleted.description}" (${formatVnd(deleted.amountVnd)}).`);
      await invalidateFinance();
    }
  });

  const copyMutation = useMutation({
    mutationFn: async (input: { sourceMonth: string; targetMonth: string }) => {
      const key = generateIdempotencyKey();
      return api.copyFixedExpenses(input, key);
    },
    onSuccess: async result => {
      setCopyOpen(false);
      setCopyValidationError("");
      setLastCopyResult(result);
      setNotice(
        `Đã sao chép ${formatCount(result.copiedCount)} khoản chi phí cố định từ ${formatVietnamMonthLabel(result.sourceMonth)} sang ${formatVietnamMonthLabel(result.targetMonth)} (bỏ qua ${formatCount(result.skippedDuplicateCount)} khoản trùng, tổng ${formatVnd(result.totalCopiedAmountVnd)}).`
      );
      await invalidateFinance();
    }
  });

  const openCreateDialog = () => {
    setNotice("");
    setEditingExpense(null);
    setFormValues(emptyExpenseForm(today.isoDate, defaultCategory));
    setFieldErrors({});
    setConflictActive(false);
    createMutation.reset();
    patchMutation.reset();
    reloadFreshExpenseMutation.reset();
    setEditorOpen(true);
  };

  const openEditDialog = (expense: ExpenseView) => {
    setNotice("");
    setEditingExpense(expense);
    setFormValues(formFromExpense(expense));
    setFieldErrors({});
    setConflictActive(false);
    createMutation.reset();
    patchMutation.reset();
    reloadFreshExpenseMutation.reset();
    setEditorOpen(true);
  };

  const handleCategoryChange = (nextCategory: ExpenseCategory) => {
    setFormValues(prev => {
      let nextDate = prev.incurredOn;
      if (nextCategory === "fixed" && /^\d{4}-\d{2}-\d{2}$/.test(prev.incurredOn)) {
        nextDate = `${prev.incurredOn.slice(0, 7)}-01`;
      }
      const nextChannel = nextCategory === "marketing" && !prev.channel ? "zalo_personal" : prev.channel;
      return {
        ...prev,
        category: nextCategory,
        incurredOn: nextDate,
        channel: nextChannel,
        campaignId: nextCategory === "marketing" ? (prev.campaignId ?? "") : ""
      };
    });
  };

  const handleSubmitEditor = (event: React.FormEvent) => {
    event.preventDefault();
    setFieldErrors({});
    const checked = validateExpenseForm(formValues);
    if ("errors" in checked) {
      setFieldErrors(checked.errors);
      return;
    }
    if (editingExpense) {
      patchMutation.mutate({ expense: editingExpense, values: formValues });
    } else {
      createMutation.mutate(formValues);
    }
  };

  const handleSubmitCopy = (event: React.FormEvent) => {
    event.preventDefault();
    setCopyValidationError("");
    if (!/^\d{4}-\d{2}$/.test(sourceMonth) || !/^\d{4}-\d{2}$/.test(targetMonth)) {
      setCopyValidationError("Tháng nguồn và tháng đích phải có định dạng YYYY-MM.");
      return;
    }
    if (sourceMonth === targetMonth) {
      setCopyValidationError("Tháng đích phải khác tháng nguồn.");
      return;
    }
    copyMutation.mutate({ sourceMonth, targetMonth });
  };

  const activeMutationError =
    (editingExpense ? patchMutation.error : createMutation.error) instanceof Error
    && (editingExpense ? patchMutation.error : createMutation.error)?.message === "CLIENT_VALIDATION"
      ? null
      : (editingExpense ? patchMutation.error : createMutation.error);

  const isSaving = createMutation.isPending || patchMutation.isPending;

  return (
    <div className="finance-tab-panel" role="tabpanel" id="finance-panel-expenses" aria-labelledby="finance-tab-expenses">
      <div className="finance-section-head">
        <div>
          <h2>Quản lý Chi phí (P4-01)</h2>
          <p className="hint">
            Kỳ {period.label} ({formatVietnamDate(period.from)} – {formatVietnamDate(period.endInclusive)}). Sửa / xóa trong vòng 30 ngày kể từ lúc tạo; chi phí cố định ghi nhận vào ngày mùng 01 của tháng.
          </p>
        </div>

        {permissions.canManageAnyExpense ? (
          <div className="finance-actions">
            <button type="button" className="button" onClick={openCreateDialog}>
              <Plus size={17} aria-hidden="true" />
              <span>Thêm chi phí</span>
            </button>
            {permissions.canWriteFinance && (
              <button
                type="button"
                className="button secondary"
                onClick={() => {
                  setNotice("");
                  setCopyValidationError("");
                  copyMutation.reset();
                  setCopyOpen(true);
                }}
              >
                <Copy size={17} aria-hidden="true" />
                <span>Copy chi phí cố định tháng</span>
              </button>
            )}
          </div>
        ) : (
          <span className="customer-readonly-pill">Chỉ xem — cần quyền finance.write hoặc marketing.spend để ghi chi phí</span>
        )}
      </div>

      {notice && <Feedback>{notice}</Feedback>}

      {lastCopyResult && (
        <section className="finance-info-banner" aria-label="Kết quả sao chép chi phí cố định gần nhất">
          <div>
            <strong>Kết quả copy chi phí cố định ({lastCopyResult.sourceMonth} → {lastCopyResult.targetMonth}):</strong>{" "}
            Đã tạo <strong>{formatCount(lastCopyResult.copiedCount)}</strong> khoản (ngày {formatVietnamDate(lastCopyResult.targetIncurredOn)}), bỏ qua{" "}
            <strong>{formatCount(lastCopyResult.skippedDuplicateCount)}</strong> khoản trùng, tổng{" "}
            <strong>{formatVnd(lastCopyResult.totalCopiedAmountVnd)}</strong>.
          </div>
        </section>
      )}

      {!permissions.canReadFinance ? (
        <>
          <PermissionGateNotice
            title="Xem danh sách chi phí yêu cầu quyền finance.read"
            requiredPermissions={["finance.read"]}
            detail="Tài khoản hiện tại có quyền finance.write nên bạn vẫn có thể tạo khoản chi phí mới và sao chép chi phí cố định theo tháng bằng các nút ở trên, mà không cần tải danh sách tổng hợp."
          />

          {sessionCreated.length > 0 && (
            <section className="finance-subpanel" aria-label="Chi phí vừa tạo trong phiên">
              <h3>Chi phí vừa ghi nhận trong phiên này</h3>
              <div className="table-scroll" role="region" aria-label="Bảng chi phí vừa tạo" tabIndex={0}>
                <table className="finance-table">
                  <caption>Danh sách chi phí vừa tạo trong phiên hiện tại</caption>
                  <thead>
                    <tr>
                      <th scope="col">Ngày phát sinh</th>
                      <th scope="col">Nhóm</th>
                      <th scope="col">Kênh</th>
                      <th scope="col">Mô tả</th>
                      <th scope="col" className="num">Số tiền</th>
                      <th scope="col">Thao tác</th>
                    </tr>
                  </thead>
                  <tbody>
                    {sessionCreated.map(item => (
                      <tr key={item.id}>
                        <td>{formatVietnamDate(item.incurredOn)}</td>
                        <td>{expenseCategoryLabel(item.category)}</td>
                        <td>{financeChannelLabel(item.channel)}</td>
                        <td>{item.description}</td>
                        <td className="num">{formatVnd(item.amountVnd)}</td>
                        <td>
                          <div className="finance-row-actions">
                            <button type="button" className="button secondary" onClick={() => openEditDialog(item)}>
                              <Pencil size={15} aria-hidden="true" />
                              <span>Sửa</span>
                            </button>
                            <button
                              type="button"
                              className="button secondary"
                              onClick={() => {
                                deleteMutation.reset();
                                setDeletingExpense(item);
                              }}
                            >
                              <Trash2 size={15} aria-hidden="true" />
                              <span>Xóa</span>
                            </button>
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>
          )}
        </>
      ) : (
        <>
          <div className="finance-controls-row">
            <label className="finance-inline-field" htmlFor="expense-filter-category">
              <span>Nhóm chi phí</span>
              <select
                id="expense-filter-category"
                value={categoryFilter}
                onChange={event => {
                  setCategoryFilter(event.target.value);
                  setPagination(prev => ({ ...prev, pageIndex: 0 }));
                }}
              >
                <option value="">Tất cả nhóm</option>
                {EXPENSE_CATEGORIES.map(item => (
                  <option key={item.value} value={item.value}>
                    {item.label}
                  </option>
                ))}
              </select>
            </label>

            <label className="finance-inline-field" htmlFor="expense-filter-channel">
              <span>Kênh chi phí</span>
              <select
                id="expense-filter-channel"
                value={channelFilter}
                onChange={event => {
                  setChannelFilter(event.target.value);
                  setPagination(prev => ({ ...prev, pageIndex: 0 }));
                }}
              >
                <option value="">Tất cả kênh</option>
                {EXPENSE_CHANNELS.map(item => (
                  <option key={item.value} value={item.value}>
                    {item.label}
                  </option>
                ))}
              </select>
            </label>

            {expensesQuery.data && (
              <div className="finance-inline-total" aria-label="Tổng chi phí theo bộ lọc">
                <span>Tổng theo bộ lọc ({formatCount(expensesQuery.data.totalItems)} khoản)</span>
                <strong>{formatVnd(expensesQuery.data.totalAmountVnd)}</strong>
              </div>
            )}
          </div>

          <DataTable
            caption={`Danh sách chi phí kỳ ${period.label}`}
            data={expensesQuery.data?.items ?? []}
            totalItems={expensesQuery.data?.totalItems ?? 0}
            pagination={pagination}
            onPaginationChange={setPagination}
            loading={expensesQuery.isPending && !expensesQuery.data}
            error={expensesQuery.error}
            onRetry={() => { void expensesQuery.refetch(); }}
            getRowId={row => row.id}
            columns={[
              {
                accessorKey: "incurredOn",
                header: "Ngày phát sinh",
                cell: ({ row }) => formatVietnamDate(row.original.incurredOn)
              },
              {
                accessorKey: "category",
                header: "Nhóm chi phí",
                cell: ({ row }) => (
                  <div>
                    <span className="catalog-badge">{expenseCategoryLabel(row.original.category)}</span>
                    {row.original.subcategory && <div className="hint">{row.original.subcategory}</div>}
                  </div>
                )
              },
              {
                accessorKey: "channel",
                header: "Kênh",
                cell: ({ row }) => financeChannelLabel(row.original.channel)
              },
              {
                accessorKey: "description",
                header: "Mô tả",
                cell: ({ row }) => (
                  <div className="finance-desc-cell">
                    <div>{row.original.description}</div>
                    <small className="hint">Tạo lúc {formatVietnamDateTime(row.original.createdAt)}</small>
                  </div>
                )
              },
              {
                accessorKey: "amountVnd",
                header: "Số tiền",
                cell: ({ row }) => <strong>{formatVnd(row.original.amountVnd)}</strong>
              },
              ...(permissions.canManageAnyExpense
                ? [
                    {
                      id: "actions",
                      header: "Thao tác",
                      cell: ({ row }: { row: { original: ExpenseView } }) =>
                        canMutateExpense(row.original) ? (
                          <div className="finance-row-actions">
                            <button
                              type="button"
                              className="button secondary"
                              onClick={() => openEditDialog(row.original)}
                            >
                              <Pencil size={15} aria-hidden="true" />
                              <span>Sửa</span>
                            </button>
                            <button
                              type="button"
                              className="button secondary"
                              onClick={() => {
                                deleteMutation.reset();
                                setDeletingExpense(row.original);
                              }}
                            >
                              <Trash2 size={15} aria-hidden="true" />
                              <span>Xóa</span>
                            </button>
                          </div>
                        ) : (
                          <span className="hint">Không có quyền sửa</span>
                        )
                    }
                  ]
                : [])
            ]}
          />
        </>
      )}

      {/* Create / Edit Expense Dialog */}
      <Dialog.Root
        open={editorOpen}
        onOpenChange={nextOpen => {
          if (!isSaving) setEditorOpen(nextOpen);
        }}
      >
        <Dialog.Portal>
          <Dialog.Overlay className="overlay" />
          <Dialog.Content className="dialog finance-dialog">
            <Dialog.Title>{editingExpense ? "Chỉnh sửa khoản chi phí" : "Thêm khoản chi phí mới"}</Dialog.Title>
            <Dialog.Description>
              {editingExpense
                ? "Cập nhật khoản chi phí trong vòng 30 ngày kể từ lúc tạo (bảo vệ xung đột phiên bản xmin)."
                : "Ghi nhận chi phí mới theo kỳ Việt Nam. Chi phí marketing bắt buộc chọn kênh; chi phí cố định ghi nhận vào ngày mùng 01."}
            </Dialog.Description>

            {conflictActive && editingExpense && (
              <div className="inventory-conflict-bar" role="alert">
                <div>
                  <strong>Xung đột phiên bản (409):</strong> Khoản chi phí này đã bị thay đổi trước đó. Hãy tải lại bản mới nhất trước khi lưu.
                </div>
                {permissions.canReadFinance && (
                  <button
                    type="button"
                    className="button secondary"
                    disabled={reloadFreshExpenseMutation.isPending}
                    onClick={() => reloadFreshExpenseMutation.mutate(editingExpense.id)}
                  >
                    {reloadFreshExpenseMutation.isPending ? "Đang tải…" : "Tải lại bản mới nhất"}
                  </button>
                )}
              </div>
            )}

            {activeMutationError && <FormError error={activeMutationError} />}
            {reloadFreshExpenseMutation.error && <FormError error={reloadFreshExpenseMutation.error} />}

            <form className="finance-form" onSubmit={handleSubmitEditor} noValidate>
              <div className="finance-form-grid">
                <div className="product-field">
                  <label htmlFor="expense-category">Nhóm chi phí *</label>
                  <select
                    id="expense-category"
                    value={formValues.category}
                    onChange={event => handleCategoryChange(event.target.value as ExpenseCategory)}
                    disabled={isSaving}
                  >
                    {allowedCategories.map(item => (
                      <option key={item.value} value={item.value}>
                        {item.label}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="product-field">
                  <label htmlFor="expense-amount">Số tiền (VND) *</label>
                  <input
                    id="expense-amount"
                    type="number"
                    min={1}
                    step={1}
                    value={formValues.amountVnd}
                    onChange={event => setFormValues(prev => ({ ...prev, amountVnd: event.target.value }))}
                    aria-invalid={!!fieldErrors.amountVnd}
                    disabled={isSaving}
                    required
                  />
                  {fieldErrors.amountVnd && <p className="field-error">{fieldErrors.amountVnd}</p>}
                </div>

                <div className="product-field">
                  <label htmlFor="expense-date">Ngày phát sinh (giờ VN) *</label>
                  <input
                    id="expense-date"
                    type="date"
                    value={formValues.incurredOn}
                    onChange={event => setFormValues(prev => ({ ...prev, incurredOn: event.target.value }))}
                    aria-invalid={!!fieldErrors.incurredOn}
                    disabled={isSaving}
                    required
                  />
                  {formValues.category === "fixed" && (
                    <span className="hint">Chi phí cố định bắt buộc chọn ngày mùng 01 của tháng (YYYY-MM-01).</span>
                  )}
                  {fieldErrors.incurredOn && <p className="field-error">{fieldErrors.incurredOn}</p>}
                </div>

                <div className="product-field">
                  <label htmlFor="expense-channel">
                    Kênh chi phí {formValues.category === "marketing" ? "*" : "(tùy chọn)"}
                  </label>
                  <select
                    id="expense-channel"
                    value={formValues.channel}
                    onChange={event => setFormValues(prev => ({ ...prev, channel: event.target.value }))}
                    aria-invalid={!!fieldErrors.channel}
                    disabled={isSaving}
                  >
                    {formValues.category !== "marketing" && <option value="">Không gắn kênh</option>}
                    {EXPENSE_CHANNELS.map(item => (
                      <option key={item.value} value={item.value}>
                        {item.label}
                      </option>
                    ))}
                  </select>
                  {fieldErrors.channel && <p className="field-error">{fieldErrors.channel}</p>}
                </div>

                {formValues.category === "marketing" && campaignOptions.length > 0 && (
                  <div className="product-field">
                    <label htmlFor="expense-campaign">Chiến dịch marketing (tùy chọn)</label>
                    <select
                      id="expense-campaign"
                      value={formValues.campaignId ?? ""}
                      onChange={event => {
                        const nextId = event.target.value;
                        const matched = nextId ? campaignById.get(nextId) : undefined;
                        setFormValues(prev => ({
                          ...prev,
                          campaignId: nextId,
                          channel: matched ? matched.channel : prev.channel
                        }));
                      }}
                      aria-invalid={!!fieldErrors.campaignId}
                      disabled={isSaving}
                    >
                      <option value="">Không gắn chiến dịch</option>
                      {campaignOptions.map(c => (
                        <option key={c.id} value={c.id}>
                          {c.name} ({c.code} · {financeChannelLabel(c.channel)})
                        </option>
                      ))}
                    </select>
                    {fieldErrors.campaignId && <p className="field-error">{fieldErrors.campaignId}</p>}
                  </div>
                )}
              </div>

              <div className="product-field">
                <label htmlFor="expense-subcategory">Phân loại phụ (tùy chọn, tối đa 100 ký tự)</label>
                <input
                  id="expense-subcategory"
                  type="text"
                  maxLength={100}
                  value={formValues.subcategory}
                  onChange={event => setFormValues(prev => ({ ...prev, subcategory: event.target.value }))}
                  aria-invalid={!!fieldErrors.subcategory}
                  disabled={isSaving}
                  placeholder="Ví dụ: Mặt bằng, Quảng cáo bài viết, Hộp gỗ..."
                />
                {fieldErrors.subcategory && <p className="field-error">{fieldErrors.subcategory}</p>}
              </div>

              <div className="product-field">
                <label htmlFor="expense-description">Mô tả chi phí *</label>
                <textarea
                  id="expense-description"
                  rows={3}
                  maxLength={2000}
                  value={formValues.description}
                  onChange={event => setFormValues(prev => ({ ...prev, description: event.target.value }))}
                  aria-invalid={!!fieldErrors.description}
                  disabled={isSaving}
                  required
                />
                {fieldErrors.description && <p className="field-error">{fieldErrors.description}</p>}
              </div>

              <div className="dialog-actions">
                <Dialog.Close asChild>
                  <button type="button" className="button secondary" disabled={isSaving}>
                    Hủy
                  </button>
                </Dialog.Close>
                <button type="submit" className="button" disabled={isSaving}>
                  {isSaving ? "Đang lưu…" : editingExpense ? "Lưu thay đổi" : "Lưu chi phí"}
                </button>
              </div>
            </form>

            <Dialog.Close className="close-button" aria-label="Đóng hộp thoại chi phí" disabled={isSaving}>
              <X size={20} />
            </Dialog.Close>
          </Dialog.Content>
        </Dialog.Portal>
      </Dialog.Root>

      {/* Delete Expense Confirmation Dialog */}
      <Dialog.Root
        open={deletingExpense !== null}
        onOpenChange={nextOpen => {
          if (!deleteMutation.isPending && !nextOpen) setDeletingExpense(null);
        }}
      >
        <Dialog.Portal>
          <Dialog.Overlay className="overlay" />
          <Dialog.Content className="dialog">
            <Dialog.Title>Xác nhận xóa khoản chi phí?</Dialog.Title>
            <Dialog.Description>
              {deletingExpense
                ? `Bạn sắp xóa khoản "${deletingExpense.description}" (${formatVnd(deletingExpense.amountVnd)}, ngày ${formatVietnamDate(deletingExpense.incurredOn)}). Thao tác sẽ được ghi vào nhật ký kiểm toán.`
                : ""}
            </Dialog.Description>

            {deleteMutation.error && <FormError error={deleteMutation.error} />}

            <div className="dialog-actions">
              <Dialog.Close asChild>
                <button type="button" className="button secondary" disabled={deleteMutation.isPending}>
                  Quay lại
                </button>
              </Dialog.Close>
              <button
                type="button"
                className="button finance-danger-button"
                disabled={deleteMutation.isPending || !deletingExpense}
                onClick={() => {
                  if (deletingExpense) deleteMutation.mutate(deletingExpense);
                }}
              >
                {deleteMutation.isPending ? "Đang xóa…" : "Xác nhận xóa"}
              </button>
            </div>
            <Dialog.Close className="close-button" aria-label="Đóng xác nhận xóa" disabled={deleteMutation.isPending}>
              <X size={20} />
            </Dialog.Close>
          </Dialog.Content>
        </Dialog.Portal>
      </Dialog.Root>

      {/* Copy Fixed Expenses Dialog */}
      <Dialog.Root
        open={copyOpen}
        onOpenChange={nextOpen => {
          if (!copyMutation.isPending) setCopyOpen(nextOpen);
        }}
      >
        <Dialog.Portal>
          <Dialog.Overlay className="overlay" />
          <Dialog.Content className="dialog">
            <Dialog.Title>Copy chi phí cố định sang tháng mới</Dialog.Title>
            <Dialog.Description>
              Sao chép toàn bộ khoản thuộc nhóm Chi phí cố định (fixed) từ tháng nguồn sang ngày mùng 01 tháng đích. Hệ thống dùng Idempotency-Key và tự động bỏ qua khoản trùng lặp.
            </Dialog.Description>

            {copyValidationError && <div className="alert" role="alert"><p>{copyValidationError}</p></div>}
            {copyMutation.error && <FormError error={copyMutation.error} />}

            <form className="finance-form" onSubmit={handleSubmitCopy} noValidate>
              <div className="finance-form-grid">
                <div className="product-field">
                  <label htmlFor="copy-source-month">Tháng nguồn (YYYY-MM)</label>
                  <input
                    id="copy-source-month"
                    type="month"
                    value={sourceMonth}
                    onChange={event => setSourceMonth(event.target.value)}
                    disabled={copyMutation.isPending}
                    required
                  />
                </div>
                <div className="product-field">
                  <label htmlFor="copy-target-month">Tháng đích (YYYY-MM)</label>
                  <input
                    id="copy-target-month"
                    type="month"
                    value={targetMonth}
                    onChange={event => setTargetMonth(event.target.value)}
                    disabled={copyMutation.isPending}
                    required
                  />
                </div>
              </div>

              <div className="dialog-actions">
                <Dialog.Close asChild>
                  <button type="button" className="button secondary" disabled={copyMutation.isPending}>
                    Hủy
                  </button>
                </Dialog.Close>
                <button type="submit" className="button" disabled={copyMutation.isPending}>
                  {copyMutation.isPending ? "Đang sao chép…" : "Thực hiện copy"}
                </button>
              </div>
            </form>

            <Dialog.Close className="close-button" aria-label="Đóng hộp thoại copy chi phí cố định" disabled={copyMutation.isPending}>
              <X size={20} />
            </Dialog.Close>
          </Dialog.Content>
        </Dialog.Portal>
      </Dialog.Root>
    </div>
  );
}
