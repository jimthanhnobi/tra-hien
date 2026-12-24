"use client";

import { memo, useCallback, useEffect, useId, useMemo, useState } from "react";
import Link from "next/link";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import type { ColumnDef, PaginationState } from "@tanstack/react-table";
import {
  ArrowUpRight,
  Banknote,
  Copy,
  ExternalLink,
  Filter,
  LockKeyhole,
  Plus,
  SearchX,
  Truck,
  X
} from "lucide-react";
import { LIVE_REFRESH_MS, type Auth } from "../../lib/api";
import { cn } from "../../lib/cn";
import { isUuid } from "../../lib/inventory-forms";
import {
  OrdersApi,
  ordersKey,
  type OrderListItem,
  type OrderQuery
} from "../../lib/orders-api";
import {
  dateTime,
  label,
  orderStatuses,
  paymentStatuses,
  salesChannels,
  vnd
} from "../../lib/orders-forms";
import { useAdmin } from "../providers";
import {
  Badge,
  Button,
  CopyableText,
  DataTable,
  DatePicker,
  FormField,
  ORDER_STATUS_BADGE,
  PAYMENT_STATUS_BADGE,
  PageHeader,
  Popover,
  RowContextMenuButton,
  SHIPMENT_STATUS_BADGE,
  SectionCard,
  SectionCardBody,
  buttonClassName,
  type RowContextMenuItem,
  type StatusTone
} from "../ui/index";
import { CreateOrder } from "./create-order";
import { CustomerLookup } from "./customer-lookup";
import { OrderDetail } from "./order-detail";
import { useOrdersLayout } from "./orders-layout";
import {
  OrderLoad,
  OrderStatusBadge,
  SelectField,
  mapToSelectOptions
} from "./order-ui";
import { Settlements } from "./settlements";

export type OrdersPage =
  | "list"
  | {
      kind: "list";
      initialStatus?: OrderQuery["status"];
      initialFlag?: OrderQuery["flag"];
    }
  | "new"
  | "settlements"
  | { kind: "settlements"; initialType?: "cod" | "bank_transfer" }
  | { id: string };

export function OrdersScreen({
  page,
  user
}: {
  page: OrdersPage;
  user: Auth["user"];
}) {
  const { api } = useAdmin();
  const orders = useMemo(() => new OrdersApi(api, user.id), [api, user.id]);

  if (page === "new") {
    return user.permissions.includes("orders.write") ? (
      <CreateOrder api={orders} user={user} />
    ) : (
      <Denied />
    );
  }

  if (
    page === "settlements" ||
    (typeof page === "object" && "kind" in page && page.kind === "settlements")
  ) {
    const initialType =
      typeof page === "object" && "kind" in page ? page.initialType : undefined;
    return user.permissions.includes("payments.write") ? (
      <Settlements
        key={initialType ?? "cod"}
        api={orders}
        initialType={initialType}
      />
    ) : (
      <Denied />
    );
  }

  if (typeof page === "object" && "id" in page) {
    return isUuid(page.id) ? (
      <OrderDetail key={page.id} id={page.id} api={orders} user={user} />
    ) : (
      <OrderNotFound />
    );
  }

  const initialStatus =
    typeof page === "object" && "kind" in page ? page.initialStatus : undefined;
  const initialFlag =
    typeof page === "object" && "kind" in page ? page.initialFlag : undefined;

  return (
    <OrdersList
      key={`${initialStatus ?? ""}|${initialFlag ?? ""}`}
      api={orders}
      user={user}
      initialStatus={initialStatus}
      initialFlag={initialFlag}
    />
  );
}

