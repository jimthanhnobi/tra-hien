"use client";

import { useCallback, useMemo, useState } from "react";
import Link from "next/link";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import type { ColumnDef, PaginationState } from "@tanstack/react-table";
import {
  ArrowUpRight,
  CheckCircle2,
  ExternalLink,
  RefreshCw,
  Search,
  Trash2,
  X
} from "lucide-react";
import { ApiError } from "../../lib/api";
import { customersRootKey } from "../../lib/customers-api";
import {
  ordersKey,
  type OrderSchemas,
  type OrdersApi
} from "../../lib/orders-api";
import {
  dateTime,
  invalidField,
  optionalInteger,
  readText,
  transactionTime,
  vietnamNow,
  vnd
} from "../../lib/orders-forms";
import { useAdmin } from "../providers";
import {
  Alert,
  Badge,
  Button,
  ConfirmDialog,
  CopyableText,
  DataTable,
  Input,
  Modal,
  ORDER_STATUS_BADGE,
  PAYMENT_STATUS_BADGE,
  PageHeader,
  RowContextMenuButton,
  SectionCard,
  SectionCardBody,
  SectionCardHeader,
  SegmentedTabs,
  buttonClassName,
  useToast,
  type RowContextMenuItem,
  type SegmentedTabItem
} from "../ui/index";
import { useOrdersLayout } from "./orders-layout";
import {
  DateTimeField,
  Field,
  OrderStatusBadge,
  PersistentOrderForm,
  usePendingOrderAttempt
} from "./order-ui";

type CodItem = OrderSchemas["AwaitingCodPaymentItem"];
type BankTransferItem = Awaited<
  ReturnType<OrdersApi["awaiting"]>
>["bankTransferItems"][number];

const carrierKey = (name: string | null) => name?.trim().toLowerCase() ?? "";

const SETTLEMENT_TABS: readonly SegmentedTabItem[] = [
  { value: "cod", label: "COD chờ đối soát" },
  { value: "bank_transfer", label: "Chuyển khoản chờ thu" }
];

