"use client";

import { useCallback, useMemo, useState } from "react";
import Link from "next/link";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import type { ColumnDef, PaginationState } from "@tanstack/react-table";
import { ExternalLink, PackageX, PencilLine, X } from "lucide-react";
import { ApiError } from "../../lib/api";
import { cn } from "../../lib/cn";
import {
  InventoryApi,
  cacheVariantLabels,
  inventoryMovementsKey,
  type MovementRow
} from "../../lib/inventory-api";
import {
  formatCostVnd,
  formatInt,
  formatSignedDelta,
  formatVnDateTime,
  isUuid,
  movementRefLabels,
  movementTypeLabels,
  movementTypes,
  shortVariantId,
  validateMovementDateRange,
  type InventoryPermissions
} from "../../lib/inventory-forms";
import { keepListWarm } from "../../lib/query-cache";
import { useAdmin } from "../providers";
import {
  Alert,
  Badge,
  Button,
  CopyableText,
  DataTable,
  DatePicker,
  EmptyState,
  PageHeader,
  RowContextMenuButton,
  SectionCard,
  SectionCardBody,
  Select,
  buttonClassName,
  paginationParams,
  type BadgeTone,
  type RowContextMenuItem,
  type SelectOption
} from "../ui/index";
import { CostCorrectionDialog, type CostCorrectionTarget } from "./cost-correction-dialog";
import { VariantIdentity, useVariantNames } from "./variant-picker";

function movementTypeTone(movementType: string): BadgeTone {
  switch (movementType) {
    case "receipt":
    case "return_restock":
      return "ok";
    case "opening":
      return "info";
    case "sale":
      return "primary";
    case "stocktake":
      return "tea";
    case "damage":
      return "bad";
    case "adjustment":
    case "replacement_out":
      return "warn";
    default:
      return "neu";
  }
}

function renderReferenceLink(item: MovementRow, perms: InventoryPermissions) {
  if (item.refType === "receipt" && item.refId && isUuid(item.refId)) {
    return (
      <div className="flex flex-wrap items-center gap-1.5">
        {perms.canUseReceipts ? (
          <Link
            href={`/inventory/receipts/${item.refId}`}
            className="inline-flex min-h-11 items-center text-[12.5px] font-medium text-[var(--primary)] hover:underline md:min-h-0"
          >
            Phiếu nhập
          </Link>
        ) : (
          <span className="text-[12.5px] font-medium text-[var(--fg-2)]">
            Phiếu nhập
          </span>
        )}
        <CopyableText
          variant="code-badge"
          size="xs"
          value={item.refId}
          displayText={shortVariantId(item.refId)}
          label="mã chứng từ phiếu nhập"
        />
      </div>
    );
  }
  if (item.refType === "stocktake" && item.refId && isUuid(item.refId)) {
    return (
      <div className="flex flex-wrap items-center gap-1.5">
        {perms.canUseStocktakes ? (
          <Link
            href={`/inventory/stocktakes/${item.refId}`}
            className="inline-flex min-h-11 items-center text-[12.5px] font-medium text-[var(--primary)] hover:underline md:min-h-0"
          >
            Kiểm kê
          </Link>
        ) : (
          <span className="text-[12.5px] font-medium text-[var(--fg-2)]">
            Kiểm kê
          </span>
        )}
        <CopyableText
          variant="code-badge"
          size="xs"
          value={item.refId}
          displayText={shortVariantId(item.refId)}
          label="mã chứng từ kiểm kê"
        />
      </div>
    );
  }
  if (item.refType && item.refId) {
    const refLabel = movementRefLabels[item.refType] ?? item.refType;
    return (
      <div className="flex flex-wrap items-center gap-1.5">
        {item.refType === "order" && isUuid(item.refId) && perms.canReadOrders ? (
          <Link
            href={`/orders/${item.refId}`}
            className="inline-flex min-h-11 items-center text-[12.5px] font-medium text-[var(--primary)] hover:underline md:min-h-0"
          >
            {refLabel}
          </Link>
        ) : (
          <span className="text-[12.5px] font-medium text-[var(--fg-2)]">{refLabel}</span>
        )}
        <CopyableText
          variant="code-badge"
          size="xs"
          value={item.refId}
          displayText={shortVariantId(item.refId)}
          label="mã tham chiếu"
        />
      </div>
    );
  }
  return <span className="text-xs text-[var(--faint)]">{item.refType ? movementRefLabels[item.refType] ?? item.refType : "Không có"}</span>;
}

