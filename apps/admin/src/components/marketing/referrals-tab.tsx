"use client";

import { useState } from "react";
import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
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
import { DataTable, paginationParams } from "../data-table";
import { FormError } from "../ui";

function referralBadgeTone(status: string): string {
  if (status === "rewarded") return "success";
  if (status === "rejected") return "warning";
  if (status === "qualified") return "muted";
  return "";
}

function formatVnd(amount: number): string {
  return `${Number(amount).toLocaleString("vi-VN")} ₫`;
}

export function ReferralsTab({ marketingApi }: { marketingApi: MarketingApi }) {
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
      )
  });

  const items = referralsQuery.data?.items ?? [];
  const totalItems = Number(referralsQuery.data?.totalItems ?? 0);

  return (
    <div
      className="inventory-stack"
      role="tabpanel"
      id="marketing-panel-referrals"
      aria-labelledby="marketing-tab-referrals"
    >
      <div className="finance-section-head">
        <div>
          <h2>Giới thiệu bạn bè (Referral)</h2>
          <p className="hint">
            Theo dõi lượt giới thiệu theo quy tắc BR-MKT-05..08: đơn đầu tiên từ 500.000 ₫ được giảm 100.000 ₫; sau 7 ngày kể từ khi giao thành công (không hủy, không hoàn tiền thương mại, không trả hàng mở), hệ thống tự động cấp voucher thưởng 150.000 ₫ (tối đa 20 lượt thưởng/năm dương lịch VN).
          </p>
        </div>
      </div>

      {referralsQuery.isError && <FormError error={referralsQuery.error} />}

      <div className="toolbar" role="search" aria-label="Lọc lượt giới thiệu">
        <div className="field">
          <label htmlFor="marketing-referral-status-filter">Trạng thái</label>
          <select
            id="marketing-referral-status-filter"
            value={statusFilter}
            onChange={event => {
              setStatusFilter(event.target.value);
              setPagination(prev => ({ ...prev, pageIndex: 0 }));
            }}
          >
            <option value="">Tất cả trạng thái</option>
            {REFERRAL_STATUSES.map(item => (
              <option key={item.value} value={item.value}>
                {item.label}
              </option>
            ))}
          </select>
        </div>
      </div>

      <DataTable<AdminReferralItemView>
        caption="Danh sách lượt giới thiệu bạn bè"
        data={items}
        totalItems={totalItems}
        pagination={pagination}
        onPaginationChange={setPagination}
        loading={referralsQuery.isPending}
        error={referralsQuery.error}
        onRetry={() => void referralsQuery.refetch()}
        getRowId={row => row.id}
        columns={[
          {
            id: "referrer",
            header: "Người giới thiệu",
            cell: ({ row }) => {
              const item = row.original;
              return (
                <div>
                  <Link className="product-link-button" href={`/customers/${item.referrerCustomerId}`}>
                    {item.referrerFullName}
                  </Link>
                  <div className="hint">
                    <code>{item.referrerCustomerCode}</code>
                  </div>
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
                <div>
                  <Link className="product-link-button" href={`/customers/${item.refereeCustomerId}`}>
                    {item.refereeFullName}
                  </Link>
                  <div className="hint">
                    <code>{item.refereeCustomerCode}</code>
                  </div>
                </div>
              );
            }
          },
          {
            id: "firstOrder",
            header: "Đơn đầu tiên",
            cell: ({ row }) => {
              const item = row.original;
              return (
                <div>
                  <Link className="product-link-button" href={`/orders/${item.firstOrderId}`}>
                    <code>{item.firstOrderCode}</code>
                  </Link>
                  <div className="hint">Trạng thái đơn: {item.firstOrderStatus}</div>
                </div>
              );
            }
          },
          {
            id: "welcomeDiscount",
            header: "Ưu đãi chào mừng",
            cell: ({ row }) => <strong>{formatVnd(row.original.welcomeDiscountVnd)}</strong>
          },
          {
            id: "status",
            header: "Trạng thái",
            cell: ({ row }) => {
              const item = row.original;
              return (
                <div>
                  <span className={`badge ${referralBadgeTone(item.status)}`}>
                    {referralStatusLabel(item.status)}
                  </span>
                  {item.rejectReason && (
                    <div className="hint">{referralRejectReasonLabel(item.rejectReason)}</div>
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
                <code>{row.original.rewardVoucherCode}</code>
              ) : (
                <span className="hint">—</span>
              )
          },
          {
            id: "timestamps",
            header: "Thời gian",
            cell: ({ row }) => {
              const item = row.original;
              return (
                <div>
                  <div>Tạo: {formatVietnamDateTime(item.createdAt)}</div>
                  {item.qualifiedAt && (
                    <div className="hint">Chốt: {formatVietnamDateTime(item.qualifiedAt)}</div>
                  )}
                </div>
              );
            }
          }
        ]}
      />
    </div>
  );
}