export function Settlements({
  api,
  initialType = "cod"
}: {
  api: OrdersApi;
  initialType?: "cod" | "bank_transfer";
}) {
  const { queries } = useAdmin();
  const toast = useToast();
  const inLayout = useOrdersLayout();
  const [type, setType] = useState<"cod" | "bank_transfer">(initialType);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(20);
  const [carrier, setCarrier] = useState("");
  const [carrierDraft, setCarrierDraft] = useState("");
  const [selected, setSelected] = useState<CodItem[]>([]);
  const [fee, setFee] = useState("");
  const [result, setResult] = useState<OrderSchemas["CodSettlementCreatedView"]>();
  const [locked, setLocked] = useState(false);
  const [batchVersion, setBatchVersion] = useState(0);
  const [needsRecheck, setNeedsRecheck] = useState(false);
  const [checking, setChecking] = useState(false);
  const [reconciled, setReconciled] = useState<{ removed: number }>();
  const [settleModalOpen, setSettleModalOpen] = useState(false);
  const [clearConfirmOpen, setClearConfirmOpen] = useState(false);

  const settleScope = api.actorId + ":cod-settlement";
  const pendingAttempt = usePendingOrderAttempt(settleScope);
  const hasPendingAttempt =
    Boolean(pendingAttempt) && pendingAttempt?.phase !== "rejected";

  const query = useMemo(
    () => ({
      type,
      carrier: type === "cod" && carrier ? carrier : undefined,
      page,
      pageSize
    }),
    [carrier, page, pageSize, type]
  );

  const awaiting = useQuery({
    queryKey: [...ordersKey, "awaiting", query],
    queryFn: ({ signal }) => api.awaiting(query, signal),
    placeholderData: keepPreviousData,
    staleTime: 15_000,
    gcTime: 5 * 60_000,
    refetchOnWindowFocus: false
  });

  const selectedCarrier = selected[0]?.carrierName ?? "";
  const gross = selected.reduce((amount, item) => amount + item.amountVnd, 0);
  const feePreview = fee === "" ? 0 : Number(fee);
  const validFee =
    Number.isSafeInteger(gross) &&
    Number.isSafeInteger(feePreview) &&
    feePreview >= 0 &&
    feePreview <= gross;
  const safeSelected =
    selected.length > 0 && selected.length <= 100 && !!carrierKey(selectedCarrier);

  const reconcileBatch = useCallback(async () => {
    setChecking(true);
    try {
      const current = new Map<string, CodItem>();
      const targetCarrier = selectedCarrier.trim();
      const wanted = new Set(selected.map(item => item.paymentId));
      let nextPage = 1;
      let lastPage: number | undefined;
      for (;;) {
        const batch = await api.awaiting({
          type: "cod",
          carrier: targetCarrier,
          page: nextPage,
          pageSize: 100
        });
        lastPage ??= Math.max(1, Math.ceil(batch.totalItems / batch.pageSize));
        for (const item of batch.codItems) {
          if (
            wanted.has(item.paymentId) &&
            carrierKey(item.carrierName) === carrierKey(targetCarrier)
          ) {
            current.set(item.paymentId, item);
          }
        }
        if (
          current.size === wanted.size ||
          nextPage >= lastPage ||
          !batch.codItems.length
        ) {
          break;
        }
        nextPage++;
      }
      const revised = selected.flatMap(item => {
        const refreshed = current.get(item.paymentId);
        return refreshed ? [refreshed] : [];
      });
      setSelected(revised);
      setReconciled({ removed: selected.length - revised.length });
      setNeedsRecheck(false);
      void queries.invalidateQueries({ queryKey: [...ordersKey, "awaiting"] });
    } finally {
      setChecking(false);
    }
  }, [api, queries, selected, selectedCarrier]);

  const toggle = useCallback((item: CodItem) => {
    setSelected(previous => {
      if (previous.some(entry => entry.paymentId === item.paymentId)) {
        return previous.filter(entry => entry.paymentId !== item.paymentId);
      }
      if (
        !item.carrierName ||
        previous.length >= 100 ||
        (previous.length > 0 &&
          carrierKey(previous[0].carrierName) !== carrierKey(item.carrierName))
      ) {
        return previous;
      }
      return [...previous, item];
    });
  }, []);

  const pagination = useMemo<PaginationState>(
    () => ({ pageIndex: page - 1, pageSize }),
    [page, pageSize]
  );

  const handlePaginationChange = useCallback(
    (
      updater: PaginationState | ((old: PaginationState) => PaginationState)
    ) => {
      const current: PaginationState = { pageIndex: page - 1, pageSize };
      const next = typeof updater === "function" ? updater(current) : updater;
      setPage(next.pageIndex + 1);
      setPageSize(next.pageSize);
    },
    [page, pageSize]
  );

  const codColumns = useMemo<ColumnDef<CodItem>[]>(
    () => [
      {
        id: "pick",
        header: "Chọn",
        enableHiding: false,
        meta: { align: "center" as const, headerClassName: "w-14" },
        cell: ({ row: { original: item } }) => {
          const checked = selected.some(
            entry => entry.paymentId === item.paymentId
          );
          const allowed =
            !!carrierKey(item.carrierName) &&
            (!selectedCarrier ||
              carrierKey(selectedCarrier) === carrierKey(item.carrierName));
          return (
            <div className="flex items-center justify-center">
              <input
                type="checkbox"
                aria-label={`Chọn ${item.orderCode}`}
                checked={checked}
                disabled={
                  locked ||
                  needsRecheck ||
                  checking ||
                  (!checked && (!allowed || selected.length >= 100))
                }
                onChange={() => toggle(item)}
                className="h-4 w-4 cursor-pointer rounded-[4px] border border-[var(--border)] accent-[#208368] disabled:cursor-not-allowed disabled:opacity-45"
              />
            </div>
          );
        }
      },
      {
        id: "orderCode",
        header: "Mã đơn",
        enableHiding: false,
        cell: ({ row: { original: item } }) => (
          <div className="flex flex-wrap items-center gap-1.5">
            <CopyableText
              variant="code-badge"
              size="xs"
              tone="primary"
              value={item.orderCode}
              label="mã đơn"
            />
            <Link
              href={"/orders/" + item.orderId}
              aria-label={`Mở đơn ${item.orderCode}`}
              className="inline-flex items-center gap-0.5 text-[12px] font-medium text-[var(--primary)] hover:underline"
            >
              <span>Mở</span>
              <ArrowUpRight size={12} aria-hidden="true" />
            </Link>
          </div>
        )
      },
      {
        id: "carrier",
        header: "Hãng vận chuyển & Vận đơn",
        cell: ({ row: { original: item } }) => (
          <div className="min-w-0 space-y-1">
            <div className="text-[13px] font-medium text-[var(--fg)]">
              {item.carrierName || "Chưa xác định hãng"}
            </div>
            {item.trackingCode && (
              <CopyableText
                variant="code-badge"
                size="xs"
                value={item.trackingCode}
                label="mã vận đơn"
              />
            )}
          </div>
        )
      },
      {
        id: "amount",
        header: "Tiền COD",
        meta: { align: "right" as const },
        cell: ({ row: { original: item } }) => (
          <div className="text-right font-semibold text-[var(--fg)] tabular-nums">
            {vnd(item.amountVnd)}
          </div>
        )
      },
      {
        id: "deliveredAt",
        header: "Ngày giao",
        cell: ({ row: { original: item } }) => (
          <span className="text-[12.5px] text-[var(--muted)] tabular-nums">
            {dateTime(item.deliveredAt)}
          </span>
        )
      }
    ],
    [checking, locked, needsRecheck, selected, selectedCarrier, toggle]
  );

  const bankColumns = useMemo<ColumnDef<BankTransferItem>[]>(
    () => [
      {
        id: "orderCode",
        header: "Mã đơn",
        enableHiding: false,
        cell: ({ row: { original: item } }) => (
          <div className="flex flex-wrap items-center gap-1.5">
            <CopyableText
              variant="code-badge"
              size="xs"
              tone="primary"
              value={item.orderCode}
              label="mã đơn"
            />
            <Link
              href={"/orders/" + item.orderId}
              aria-label={`Mở đơn ${item.orderCode}`}
              className="inline-flex items-center gap-0.5 text-[12px] font-medium text-[var(--primary)] hover:underline"
            >
              <span>Mở</span>
              <ArrowUpRight size={12} aria-hidden="true" />
            </Link>
          </div>
        )
      },
      {
        id: "orderStatus",
        header: "Trạng thái đơn",
        cell: ({ row: { original: item } }) => (
          <OrderStatusBadge value={item.orderStatus} map={ORDER_STATUS_BADGE} />
        )
      },
      {
        id: "paymentStatus",
        header: "Trạng thái thanh toán",
        cell: ({ row: { original: item } }) => (
          <OrderStatusBadge
            value={item.paymentStatus}
            map={PAYMENT_STATUS_BADGE}
          />
        )
      },
      {
        id: "remaining",
        header: "Còn thiếu",
        meta: { align: "right" as const },
        cell: ({ row: { original: item } }) => (
          <div className="text-right font-semibold text-[var(--fg)] tabular-nums">
            {vnd(item.remainingVnd)}
          </div>
        )
      },
      {
        id: "dueAt",
        header: "Hạn thanh toán",
        cell: ({ row: { original: item } }) => (
          <span className="text-[12.5px] text-[var(--muted)] tabular-nums">
            {dateTime(item.paymentDueAt)}
          </span>
        )
      }
    ],
    []
  );

  const getCodContextMenu = useCallback(
    (item: CodItem): { title?: string; items: readonly RowContextMenuItem[] } => ({
      title: item.orderCode,
      items: [
        {
          id: "copy-order",
          label: "Sao chép mã đơn",
          hint: item.orderCode,
          copyValue: item.orderCode,
          copyLabel: "mã đơn"
        },
        ...(item.trackingCode
          ? [
              {
                id: "copy-tracking",
                label: "Sao chép mã vận đơn",
                hint: item.trackingCode,
                copyValue: item.trackingCode,
                copyLabel: "mã vận đơn"
              }
            ]
          : []),
        ...(item.carrierName
          ? [
              {
                id: "copy-carrier",
                label: "Sao chép tên hãng",
                hint: item.carrierName,
                copyValue: item.carrierName,
                copyLabel: "hãng vận chuyển"
              }
            ]
          : []),
        {
          id: "copy-amount",
          label: "Sao chép tiền COD",
          hint: vnd(item.amountVnd),
          copyValue: vnd(item.amountVnd),
          copyLabel: "tiền COD"
        },
        {
          id: "open-order",
          label: "Mở chi tiết đơn hàng",
          href: `/orders/${item.orderId}`,
          icon: <ExternalLink size={14} aria-hidden="true" />,
          dividerBefore: true
        }
      ]
    }),
    []
  );

  const getBankContextMenu = useCallback(
    (
      item: BankTransferItem
    ): { title?: string; items: readonly RowContextMenuItem[] } => ({
      title: item.orderCode,
      items: [
        {
          id: "copy-order",
          label: "Sao chép mã đơn",
          hint: item.orderCode,
          copyValue: item.orderCode,
          copyLabel: "mã đơn"
        },
        {
          id: "copy-remaining",
          label: "Sao chép số tiền còn thiếu",
          hint: vnd(item.remainingVnd),
          copyValue: vnd(item.remainingVnd),
          copyLabel: "số tiền còn thiếu"
        },
        {
          id: "open-order",
          label: "Mở chi tiết đơn hàng",
          href: `/orders/${item.orderId}`,
          icon: <ExternalLink size={14} aria-hidden="true" />,
          dividerBefore: true
        }
      ]
    }),
    []
  );

  return (
    <div className="min-w-0 space-y-4">
      {!inLayout && (
        <PageHeader
          backHref="/orders"
          backLabel="Về danh sách đơn"
          title="Chờ thanh toán và đối soát"
          description="Đối soát lô COD theo hãng vận chuyển và theo dõi các đơn chuyển khoản còn thiếu."
        />
      )}

      <div className="flex flex-wrap items-center justify-between gap-2">
        <SegmentedTabs
          items={SETTLEMENT_TABS}
          value={type}
          onChange={next => {
            setType(next as "cod" | "bank_transfer");
            setPage(1);
          }}
          ariaLabel="Loại khoản thu chờ đối soát"
        />
      </div>

      {hasPendingAttempt && (
        <Alert
          tone="warn"
          title="Đang có lô đối soát COD cần kiểm tra lại"
          description="Hệ thống ghi nhận một yêu cầu đối soát COD trước đó chưa rõ kết quả. Hãy mở hộp thoại đối soát để thử lại hoặc đối chiếu."
          action={
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => {
                setType("cod");
                setSettleModalOpen(true);
              }}
            >
              Mở hộp thoại đối soát
            </Button>
          }
        />
      )}

      {type === "cod" && (
        <>
          <SectionCard>
            <SectionCardBody className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
              <div className="min-w-0 space-y-1">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-[14px] font-semibold text-[var(--fg)]">
                    Lô đối soát COD đang chọn
                  </span>
                  <Badge tone={selected.length > 0 ? "primary" : "neu"}>
                    {selected.length} / 100 khoản
                  </Badge>
                  {selectedCarrier && (
                    <Badge tone="tea">{selectedCarrier}</Badge>
                  )}
                </div>
                <p className="text-[12.5px] text-[var(--muted)]">
                  Chọn tối đa 100 khoản cùng một hãng vận chuyển (hỗ trợ chọn
                  qua nhiều trang).{" "}
                  {selected.length > 0 && (
                    <strong className="font-semibold text-[var(--fg)] tabular-nums">
                      Tổng COD: {vnd(gross)}
                    </strong>
                  )}
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                {selected.length > 0 && (
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    disabled={locked || needsRecheck || checking}
                    onClick={() => setClearConfirmOpen(true)}
                  >
                    <Trash2 size={14} aria-hidden="true" />
                    <span>Bỏ chọn tất cả</span>
                  </Button>
                )}
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={locked || checking}
                  onClick={() => {
                    if (needsRecheck) void reconcileBatch().catch(() => {});
                    else void awaiting.refetch();
                  }}
                >
                  <RefreshCw size={14} aria-hidden="true" />
                  <span>Tải lại danh sách chờ</span>
                </Button>
                <Button
                  type="button"
                  variant="primary"
                  size="md"
                  disabled={!safeSelected && !hasPendingAttempt}
                  onClick={() => setSettleModalOpen(true)}
                >
                  <CheckCircle2 size={15} aria-hidden="true" />
                  <span>
                    {hasPendingAttempt
                      ? "Tiếp tục đối soát"
                      : reconciled
                        ? "Xác nhận lô đã đối chiếu"
                        : "Đối soát lô đã chọn"}
                  </span>
                </Button>
              </div>
            </SectionCardBody>
          </SectionCard>

          <DataTable
            data={awaiting.data?.codItems ?? []}
            columns={codColumns}
            getRowId={item => item.paymentId}
            caption="Danh sách khoản COD chờ đối soát"
            totalItems={awaiting.data?.totalItems ?? 0}
            pagination={pagination}
            onPaginationChange={handlePaginationChange}
            loading={awaiting.isPending && !awaiting.data}
            fetching={awaiting.isFetching && Boolean(awaiting.data)}
            error={awaiting.error}
            onRetry={() => void awaiting.refetch()}
            onRefresh={() => void awaiting.refetch()}
            showRowNumbers
            getRowContextMenu={getCodContextMenu}
            itemUnitLabel="khoản COD"
            emptyMessage="Không có khoản COD phù hợp."
            toolbarFilters={
              <form
                className="flex flex-wrap items-center gap-2"
                onSubmit={event => {
                  event.preventDefault();
                  setCarrier(carrierDraft.trim());
                  setPage(1);
                }}
              >
                <div className="w-[220px] max-w-full">
                  <Input
                    name="carrierFilter"
                    maxLength={100}
                    aria-label="Lọc theo hãng vận chuyển"
                    placeholder="Lọc theo hãng vận chuyển…"
                    size="sm"
                    value={carrierDraft}
                    leadingIcon={<Search size={14} aria-hidden="true" />}
                    trailingAddon={
                      carrierDraft ? (
                        <button
                          type="button"
                          aria-label="Xóa lọc hãng"
                          onClick={() => {
                            setCarrierDraft("");
                            setCarrier("");
                            setPage(1);
                          }}
                          className="inline-flex h-4 w-4 items-center justify-center rounded-full text-[var(--muted)] hover:bg-[var(--accent)]"
                        >
                          <X size={12} aria-hidden="true" />
                        </button>
                      ) : undefined
                    }
                    onChange={event => setCarrierDraft(event.target.value)}
                  />
                </div>
                <Button type="submit" variant="outline" size="sm">
                  Lọc hãng
                </Button>
                {carrier && (
                  <Badge tone="primary" className="gap-1">
                    <span>Hãng: {carrier}</span>
                    <button
                      type="button"
                      aria-label="Bỏ lọc hãng"
                      onClick={() => {
                        setCarrier("");
                        setCarrierDraft("");
                        setPage(1);
                      }}
                    >
                      <X size={11} aria-hidden="true" />
                    </button>
                  </Badge>
                )}
              </form>
            }
            renderMobileCard={(item, meta) => {
              const checked = selected.some(
                entry => entry.paymentId === item.paymentId
              );
              const allowed =
                !!carrierKey(item.carrierName) &&
                (!selectedCarrier ||
                  carrierKey(selectedCarrier) === carrierKey(item.carrierName));
              return (
                <article className="min-w-0 space-y-2.5 rounded-[var(--radius)] border border-[var(--border)] bg-[var(--bg)] p-3.5 shadow-[var(--shadow-xs)]">
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex min-w-0 flex-wrap items-center gap-2">
                      <input
                        type="checkbox"
                        aria-label={`Chọn ${item.orderCode}`}
                        checked={checked}
                        disabled={
                          locked ||
                          needsRecheck ||
                          checking ||
                          (!checked && (!allowed || selected.length >= 100))
                        }
                        onChange={() => toggle(item)}
                        className="h-4 w-4 cursor-pointer rounded-[4px] border border-[var(--border)] accent-[#208368]"
                      />
                      <span className="inline-flex h-5 min-w-[26px] items-center justify-center rounded-[5px] bg-[var(--accent)] px-1.5 text-[11px] font-semibold tabular-nums text-[var(--muted)]">
                        #{meta.rowNumber}
                      </span>
                      <CopyableText
                        variant="code-badge"
                        size="xs"
                        tone="primary"
                        value={item.orderCode}
                        label="mã đơn"
                      />
                    </div>
                    {meta.openContextMenu && (
                      <RowContextMenuButton
                        ariaLabel={`Tùy chọn khoản ${item.orderCode}`}
                        onOpen={meta.openContextMenu}
                      />
                    )}
                  </div>

                  <div className="space-y-1 text-[12.5px]">
                    <div className="font-medium text-[var(--fg)]">
                      {item.carrierName || "Chưa xác định hãng"}
                    </div>
                    {item.trackingCode && (
                      <CopyableText
                        variant="code-badge"
                        size="xs"
                        value={item.trackingCode}
                        label="mã vận đơn"
                      />
                    )}
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[var(--border-soft)] pt-2">
                    <strong className="text-[14px] font-semibold text-[var(--fg)] tabular-nums">
                      {vnd(item.amountVnd)}
                    </strong>
                    <div className="flex items-center gap-2">
                      <span className="text-[11.5px] text-[var(--muted)] tabular-nums">
                        {dateTime(item.deliveredAt)}
                      </span>
                      <Link
                        href={"/orders/" + item.orderId}
                        className={buttonClassName({
                          variant: "outline",
                          size: "sm"
                        })}
                      >
                        Mở đơn
                      </Link>
                    </div>
                  </div>
                </article>
              );
            }}
          />

          {result && (
            <SectionCard>
              <SectionCardHeader>
                <div className="flex flex-wrap items-center gap-2">
                  <h2 className="text-[15px] font-semibold text-[var(--fg)]">
                    Kết quả đối soát vừa ghi nhận
                  </h2>
                  <Badge tone="ok">
                    {result.settledPaymentCount} khoản đã đối soát
                  </Badge>
                </div>
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={() => setResult(undefined)}
                >
                  Đóng tóm tắt
                </Button>
              </SectionCardHeader>
              <SectionCardBody className="space-y-4">
                <dl className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                  <div className="rounded-[var(--radius)] border border-[var(--border-soft)] bg-[var(--canvas)] p-3">
                    <dt className="text-[12px] text-[var(--muted)]">Tổng COD</dt>
                    <dd className="mt-0.5 text-[16px] font-semibold text-[var(--fg)] tabular-nums">
                      {vnd(result.grossCodVnd)}
                    </dd>
                  </div>
                  <div className="rounded-[var(--radius)] border border-[var(--border-soft)] bg-[var(--canvas)] p-3">
                    <dt className="text-[12px] text-[var(--muted)]">
                      Phí đối soát
                    </dt>
                    <dd className="mt-0.5 text-[16px] font-semibold text-[var(--fg)] tabular-nums">
                      {vnd(result.feeVnd)}
                    </dd>
                  </div>
                  <div className="rounded-[var(--radius)] border border-[var(--primary-border)] bg-[var(--primary-soft)]/50 p-3">
                    <dt className="text-[12px] text-[var(--primary-ink)]">
                      Thực nhận
                    </dt>
                    <dd className="mt-0.5 text-[16px] font-bold text-[var(--primary-ink)] tabular-nums">
                      {vnd(result.netReceivedVnd)}
                    </dd>
                  </div>
                </dl>

                <ul className="divide-y divide-[var(--border-soft)] rounded-[var(--radius)] border border-[var(--border-soft)]">
                  {result.payments.map(payment => (
                    <li
                      key={payment.paymentId}
                      className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 text-[13px]"
                    >
                      <div className="flex flex-wrap items-center gap-2">
                        <CopyableText
                          variant="code-badge"
                          size="xs"
                          tone="primary"
                          value={payment.orderCode}
                          label="mã đơn"
                        />
                        <Link
                          href={"/orders/" + payment.orderId}
                          className="text-[12.5px] font-medium text-[var(--primary)] hover:underline"
                        >
                          Xem đơn
                        </Link>
                      </div>
                      <div className="flex items-center gap-2">
                        <span className="font-semibold tabular-nums text-[var(--fg)]">
                          {vnd(payment.amountVnd)}
                        </span>
                        <OrderStatusBadge
                          value={payment.paymentStatus}
                          map={PAYMENT_STATUS_BADGE}
                        />
                      </div>
                    </li>
                  ))}
                </ul>
              </SectionCardBody>
            </SectionCard>
          )}
        </>
      )}

      {type === "bank_transfer" && (
        <DataTable
          data={awaiting.data?.bankTransferItems ?? []}
          columns={bankColumns}
          getRowId={item => item.orderId}
          caption="Danh sách đơn chuyển khoản còn thiếu"
          totalItems={awaiting.data?.totalItems ?? 0}
          pagination={pagination}
          onPaginationChange={handlePaginationChange}
          loading={awaiting.isPending && !awaiting.data}
          fetching={awaiting.isFetching && Boolean(awaiting.data)}
          error={awaiting.error}
          onRetry={() => void awaiting.refetch()}
          onRefresh={() => void awaiting.refetch()}
          showRowNumbers
          getRowContextMenu={getBankContextMenu}
          itemUnitLabel="đơn chuyển khoản"
          emptyMessage="Không có đơn chuyển khoản còn thiếu."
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
                    value={item.orderCode}
                    label="mã đơn"
                  />
                </div>
                {meta.openContextMenu && (
                  <RowContextMenuButton
                    ariaLabel={`Tùy chọn đơn ${item.orderCode}`}
                    onOpen={meta.openContextMenu}
                  />
                )}
              </div>

              <div className="flex flex-wrap items-center gap-1.5">
                <OrderStatusBadge
                  value={item.orderStatus}
                  map={ORDER_STATUS_BADGE}
                />
                <OrderStatusBadge
                  value={item.paymentStatus}
                  map={PAYMENT_STATUS_BADGE}
                />
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[var(--border-soft)] pt-2">
                <div className="tabular-nums">
                  <span className="text-[12px] text-[var(--muted)]">
                    Còn thiếu:{" "}
                  </span>
                  <strong className="text-[14px] font-semibold text-[var(--fg)]">
                    {vnd(item.remainingVnd)}
                  </strong>
                </div>
                <div className="flex items-center gap-2">
                  <span className="text-[11.5px] text-[var(--muted)] tabular-nums">
                    {dateTime(item.paymentDueAt)}
                  </span>
                  <Link
                    href={"/orders/" + item.orderId}
                    className={buttonClassName({
                      variant: "outline",
                      size: "sm"
                    })}
                  >
                    Mở đơn
                  </Link>
                </div>
              </div>
            </article>
          )}
        />
      )}

      <Modal
        open={settleModalOpen}
        onOpenChange={setSettleModalOpen}
        title="Đối soát lô COD"
        subtitle={
          selected.length > 0
            ? `${selected.length} khoản đã chọn · ${selectedCarrier}`
            : "Kiểm tra và hoàn tất yêu cầu đối soát COD"
        }
        badge={
          selectedCarrier ? (
            <Badge tone="tea">{selectedCarrier}</Badge>
          ) : undefined
        }
        size="lg"
      >
        <div className="space-y-4">
          {reconciled && (
            <Alert
              tone="warn"
              title="Danh sách khoản COD đã được cập nhật"
              description={`Đã đối chiếu ${selected.length} khoản còn đủ điều kiện, bỏ ${reconciled.removed} khoản. Kiểm tra lại phí, tổng tiền và xác nhận lô mới.`}
            />
          )}

          <PersistentOrderForm<OrderSchemas["CodSettlementCreatedView"]>
            key={batchVersion}
            scope={settleScope}
            onLock={setLocked}
            onReconcile={() => awaiting.refetch({ throwOnError: true })}
            reconcileHint="Đối chiếu chứng từ của hãng và các khoản thu với chủ shop trước khi tạo lô đối soát mới."
            onRejected={error => {
              if (error instanceof ApiError && error.status === 409) {
                setNeedsRecheck(true);
                void reconcileBatch().catch(() => {});
              }
            }}
            silentToast
            onSaved={saved => {
              setReconciled(undefined);
              setResult(saved);
              setSelected([]);
              setFee("");
              setBatchVersion(version => version + 1);
              setSettleModalOpen(false);
              toast.success(
                `Đã đối soát ${saved.settledPaymentCount} khoản COD`,
                `Thực nhận ${vnd(saved.netReceivedVnd)}`
              );
              void queries.invalidateQueries({ queryKey: ordersKey });
              void queries.invalidateQueries({ queryKey: customersRootKey });
            }}
            submit={
              reconciled ? "Xác nhận lô đã đối chiếu" : "Xác nhận đối soát"
            }
            disabled={!safeSelected || !validFee || needsRecheck || checking}
            footerExtra={
              <Button
                type="button"
                variant="outline"
                size="md"
                onClick={() => setSettleModalOpen(false)}
              >
                Đóng
              </Button>
            }
            prepare={data => {
              const feeVnd = optionalInteger(data, "fee") ?? 0;
              if (!safeSelected || feeVnd > gross) {
                throw invalidField(
                  "fee",
                  "Kiểm tra hãng, khoản đã chọn và phí đối soát."
                );
              }
              const body: OrderSchemas["CreateCodSettlementRequest"] = {
                carrierName: selectedCarrier.trim(),
                paymentIds: selected.map(item => item.paymentId),
                feeVnd,
                settledAt: transactionTime(readText(data, "settledAt"), selected.map(item => item.deliveredAt)),
                reference: readText(data, "reference") || undefined
              };
              const key = crypto.randomUUID();
              return dispatch => api.settle(body, key, dispatch);
            }}
          >
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <Field
                label="Phí đối soát (₫)"
                name="fee"
                type="number"
                min={0}
                max={gross}
                step={1}
                value={fee}
                onChange={event => setFee(event.target.value)}
              />
              <DateTimeField
                label="Nhận tiền lúc (giờ Việt Nam)"
                name="settledAt"
                max={vietnamNow()}
                clearable
                hint="Để trống để dùng thời điểm gửi."
              />
              <Field
                label="Mã phiên của hãng"
                name="reference"
                maxLength={128}
                fieldClassName="sm:col-span-2"
              />
            </div>

            <dl className="grid grid-cols-1 gap-3 rounded-[var(--radius)] border border-[var(--border-soft)] bg-[var(--canvas)] p-3 sm:grid-cols-2">
              <div>
                <dt className="text-[12px] text-[var(--muted)]">COD đã chọn</dt>
                <dd className="mt-0.5 text-[15px] font-semibold text-[var(--fg)] tabular-nums">
                  {vnd(gross)}
                </dd>
              </div>
              <div>
                <dt className="text-[12px] text-[var(--muted)]">
                  Thực nhận dự kiến
                </dt>
                <dd className="mt-0.5 text-[15px] font-bold text-[var(--primary-ink)] tabular-nums">
                  {vnd(validFee ? gross - feePreview : undefined)}
                </dd>
              </div>
            </dl>
          </PersistentOrderForm>
        </div>
      </Modal>

      <ConfirmDialog
        open={clearConfirmOpen}
        onOpenChange={setClearConfirmOpen}
        title="Bỏ chọn toàn bộ khoản COD?"
        description={`Bạn đang chọn ${selected.length} khoản COD (${vnd(gross)}). Thao tác này sẽ xóa toàn bộ danh sách đang chọn trên tất cả các trang.`}
        confirmLabel="Bỏ chọn tất cả"
        cancelLabel="Giữ lại"
        tone="danger"
        onConfirm={() => {
          setSelected([]);
          setReconciled(undefined);
          setClearConfirmOpen(false);
          toast.info("Đã bỏ chọn toàn bộ khoản COD.");
        }}
      />
    </div>
  );
}