function Denied() {
  return (
    <SectionCard className="mx-auto my-6 max-w-lg">
      <SectionCardBody className="flex flex-col items-center gap-3 py-10 text-center">
        <span
          aria-hidden="true"
          className="inline-flex h-12 w-12 items-center justify-center rounded-full bg-[var(--primary-soft)] text-[var(--primary)]"
        >
          <LockKeyhole size={24} strokeWidth={1.6} />
        </span>
        <h1 className="text-xl font-semibold text-[var(--fg)]">
          Không có quyền truy cập
        </h1>
        <p className="text-[13px] leading-relaxed text-[var(--muted)]">
          Tài khoản hiện tại chưa được cấp quyền thực hiện chức năng này.
        </p>
        <div className="pt-1">
          <Link
            href="/orders"
            className={buttonClassName({ variant: "outline", size: "md" })}
          >
            Về danh sách đơn
          </Link>
        </div>
      </SectionCardBody>
    </SectionCard>
  );
}

function OrderNotFound() {
  return (
    <SectionCard className="mx-auto my-6 max-w-lg">
      <SectionCardBody className="flex flex-col items-center gap-3 py-10 text-center">
        <span
          aria-hidden="true"
          className="inline-flex h-12 w-12 items-center justify-center rounded-full bg-[var(--accent)] text-[var(--muted)]"
        >
          <SearchX size={24} strokeWidth={1.6} />
        </span>
        <h1 className="text-xl font-semibold text-[var(--fg)]">
          Không tìm thấy đơn hàng
        </h1>
        <p className="text-[13px] leading-relaxed text-[var(--muted)]">
          Mã định danh đơn hàng không hợp lệ hoặc đơn không tồn tại.
        </p>
        <div className="pt-1">
          <Link
            href="/orders"
            className={buttonClassName({ variant: "outline", size: "md" })}
          >
            Về danh sách đơn
          </Link>
        </div>
      </SectionCardBody>
    </SectionCard>
  );
}

const sorts = {
  "placedAt:desc": "Đặt gần đây",
  "placedAt:asc": "Đặt lâu nhất",
  "totalVnd:desc": "Tổng tiền giảm dần",
  "totalVnd:asc": "Tổng tiền tăng dần",
  "deliveredAt:desc": "Giao gần đây",
  "deliveredAt:asc": "Giao lâu nhất"
} satisfies Record<NonNullable<OrderQuery["sort"]>, string>;

const flags = {
  needs_refund: "Cần hoàn tiền",
  overpaid: "Thu thừa",
  expiring: "Sắp hết hạn"
} as const;

const filterPaymentStatuses = {
  unpaid: paymentStatuses.unpaid,
  partially_paid: paymentStatuses.partially_paid,
  paid: paymentStatuses.paid,
  partially_refunded: paymentStatuses.partially_refunded,
  refunded: paymentStatuses.refunded
};

const PAYMENT_FILTER_OPTIONS = mapToSelectOptions(filterPaymentStatuses, {
  value: "",
  label: "Tất cả"
});
const CHANNEL_FILTER_OPTIONS = mapToSelectOptions(salesChannels, {
  value: "",
  label: "Tất cả"
});
const ORIGIN_FILTER_OPTIONS = [
  { value: "", label: "Tất cả" },
  { value: "admin", label: "Quản trị" },
  { value: "web", label: "Website" }
] as const;
const FLAG_FILTER_OPTIONS = mapToSelectOptions(flags, {
  value: "",
  label: "Tất cả"
});
const SORT_OPTIONS = mapToSelectOptions(sorts);

const ORDER_COLUMN_LABELS: Readonly<Record<string, string>> = {
  code: "Đơn hàng",
  customer: "Khách hàng",
  status: "Trạng thái",
  total: "Tổng tiền",
  shipment: "Vận đơn",
  actions: "Thao tác"
};

const STATUS_DOT_CLASSES: Record<StatusTone, string> = {
  ok: "bg-[var(--ok)]",
  warn: "bg-[var(--warn)]",
  bad: "bg-[var(--bad)]",
  info: "bg-[var(--info)]",
  neu: "bg-[var(--neu)]",
  tea: "bg-[var(--tea)]",
  primary: "bg-[var(--primary)]"
};

