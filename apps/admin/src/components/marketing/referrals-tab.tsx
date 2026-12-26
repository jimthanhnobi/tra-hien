"use client";

import { useCallback, useMemo, useState } from "react";
import Link from "next/link";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import type { ColumnDef } from "@tanstack/react-table";
import { ExternalLink, Ticket } from "lucide-react";
import {
  formatVietnamDateTime,
  MarketingApi,
  marketingQueryKeys,
  REFERRAL_STATUSES,
  referralRejectReasonLabel,
  referralStatusLabel,
  type AdminReferralItemView,
  type AdminReferralPage
} from "../../lib/marketing-api";
import { SettingsApi, settingsKey, type SettingsValue } from "../../lib/settings-api";
import { keepListWarm } from "../../lib/query-cache";
import { useAdmin } from "../providers";
import {
  CopyableText,
  DataTable,
  FormErrorBanner,
  ORDER_STATUS_BADGE,
  paginationParams,
  REFERRAL_STATUS_BADGE,
  RowContextMenuButton,
  Select,
  StatusBadge,
  type RowContextMenuItem,
  type SelectOption
} from "../ui/index";

function formatVnd(amount: number): string {
  return `${Number(amount).toLocaleString("vi-VN")} ₫`;
}

const REFERRAL_STATUS_OPTIONS: readonly SelectOption[] = [
  { value: "", label: "Tất cả trạng thái" },
  ...REFERRAL_STATUSES.map((item) => ({ value: item.value, label: item.label }))
];

/** The amounts the shop has set now. Without them (no permission, still loading) no amount is promised. */
export function referralRulesText(values?: Readonly<Record<string, SettingsValue>>): string {
  const amount = (key: string) => (typeof values?.[key] === "number" ? (values[key] as number) : null);
  const discount = amount("referral.welcome_discount_vnd");
  const minimum = amount("referral.welcome_min_order_vnd");
  const days = amount("referral.qualify_after_days");
  const perYear = amount("referral.max_rewards_per_year");
  const setting = values?.["referral.reward_voucher"];
  const reward = setting && typeof setting === "object" && !Array.isArray(setting) ? setting : null;
  if (discount === null || minimum === null || days === null || perYear === null || typeof reward?.value !== "number") {
    return "Khách mới dùng mã giới thiệu được giảm giá ở đơn đầu tiên. Khi đơn đó giao xong và không bị hủy, hoàn tiền hay đổi trả, người giới thiệu được tặng mã giảm giá. Mức giảm và quà tặng do chủ shop đặt trong phần Cài đặt.";
  }
  const gift = reward.type === "percent"
    ? `${reward.value}%${typeof reward.max_discount_vnd === "number" ? ` (nhiều nhất ${formatVnd(reward.max_discount_vnd)})` : ""}`
    : formatVnd(reward.value);
  return `Khách mới dùng mã giới thiệu, đơn đầu tiên từ ${formatVnd(minimum)} được giảm ${formatVnd(discount)}. Sau ${days} ngày kể từ khi giao thành công, nếu đơn không bị hủy, hoàn tiền hay đang đổi trả, người giới thiệu được tặng mã giảm ${gift}, tối đa ${perYear} lần mỗi năm.`;
}

