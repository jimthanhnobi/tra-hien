"use client";

import { useCallback, useMemo, useState, type FormEvent } from "react";
import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { ColumnDef } from "@tanstack/react-table";
import { Copy, Loader2, Pencil, Plus, Trash2 } from "lucide-react";
import { isConcurrencyConflict } from "../../lib/api";
import {
  FinanceApi,
  financeQueryKeys,
  type ExpensePage,
  type ExpenseView
} from "../../lib/finance-api";
import { MarketingApi, marketingQueryKeys, type CampaignPage } from "../../lib/marketing-api";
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
import { keepListWarm } from "../../lib/query-cache";
import {
  Alert,
  Badge,
  Button,
  ConfirmDialog,
  CopyableText,
  DataTable,
  DatePicker,
  EXPENSE_CATEGORY_BADGE,
  FormErrorBanner,
  FormField,
  Input,
  Modal,
  MonthPicker,
  RowContextMenuButton,
  SectionCard,
  SectionCardHeader,
  Select,
  StatusBadge,
  Textarea,
  paginationParams,
  useToast,
  type RowContextMenuItem,
  type SelectOption
} from "../ui/index";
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

function renderCategoryBadge(category: string) {
  const meta = EXPENSE_CATEGORY_BADGE[category] ?? {
    label: expenseCategoryLabel(category),
    tone: "neu" as const
  };
  return <StatusBadge label={meta.label} tone={meta.tone} />;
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
  const toast = useToast();
  const marketingApi = useMemo(
    () => new MarketingApi(adminApi, api.actorId),
    [adminApi, api.actorId]
  );
  const queryClient = useQueryClient();
  const today = useMemo(() => getVietnamToday(), []);

  const allowedCategories = useMemo(
    () =>
      EXPENSE_CATEGORIES.filter((item) =>
        item.value === "marketing" ? permissions.canSpendMarketing : permissions.canWriteFinance
      ),
    [permissions.canSpendMarketing, permissions.canWriteFinance]
  );
  const defaultCategory: ExpenseCategory = allowedCategories[0]?.value ?? "marketing";

  const canMutateExpense = useCallback(
    (expense: ExpenseView) =>
      expense.category === "marketing"
        ? permissions.canSpendMarketing
        : permissions.canWriteFinance,
    [permissions.canSpendMarketing, permissions.canWriteFinance]
  );

  const [categoryFilter, setCategoryFilter] = useState("");
  const [channelFilter, setChannelFilter] = useState("");
  const expensePeriodKey = `${period.from}|${period.to}`;
  const [prevExpensePeriodKey, setPrevExpensePeriodKey] = useState(expensePeriodKey);
  const [pagination, setPagination] = useState({ pageIndex: 0, pageSize: 20 });

  if (prevExpensePeriodKey !== expensePeriodKey) {
    setPrevExpensePeriodKey(expensePeriodKey);
    if (pagination.pageIndex !== 0) {
      setPagination((prev) => ({ ...prev, pageIndex: 0 }));
    }
  }
  const [sessionCreated, setSessionCreated] = useState<ExpenseView[]>([]);

  // Create / Edit Modal state
  const [editorOpen, setEditorOpen] = useState(false);
  const [editingExpense, setEditingExpense] = useState<ExpenseView | null>(null);
  const [formValues, setFormValues] = useState<ExpenseFormValues>(() =>
    emptyExpenseForm(today.isoDate, defaultCategory)
  );
  const [fieldErrors, setFieldErrors] = useState<Partial<Record<keyof ExpenseFormValues, string>>>(
    {}
  );
  const [conflictActive, setConflictActive] = useState(false);

  // Delete ConfirmDialog state
  const [deletingExpense, setDeletingExpense] = useState<ExpenseView | null>(null);

  // Copy fixed expenses Modal state
  const [copyOpen, setCopyOpen] = useState(false);
  const [sourceMonth, setSourceMonth] = useState(() => previousVietnamMonth(today.ym));
  const [targetMonth, setTargetMonth] = useState(() => today.ym);
  const [copyValidationError, setCopyValidationError] = useState("");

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
    enabled: permissions.canReadFinance,
    placeholderData: keepPreviousData,
    ...keepListWarm,
    staleTime: 15_000,
    refetchOnWindowFocus: false
  });

  const campaignsQuery = useQuery<CampaignPage>({
    queryKey: marketingQueryKeys.campaignOptions,
    queryFn: ({ signal }) => marketingApi.listCampaigns({ page: 1, pageSize: 100 }, signal),
    enabled: permissions.canWriteMarketingCampaigns && permissions.canSpendMarketing,
    ...keepListWarm,
    staleTime: 5 * 60_000,
    refetchOnWindowFocus: false
  });
  const campaignOptions = useMemo(
    () => campaignsQuery.data?.items ?? [],
    [campaignsQuery.data?.items]
  );
  const campaignById = useMemo(
    () => new Map(campaignOptions.map((c) => [c.id, c])),
    [campaignOptions]
  );

  const categoryFilterOptions = useMemo<SelectOption[]>(
    () => [
      { value: "", label: "Tất cả nhóm chi phí" },
      ...EXPENSE_CATEGORIES.map((item) => ({ value: item.value, label: item.label }))
    ],
    []
  );

  const channelFilterOptions = useMemo<SelectOption[]>(
    () => [
      { value: "", label: "Tất cả kênh chi phí" },
      ...EXPENSE_CHANNELS.map((item) => ({ value: item.value, label: item.label }))
    ],
    []
  );

  const editorCategoryOptions = useMemo<SelectOption[]>(
    () => allowedCategories.map((item) => ({ value: item.value, label: item.label })),
    [allowedCategories]
  );

  const editorChannelOptions = useMemo<SelectOption[]>(
    () => [
      ...(formValues.category !== "marketing" ? [{ value: "", label: "Không gắn kênh" }] : []),
      ...EXPENSE_CHANNELS.map((item) => ({ value: item.value, label: item.label }))
    ],
    [formValues.category]
  );

  const editorCampaignSelectOptions = useMemo<SelectOption[]>(
    () => [
      { value: "", label: "Không gắn chiến dịch" },
      ...campaignOptions.map((c) => ({
        value: c.id,
        label: c.name,
        description: `${c.code} · ${financeChannelLabel(c.channel)}`,
        keywords: `${c.code} ${c.channel}`
      }))
    ],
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
    onSuccess: async (created) => {
      setEditorOpen(false);
      setEditingExpense(null);
      setFieldErrors({});
      setConflictActive(false);
      setSessionCreated((prev) => [created, ...prev.slice(0, 9)]);
      toast.success(
        "Đã ghi nhận chi phí",
        `${expenseCategoryLabel(created.category)} · ${formatVnd(created.amountVnd)}`
      );
      await invalidateFinance();
    }
  });

  const patchMutation = useMutation({
    mutationFn: async ({
      expense,
      values
    }: {
      expense: ExpenseView;
      values: ExpenseFormValues;
    }) => {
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
    onSuccess: async (updated) => {
      setEditorOpen(false);
      setEditingExpense(null);
      setFieldErrors({});
      setConflictActive(false);
      setSessionCreated((prev) => prev.map((item) => (item.id === updated.id ? updated : item)));
      toast.success(
        "Đã cập nhật chi phí",
        `${expenseCategoryLabel(updated.category)} · ${formatVnd(updated.amountVnd)}`
      );
      await invalidateFinance();
    },
    onError: (error) => {
      if (isConcurrencyConflict(error)) {
        setConflictActive(true);
      }
    }
  });

  const reloadFreshExpenseMutation = useMutation({
    mutationFn: async (id: string) => api.getExpense(id),
    onSuccess: (fresh) => {
      setEditingExpense(fresh);
      setFormValues(formFromExpense(fresh));
      setFieldErrors({});
      setConflictActive(false);
      patchMutation.reset();
      toast.info("Đã tải bản chi phí mới nhất", "Bạn có thể kiểm tra và lưu lại.");
    }
  });

  const deleteMutation = useMutation({
    mutationFn: async (expense: ExpenseView) => {
      await api.deleteExpense(expense.id, expense.rowVersion);
      return expense;
    },
    onSuccess: async (deleted) => {
      setDeletingExpense(null);
      setSessionCreated((prev) => prev.filter((item) => item.id !== deleted.id));
      toast.success(
        "Đã xóa khoản chi phí",
        `"${deleted.description}" · ${formatVnd(deleted.amountVnd)}`
      );
      await invalidateFinance();
    }
  });

  const copyMutation = useMutation({
    mutationFn: async (input: { sourceMonth: string; targetMonth: string }) => {
      const key = generateIdempotencyKey();
      return api.copyFixedExpenses(input, key);
    },
    onSuccess: async (result) => {
      setCopyOpen(false);
      setCopyValidationError("");
      toast.success(
        `Đã copy ${formatCount(result.copiedCount)} khoản chi phí cố định`,
        `${formatVietnamMonthLabel(result.sourceMonth)} → ${formatVietnamMonthLabel(
          result.targetMonth
        )} (ngày ${formatVietnamDate(result.targetIncurredOn)}, bỏ qua ${formatCount(
          result.skippedDuplicateCount
        )} khoản trùng, tổng ${formatVnd(result.totalCopiedAmountVnd)}).`,
        7000
      );
      await invalidateFinance();
    }
  });

  const openCreateDialog = useCallback(() => {
    setEditingExpense(null);
    setFormValues(emptyExpenseForm(today.isoDate, defaultCategory));
    setFieldErrors({});
    setConflictActive(false);
    createMutation.reset();
    patchMutation.reset();
    reloadFreshExpenseMutation.reset();
    setEditorOpen(true);
  }, [createMutation, defaultCategory, patchMutation, reloadFreshExpenseMutation, today.isoDate]);

  const openEditDialog = useCallback(
    (expense: ExpenseView) => {
      setEditingExpense(expense);
      setFormValues(formFromExpense(expense));
      setFieldErrors({});
      setConflictActive(false);
      createMutation.reset();
      patchMutation.reset();
      reloadFreshExpenseMutation.reset();
      setEditorOpen(true);
    },
    [createMutation, patchMutation, reloadFreshExpenseMutation]
  );

  const openDeleteDialog = useCallback(
    (expense: ExpenseView) => {
      deleteMutation.reset();
      setDeletingExpense(expense);
    },
    [deleteMutation]
  );

  const handleCategoryChange = (nextCategory: ExpenseCategory) => {
    setFormValues((prev) => {
      let nextDate = prev.incurredOn;
      if (nextCategory === "fixed" && /^\d{4}-\d{2}-\d{2}$/.test(prev.incurredOn)) {
        nextDate = `${prev.incurredOn.slice(0, 7)}-01`;
      }
      const nextChannel =
        nextCategory === "marketing" && !prev.channel ? "zalo_personal" : prev.channel;
      return {
        ...prev,
        category: nextCategory,
        incurredOn: nextDate,
        channel: nextChannel,
        campaignId: nextCategory === "marketing" ? (prev.campaignId ?? "") : ""
      };
    });
  };

  const handleSubmitEditor = (event: FormEvent) => {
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

  const handleSubmitCopy = (event: FormEvent) => {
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
    (editingExpense ? patchMutation.error : createMutation.error) instanceof Error &&
    (editingExpense ? patchMutation.error : createMutation.error)?.message === "CLIENT_VALIDATION"
      ? null
      : editingExpense
        ? patchMutation.error
        : createMutation.error;

  const isSaving = createMutation.isPending || patchMutation.isPending;

  const expenseColumns = useMemo<ColumnDef<ExpenseView>[]>(() => {
    const cols: ColumnDef<ExpenseView>[] = [
      {
        accessorKey: "incurredOn",
        header: "Ngày phát sinh",
        meta: { cellClassName: "tabular-nums whitespace-nowrap text-[13px] text-[var(--fg)]" },
        cell: ({ row }) => formatVietnamDate(row.original.incurredOn)
      },
      {
        accessorKey: "category",
        header: "Nhóm chi phí",
        cell: ({ row }) => (
          <div className="flex min-w-0 flex-col gap-1">
            <CopyableText
              value={expenseCategoryLabel(row.original.category)}
              label="nhóm chi phí"
              variant="inline-hover"
              displayText={renderCategoryBadge(row.original.category)}
            />
            {row.original.subcategory && (
              <CopyableText
                value={row.original.subcategory}
                label="phân loại phụ"
                variant="inline-hover"
                textClassName="text-[12px] text-[var(--muted)]"
              />
            )}
          </div>
        )
      },
      {
        accessorKey: "channel",
        header: "Kênh",
        meta: { cellClassName: "whitespace-nowrap text-[13px] text-[var(--fg-2)]" },
        cell: ({ row }) => financeChannelLabel(row.original.channel)
      },
      {
        accessorKey: "description",
        header: "Mô tả",
        cell: ({ row }) => (
          <div className="flex min-w-0 max-w-[360px] flex-col gap-0.5">
            <CopyableText
              value={row.original.description}
              label="mô tả chi phí"
              variant="inline-hover"
              textClassName="font-medium text-[var(--fg)]"
            />
            <span className="text-[11.5px] tabular-nums text-[var(--muted)]">
              Tạo lúc {formatVietnamDateTime(row.original.createdAt)}
            </span>
          </div>
        )
      },
      {
        accessorKey: "amountVnd",
        header: "Số tiền",
        meta: {
          align: "right",
          cellClassName: "tabular-nums whitespace-nowrap font-semibold text-[var(--fg)]"
        },
        cell: ({ row }) => formatVnd(row.original.amountVnd)
      }
    ];

    if (permissions.canManageAnyExpense) {
      cols.push({
        id: "actions",
        header: "Thao tác",
        meta: { align: "right", cellClassName: "whitespace-nowrap" },
        cell: ({ row }) =>
          canMutateExpense(row.original) ? (
            <div className="inline-flex items-center justify-end gap-1.5">
              <Button variant="outline" size="sm" onClick={() => openEditDialog(row.original)}>
                <Pencil size={13} aria-hidden="true" />
                <span>Sửa</span>
              </Button>
              <Button variant="ghost" size="sm" onClick={() => openDeleteDialog(row.original)}>
                <Trash2 size={13} aria-hidden="true" className="text-[var(--bad-fg)]" />
                <span className="text-[var(--bad-fg)]">Xóa</span>
              </Button>
            </div>
          ) : (
            <span className="text-[12px] text-[var(--muted)]">Không có quyền sửa</span>
          )
      });
    }

    return cols;
  }, [canMutateExpense, openDeleteDialog, openEditDialog, permissions.canManageAnyExpense]);

  const getExpenseContextMenu = useCallback(
    (expense: ExpenseView): { title?: string; items: readonly RowContextMenuItem[] } => {
      const items: RowContextMenuItem[] = [
        {
          id: "copy-description",
          label: "Sao chép mô tả chi phí",
          copyValue: expense.description,
          copyLabel: "mô tả chi phí"
        },
        {
          id: "copy-category",
          label: "Sao chép nhóm chi phí",
          hint: expenseCategoryLabel(expense.category),
          copyValue: expenseCategoryLabel(expense.category),
          copyLabel: "nhóm chi phí"
        }
      ];

      if (expense.subcategory) {
        items.push({
          id: "copy-subcategory",
          label: "Sao chép phân loại phụ",
          copyValue: expense.subcategory,
          copyLabel: "phân loại phụ"
        });
      }

      items.push(
        {
          id: "copy-amount",
          label: "Sao chép số tiền",
          hint: formatVnd(expense.amountVnd),
          copyValue: formatVnd(expense.amountVnd),
          copyLabel: "số tiền chi phí"
        },
        {
          id: "copy-id",
          label: "Sao chép mã khoản chi",
          hint: expense.id.slice(0, 8),
          copyValue: expense.id,
          copyLabel: "mã khoản chi"
        }
      );

      if (canMutateExpense(expense)) {
        items.push(
          {
            id: "edit-expense",
            label: "Chỉnh sửa khoản chi",
            icon: <Pencil size={14} aria-hidden="true" />,
            onSelect: () => openEditDialog(expense),
            dividerBefore: true
          },
          {
            id: "delete-expense",
            label: "Xóa khoản chi",
            icon: <Trash2 size={14} aria-hidden="true" />,
            tone: "danger",
            onSelect: () => openDeleteDialog(expense)
          }
        );
      }

      return {
        title: `${expenseCategoryLabel(expense.category)} · ${formatVnd(expense.amountVnd)}`,
        items
      };
    },
    [canMutateExpense, openDeleteDialog, openEditDialog]
  );

  return (
    <div
      className="min-w-0 space-y-4"
      role="tabpanel"
      id="finance-panel-expenses"
      aria-label="Chi phí vận hành"
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 className="text-[16px] font-semibold text-[var(--fg)]">Quản lý Chi phí (P4-01)</h2>
          <p className="mt-0.5 text-[12.5px] text-[var(--muted)]">
            Kỳ {period.label} ({formatVietnamDate(period.from)} –{" "}
            {formatVietnamDate(period.endInclusive)}). Sửa / xóa trong vòng 30 ngày kể từ lúc tạo;
            chi phí cố định ghi nhận vào ngày mùng 01 của tháng.
          </p>
        </div>

        {permissions.canManageAnyExpense ? (
          <div className="flex flex-wrap items-center gap-2">
            <Button variant="primary" size="md" onClick={openCreateDialog}>
              <Plus size={15} aria-hidden="true" />
              <span>Thêm chi phí</span>
            </Button>
            {permissions.canWriteFinance && (
              <Button
                variant="outline"
                size="md"
                onClick={() => {
                  setCopyValidationError("");
                  copyMutation.reset();
                  setCopyOpen(true);
                }}
              >
                <Copy size={14} aria-hidden="true" />
                <span>Copy chi phí cố định tháng</span>
              </Button>
            )}
          </div>
        ) : (
          <Badge tone="neu">
            Chỉ xem — cần quyền finance.write hoặc marketing.spend để ghi chi phí
          </Badge>
        )}
      </div>

      {!permissions.canReadFinance ? (
        <div className="min-w-0 space-y-4">
          <PermissionGateNotice
            title="Xem danh sách chi phí yêu cầu quyền finance.read"
            requiredPermissions={["finance.read"]}
            detail="Tài khoản hiện tại có quyền finance.write hoặc marketing.spend nên bạn vẫn có thể tạo khoản chi phí mới và sao chép chi phí cố định theo tháng bằng các nút ở trên, mà không cần tải danh sách tổng hợp."
          />

          {sessionCreated.length > 0 && (
            <SectionCard aria-label="Chi phí vừa tạo trong phiên" className="min-w-0 overflow-hidden">
              <SectionCardHeader>
                <h3 className="text-[14px] font-semibold text-[var(--fg)]">
                  Chi phí vừa ghi nhận trong phiên này
                </h3>
                <Badge tone="primary">{formatCount(sessionCreated.length)} khoản</Badge>
              </SectionCardHeader>
              <div
                className="w-full overflow-x-auto"
                role="region"
                aria-label="Bảng chi phí vừa tạo"
                tabIndex={0}
              >
                <table className="w-full min-w-[640px] border-collapse text-left text-[13px]">
                  <caption className="sr-only">
                    Danh sách chi phí vừa tạo trong phiên hiện tại
                  </caption>
                  <thead>
                    <tr className="h-10 border-b border-[var(--border)] bg-[var(--head)]">
                      <th scope="col" className="px-4 py-2 font-medium text-[var(--fg)]">
                        Ngày phát sinh
                      </th>
                      <th scope="col" className="px-3 py-2 font-medium text-[var(--fg)]">
                        Nhóm
                      </th>
                      <th scope="col" className="px-3 py-2 font-medium text-[var(--fg)]">
                        Kênh
                      </th>
                      <th scope="col" className="px-3 py-2 font-medium text-[var(--fg)]">
                        Mô tả
                      </th>
                      <th scope="col" className="px-3 py-2 text-right font-medium text-[var(--fg)]">
                        Số tiền
                      </th>
                      <th scope="col" className="px-4 py-2 text-right font-medium text-[var(--fg)]">
                        Thao tác
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[var(--border-soft)]">
                    {sessionCreated.map((item) => (
                      <tr key={item.id} className="hover:bg-[var(--canvas)]/70">
                        <td className="px-4 py-2.5 tabular-nums whitespace-nowrap">
                          {formatVietnamDate(item.incurredOn)}
                        </td>
                        <td className="px-3 py-2.5">{renderCategoryBadge(item.category)}</td>
                        <td className="px-3 py-2.5 whitespace-nowrap">
                          {financeChannelLabel(item.channel)}
                        </td>
                        <td className="px-3 py-2.5">
                          <CopyableText
                            value={item.description}
                            label="mô tả chi phí"
                            variant="inline-hover"
                            textClassName="font-medium text-[var(--fg)]"
                          />
                        </td>
                        <td className="px-3 py-2.5 text-right font-semibold tabular-nums whitespace-nowrap">
                          {formatVnd(item.amountVnd)}
                        </td>
                        <td className="px-4 py-2.5 text-right whitespace-nowrap">
                          <div className="inline-flex items-center gap-1.5">
                            <Button variant="outline" size="sm" onClick={() => openEditDialog(item)}>
                              <Pencil size={13} aria-hidden="true" />
                              <span>Sửa</span>
                            </Button>
                            <Button
                              variant="ghost"
                              size="sm"
                              onClick={() => openDeleteDialog(item)}
                            >
                              <Trash2 size={13} aria-hidden="true" className="text-[var(--bad-fg)]" />
                              <span className="text-[var(--bad-fg)]">Xóa</span>
                            </Button>
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </SectionCard>
          )}
        </div>
      ) : (
        <DataTable
          caption={`Danh sách chi phí kỳ ${period.label}`}
          data={expensesQuery.data?.items ?? []}
          columns={expenseColumns}
          totalItems={expensesQuery.data?.totalItems ?? 0}
          pagination={pagination}
          onPaginationChange={setPagination}
          loading={expensesQuery.isPending && !expensesQuery.data}
          fetching={expensesQuery.isFetching && !expensesQuery.isPending}
          error={expensesQuery.error}
          onRetry={() => {
            void expensesQuery.refetch();
          }}
          onRefresh={() => {
            void expensesQuery.refetch();
          }}
          getRowId={(row) => row.id}
          getRowContextMenu={getExpenseContextMenu}
          itemUnitLabel="khoản chi"
          emptyMessage="Chưa có khoản chi phí nào khớp bộ lọc trong kỳ này."
          toolbarFilters={
            <>
              <div className="w-full sm:w-[210px]">
                <Select
                  id="expense-filter-category"
                  size="sm"
                  searchable={false}
                  ariaLabel="Lọc theo nhóm chi phí"
                  value={categoryFilter}
                  options={categoryFilterOptions}
                  onValueChange={(next) => {
                    setCategoryFilter(next);
                    setPagination((prev) => ({ ...prev, pageIndex: 0 }));
                  }}
                />
              </div>
              <div className="w-full sm:w-[190px]">
                <Select
                  id="expense-filter-channel"
                  size="sm"
                  ariaLabel="Lọc theo kênh chi phí"
                  value={channelFilter}
                  options={channelFilterOptions}
                  onValueChange={(next) => {
                    setChannelFilter(next);
                    setPagination((prev) => ({ ...prev, pageIndex: 0 }));
                  }}
                />
              </div>
            </>
          }
          toolbarEnd={
            expensesQuery.data ? (
              <div
                aria-label="Tổng chi phí theo bộ lọc"
                className="inline-flex flex-wrap items-center gap-1.5 rounded-[var(--radius)] border border-[var(--primary-border)] bg-[var(--primary-soft)]/55 px-2.5 py-1 text-[12px] text-[var(--primary-ink)]"
              >
                <span>
                  Tổng ({formatCount(expensesQuery.data.totalItems)} khoản):
                </span>
                <strong className="font-semibold tabular-nums">
                  {formatVnd(expensesQuery.data.totalAmountVnd)}
                </strong>
              </div>
            ) : undefined
          }
          renderMobileCard={(expense, meta) => (
            <div className="min-w-0 space-y-2.5">
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0 flex-1 space-y-1">
                  <div className="flex flex-wrap items-center gap-1.5">
                    {renderCategoryBadge(expense.category)}
                    <span className="text-[12px] tabular-nums text-[var(--muted)]">
                      {formatVietnamDate(expense.incurredOn)}
                    </span>
                  </div>
                  <CopyableText
                    value={expense.description}
                    label="mô tả chi phí"
                    variant="inline-hover"
                    textClassName="font-semibold text-[var(--fg)]"
                  />
                  {expense.subcategory && (
                    <p className="truncate text-[12px] text-[var(--muted)]">
                      Phân loại phụ: {expense.subcategory}
                    </p>
                  )}
                </div>
                {meta.openContextMenu && (
                  <RowContextMenuButton
                    ariaLabel={`Tùy chọn cho khoản chi ${expense.description}`}
                    onOpen={meta.openContextMenu}
                  />
                )}
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 rounded-[var(--radius)] bg-[var(--canvas)] px-3 py-2 text-[12.5px]">
                <span className="text-[var(--muted)]">{financeChannelLabel(expense.channel)}</span>
                <strong className="text-[14px] font-semibold tabular-nums text-[var(--fg)]">
                  {formatVnd(expense.amountVnd)}
                </strong>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 text-[11.5px] text-[var(--muted)]">
                <span className="tabular-nums">
                  Tạo lúc {formatVietnamDateTime(expense.createdAt)}
                </span>
                {permissions.canManageAnyExpense &&
                  (canMutateExpense(expense) ? (
                    <div className="flex items-center gap-1.5">
                      <Button variant="outline" size="sm" onClick={() => openEditDialog(expense)}>
                        <Pencil size={12} aria-hidden="true" />
                        <span>Sửa</span>
                      </Button>
                      <Button variant="ghost" size="sm" onClick={() => openDeleteDialog(expense)}>
                        <Trash2 size={12} aria-hidden="true" className="text-[var(--bad-fg)]" />
                        <span className="text-[var(--bad-fg)]">Xóa</span>
                      </Button>
                    </div>
                  ) : (
                    <span>Không có quyền sửa</span>
                  ))}
              </div>
            </div>
          )}
        />
      )}

      {/* Create / Edit Expense Centered Modal (z-50) */}
      <Modal
        open={editorOpen}
        onOpenChange={(nextOpen) => {
          if (!isSaving) setEditorOpen(nextOpen);
        }}
        title={editingExpense ? "Chỉnh sửa khoản chi phí" : "Thêm khoản chi phí mới"}
        subtitle={
          editingExpense
            ? "Cập nhật khoản chi phí trong vòng 30 ngày kể từ lúc tạo (bảo vệ xung đột phiên bản xmin)."
            : "Ghi nhận chi phí mới theo kỳ Việt Nam. Chi phí marketing bắt buộc chọn kênh; chi phí cố định ghi nhận vào ngày mùng 01."
        }
        badge={
          editingExpense ? <Badge tone="info">Đang sửa</Badge> : <Badge tone="primary">Tạo mới</Badge>
        }
        size="lg"
        footer={
          <>
            <Button
              variant="outline"
              size="md"
              disabled={isSaving}
              onClick={() => setEditorOpen(false)}
            >
              Hủy
            </Button>
            <Button
              type="submit"
              form="finance-expense-editor-form"
              variant="primary"
              size="md"
              disabled={isSaving}
              aria-busy={isSaving || undefined}
            >
              {isSaving && <Loader2 size={14} aria-hidden="true" className="animate-spin" />}
              <span>
                {isSaving ? "Đang lưu…" : editingExpense ? "Lưu thay đổi" : "Lưu chi phí"}
              </span>
            </Button>
          </>
        }
      >
        <div className="min-w-0 space-y-4">
          {conflictActive && editingExpense && (
            <Alert
              tone="warn"
              role="alert"
              title="Xung đột phiên bản (409)"
              action={
                permissions.canReadFinance ? (
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={reloadFreshExpenseMutation.isPending}
                    onClick={() => reloadFreshExpenseMutation.mutate(editingExpense.id)}
                  >
                    {reloadFreshExpenseMutation.isPending ? "Đang tải…" : "Tải lại bản mới nhất"}
                  </Button>
                ) : undefined
              }
            >
              Khoản chi phí này đã bị thay đổi trước đó. Hãy tải lại bản mới nhất trước khi lưu.
            </Alert>
          )}

          {activeMutationError && <FormErrorBanner error={activeMutationError} />}
          {reloadFreshExpenseMutation.error && (
            <FormErrorBanner error={reloadFreshExpenseMutation.error} />
          )}

          <form
            id="finance-expense-editor-form"
            className="min-w-0 space-y-4"
            onSubmit={handleSubmitEditor}
            noValidate
          >
            <div className="grid min-w-0 grid-cols-1 gap-4 sm:grid-cols-2">
              <FormField id="expense-category" label="Nhóm chi phí" required>
                <Select
                  id="expense-category"
                  value={formValues.category}
                  onValueChange={(next) => handleCategoryChange(next as ExpenseCategory)}
                  options={editorCategoryOptions}
                  searchable={false}
                  disabled={isSaving}
                  ariaLabel="Nhóm chi phí"
                />
              </FormField>

              <FormField
                id="expense-amount"
                label="Số tiền (VND)"
                required
                error={fieldErrors.amountVnd}
              >
                <Input
                  id="expense-amount"
                  type="number"
                  min={1}
                  step={1}
                  value={formValues.amountVnd}
                  onChange={(event) =>
                    setFormValues((prev) => ({ ...prev, amountVnd: event.target.value }))
                  }
                  invalid={Boolean(fieldErrors.amountVnd)}
                  disabled={isSaving}
                  required
                />
              </FormField>

              <FormField
                id="expense-date"
                label="Ngày phát sinh (giờ VN)"
                required
                hint={
                  formValues.category === "fixed"
                    ? "Chi phí cố định bắt buộc chọn ngày mùng 01 của tháng (YYYY-MM-01)."
                    : undefined
                }
                error={fieldErrors.incurredOn}
              >
                <DatePicker
                  id="expense-date"
                  clearable={false}
                  required
                  value={formValues.incurredOn}
                  onValueChange={(next) =>
                    setFormValues((prev) => ({ ...prev, incurredOn: next }))
                  }
                  invalid={Boolean(fieldErrors.incurredOn)}
                  disabled={isSaving}
                  ariaDescribedBy={
                    [
                      formValues.category === "fixed" ? "expense-date-hint" : null,
                      fieldErrors.incurredOn ? "expense-date-error" : null
                    ]
                      .filter(Boolean)
                      .join(" ") || undefined
                  }
                />
              </FormField>

              <FormField
                id="expense-channel"
                label={
                  formValues.category === "marketing" ? "Kênh chi phí" : "Kênh chi phí (tùy chọn)"
                }
                required={formValues.category === "marketing"}
                error={fieldErrors.channel}
              >
                <Select
                  id="expense-channel"
                  value={formValues.channel}
                  onValueChange={(next) => setFormValues((prev) => ({ ...prev, channel: next }))}
                  options={editorChannelOptions}
                  invalid={Boolean(fieldErrors.channel)}
                  disabled={isSaving}
                  ariaLabel="Kênh chi phí"
                />
              </FormField>
            </div>

            {formValues.category === "marketing" && campaignOptions.length > 0 && (
              <FormField
                id="expense-campaign"
                label="Chiến dịch marketing (tùy chọn)"
                error={fieldErrors.campaignId}
              >
                <Select
                  id="expense-campaign"
                  value={formValues.campaignId ?? ""}
                  onValueChange={(nextId) => {
                    const matched = nextId ? campaignById.get(nextId) : undefined;
                    setFormValues((prev) => ({
                      ...prev,
                      campaignId: nextId,
                      channel: matched ? matched.channel : prev.channel
                    }));
                  }}
                  options={editorCampaignSelectOptions}
                  invalid={Boolean(fieldErrors.campaignId)}
                  disabled={isSaving}
                  ariaLabel="Chiến dịch marketing"
                />
              </FormField>
            )}

            <FormField
              id="expense-subcategory"
              label="Phân loại phụ (tùy chọn, tối đa 100 ký tự)"
              error={fieldErrors.subcategory}
            >
              <Input
                id="expense-subcategory"
                type="text"
                maxLength={100}
                value={formValues.subcategory}
                onChange={(event) =>
                  setFormValues((prev) => ({ ...prev, subcategory: event.target.value }))
                }
                invalid={Boolean(fieldErrors.subcategory)}
                disabled={isSaving}
                placeholder="Ví dụ: Mặt bằng, Quảng cáo bài viết, Hộp gỗ..."
              />
            </FormField>

            <FormField
              id="expense-description"
              label="Mô tả chi phí"
              required
              error={fieldErrors.description}
            >
              <Textarea
                id="expense-description"
                rows={3}
                maxLength={2000}
                value={formValues.description}
                onChange={(event) =>
                  setFormValues((prev) => ({ ...prev, description: event.target.value }))
                }
                invalid={Boolean(fieldErrors.description)}
                disabled={isSaving}
                required
              />
            </FormField>
          </form>
        </div>
      </Modal>

      {/* Delete Expense ConfirmDialog (z-[80]) */}
      <ConfirmDialog
        open={deletingExpense !== null}
        onOpenChange={(nextOpen) => {
          if (!deleteMutation.isPending && !nextOpen) setDeletingExpense(null);
        }}
        title="Xác nhận xóa khoản chi phí?"
        description={
          <div className="space-y-3">
            <p>
              {deletingExpense
                ? `Bạn sắp xóa khoản "${deletingExpense.description}" (${formatVnd(
                    deletingExpense.amountVnd
                  )}, ngày ${formatVietnamDate(
                    deletingExpense.incurredOn
                  )}). Thao tác sẽ được ghi vào nhật ký kiểm toán.`
                : ""}
            </p>
            {deleteMutation.error && <FormErrorBanner error={deleteMutation.error} />}
          </div>
        }
        confirmLabel={deleteMutation.isPending ? "Đang xóa…" : "Xác nhận xóa"}
        cancelLabel="Quay lại"
        tone="danger"
        busy={deleteMutation.isPending}
        onConfirm={() => {
          if (deletingExpense) deleteMutation.mutate(deletingExpense);
        }}
      />

      {/* Copy Fixed Expenses Centered Modal (z-50) */}
      <Modal
        open={copyOpen}
        onOpenChange={(nextOpen) => {
          if (!copyMutation.isPending) setCopyOpen(nextOpen);
        }}
        title="Copy chi phí cố định sang tháng mới"
        subtitle="Sao chép toàn bộ khoản thuộc nhóm Chi phí cố định (fixed) từ tháng nguồn sang ngày mùng 01 tháng đích. Hệ thống dùng Idempotency-Key và tự động bỏ qua khoản trùng lặp."
        size="md"
        footer={
          <>
            <Button
              variant="outline"
              size="md"
              disabled={copyMutation.isPending}
              onClick={() => setCopyOpen(false)}
            >
              Hủy
            </Button>
            <Button
              type="submit"
              form="finance-copy-fixed-form"
              variant="primary"
              size="md"
              disabled={copyMutation.isPending}
              aria-busy={copyMutation.isPending || undefined}
            >
              {copyMutation.isPending && (
                <Loader2 size={14} aria-hidden="true" className="animate-spin" />
              )}
              <span>{copyMutation.isPending ? "Đang sao chép…" : "Thực hiện copy"}</span>
            </Button>
          </>
        }
      >
        <div className="min-w-0 space-y-4">
          {copyValidationError && (
            <Alert tone="bad" role="alert">
              {copyValidationError}
            </Alert>
          )}
          {copyMutation.error && <FormErrorBanner error={copyMutation.error} />}

          <form
            id="finance-copy-fixed-form"
            className="grid min-w-0 grid-cols-1 gap-4 sm:grid-cols-2"
            onSubmit={handleSubmitCopy}
            noValidate
          >
            <FormField id="copy-source-month" label="Tháng nguồn (YYYY-MM)" required>
              <MonthPicker
                id="copy-source-month"
                clearable={false}
                required
                value={sourceMonth}
                onValueChange={setSourceMonth}
                disabled={copyMutation.isPending}
              />
            </FormField>
            <FormField id="copy-target-month" label="Tháng đích (YYYY-MM)" required>
              <MonthPicker
                id="copy-target-month"
                clearable={false}
                required
                value={targetMonth}
                onValueChange={setTargetMonth}
                disabled={copyMutation.isPending}
              />
            </FormField>
          </form>
        </div>
      </Modal>
    </div>
  );
}