const StatusFilterBar = memo(function StatusFilterBar({
  activeStatus,
  onSelect
}: {
  activeStatus: OrderQuery["status"];
  onSelect: (status: OrderQuery["status"]) => void;
}) {
  return (
    <div
      role="group"
      aria-label="Lọc nhanh trạng thái"
      className="flex flex-wrap items-center gap-1.5 rounded-[var(--radius-card)] border border-[var(--border)] bg-[var(--bg)] p-2 shadow-[var(--shadow-xs)]"
    >
      <button
        type="button"
        aria-pressed={!activeStatus}
        onClick={() => onSelect(undefined)}
        className={cn(
          "inline-flex h-8 shrink-0 items-center gap-1.5 rounded-[8px] border px-3 text-[13px] transition-colors",
          !activeStatus
            ? "border-[var(--primary)] bg-[var(--primary-soft)] font-semibold text-[var(--primary-ink)]"
            : "border-transparent bg-transparent font-medium text-[var(--fg-2)] hover:bg-[var(--accent)] hover:text-[var(--fg)]"
        )}
      >
        <span>Tất cả</span>
      </button>

      {(Object.keys(orderStatuses) as (keyof typeof orderStatuses)[]).map(
        status => {
          const isActive = activeStatus === status;
          const meta = ORDER_STATUS_BADGE[status];
          return (
            <button
              key={status}
              type="button"
              aria-pressed={isActive}
              onClick={() => onSelect(status)}
              className={cn(
                "inline-flex h-8 shrink-0 items-center gap-1.5 rounded-[8px] border px-3 text-[13px] transition-colors",
                isActive
                  ? "border-[var(--primary)] bg-[var(--primary-soft)] font-semibold text-[var(--primary-ink)]"
                  : "border-transparent bg-transparent font-medium text-[var(--fg-2)] hover:bg-[var(--accent)] hover:text-[var(--fg)]"
              )}
            >
              {meta && (
                <span
                  aria-hidden="true"
                  className={cn(
                    "h-1.5 w-1.5 shrink-0 rounded-full",
                    STATUS_DOT_CLASSES[meta.tone]
                  )}
                />
              )}
              <span>{orderStatuses[status]}</span>
            </button>
          );
        }
      )}
    </div>
  );
});