export function ReferralsTab({
  marketingApi,
  canReadSettings
}: {
  marketingApi: MarketingApi;
  canReadSettings: boolean;
}) {
  const { api } = useAdmin();
  const settingsQuery = useQuery({
    queryKey: settingsKey("referral"),
    queryFn: ({ signal }) => new SettingsApi(api).get("referral", signal),
    enabled: canReadSettings,
    refetchOnMount: "always",
    refetchOnWindowFocus: false
  });
  const [statusFilter, setStatusFilter] = useState("");
  const [pagination, setPagination] = useState({ pageIndex: 0, pageSize: 20 });
  const pageParams = paginationParams(pagination);

  const referralsQuery = useQuery<AdminReferralPage>({
    queryKey: marketingQueryKeys.referrals(statusFilter, pageParams.page, pageParams.pageSize),
    queryFn: ({ signal }) =>
      marketingApi.listReferrals(
        {
          status: statusFilter || undefined,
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

  const items = referralsQuery.data?.items ?? [];
  const totalItems = Number(referralsQuery.data?.totalItems ?? 0);

  const getRowContextMenu = useCallback(
    (item: AdminReferralItemView): { title: string; items: RowContextMenuItem[] } => {
      const menuItems: RowContextMenuItem[] = [
        {
          id: "copy-order-code",
          label: "Sao chép mã đơn đầu tiên",
          hint: item.firstOrderCode,
          copyValue: item.firstOrderCode,
          copyLabel: "mã đơn hàng"
        },
        {
          id: "copy-referrer-code",
          label: "Sao chép mã người giới thiệu",
          hint: item.referrerCustomerCode,
          copyValue: item.referrerCustomerCode,
          copyLabel: "mã người giới thiệu"
        },
        {
          id: "copy-referee-code",
          label: "Sao chép mã khách được giới thiệu",
          hint: item.refereeCustomerCode,
          copyValue: item.refereeCustomerCode,
          copyLabel: "mã khách được giới thiệu"
        }
      ];

      if (item.rewardVoucherCode) {
        menuItems.unshift({
          id: "copy-reward-voucher",
          label: "Sao chép mã voucher thưởng",
          hint: item.rewardVoucherCode,
          copyValue: item.rewardVoucherCode,
          copyLabel: "mã voucher thưởng",
          icon: <Ticket size={14} aria-hidden="true" />
        });
      }

      menuItems.push(
        {
          id: "open-order",
          label: "Mở đơn hàng đầu tiên",
          href: `/orders/${item.firstOrderId}`,
          icon: <ExternalLink size={14} aria-hidden="true" />,
          dividerBefore: true
        },
        {
          id: "open-referrer",
          label: "Mở hồ sơ người giới thiệu",
          href: `/customers/${item.referrerCustomerId}`,
          icon: <ExternalLink size={14} aria-hidden="true" />
        }
      );

      return {
        title: `${item.referrerFullName} → ${item.refereeFullName}`,
        items: menuItems
      };
    },
    []
  );

  const columns = useMemo<ColumnDef<AdminReferralItemView>[]>(
    () => [
      {
        id: "referrer",
        header: "Người giới thiệu",
        cell: ({ row }) => {
          const item = row.original;
          return (
            <div className="min-w-0 space-y-1">
              <div className="flex min-w-0 items-center gap-1.5">
                <Link
                  href={`/customers/${item.referrerCustomerId}`}
                  className="truncate text-[13.5px] font-medium text-[var(--primary)] hover:underline"
                >
                  {item.referrerFullName}
                </Link>
              </div>
              <CopyableText
                value={item.referrerCustomerCode}
                label="mã người giới thiệu"
                variant="code-badge"
                size="xs"
              />
            </div>
          );
        }
      },
      {
        id: "referee",
        header: "Khách được giới thiệu",
        cell: ({ row }) => {
          const item = row.original;
          return (
            <div className="min-w-0 space-y-1">
              <Link
                href={`/customers/${item.refereeCustomerId}`}
                className="block truncate text-[13.5px] font-medium text-[var(--primary)] hover:underline"
              >
                {item.refereeFullName}
              </Link>
              <CopyableText
                value={item.refereeCustomerCode}
                label="mã khách được giới thiệu"
                variant="code-badge"
                size="xs"
              />
            </div>
          );
        }
      },
      {
        id: "firstOrder",
        header: "Đơn đầu tiên",
        cell: ({ row }) => {
          const item = row.original;
          const orderMeta = ORDER_STATUS_BADGE[item.firstOrderStatus];
          return (
            <div className="min-w-0 space-y-1">
              <div className="flex items-center gap-1.5">
                <Link
                  href={`/orders/${item.firstOrderId}`}
                  className="font-mono text-xs font-semibold text-[var(--primary)] hover:underline"
                >
                  {item.firstOrderCode}
                </Link>
                <CopyableText
                  value={item.firstOrderCode}
                  label="mã đơn hàng"
                  displayText=""
                  variant="inline-hover"
                  size="xs"
                />
              </div>
              <div className="text-xs text-[var(--muted)]">
                {orderMeta ? orderMeta.label : item.firstOrderStatus}
              </div>
            </div>
          );
        }
      },
      {
        id: "welcomeDiscount",
        header: "Ưu đãi chào mừng",
        meta: { align: "right" as const },
        cell: ({ row }) => (
          <span className="font-semibold tabular-nums text-[var(--fg)]">
            {formatVnd(row.original.welcomeDiscountVnd)}
          </span>
        )
      },
      {
        id: "status",
        header: "Trạng thái",
        cell: ({ row }) => {
          const item = row.original;
          const meta = REFERRAL_STATUS_BADGE[item.status] ?? {
            label: referralStatusLabel(item.status),
            tone: "neu" as const
          };
          return (
            <div className="min-w-0 space-y-1">
              <StatusBadge label={meta.label} tone={meta.tone} />
              {item.rejectReason && (
                <p className="max-w-[220px] text-xs leading-snug text-[var(--bad-fg)]">
                  {referralRejectReasonLabel(item.rejectReason)}
                </p>
              )}
            </div>
          );
        }
      },
      {
        id: "rewardVoucher",
        header: "Voucher thưởng",
        cell: ({ row }) =>
          row.original.rewardVoucherCode ? (
            <CopyableText
              value={row.original.rewardVoucherCode}
              label="mã voucher thưởng"
              variant="code-badge"
              tone="tea"
              size="xs"
            />
          ) : (
            <span className="text-xs text-[var(--muted)]">Chưa cấp</span>
          )
      },
      {
        id: "timestamps",
        header: "Thời gian",
        cell: ({ row }) => {
          const item = row.original;
          return (
            <div className="space-y-0.5 text-xs tabular-nums">
              <div className="text-[var(--fg-2)]">Tạo: {formatVietnamDateTime(item.createdAt)}</div>
              {item.qualifiedAt && (
                <div className="text-[var(--muted)]">
                  Chốt: {formatVietnamDateTime(item.qualifiedAt)}
                </div>
              )}
            </div>
          );
        }
      }
    ],
    []
  );

  return (
    <div
      className="min-w-0 space-y-4"
      role="tabpanel"
      id="marketing-panel-referrals"
      aria-label="Giới thiệu bạn bè"
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 space-y-1">
          <h2 className="text-[16px] font-semibold text-[var(--fg)]">
            Giới thiệu bạn bè
          </h2>
          <p className="max-w-3xl text-[13px] leading-relaxed text-[var(--muted)]">
            {referralRulesText(settingsQuery.data?.values)}
          </p>
        </div>
      </div>

      {referralsQuery.isError && items.length > 0 && (
        <FormErrorBanner
          error={referralsQuery.error}
          onReload={() => void referralsQuery.refetch()}
        />
      )}

      <DataTable<AdminReferralItemView>
        caption="Danh sách lượt giới thiệu bạn bè"
        data={items}
        totalItems={totalItems}
        pagination={pagination}
        onPaginationChange={setPagination}
        loading={referralsQuery.isPending}
        fetching={referralsQuery.isFetching && !referralsQuery.isPending}
        error={referralsQuery.error}
        onRetry={() => void referralsQuery.refetch()}
        onRefresh={() => void referralsQuery.refetch()}
        getRowId={(row) => row.id}
        showRowNumbers
        itemUnitLabel="lượt giới thiệu"
        emptyMessage="Chưa có lượt giới thiệu nào khớp bộ lọc."
        getRowContextMenu={getRowContextMenu}
        toolbarFilters={
          <div className="w-full sm:w-56">
            <Select
              id="marketing-referral-status-filter"
              ariaLabel="Lọc trạng thái lượt giới thiệu"
              size="sm"
              value={statusFilter}
              options={REFERRAL_STATUS_OPTIONS}
              onValueChange={(next) => {
                setStatusFilter(next);
                setPagination((prev) => ({ ...prev, pageIndex: 0 }));
              }}
            />
          </div>
        }
        columns={columns}
        renderMobileCard={(item, meta) => {
          const statusMeta = REFERRAL_STATUS_BADGE[item.status] ?? {
            label: referralStatusLabel(item.status),
            tone: "neu" as const
          };
          const orderMeta = ORDER_STATUS_BADGE[item.firstOrderStatus];
          return (
            <div className="min-w-0 space-y-2.5">
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0 flex-1 space-y-1">
                  <StatusBadge label={statusMeta.label} tone={statusMeta.tone} />
                  {item.rejectReason && (
                    <p className="text-xs text-[var(--bad-fg)]">
                      {referralRejectReasonLabel(item.rejectReason)}
                    </p>
                  )}
                </div>
                {meta.openContextMenu && (
                  <RowContextMenuButton
                    ariaLabel={`Tùy chọn cho lượt giới thiệu ${item.firstOrderCode}`}
                    onOpen={meta.openContextMenu}
                  />
                )}
              </div>

              <div className="grid grid-cols-1 gap-2 rounded-[var(--radius)] border border-[var(--border-soft)] bg-[var(--canvas)]/70 p-2.5 text-xs">
                <div className="flex flex-wrap items-center justify-between gap-1.5">
                  <span className="text-[var(--muted)]">Người giới thiệu:</span>
                  <div className="flex flex-wrap items-center gap-1.5">
                    <Link
                      href={`/customers/${item.referrerCustomerId}`}
                      className="font-medium text-[var(--primary)] hover:underline"
                    >
                      {item.referrerFullName}
                    </Link>
                    <CopyableText
                      value={item.referrerCustomerCode}
                      label="mã người giới thiệu"
                      variant="code-badge"
                      size="xs"
                    />
                  </div>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-1.5">
                  <span className="text-[var(--muted)]">Khách được GT:</span>
                  <div className="flex flex-wrap items-center gap-1.5">
                    <Link
                      href={`/customers/${item.refereeCustomerId}`}
                      className="font-medium text-[var(--primary)] hover:underline"
                    >
                      {item.refereeFullName}
                    </Link>
                    <CopyableText
                      value={item.refereeCustomerCode}
                      label="mã khách được giới thiệu"
                      variant="code-badge"
                      size="xs"
                    />
                  </div>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-1.5">
                  <span className="text-[var(--muted)]">Đơn đầu tiên:</span>
                  <div className="flex flex-wrap items-center gap-1.5">
                    <Link
                      href={`/orders/${item.firstOrderId}`}
                      className="font-mono font-semibold text-[var(--primary)] hover:underline"
                    >
                      {item.firstOrderCode}
                    </Link>
                    <span className="text-[var(--muted)]">
                      ({orderMeta ? orderMeta.label : item.firstOrderStatus})
                    </span>
                  </div>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-1.5">
                  <span className="text-[var(--muted)]">Ưu đãi chào mừng:</span>
                  <strong className="font-semibold tabular-nums text-[var(--fg)]">
                    {formatVnd(item.welcomeDiscountVnd)}
                  </strong>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-1.5">
                  <span className="text-[var(--muted)]">Voucher thưởng:</span>
                  {item.rewardVoucherCode ? (
                    <CopyableText
                      value={item.rewardVoucherCode}
                      label="mã voucher thưởng"
                      variant="code-badge"
                      tone="tea"
                      size="xs"
                    />
                  ) : (
                    <span className="text-[var(--muted)]">Chưa cấp</span>
                  )}
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 text-[11.5px] text-[var(--muted)] tabular-nums">
                <span>Tạo: {formatVietnamDateTime(item.createdAt)}</span>
                {item.qualifiedAt && <span>Chốt: {formatVietnamDateTime(item.qualifiedAt)}</span>}
              </div>
            </div>
          );
        }}
      />
    </div>
  );
}