export function MovementsPanel({
  variantId,
  perms
}: {
  variantId: string;
  perms: InventoryPermissions;
}) {
  const { api: admin, queries } = useAdmin();
  const api = useMemo(() => new InventoryApi(admin), [admin]);
  const [type, setType] = useState("");
  const [costTarget, setCostTarget] = useState<CostCorrectionTarget | null>(null);
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [pagination, setPagination] = useState<PaginationState>({
    pageIndex: 0,
    pageSize: 20
  });

  const rangeError = validateMovementDateRange(from, to);

  const params = useMemo(
    () => ({
      ...paginationParams(pagination),
      type: type || undefined,
      from: from.trim() || undefined,
      to: to.trim() || undefined
    }),
    [pagination, type, from, to]
  );

  const query = useQuery({
    queryKey: [...inventoryMovementsKey(variantId), params],
    queryFn: async ({ signal }) => {
      const result = await api.listMovements(variantId, params, signal);
      const row = result.items[0];
      if (!signal.aborted && row?.sku && row.productName) {
        cacheVariantLabels(queries, [
          { variantId, sku: row.sku, productName: row.productName, variantName: row.variantName ?? null }
        ]);
      }
      return result;
    },
    enabled: !rangeError,
    placeholderData: keepPreviousData,
    ...keepListWarm,
    staleTime: 15_000,
    refetchOnWindowFocus: false
  });
  // Every ledger row names its goods; only an empty ledger needs a separate look-up.
  const label = useVariantNames(variantId, perms.canRead && query.isSuccess);

  const movementTypeOptions = useMemo<SelectOption[]>(
    () => [
      { value: "", label: "Tất cả loại" },
      ...movementTypes.map((key) => ({
        value: key,
        label: movementTypeLabels[key]
      }))
    ],
    []
  );

  const getRowContextMenu = useCallback(
    (item: MovementRow): { title: string; items: readonly RowContextMenuItem[] } => {
      const refLink =
        item.refType === "receipt" && item.refId && isUuid(item.refId) && perms.canUseReceipts
          ? {
              id: "open-receipt",
              label: "Mở phiếu nhập",
              href: `/inventory/receipts/${item.refId}`,
              icon: <ExternalLink size={14} aria-hidden="true" className="opacity-70" />,
              dividerBefore: true
            }
          : item.refType === "stocktake" &&
              item.refId &&
              isUuid(item.refId) &&
              perms.canUseStocktakes
            ? {
                id: "open-stocktake",
                label: "Mở phiên kiểm kê",
                href: `/inventory/stocktakes/${item.refId}`,
                icon: <ExternalLink size={14} aria-hidden="true" className="opacity-70" />,
                dividerBefore: true
              }
            : item.refType === "order" && item.refId && isUuid(item.refId) && perms.canReadOrders
              ? {
                  id: "open-order",
                  label: "Mở đơn hàng",
                  href: `/orders/${item.refId}`,
                  icon: <ExternalLink size={14} aria-hidden="true" className="opacity-70" />,
                  dividerBefore: true
                }
              : null;

      return {
        title: movementTypeLabels[item.movementType] ?? item.movementType,
        items: [
          {
            id: "copy-movement-id",
            label: "Sao chép mã bút toán",
            hint: shortVariantId(item.id),
            copyValue: item.id,
            copyLabel: "mã bút toán"
          },
          ...(item.refId
            ? [
                {
                  id: "copy-ref-id",
                  label: "Sao chép mã chứng từ",
                  hint: shortVariantId(item.refId),
                  copyValue: item.refId,
                  copyLabel: "mã chứng từ"
                }
              ]
            : []),
          ...(item.reason
            ? [
                {
                  id: "copy-reason",
                  label: "Sao chép lý do / ghi chú",
                  copyValue: item.reason,
                  copyLabel: "lý do"
                }
              ]
            : []),
          ...(label?.sku
            ? [
                {
                  id: "copy-sku",
                  label: "Sao chép SKU",
                  hint: label.sku,
                  copyValue: label.sku,
                  copyLabel: "SKU"
                }
              ]
            : []),
          ...(refLink ? [refLink] : []),
          ...(perms.canCorrectCosts && (item.movementType === "receipt" || item.movementType === "opening")
            ? [
                {
                  id: "correct-cost",
                  label: "Sửa giá vốn",
                  icon: <PencilLine size={14} aria-hidden="true" className="opacity-70" />,
                  dividerBefore: !refLink,
                  onSelect: () =>
                    setCostTarget({
                      movementId: item.id,
                      variantId,
                      title: label ? `${label.sku} · ${label.productName}` : shortVariantId(variantId),
                      quantity: item.quantity,
                      unitCostVnd: item.correctedUnitCostVnd ?? item.unitCostVnd
                    })
                }
              ]
            : [])
        ]
      };
    },
    [label, perms.canCorrectCosts, perms.canReadOrders, perms.canUseReceipts, perms.canUseStocktakes, variantId]
  );

  const columns = useMemo<ColumnDef<MovementRow>[]>(() => {
    const list: ColumnDef<MovementRow>[] = [
      {
        id: "occurredAt",
        header: "Thời điểm (VN)",
        cell: ({ row }) => (
          <span className="whitespace-nowrap text-xs text-[var(--fg-2)] tabular-nums">
            {formatVnDateTime(row.original.occurredAt)}
          </span>
        )
      },
      {
        id: "movementType",
        header: "Loại biến động",
        cell: ({ row }) => (
          <Badge tone={movementTypeTone(row.original.movementType)}>
            {movementTypeLabels[row.original.movementType] ?? row.original.movementType}
          </Badge>
        )
      },
      {
        id: "quantity",
        header: "Biến động",
        meta: { align: "right" as const },
        cell: ({ row }) => {
          const qty = Number(row.original.quantity);
          return (
            <strong
              className={cn(
                "text-[13px] font-semibold tabular-nums",
                qty > 0
                  ? "text-[var(--ok-fg)]"
                  : qty < 0
                    ? "text-[var(--bad-fg)]"
                    : "text-[var(--muted)]"
              )}
            >
              {formatSignedDelta(row.original.quantity)}
            </strong>
          );
        }
      },
      {
        id: "onHandAfter",
        header: "Tồn sau",
        meta: { align: "right" as const },
        cell: ({ row }) => (
          <span className="text-[13px] font-medium text-[var(--fg)] tabular-nums">
            {formatInt(row.original.onHandAfter)}
          </span>
        )
      }
    ];

    if (perms.canReadCosts) {
      list.push({
        id: "unitCostVnd",
        header: "Đơn giá vốn",
        meta: { align: "right" as const },
        cell: ({ row }) => (
          <span className="whitespace-nowrap text-[13px] text-[var(--fg-2)] tabular-nums">
            {formatCostVnd(row.original.unitCostVnd)}
            {row.original.correctedUnitCostVnd != null && (
              <span className="block text-xs text-[var(--muted)]">
                Đã sửa: {formatCostVnd(row.original.correctedUnitCostVnd)}
              </span>
            )}
          </span>
        )
      });
    }

    list.push(
      {
        id: "ref",
        header: "Chứng từ tham chiếu",
        cell: ({ row: { original: item } }) => (
          <div className="text-[13px]">{renderReferenceLink(item, perms)}</div>
        )
      },
      {
        id: "reason",
        header: "Lý do / Ghi chú",
        cell: ({ row }) =>
          row.original.reason ? (
            <CopyableText
              variant="inline-hover"
              value={row.original.reason}
              label="lý do"
              className="max-w-[260px]"
              textClassName="text-[13px] text-[var(--fg-2)]"
            />
          ) : (
            <span className="text-xs text-[var(--faint)]">Không có</span>
          )
      }
    );

    return list;
  }, [perms]);

  if (query.isError && query.error instanceof ApiError && query.error.status === 404) {
    return (
      <EmptyState
        icon={<PackageX size={22} aria-hidden="true" />}
        headingAs="h1"
        title="Không tìm thấy biến thể"
        description="Biến thể yêu cầu không tồn tại hoặc đã bị gỡ bỏ khỏi danh mục."
        action={
          <Link
            href="/inventory"
            className={buttonClassName({ variant: "primary", size: "md" })}
          >
            Quay về tồn kho
          </Link>
        }
      />
    );
  }

  const hasActiveFilters = Boolean(type || from || to);

  return (
    <div className="space-y-4">
      <PageHeader
        backHref="/inventory"
        backLabel="Danh sách tồn kho"
        title="Sổ kho biến thể"
        description={<VariantIdentity variantId={variantId} label={label} />}
      />

      <SectionCard>
        <SectionCardBody className="p-3.5">
          <div className="flex flex-wrap items-end gap-3">
            <div className="w-full space-y-1 sm:w-auto">
              <span className="block text-xs font-medium text-[var(--muted)]">
                Loại biến động
              </span>
              <div className="w-full shrink-0 sm:w-[204px]">
                <Select
                  size="sm"
                  searchable="auto"
                  ariaLabel="Loại biến động"
                  value={type}
                  onValueChange={(next) => {
                    setType(next);
                    setPagination((prev) => ({ ...prev, pageIndex: 0 }));
                  }}
                  options={movementTypeOptions}
                />
              </div>
            </div>

            <div className="w-full space-y-1 sm:w-[164px]">
              <label
                htmlFor="movement-from-date"
                className="block text-xs font-medium text-[var(--muted)]"
              >
                Từ ngày (giờ VN)
              </label>
              <DatePicker
                id="movement-from-date"
                size="sm"
                clearable
                ariaLabel="Từ ngày"
                invalid={Boolean(rangeError)}
                value={from}
                onValueChange={(next) => {
                  setFrom(next);
                  setPagination((prev) => ({ ...prev, pageIndex: 0 }));
                }}
              />
            </div>

            <div className="w-full space-y-1 sm:w-[164px]">
              <label
                htmlFor="movement-to-date"
                className="block text-xs font-medium text-[var(--muted)]"
              >
                Đến trước ngày (giờ VN)
              </label>
              <DatePicker
                id="movement-to-date"
                size="sm"
                clearable
                ariaLabel="Đến trước ngày"
                invalid={Boolean(rangeError)}
                value={to}
                onValueChange={(next) => {
                  setTo(next);
                  setPagination((prev) => ({ ...prev, pageIndex: 0 }));
                }}
              />
            </div>

            {hasActiveFilters && (
              <Button
                variant="outline"
                size="md"
                onClick={() => {
                  setType("");
                  setFrom("");
                  setTo("");
                  setPagination((prev) => ({ ...prev, pageIndex: 0 }));
                }}
              >
                <X size={14} aria-hidden="true" />
                <span>Xóa bộ lọc</span>
              </Button>
            )}
          </div>
        </SectionCardBody>
      </SectionCard>

      {rangeError && (
        <Alert tone="bad" role="alert">
          {rangeError}
        </Alert>
      )}

      {!rangeError && (
        <DataTable<MovementRow>
          caption="Sổ kho biến động theo biến thể"
          data={query.data?.items ?? []}
          columns={columns}
          totalItems={Number(query.data?.totalItems ?? 0)}
          pagination={pagination}
          onPaginationChange={setPagination}
          loading={query.isPending && !query.data}
          fetching={query.isFetching}
          error={query.error}
          onRetry={() => void query.refetch()}
          onRefresh={() => void query.refetch()}
          getRowId={(row) => row.id}
          showRowNumbers
          getRowContextMenu={getRowContextMenu}
          itemUnitLabel="biến động"
          emptyMessage={
            hasActiveFilters
              ? "Không có biến động kho nào khớp bộ lọc hiện tại."
              : "Chưa có lịch sử biến động cho biến thể này."
          }
          renderMobileCard={(item, meta) => {
            const qty = Number(item.quantity);
            return (
              <div className="space-y-2">
                <div className="flex items-start justify-between gap-2">
                  <div className="space-y-1">
                    <Badge tone={movementTypeTone(item.movementType)}>
                      {movementTypeLabels[item.movementType] ?? item.movementType}
                    </Badge>
                    <p className="text-xs text-[var(--muted)] tabular-nums">
                      {formatVnDateTime(item.occurredAt)}
                    </p>
                  </div>
                  <div className="flex items-start gap-1.5">
                    <div className="text-right tabular-nums">
                      <strong
                        className={cn(
                          "block text-sm font-semibold",
                          qty > 0
                            ? "text-[var(--ok-fg)]"
                            : qty < 0
                              ? "text-[var(--bad-fg)]"
                              : "text-[var(--muted)]"
                        )}
                      >
                        {formatSignedDelta(item.quantity)}
                      </strong>
                      <span className="text-xs text-[var(--muted)]">
                        Tồn sau:{" "}
                        <strong className="text-[var(--fg)]">
                          {formatInt(item.onHandAfter)}
                        </strong>
                      </span>
                    </div>
                    {meta.openContextMenu && (
                      <RowContextMenuButton
                        ariaLabel="Tùy chọn sao chép bút toán"
                        onOpen={meta.openContextMenu}
                      />
                    )}
                  </div>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                  <div>{renderReferenceLink(item, perms)}</div>
                  {perms.canReadCosts && (
                    <span className="text-[var(--fg-2)] tabular-nums">
                      Giá vốn: {formatCostVnd(item.unitCostVnd)}
                      {item.correctedUnitCostVnd != null &&
                        ` · Đã sửa: ${formatCostVnd(item.correctedUnitCostVnd)}`}
                    </span>
                  )}
                </div>

                {item.reason && (
                  <CopyableText
                    variant="inline-hover"
                    value={item.reason}
                    label="lý do"
                    textClassName="text-xs text-[var(--fg-2)]"
                  />
                )}
              </div>
            );
          }}
        />
      )}

      {costTarget && (
        <CostCorrectionDialog
          key={costTarget.movementId}
          target={costTarget}
          onClose={() => setCostTarget(null)}
        />
      )}
    </div>
  );
}