function OrdersList({
  api,
  user,
  initialStatus,
  initialFlag
}: {
  api: OrdersApi;
  user: Auth["user"];
  initialStatus?: OrderQuery["status"];
  initialFlag?: OrderQuery["flag"];
}) {
  const inLayout = useOrdersLayout();
  const fromDateId = useId();
  const toDateId = useId();
  const [query, setQuery] = useState<OrderQuery>({
    page: 1,
    pageSize: 20,
    status: initialStatus,
    flag: initialFlag
  });
  const [customerLabel, setCustomerLabel] = useState("");
  const [draft, setDraft] = useState("");
  const [term, setTerm] = useState("");
  const [filterOpen, setFilterOpen] = useState(false);

  const searchPending = draft.trim() !== term;
  useEffect(() => {
    if (!searchPending) return;
    const trimmed = draft.trim();
    const timer = window.setTimeout(
      () => {
        setTerm(trimmed);
        setQuery(previous => ({ ...previous, page: 1 }));
      },
      trimmed ? 450 : 0
    );
    return () => window.clearTimeout(timer);
  }, [draft, searchPending]);

  const list = useQuery({
    queryKey: [...ordersKey, "list", query, term],
    queryFn: ({ signal }) => api.list(query, term, signal),
    placeholderData: keepPreviousData,
    staleTime: 15_000,
    gcTime: 5 * 60_000,
    // New web orders appear by themselves; the timer rests while the window is hidden.
    refetchInterval: LIVE_REFRESH_MS,
    refetchOnWindowFocus: false
  });

  const filter = useCallback(
    <K extends keyof OrderQuery>(key: K, value: OrderQuery[K]) => {
      setQuery(previous => ({ ...previous, [key]: value, page: 1 }));
    },
    []
  );

  const clearSecondaryFilters = useCallback(() => {
    setQuery(previous => ({
      page: 1,
      pageSize: previous.pageSize ?? 20,
      status: previous.status
    }));
    setCustomerLabel("");
  }, []);

  const activeFilterCount = [
    query.paymentStatus,
    query.channel,
    query.origin,
    query.flag,
    query.from,
    query.to,
    query.customerId,
    query.sort && query.sort !== "placedAt:desc" ? query.sort : undefined
  ].filter(Boolean).length;

  const pagination = useMemo<PaginationState>(
    () => ({
      pageIndex: (query.page ?? 1) - 1,
      pageSize: query.pageSize ?? 20
    }),
    [query.page, query.pageSize]
  );

  const handlePaginationChange = useCallback(
    (
      updater: PaginationState | ((old: PaginationState) => PaginationState)
    ) => {
      setQuery(current => {
        const currentPage: PaginationState = {
          pageIndex: (current.page ?? 1) - 1,
          pageSize: current.pageSize ?? 20
        };
        const next =
          typeof updater === "function" ? updater(currentPage) : updater;
        return { ...current, page: next.pageIndex + 1, pageSize: next.pageSize };
      });
    },
    []
  );

  const getRowContextMenu = useCallback(
    (item: OrderListItem): { title?: string; items: readonly RowContextMenuItem[] } => ({
      title: item.code,
      items: [
        {
          id: "copy-code",
          label: "Sao chép mã đơn",
          hint: item.code,
          copyValue: item.code,
          copyLabel: "mã đơn"
        },
        {
          id: "copy-customer",
          label: "Sao chép tên khách",
          hint: item.contactName,
          copyValue: item.contactName,
          copyLabel: "tên khách hàng"
        },
        {
          id: "copy-total",
          label: "Sao chép tổng tiền",
          hint: vnd(item.totalVnd),
          copyValue: vnd(item.totalVnd),
          copyLabel: "tổng tiền"
        },
        {
          id: "copy-path",
          label: "Sao chép đường dẫn đơn",
          copyValue: `/orders/${item.id}`,
          copyLabel: "đường dẫn đơn",
          icon: <Copy size={14} aria-hidden="true" />
        },
        {
          id: "open-detail",
          label: "Mở chi tiết đơn hàng",
          href: `/orders/${item.id}`,
          icon: <ExternalLink size={14} aria-hidden="true" />,
          dividerBefore: true
        }
      ]
    }),
    []
  );

  const columns = useMemo<ColumnDef<OrderListItem>[]>(
    () => [
      {
        id: "code",
        header: "Đơn hàng",
        enableHiding: false,
        cell: ({ row: { original: item } }) => (
          <div className="min-w-0 space-y-1">
            <div className="flex flex-wrap items-center gap-1.5">
              <CopyableText
                variant="code-badge"
                size="xs"
                tone="primary"
                value={item.code}
                label="mã đơn"
              />
              <Link
                href={"/orders/" + item.id}
                aria-label={`Chi tiết đơn ${item.code}`}
                className="inline-flex items-center gap-0.5 text-[12px] font-medium text-[var(--primary)] hover:underline"
              >
                <span>Mở</span>
                <ArrowUpRight size={12} aria-hidden="true" />
              </Link>
            </div>
            <div className="text-[11.5px] text-[var(--muted)] tabular-nums">
              {dateTime(item.placedAt)}
            </div>
          </div>
        )
      },
      {
        id: "customer",
        header: "Khách hàng",
        cell: ({ row: { original: item } }) => (
          <div className="min-w-0 max-w-[220px] space-y-0.5">
            <CopyableText
              variant="inline-hover"
              value={item.contactName}
              label="tên khách hàng"
              textClassName="font-medium text-[var(--fg)]"
            />
            <div className="truncate text-[11.5px] text-[var(--muted)]">
              {label(salesChannels, item.salesChannel)}
            </div>
          </div>
        )
      },
      {
        id: "status",
        header: "Trạng thái",
        cell: ({ row: { original: item } }) => (
          <div className="flex flex-wrap items-center gap-1.5">
            <OrderStatusBadge value={item.status} map={ORDER_STATUS_BADGE} />
            <OrderStatusBadge
              value={item.paymentStatus}
              map={PAYMENT_STATUS_BADGE}
            />
          </div>
        )
      },
      {
        id: "total",
        header: "Tổng tiền",
        meta: { align: "right" as const },
        cell: ({ row: { original: item } }) => (
          <div className="text-right tabular-nums">
            <div className="font-semibold text-[var(--fg)]">
              {vnd(item.totalVnd)}
            </div>
            <div className="text-[11.5px] text-[var(--muted)]">
              {item.itemCount} dòng hàng
            </div>
          </div>
        )
      },
      {
        id: "shipment",
        header: "Vận đơn",
        cell: ({ row: { original: item } }) => (
          <ShipmentPeek api={api} id={item.id} />
        )
      },
      {
        id: "actions",
        header: "Thao tác",
        enableHiding: false,
        meta: { align: "right" as const },
        cell: ({ row: { original: item } }) => (
          <div className="flex items-center justify-end">
            <Link
              href={"/orders/" + item.id}
              className={buttonClassName({ variant: "ghost", size: "sm" })}
            >
              <span>Chi tiết</span>
            </Link>
          </div>
        )
      }
    ],
    [api]
  );

  const from = query.from ?? "";
  const to = query.to ?? "";

  const toolbarFilters = (
    <Popover
      open={filterOpen}
      onOpenChange={setFilterOpen}
      align="start"
      ariaLabel="Bộ lọc đơn hàng nâng cao"
      className="w-[min(420px,calc(100vw-24px))] p-4"
      trigger={
        <Button type="button" variant="outline" size="md">
          <Filter size={14} aria-hidden="true" />
          <span>Lọc thêm</span>
          {activeFilterCount > 0 && (
            <Badge tone="primary" className="ml-0.5">
              {activeFilterCount}
            </Badge>
          )}
        </Button>
      }
    >
      <div className="space-y-3.5">
        <div className="flex items-center justify-between gap-2 border-b border-[var(--border-soft)] pb-2.5">
          <h3 className="text-[13.5px] font-semibold text-[var(--fg)]">
            Bộ lọc & sắp xếp
          </h3>
          {activeFilterCount > 0 && (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={clearSecondaryFilters}
            >
              Đặt lại
            </Button>
          )}
        </div>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <SelectField
            label="Thanh toán"
            value={query.paymentStatus ?? ""}
            onValueChange={val =>
              filter(
                "paymentStatus",
                (val || undefined) as OrderQuery["paymentStatus"]
              )
            }
            options={PAYMENT_FILTER_OPTIONS}
            size="sm"
            searchable={false}
          />
          <SelectField
            label="Kênh bán"
            value={query.channel ?? ""}
            onValueChange={val =>
              filter("channel", (val || undefined) as OrderQuery["channel"])
            }
            options={CHANNEL_FILTER_OPTIONS}
            size="sm"
            searchable={false}
          />
          <SelectField
            label="Nguồn đơn"
            value={query.origin ?? ""}
            onValueChange={val =>
              filter("origin", (val || undefined) as OrderQuery["origin"])
            }
            options={ORIGIN_FILTER_OPTIONS}
            size="sm"
            searchable={false}
          />
          <SelectField
            label="Cần xử lý"
            value={query.flag ?? ""}
            onValueChange={val =>
              filter("flag", (val || undefined) as OrderQuery["flag"])
            }
            options={FLAG_FILTER_OPTIONS}
            size="sm"
            searchable={false}
          />
          <FormField id={fromDateId} label="Từ ngày">
            <DatePicker
              id={fromDateId}
              name="orders-from"
              size="sm"
              clearable
              max={to || undefined}
              value={from}
              onValueChange={val => filter("from", val || undefined)}
              ariaLabel="Từ ngày"
            />
          </FormField>
          <FormField id={toDateId} label="Đến ngày">
            <DatePicker
              id={toDateId}
              name="orders-to"
              size="sm"
              clearable
              min={from || undefined}
              value={to}
              onValueChange={val => filter("to", val || undefined)}
              ariaLabel="Đến ngày"
            />
          </FormField>
        </div>

        <SelectField
          label="Sắp xếp"
          value={query.sort ?? "placedAt:desc"}
          onValueChange={val => filter("sort", val as OrderQuery["sort"])}
          options={SORT_OPTIONS}
          size="sm"
          searchable={false}
        />

        {user.permissions.includes("customers.read") && (
          <div className="border-t border-[var(--border-soft)] pt-3">
            {query.customerId ? (
              <div className="flex items-center justify-between gap-2 rounded-[var(--radius-sm)] border border-[var(--primary-border)] bg-[var(--primary-soft)]/50 px-3 py-2 text-[12.5px]">
                <span className="truncate font-medium text-[var(--primary-ink)]">
                  Khách hàng: {customerLabel}
                </span>
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={() => {
                    filter("customerId", undefined);
                    setCustomerLabel("");
                  }}
                >
                  Bỏ lọc
                </Button>
              </div>
            ) : (
              <CustomerLookup
                label="Lọc theo khách hàng"
                name="order-filter-customer"
                select={customer => {
                  filter("customerId", customer.id);
                  setCustomerLabel(customer.fullName);
                }}
              />
            )}
          </div>
        )}
      </div>
    </Popover>
  );

  return (
    <div className="min-w-0 space-y-4">
      {!inLayout && (
        <PageHeader
          title="Đơn hàng"
          description="Quản lý danh sách đơn hàng, trạng thái xử lý, thanh toán và vận đơn."
          actions={
            <>
              {user.permissions.includes("payments.write") && (
                <Link
                  href="/orders/settlements"
                  className={buttonClassName({ variant: "outline", size: "md" })}
                >
                  <Banknote size={15} aria-hidden="true" />
                  <span>Chờ thanh toán và đối soát</span>
                </Link>
              )}
              {user.permissions.includes("orders.write") && (
                <Link
                  href="/orders/new"
                  className={buttonClassName({ variant: "primary", size: "md" })}
                >
                  <Plus size={15} aria-hidden="true" />
                  <span>Tạo đơn hàng</span>
                </Link>
              )}
            </>
          }
        />
      )}

      <StatusFilterBar
        activeStatus={query.status}
        onSelect={status => filter("status", status)}
      />

      {(query.flag || activeFilterCount > 0) && (
        <div
          className="flex flex-wrap items-center gap-2"
          role="status"
          aria-live="polite"
        >
          {query.flag && (
            <div className="inline-flex items-center gap-1.5 rounded-full border border-[#f2d080] bg-[var(--warn-bg)] px-3 py-1 text-[12.5px] font-medium text-[var(--warn-fg)]">
              <span>Đang lọc: {flags[query.flag]}</span>
              <button
                type="button"
                aria-label="Bỏ lọc cần xử lý"
                onClick={() => filter("flag", undefined)}
                className="inline-flex h-4 w-4 items-center justify-center rounded-full hover:bg-black/10"
              >
                <X size={12} aria-hidden="true" />
              </button>
            </div>
          )}

          {query.paymentStatus && (
            <Badge tone="info" className="gap-1">
              <span>Thanh toán: {label(paymentStatuses, query.paymentStatus)}</span>
              <button
                type="button"
                aria-label="Bỏ lọc thanh toán"
                onClick={() => filter("paymentStatus", undefined)}
                className="ml-0.5 hover:opacity-75"
              >
                <X size={11} aria-hidden="true" />
              </button>
            </Badge>
          )}

          {query.channel && (
            <Badge tone="neu" className="gap-1">
              <span>Kênh: {label(salesChannels, query.channel)}</span>
              <button
                type="button"
                aria-label="Bỏ lọc kênh bán"
                onClick={() => filter("channel", undefined)}
                className="ml-0.5 hover:opacity-75"
              >
                <X size={11} aria-hidden="true" />
              </button>
            </Badge>
          )}

          {query.origin && (
            <Badge tone="neu" className="gap-1">
              <span>Nguồn: {query.origin === "web" ? "Website" : "Quản trị"}</span>
              <button
                type="button"
                aria-label="Bỏ lọc nguồn đơn"
                onClick={() => filter("origin", undefined)}
                className="ml-0.5 hover:opacity-75"
              >
                <X size={11} aria-hidden="true" />
              </button>
            </Badge>
          )}

          {(query.from || query.to) && (
            <Badge tone="neu" className="gap-1">
              <span>
                Ngày: {query.from || "…"} → {query.to || "…"}
              </span>
              <button
                type="button"
                aria-label="Bỏ lọc khoảng ngày"
                onClick={() => {
                  setQuery(prev => ({
                    ...prev,
                    from: undefined,
                    to: undefined,
                    page: 1
                  }));
                }}
                className="ml-0.5 hover:opacity-75"
              >
                <X size={11} aria-hidden="true" />
              </button>
            </Badge>
          )}

          {query.customerId && (
            <Badge tone="primary" className="gap-1">
              <span>Khách: {customerLabel}</span>
              <button
                type="button"
                aria-label="Bỏ lọc khách hàng"
                onClick={() => {
                  filter("customerId", undefined);
                  setCustomerLabel("");
                }}
                className="ml-0.5 hover:opacity-75"
              >
                <X size={11} aria-hidden="true" />
              </button>
            </Badge>
          )}

          {activeFilterCount > 1 && (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={clearSecondaryFilters}
            >
              Xóa bộ lọc
            </Button>
          )}
        </div>
      )}

      <DataTable
        data={list.data?.items ?? []}
        columns={columns}
        getRowId={item => item.id}
        caption="Danh sách đơn hàng"
        totalItems={list.data?.totalItems ?? 0}
        pagination={pagination}
        onPaginationChange={handlePaginationChange}
        loading={list.isPending && !list.data}
        fetching={list.isFetching && Boolean(list.data)}
        searchLoading={searchPending}
        error={list.error}
        onRetry={() => void list.refetch()}
        onRefresh={() => void list.refetch()}
        searchValue={draft}
        onSearchChange={setDraft}
        searchPlaceholder="Tìm đơn theo mã, tên hoặc số điện thoại…"
        searchLabel="Tìm đơn theo mã, tên hoặc số điện thoại"
        toolbarFilters={toolbarFilters}
        enableColumnVisibility
        columnLabels={ORDER_COLUMN_LABELS}
        showRowNumbers
        getRowContextMenu={getRowContextMenu}
        itemUnitLabel="đơn hàng"
        emptyMessage="Không có đơn hàng phù hợp."
        renderMobileCard={(item, meta) => (
          <article className="min-w-0 space-y-2.5 rounded-[var(--radius)] border border-[var(--border)] bg-[var(--bg)] p-3.5 shadow-[var(--shadow-xs)]">
            <div className="flex items-start justify-between gap-2">
              <div className="flex min-w-0 flex-wrap items-center gap-1.5">
                <span className="inline-flex h-5 min-w-[26px] items-center justify-center rounded-[5px] bg-[var(--accent)] px-1.5 text-[11px] font-semibold tabular-nums text-[var(--muted)]">
                  #{meta.rowNumber}
                </span>
                <CopyableText
                  variant="code-badge"
                  size="xs"
                  tone="primary"
                  value={item.code}
                  label="mã đơn"
                />
              </div>

              {meta.openContextMenu && (
                <RowContextMenuButton
                  ariaLabel={`Tùy chọn cho đơn ${item.code}`}
                  onOpen={meta.openContextMenu}
                />
              )}
            </div>

            <div className="min-w-0 space-y-1">
              <CopyableText
                variant="inline-hover"
                value={item.contactName}
                label="tên khách hàng"
                textClassName="font-semibold text-[var(--fg)] text-[14px]"
              />
              <p className="text-[12px] text-[var(--muted)] tabular-nums">
                {dateTime(item.placedAt)} ·{" "}
                {label(salesChannels, item.salesChannel)}
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
              <OrderStatusBadge value={item.status} map={ORDER_STATUS_BADGE} />
              <OrderStatusBadge
                value={item.paymentStatus}
                map={PAYMENT_STATUS_BADGE}
              />
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[var(--border-soft)] pt-2.5">
              <div className="tabular-nums">
                <span className="text-[14px] font-semibold text-[var(--fg)]">
                  {vnd(item.totalVnd)}
                </span>
                <span className="ml-1.5 text-[12px] text-[var(--muted)]">
                  ({item.itemCount} dòng)
                </span>
              </div>

              <div className="flex items-center gap-1.5">
                <ShipmentPeek api={api} id={item.id} />
                <Link
                  href={"/orders/" + item.id}
                  className={buttonClassName({ variant: "outline", size: "sm" })}
                >
                  <span>Chi tiết</span>
                </Link>
              </div>
            </div>
          </article>
        )}
      />
    </div>
  );
}

function ShipmentPeek({ api, id }: { api: OrdersApi; id: string }) {
  const [open, setOpen] = useState(false);
  // The list DTO has no shipment status. Read details only on demand.
  const detail = useQuery({
    queryKey: [...ordersKey, "detail", id],
    queryFn: ({ signal }) => api.get(id, signal),
    enabled: open,
    staleTime: 20_000,
    gcTime: 30_000,
    refetchOnWindowFocus: false
  });

  return (
    <Popover
      open={open}
      onOpenChange={setOpen}
      align="end"
      ariaLabel="Thông tin vận đơn"
      className="w-[min(300px,calc(100vw-32px))] p-3"
      trigger={
        <Button type="button" variant="outline" size="sm">
          <Truck size={13} aria-hidden="true" />
          <span>Vận đơn</span>
        </Button>
      }
    >
      <div className="space-y-2">
        <p className="text-[12px] font-semibold text-[var(--fg)]">
          Danh sách vận đơn
        </p>
        <OrderLoad
          pending={detail.isPending}
          error={detail.error}
          retry={() => void detail.refetch()}
          loadingLabel="Đang tải vận đơn…"
        >
          {detail.data?.shipments.length ? (
            <ul className="space-y-2">
              {detail.data.shipments.map(shipment => (
                <li
                  key={shipment.id}
                  className="space-y-1 rounded-[var(--radius-sm)] border border-[var(--border-soft)] bg-[var(--canvas)] p-2 text-[12px]"
                >
                  <div className="flex flex-wrap items-center justify-between gap-1">
                    <span className="font-medium text-[var(--fg)]">
                      {shipment.carrierName}
                    </span>
                    <OrderStatusBadge
                      value={shipment.status}
                      map={SHIPMENT_STATUS_BADGE}
                    />
                  </div>
                  {shipment.trackingCode && (
                    <CopyableText
                      variant="code-badge"
                      size="xs"
                      value={shipment.trackingCode}
                      label="mã vận đơn"
                    />
                  )}
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-[12.5px] text-[var(--muted)]">
              Chưa có vận đơn.
            </p>
          )}
        </OrderLoad>
      </div>
    </Popover>
  );
}
