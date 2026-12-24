"use client";

import {
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type ReactNode
} from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useQuery } from "@tanstack/react-query";
import {
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock,
  Copy,
  ExternalLink,
  History,
  Link2,
  MapPin,
  Pencil,
  Printer,
  RotateCw,
  User,
  XCircle
} from "lucide-react";
import type { Auth } from "../../lib/api";
import { readableError } from "../../lib/lost-answer";
import { customersRootKey } from "../../lib/customers-api";
import { inventoryKey } from "../../lib/inventory-api";
import {
  reconcileOrderEdit,
  type EditChoices
} from "../../lib/order-edit-reconciliation";
import {
  ordersKey,
  type Order,
  type OrderSchemas,
  type OrdersApi
} from "../../lib/orders-api";
import {
  dateTime,
  invalidField,
  label,
  optionalInteger,
  orderStatuses,
  paymentMethods,
  readInteger,
  readText,
  salesChannels,
  vnd
} from "../../lib/orders-forms";
import { useAdmin } from "../providers";
import {
  Alert,
  Badge,
  Button,
  CheckboxField,
  CopyableText,
  Input,
  Modal,
  ORDER_STATUS_BADGE,
  PAYMENT_STATUS_BADGE,
  PageHeader,
  SectionAnchorBar,
  SectionCard,
  SectionCardBody,
  SectionCardHeader,
  buttonClassName,
  copyTextToClipboard,
  useToast,
  type SectionAnchorItem,
  type SelectOption
} from "../ui/index";
import {
  LinesEditor,
  ShippingFields,
  linePayload,
  orderLineDrafts,
  shippingFields
} from "./order-editor";
import { Payments } from "./order-payments";
import { Returns } from "./order-returns";
import { Shipments } from "./order-shipments";
import {
  Field,
  Note,
  OrderForm,
  OrderLoad,
  OrderStatusBadge,
  Pages,
  PersistentOrderForm,
  SelectField,
  mapToSelectOptions,
  usePendingOrderAttempt
} from "./order-ui";

export type OrderPanelProps = {
  api: OrdersApi;
  order: Order;
  user: Auth["user"];
  refresh: () => Promise<Order>;
};

export function OrderDetail({
  api,
  id,
  user
}: {
  api: OrdersApi;
  id: string;
  user: Auth["user"];
}) {
  const { queries, notice, setNotice } = useAdmin();
  const toast = useToast();
  const [warnings, setWarnings] = useState<Order["warnings"]>([]);

  useEffect(() => {
    if (notice) {
      toast.success(notice);
      setNotice("");
    }
  }, [notice, setNotice, toast]);

  const detail = useQuery({
    queryKey: [...ordersKey, "detail", id],
    queryFn: ({ signal }) => api.get(id, signal),
    staleTime: 15_000,
    refetchOnWindowFocus: false
  });

  async function refresh() {
    const result = await detail.refetch({ throwOnError: true });
    void queries.invalidateQueries({
      queryKey: ordersKey,
      predicate: query =>
        query.queryKey[1] !== "detail" || query.queryKey[2] !== id
    });
    void queries.invalidateQueries({ queryKey: customersRootKey });
    void queries.invalidateQueries({ queryKey: inventoryKey });
    return result.data!;
  }

  return (
    <div className="min-w-0 space-y-4">
      <OrderLoad
        pending={detail.isPending}
        error={detail.data ? undefined : detail.error}
        retry={() => void detail.refetch()}
        loadingLabel="Đang tải chi tiết đơn hàng…"
      >
        {detail.data && (
          <OrderContent
            api={api}
            order={detail.data}
            user={user}
            refresh={refresh}
            warnings={warnings}
            setWarnings={setWarnings}
          />
        )}
      </OrderLoad>
    </div>
  );
}

type OrderActionModal =
  | null
  | "edit"
  | "confirm"
  | "cancel"
  | "extend-payment"
  | "reorder";

function OrderContent(
  props: OrderPanelProps & {
    warnings: Order["warnings"];
    setWarnings: (warnings: Order["warnings"]) => void;
  }
) {
  const { order, api, user, refresh, warnings, setWarnings } = props;
  const toast = useToast();
  const hidePricesId = useId();
  const [activeAnchor, setActiveAnchor] = useState("order-info");
  const [activeModal, setActiveModal] = useState<OrderActionModal>(null);
  const [showAudit, setShowAudit] = useState(false);
  const [hidePrices, setHidePrices] = useState(false);
  const [reviewLinks, setReviewLinks] = useState<
    Record<
      string,
      { url?: string; error?: string; loading?: boolean; copied?: boolean }
    >
  >({});

  const reorderScope = api.actorId + ":reorder:" + order.id;
  const pendingReorder = usePendingOrderAttempt(reorderScope);
  const hasPendingReorder =
    Boolean(pendingReorder) && pendingReorder?.phase !== "rejected";

  const writable = user.permissions.includes("orders.write");
  const canEdit =
    writable &&
    !order.isBackfilled &&
    ["pending", "confirmed"].includes(order.status);
  const canConfirm =
    writable &&
    !order.isBackfilled &&
    order.status === "pending" &&
    (order.origin !== "web" ||
      order.paymentMethod !== "bank_transfer" ||
      order.paymentStatus === "paid");
  const canCancel =
    canEdit &&
    (order.status === "pending" ||
      !order.shipments.some(
        shipment =>
          shipment.purpose === "order" &&
          ["created", "picked_up", "in_transit"].includes(shipment.status)
      ));
  const canExtendPayment =
    writable &&
    !order.isBackfilled &&
    order.origin === "web" &&
    order.paymentMethod === "bank_transfer" &&
    order.status === "pending" &&
    (order.paymentStatus === "unpaid" ||
      order.paymentStatus === "partially_paid") &&
    order.remainingToPayVnd > 0;
  const canReorder =
    writable &&
    ["delivered", "delivery_failed", "cancelled"].includes(order.status);

  const anchorItems = useMemo<SectionAnchorItem[]>(
    () => [
      { id: "order-info", label: "Thông tin" },
      { id: "order-lines", label: "Dòng hàng", count: order.lines.length },
      {
        id: "order-payments",
        label: "Thanh toán",
        count: order.payments.length + order.refunds.length
      },
      {
        id: "order-shipments",
        label: "Vận đơn",
        count: order.shipments.length
      },
      { id: "order-returns", label: "Đổi trả", count: order.returns.length },
      { id: "order-history", label: "Lịch sử", count: order.history.length }
    ],
    [
      order.history.length,
      order.lines.length,
      order.payments.length,
      order.refunds.length,
      order.returns.length,
      order.shipments.length
    ]
  );

  const scrollToSection = useCallback((id: string) => {
    setActiveAnchor(id);
    if (typeof document !== "undefined") {
      document
        .getElementById(id)
        ?.scrollIntoView({ behavior: "smooth", block: "start" });
    }
  }, []);

  const fullAddress = [order.addressLine, order.wardName, order.provinceName]
    .filter(Boolean)
    .join(", ");

  return (
    <>
      <PageHeader
        backHref="/orders"
        backLabel="Về danh sách đơn"
        title={order.code}
        description={`${dateTime(order.placedAt)} · ${label(salesChannels, order.salesChannel)}`}
        badge={
          <div className="flex flex-wrap items-center gap-1.5">
            <CopyableText
              variant="code-badge"
              size="xs"
              tone="primary"
              value={order.code}
              label="mã đơn"
            />
            <OrderStatusBadge value={order.status} map={ORDER_STATUS_BADGE} />
            <OrderStatusBadge
              value={order.paymentStatus}
              map={PAYMENT_STATUS_BADGE}
            />
            {order.isBackfilled && (
              <Badge tone="neu">Đơn lịch sử đã giao</Badge>
            )}
          </div>
        }
        actions={
          <>
            {canEdit && (
              <Button
                type="button"
                variant="outline"
                size="md"
                onClick={() => setActiveModal("edit")}
              >
                <Pencil size={14} aria-hidden="true" />
                <span>Sửa đơn</span>
              </Button>
            )}
            <a
              href={
                "/api/v1/admin/orders/" +
                order.id +
                "/packing-slip?hidePrices=" +
                hidePrices
              }
              target="_blank"
              rel="noopener noreferrer"
              className={buttonClassName({ variant: "outline", size: "md" })}
            >
              <Printer size={14} aria-hidden="true" />
              <span>Mở phiếu đóng gói</span>
            </a>
          </>
        }
      />

      <SectionAnchorBar
        items={anchorItems}
        activeId={activeAnchor}
        onSelect={scrollToSection}
        ariaLabel="Điều hướng các mục của đơn hàng"
      />

      {warnings.length > 0 && (
        <div className="space-y-2">
          {warnings.map(warning => (
            <Alert key={warning.code} tone="warn">
              {warning.message}
            </Alert>
          ))}
        </div>
      )}

      <div className="grid min-w-0 grid-cols-1 items-start gap-5 xl:grid-cols-[minmax(0,1fr)_340px]">
        <div className="min-w-0 space-y-5">
          <SectionCard id="order-info" className="scroll-mt-28">
            <SectionCardHeader>
              <h2 className="text-[15px] font-semibold text-[var(--fg)]">
                Thông tin đơn
              </h2>
            </SectionCardHeader>
            <SectionCardBody className="grid grid-cols-1 gap-4 md:grid-cols-2">
              <div className="min-w-0 space-y-1.5 rounded-[var(--radius)] border border-[var(--border-soft)] bg-[var(--canvas)]/70 p-3.5">
                <div className="flex items-center justify-between gap-2">
                  <h3 className="flex items-center gap-1.5 text-[12.5px] font-semibold uppercase tracking-wide text-[var(--faint)]">
                    <User size={13} aria-hidden="true" />
                    <span>Khách hàng</span>
                  </h3>
                  {user.permissions.includes("customers.read") && (
                    <Link
                      href={"/customers/" + order.customerId}
                      className="inline-flex items-center gap-1 text-[12px] font-medium text-[var(--primary)] hover:underline"
                    >
                      <span>Mở hồ sơ khách</span>
                      <ExternalLink size={11} aria-hidden="true" />
                    </Link>
                  )}
                </div>
                <div className="space-y-1">
                  <CopyableText
                    variant="inline-hover"
                    value={order.contactName}
                    label="tên khách hàng"
                    textClassName="font-semibold text-[var(--fg)] text-[14px]"
                  />
                  {order.contactPhone && (
                    <div>
                      <CopyableText
                        variant="inline-hover"
                        value={order.contactPhone}
                        label="SĐT khách hàng"
                        textClassName="text-[13px] text-[var(--fg-2)] tabular-nums"
                      />
                    </div>
                  )}
                  {order.contactEmail && (
                    <div>
                      <CopyableText
                        variant="inline-hover"
                        value={order.contactEmail}
                        label="email khách hàng"
                        textClassName="text-[12.5px] text-[var(--muted)]"
                      />
                    </div>
                  )}
                </div>
              </div>

              <div className="min-w-0 space-y-1.5 rounded-[var(--radius)] border border-[var(--border-soft)] bg-[var(--canvas)]/70 p-3.5">
                <h3 className="flex items-center gap-1.5 text-[12.5px] font-semibold uppercase tracking-wide text-[var(--faint)]">
                  <MapPin size={13} aria-hidden="true" />
                  <span>Giao nhận</span>
                </h3>
                <div className="space-y-1">
                  <CopyableText
                    variant="inline-hover"
                    value={order.receiverName}
                    label="tên người nhận"
                    textClassName="font-semibold text-[var(--fg)] text-[14px]"
                  />
                  {order.receiverPhone && (
                    <div>
                      <CopyableText
                        variant="inline-hover"
                        value={order.receiverPhone}
                        label="SĐT người nhận"
                        textClassName="text-[13px] text-[var(--fg-2)] tabular-nums"
                      />
                    </div>
                  )}
                  <p className="text-[13px] leading-relaxed text-[var(--fg-2)]">
                    {fullAddress}
                  </p>
                  {order.customerNote && (
                    <p className="rounded-[var(--radius-sm)] bg-[var(--bg)] px-2.5 py-1.5 text-[12.5px] text-[var(--muted)]">
                      Ghi chú giao hàng: {order.customerNote}
                    </p>
                  )}
                </div>
              </div>

              {order.paymentDueAt && (
                <div className="min-w-0 space-y-1 rounded-[var(--radius)] border border-[var(--border-soft)] bg-[var(--canvas)]/70 p-3.5">
                  <h3 className="flex items-center gap-1.5 text-[12.5px] font-semibold uppercase tracking-wide text-[var(--faint)]">
                    <Clock size={13} aria-hidden="true" />
                    <span>Hạn thanh toán</span>
                  </h3>
                  <p className="text-[13.5px] font-semibold tabular-nums text-[var(--fg)]">
                    {dateTime(order.paymentDueAt)}
                  </p>
                  {order.isExpiring && (
                    <Badge tone="warn">Sắp hết hạn thanh toán</Badge>
                  )}
                </div>
              )}

              {order.internalNote && (
                <div className="min-w-0 space-y-1 rounded-[var(--radius)] border border-[var(--border-soft)] bg-[var(--canvas)]/70 p-3.5">
                  <h3 className="text-[12.5px] font-semibold uppercase tracking-wide text-[var(--faint)]">
                    Ghi chú nội bộ
                  </h3>
                  <p className="text-[13px] leading-relaxed text-[var(--fg-2)]">
                    {order.internalNote}
                  </p>
                </div>
              )}
            </SectionCardBody>
          </SectionCard>

          <SectionCard id="order-lines" className="scroll-mt-28">
            <SectionCardHeader>
              <div className="flex items-center gap-2">
                <h2 className="text-[15px] font-semibold text-[var(--fg)]">
                  Hàng và tổng tiền
                </h2>
                <Badge tone="neu">{order.lines.length} dòng</Badge>
              </div>
            </SectionCardHeader>
            <SectionCardBody className="space-y-4">
              <ul className="divide-y divide-[var(--border-soft)] rounded-[var(--radius)] border border-[var(--border-soft)]">
                {order.lines.map(line => {
                  const canIssueReviewLink =
                    writable &&
                    !order.isBackfilled &&
                    order.status === "delivered" &&
                    line.returnedQuantity < line.quantity;
                  const linkState = reviewLinks[line.id];

                  return (
                    <li key={line.id} className="space-y-2.5 p-3.5">
                      <div className="flex flex-wrap items-start justify-between gap-3">
                        <div className="min-w-0 space-y-1">
                          <div className="font-semibold text-[var(--fg)] text-[14px]">
                            {line.productName}
                            {line.variantName ? " · " + line.variantName : ""}
                          </div>
                          <div className="flex flex-wrap items-center gap-2 text-[12.5px] text-[var(--muted)]">
                            <CopyableText
                              variant="code-badge"
                              size="xs"
                              value={line.sku}
                              label="SKU"
                            />
                            <span className="tabular-nums">
                              {line.quantity} × {vnd(line.unitPriceVnd)}
                            </span>
                            {user.permissions.includes("costs.read") &&
                              line.unitCostVnd != null && (
                                <Badge tone="neu">
                                  Giá vốn {vnd(line.unitCostVnd)}
                                </Badge>
                              )}
                          </div>
                          {line.priceOverrideReason && (
                            <p className="text-[12px] text-[var(--tea)]">
                              Điều chỉnh giá: {line.priceOverrideReason}
                            </p>
                          )}
                        </div>

                        <strong className="shrink-0 text-[14px] font-semibold tabular-nums text-[var(--fg)]">
                          {vnd(line.lineTotalVnd)}
                        </strong>
                      </div>

                      {canIssueReviewLink && (
                        <div className="flex flex-wrap items-center gap-2 rounded-[var(--radius-sm)] bg-[var(--canvas)] p-2.5">
                          <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            disabled={linkState?.loading}
                            onClick={async () => {
                              setReviewLinks(prev => ({
                                ...prev,
                                [line.id]: {
                                  ...prev[line.id],
                                  loading: true,
                                  error: undefined,
                                  copied: false
                                }
                              }));
                              try {
                                const issued = await api.createReviewLink(
                                  line.id
                                );
                                setReviewLinks(prev => ({
                                  ...prev,
                                  [line.id]: {
                                    url: issued.reviewUrl,
                                    loading: false
                                  }
                                }));
                                toast.success("Đã tạo link đánh giá.");
                              } catch (failure) {
                                const err = readableError(failure);
                                const message =
                                  err instanceof Error
                                    ? err.message
                                    : "Không thể tạo link đánh giá.";
                                setReviewLinks(prev => ({
                                  ...prev,
                                  [line.id]: { error: message, loading: false }
                                }));
                              }
                            }}
                          >
                            <Link2 size={13} aria-hidden="true" />
                            <span>
                              {linkState?.loading
                                ? "Đang tạo link…"
                                : "Lấy link đánh giá"}
                            </span>
                          </Button>

                          {linkState?.url && (
                            <div className="flex min-w-0 flex-1 flex-wrap items-center gap-2">
                              <div className="min-w-[200px] flex-1">
                                <Input
                                  type="text"
                                  size="sm"
                                  readOnly
                                  value={linkState.url}
                                  aria-label={
                                    "Link đánh giá " + line.productName
                                  }
                                />
                              </div>
                              <Button
                                type="button"
                                variant="outline"
                                size="sm"
                                onClick={async () => {
                                  const ok = await copyTextToClipboard(
                                    linkState.url!
                                  );
                                  if (ok) {
                                    setReviewLinks(prev => ({
                                      ...prev,
                                      [line.id]: {
                                        ...prev[line.id],
                                        copied: true
                                      }
                                    }));
                                    toast.success(
                                      "Đã sao chép link đánh giá",
                                      linkState.url
                                    );
                                  } else {
                                    toast.error(
                                      "Không thể sao chép link đánh giá",
                                      "Trình duyệt chặn truy cập bộ nhớ tạm."
                                    );
                                  }
                                }}
                              >
                                <Copy size={13} aria-hidden="true" />
                                <span>
                                  {linkState.copied
                                    ? "Đã sao chép"
                                    : "Sao chép link"}
                                </span>
                              </Button>
                            </div>
                          )}

                          {linkState?.error && (
                            <span
                              role="alert"
                              className="text-[12px] font-medium text-[var(--bad-fg)]"
                            >
                              {linkState.error}
                            </span>
                          )}
                        </div>
                      )}
                    </li>
                  );
                })}
              </ul>

              <dl className="ml-auto max-w-sm space-y-2 rounded-[var(--radius)] border border-[var(--border-soft)] bg-[var(--canvas)] p-3.5 text-[13px]">
                <div className="flex items-center justify-between gap-2">
                  <dt className="text-[var(--muted)]">Tiền hàng</dt>
                  <dd className="font-medium tabular-nums text-[var(--fg)]">
                    {vnd(order.subtotalVnd)}
                  </dd>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <dt className="text-[var(--muted)]">Giảm giá</dt>
                  <dd className="font-medium tabular-nums text-[var(--fg)]">
                    {vnd(order.discountVnd)}
                  </dd>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <dt className="text-[var(--muted)]">Phí giao hàng</dt>
                  <dd className="font-medium tabular-nums text-[var(--fg)]">
                    {vnd(order.shippingFeeVnd)}
                  </dd>
                </div>
                <div className="flex items-center justify-between gap-2 border-t border-[var(--border)] pt-2">
                  <dt className="font-semibold text-[var(--fg)]">Tổng đơn</dt>
                  <dd className="text-[16px] font-bold tabular-nums text-[var(--primary-ink)]">
                    {vnd(order.totalVnd)}
                  </dd>
                </div>
              </dl>
            </SectionCardBody>
          </SectionCard>

          <Payments {...props} />
          <Shipments {...props} />
          <Returns {...props} />

          <SectionCard id="order-history" className="scroll-mt-28">
            <SectionCardHeader>
              <div className="flex items-center gap-2">
                <History
                  size={15}
                  aria-hidden="true"
                  className="text-[var(--muted)]"
                />
                <h2 className="text-[15px] font-semibold text-[var(--fg)]">
                  Lịch sử trạng thái
                </h2>
              </div>
            </SectionCardHeader>
            <SectionCardBody className="space-y-4">
              {order.history.length > 0 ? (
                <ol className="space-y-3 border-l-2 border-[var(--border)] pl-3.5">
                  {order.history.map(entry => (
                    <li key={entry.id} className="space-y-0.5 text-[13px]">
                      <time className="block text-[11.5px] tabular-nums text-[var(--muted)]">
                        {dateTime(entry.occurredAt)}
                      </time>
                      <p className="font-medium text-[var(--fg)]">
                        {label(orderStatuses, entry.fromStatus)} →{" "}
                        {label(orderStatuses, entry.toStatus)}
                        {entry.reason && (
                          <span className="font-normal text-[var(--fg-2)]">
                            {" "}
                            · {entry.reason}
                          </span>
                        )}
                      </p>
                    </li>
                  ))}
                </ol>
              ) : (
                <p className="text-[13px] text-[var(--muted)]">
                  Chưa có lịch sử trạng thái.
                </p>
              )}

              {user.permissions.includes("audit.read") &&
                user.permissions.includes("orders.read") && (
                  <div className="space-y-3 border-t border-[var(--border-soft)] pt-4">
                    <div className="flex items-center justify-between gap-2">
                      <h3 className="text-[14px] font-semibold text-[var(--fg)]">
                        Nhật ký thay đổi
                      </h3>
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        aria-expanded={showAudit}
                        onClick={() => setShowAudit(v => !v)}
                      >
                        <span>
                          {showAudit
                            ? "Ẩn nhật ký thay đổi"
                            : "Xem nhật ký thay đổi"}
                        </span>
                        {showAudit ? (
                          <ChevronUp size={14} aria-hidden="true" />
                        ) : (
                          <ChevronDown size={14} aria-hidden="true" />
                        )}
                      </Button>
                    </div>
                    {showAudit && <Audit api={api} id={order.id} />}
                  </div>
                )}
            </SectionCardBody>
          </SectionCard>
        </div>

        <aside className="min-w-0 space-y-4 xl:sticky xl:top-[calc(var(--topbar-height)+56px)]">
          <SectionCard>
            <SectionCardHeader>
              <h2 className="text-[14.5px] font-semibold text-[var(--fg)]">
                Tóm tắt thanh toán
              </h2>
              <OrderStatusBadge
                value={order.paymentStatus}
                map={PAYMENT_STATUS_BADGE}
              />
            </SectionCardHeader>
            <SectionCardBody className="space-y-3">
              <dl className="space-y-2 text-[13px]">
                <div className="flex items-center justify-between gap-2">
                  <dt className="text-[var(--muted)]">Phương thức</dt>
                  <dd className="font-medium text-[var(--fg)]">
                    {label(paymentMethods, order.paymentMethod)}
                  </dd>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <dt className="text-[var(--muted)]">Tổng đơn</dt>
                  <dd className="font-semibold tabular-nums text-[var(--fg)]">
                    {vnd(order.totalVnd)}
                  </dd>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <dt className="text-[var(--muted)]">Đã thu</dt>
                  <dd className="font-medium tabular-nums text-[var(--ok-fg)]">
                    {vnd(order.paidVnd)}
                  </dd>
                </div>
                {order.refundedVnd > 0 && (
                  <div className="flex items-center justify-between gap-2">
                    <dt className="text-[var(--muted)]">Đã hoàn</dt>
                    <dd className="font-medium tabular-nums text-[var(--fg)]">
                      {vnd(order.refundedVnd)}
                    </dd>
                  </div>
                )}
                <div className="flex items-center justify-between gap-2 border-t border-[var(--border-soft)] pt-2">
                  <dt className="font-semibold text-[var(--fg)]">
                    Còn phải thu
                  </dt>
                  <dd className="text-[15px] font-bold tabular-nums text-[var(--primary-ink)]">
                    {vnd(order.remainingToPayVnd)}
                  </dd>
                </div>
                {order.isOverpaid && (
                  <div className="flex items-center justify-between gap-2">
                    <dt className="font-medium text-[var(--warn-fg)]">
                      Thu thừa
                    </dt>
                    <dd className="font-semibold tabular-nums text-[var(--warn-fg)]">
                      {vnd(order.overpaidVnd)}
                    </dd>
                  </div>
                )}
              </dl>
            </SectionCardBody>
          </SectionCard>

          {writable &&
            (canConfirm ||
              canCancel ||
              canExtendPayment ||
              canReorder ||
              hasPendingReorder) && (
              <SectionCard>
                <SectionCardHeader>
                  <h2 className="text-[14.5px] font-semibold text-[var(--fg)]">
                    Thao tác trạng thái
                  </h2>
                </SectionCardHeader>
                <SectionCardBody className="space-y-2.5">
                  {canConfirm && (
                    <div className="w-full">
                      <Button
                        type="button"
                        variant="primary"
                        size="md"
                        className="w-full justify-center"
                        onClick={() => setActiveModal("confirm")}
                      >
                        <CheckCircle2 size={15} aria-hidden="true" />
                        <span>Xác nhận đơn</span>
                      </Button>
                    </div>
                  )}

                  {canExtendPayment && (
                    <div className="w-full">
                      <Button
                        type="button"
                        variant="outline"
                        size="md"
                        className="w-full justify-center"
                        onClick={() => setActiveModal("extend-payment")}
                      >
                        <Clock size={15} aria-hidden="true" />
                        <span>Gia hạn thanh toán</span>
                      </Button>
                    </div>
                  )}

                  {(canReorder || hasPendingReorder) && (
                    <div className="w-full">
                      <Button
                        type="button"
                        variant={hasPendingReorder ? "danger" : "outline"}
                        size="md"
                        className="w-full justify-center"
                        onClick={() => setActiveModal("reorder")}
                      >
                        <RotateCw size={15} aria-hidden="true" />
                        <span>
                          {hasPendingReorder
                            ? "Đối chiếu tạo lại đơn"
                            : "Tạo lại đơn"}
                        </span>
                      </Button>
                    </div>
                  )}

                  {canCancel && (
                    <div className="w-full">
                      <Button
                        type="button"
                        variant="danger"
                        size="md"
                        className="w-full justify-center"
                        onClick={() => setActiveModal("cancel")}
                      >
                        <XCircle size={15} aria-hidden="true" />
                        <span>Hủy đơn</span>
                      </Button>
                    </div>
                  )}
                </SectionCardBody>
              </SectionCard>
            )}

          <SectionCard>
            <SectionCardHeader>
              <h2 className="text-[14.5px] font-semibold text-[var(--fg)]">
                Phiếu đóng gói
              </h2>
            </SectionCardHeader>
            <SectionCardBody className="space-y-3">
              <CheckboxField
                id={hidePricesId}
                label="Ẩn giá trên phiếu"
                description="Phù hợp với đơn quà tặng không hiển thị giá bán."
                checked={hidePrices}
                onChange={setHidePrices}
              />
              <a
                href={
                  "/api/v1/admin/orders/" +
                  order.id +
                  "/packing-slip?hidePrices=" +
                  hidePrices
                }
                target="_blank"
                rel="noopener noreferrer"
                className={buttonClassName({
                  variant: "outline",
                  size: "md",
                  className: "w-full justify-center"
                })}
              >
                <Printer size={14} aria-hidden="true" />
                <span>In / mở phiếu đóng gói</span>
              </a>
            </SectionCardBody>
          </SectionCard>
        </aside>
      </div>

      <Modal
        open={activeModal === "edit"}
        onOpenChange={open => !open && setActiveModal(null)}
        title={`Chỉnh sửa đơn ${order.code}`}
        subtitle="Cập nhật dòng hàng, địa chỉ giao nhận, giảm giá hoặc phí giao hàng."
        size="2xl"
      >
        {activeModal === "edit" && (
          <EditOrder
            api={api}
            order={order}
            user={user}
            refresh={refresh}
            onClose={() => setActiveModal(null)}
            onSaved={result => {
              setWarnings(result);
              setActiveModal(null);
            }}
          />
        )}
      </Modal>

      <Modal
        open={activeModal === "confirm"}
        onOpenChange={open => !open && setActiveModal(null)}
        title="Xác nhận đơn hàng"
        subtitle={`Chuyển đơn ${order.code} sang trạng thái Đã xác nhận.`}
        size="md"
      >
        {activeModal === "confirm" && (
          <ConfirmOrderForm
            order={order}
            api={api}
            refresh={refresh}
            onClose={() => setActiveModal(null)}
          />
        )}
      </Modal>

      <Modal
        open={activeModal === "cancel"}
        onOpenChange={open => !open && setActiveModal(null)}
        title="Hủy đơn hàng"
        subtitle={`Đơn ${order.code} sẽ chuyển sang trạng thái Đã hủy và hoàn lại tồn kho giữ chỗ (nếu có).`}
        size="md"
      >
        {activeModal === "cancel" && (
          <VersionedAction
            order={order}
            refresh={refresh}
            submit="Xác nhận hủy đơn"
            successMessage={`Đã hủy đơn ${order.code}.`}
            danger
            onClose={() => setActiveModal(null)}
            prepare={(data, rowVersion) => () =>
              api.cancel(order.id, {
                rowVersion,
                reason: readText(data, "reason")
              })
            }
          >
            <Alert
              tone="warn"
              description="Vui lòng ghi rõ lý do hủy để phục vụ đối chiếu và chăm sóc khách hàng."
            />
            <Note label="Lý do hủy đơn" name="reason" required />
          </VersionedAction>
        )}
      </Modal>

      <Modal
        open={activeModal === "extend-payment"}
        onOpenChange={open => !open && setActiveModal(null)}
        title="Gia hạn thanh toán"
        subtitle={`Đơn ${order.code} · Hạn hiện tại ${dateTime(order.paymentDueAt)}`}
        size="md"
      >
        {activeModal === "extend-payment" && (
          <VersionedAction
            order={order}
            refresh={refresh}
            submit="Xác nhận gia hạn"
            successMessage="Đã gia hạn thời gian thanh toán."
            onClose={() => setActiveModal(null)}
            prepare={(data, rowVersion) => {
              const hours = readInteger(readText(data, "hours"), "hours", 1, 72);
              const reason = readText(data, "reason");
              if (reason.length < 3 || reason.length > 500) {
                throw invalidField(
                  "reason",
                  "Lý do gia hạn thanh toán phải từ 3 đến 500 ký tự."
                );
              }
              return () =>
                api.extendPayment(order.id, { rowVersion, hours, reason });
            }}
          >
            <Field
              label="Số giờ gia hạn (1–72)"
              name="hours"
              type="number"
              min={1}
              max={72}
              step={1}
              required
              defaultValue={24}
            />
            <Note label="Lý do gia hạn thanh toán" name="reason" required />
          </VersionedAction>
        )}
      </Modal>

      <Modal
        open={activeModal === "reorder"}
        onOpenChange={open => !open && setActiveModal(null)}
        title="Tạo lại đơn hàng"
        subtitle={`Sao chép dòng hàng và giao nhận từ đơn ${order.code}`}
        size="md"
      >
        {activeModal === "reorder" && (
          <Reorder
            {...props}
            onClose={() => setActiveModal(null)}
          />
        )}
      </Modal>
    </>
  );
}

function ConfirmOrderForm({
  order,
  api,
  refresh,
  onClose
}: {
  order: Order;
  api: OrdersApi;
  refresh: () => Promise<Order>;
  onClose: () => void;
}) {
  const callId = useId();
  const [callConfirmed, setCallConfirmed] = useState(false);

  return (
    <VersionedAction
      order={order}
      refresh={refresh}
      submit="Xác nhận"
      successMessage={`Đã xác nhận đơn ${order.code}.`}
      onClose={onClose}
      prepare={(data, rowVersion) => () =>
        api.confirm(order.id, {
          rowVersion,
          ...(order.paymentMethod === "cod"
            ? {
                callConfirmed,
                callNote: readText(data, "callNote") || undefined
              }
            : {})
        })
      }
    >
      {order.paymentMethod === "cod" ? (
        <div className="space-y-3.5">
          <CheckboxField
            id={callId}
            label="Đã gọi xác nhận với khách"
            checked={callConfirmed}
            onChange={setCallConfirmed}
          />
          <Field label="Ghi chú cuộc gọi" name="callNote" maxLength={500} />
        </div>
      ) : (
        <p className="text-[13px] leading-relaxed text-[var(--muted)]">
          Xác nhận chuyển đơn {order.code} sang trạng thái{" "}
          <strong className="text-[var(--fg)]">Đã xác nhận</strong> để sẵn sàng
          tạo vận đơn.
        </p>
      )}
    </VersionedAction>
  );
}

function VersionedAction({
  order,
  refresh,
  submit,
  successMessage,
  prepare,
  danger,
  onClose,
  children
}: {
  order: Order;
  refresh: () => Promise<Order>;
  submit: string;
  successMessage?: string;
  prepare: (data: FormData, rowVersion: string) => () => Promise<unknown>;
  danger?: boolean;
  onClose?: () => void;
  children?: ReactNode;
}) {
  return (
    <OrderForm
      submit={submit}
      successMessage={successMessage}
      danger={danger}
      onConflict={async () => {
        await refresh();
      }}
      onReconcile={async () => {
        await refresh();
      }}
      onSaved={() => onClose?.()}
      footerExtra={
        onClose ? (
          <Button type="button" variant="outline" size="md" onClick={onClose}>
            Đóng
          </Button>
        ) : undefined
      }
      prepare={data => {
        const send = prepare(data, order.rowVersion);
        return async () => {
          await send();
          void refresh().catch(() => {});
        };
      }}
    >
      {children}
    </OrderForm>
  );
}

const FEE_MODE_OPTIONS: readonly SelectOption[] = [
  { value: "keep", label: "Theo đơn hiện tại" },
  { value: "rule", label: "Tính lại theo cấu hình" },
  { value: "manual", label: "Nhập phí mới" }
];

function EditOrder({
  api,
  order,
  user,
  refresh,
  onSaved,
  onClose
}: OrderPanelProps & {
  onSaved: (warnings: Order["warnings"]) => void;
  onClose: () => void;
}) {
  const [base] = useState(order);
  const [review, setReview] = useState<{
    latest: Order;
    local: OrderSchemas["PatchAdminOrderRequest"];
  }>();
  const [choices, setChoices] = useState<EditChoices>({});
  const submitted = useRef<OrderSchemas["PatchAdminOrderRequest"] | undefined>(
    undefined
  );
  const [lines, setLines] = useState(() => orderLineDrafts(base));
  const [feeMode, setFeeMode] = useState("keep");

  async function reload() {
    const latest = await refresh();
    if (submitted.current) {
      setReview({ latest, local: submitted.current });
      setChoices({});
    }
  }

  const merged =
    review && reconcileOrderEdit(base, review.local, review.latest, choices);
  const unresolved = merged?.conflicts.some(conflict => !choices[conflict.key]);

  function send(body: OrderSchemas["PatchAdminOrderRequest"]) {
    if (body.lines?.length === 0) {
      throw invalidField("lines", "Đơn phải có ít nhất một dòng hàng.");
    }
    return async () => {
      if (Object.keys(body).length === 1) {
        onSaved([]);
        return;
      }
      const saved = await api.patch(order.id, body);
      onSaved(saved.warnings);
      void refresh().catch(() => {});
    };
  }

  return (
    <OrderForm
      submit="Lưu thay đổi đơn"
      successMessage="Đã lưu thay đổi đơn hàng."
      freezeConflict
      disabled={unresolved}
      onConflict={reload}
      onReconcile={reload}
      footerExtra={
        <Button type="button" variant="outline" size="md" onClick={onClose}>
          Hủy
        </Button>
      }
      prepare={data => {
        if (merged) return send(merged.patch);
        const body: OrderSchemas["PatchAdminOrderRequest"] = {
          rowVersion: base.rowVersion
        };
        const originalLines = orderLineDrafts(base);
        if (JSON.stringify(originalLines) !== JSON.stringify(lines)) {
          if (!lines.length) {
            throw invalidField("lines", "Đơn phải có ít nhất một dòng hàng.");
          }
          body.lines = linePayload(lines);
        }
        const shipping = shippingFields(data);
        const original: typeof shipping = {
          receiverName: base.receiverName,
          receiverPhone: base.receiverPhone,
          provinceCode: base.provinceCode,
          addressLine: base.addressLine,
          wardCode: base.wardCode,
          wardNameText: base.wardCode ? null : base.wardName,
          customerNote: base.customerNote
        };
        if (JSON.stringify(shipping) !== JSON.stringify(original)) {
          body.shipping = {};
          if (shipping.receiverName !== original.receiverName) {
            body.shipping.receiverName = shipping.receiverName;
          }
          if (shipping.receiverPhone !== original.receiverPhone) {
            body.shipping.receiverPhone = shipping.receiverPhone;
          }
          if (shipping.addressLine !== original.addressLine) {
            body.shipping.addressLine = shipping.addressLine;
          }
          if (shipping.customerNote !== original.customerNote) {
            body.shipping.customerNote = shipping.customerNote;
          }
          if (
            shipping.provinceCode !== original.provinceCode ||
            shipping.wardCode !== original.wardCode ||
            shipping.wardNameText !== original.wardNameText
          ) {
            body.shipping.provinceCode = shipping.provinceCode;
            body.shipping.wardCode = shipping.wardCode;
            if (!shipping.wardCode) {
              body.shipping.wardNameText = shipping.wardNameText;
            }
          }
        }
        // An emptied field means no discount.
        const discount = optionalInteger(data, "discountVnd") ?? 0;
        const discountNote = readText(data, "discountNote") || null;
        if (discount !== base.discountVnd) {
          body.discountVnd = discount;
        }
        if (discountNote !== base.discountNote) body.discountNote = discountNote;
        if (feeMode === "rule") body.shippingFeeVnd = null;
        if (feeMode === "manual") {
          body.shippingFeeVnd = optionalInteger(data, "shippingFeeVnd");
        }
        const note = readText(data, "internalNote") || null;
        if (note !== base.internalNote) body.internalNote = note;
        if (Object.keys(body).length === 1) {
          throw invalidField("order", "Chưa có thay đổi để lưu.");
        }
        submitted.current = body;
        return send(body);
      }}
    >
      {merged && (
        <section
          aria-label="Đối chiếu thay đổi"
          className="space-y-3 rounded-[var(--radius)] border border-[#f2d080] bg-[var(--warn-bg)]/50 p-4"
        >
          <div>
            <h3 className="text-[14px] font-semibold text-[var(--warn-fg)]">
              Đối chiếu thay đổi
            </h3>
            <p className="text-[12.5px] text-[var(--fg-2)]">
              Đã giữ các thay đổi độc lập trên phiên bản mới. Kiểm tra trước khi
              lưu.
            </p>
          </div>
          {merged.conflicts.map(conflict => (
            <SelectField
              key={conflict.key}
              label={"Xung đột · " + conflict.label}
              value={choices[conflict.key] ?? ""}
              onValueChange={val => {
                const value = val as "local" | "remote" | "";
                setChoices(previous => ({
                  ...previous,
                  [conflict.key]: value || undefined
                }));
              }}
              searchable={false}
              options={[
                { value: "", label: "Chọn giá trị cần giữ" },
                { value: "local", label: "Bản nháp của tôi · " + conflict.local },
                { value: "remote", label: "Phiên bản mới · " + conflict.remote }
              ]}
            />
          ))}
          {merged.patch.lines && (
            <ul className="space-y-1 rounded-[var(--radius-sm)] border border-[var(--border-soft)] bg-[var(--bg)] p-2.5 text-[12.5px]">
              {merged.patch.lines.map(line => (
                <li key={line.variantId} className="font-medium text-[var(--fg)]">
                  {[...review!.latest.lines, ...base.lines].find(
                    item => item.variantId === line.variantId
                  )?.sku ?? line.variantId}{" "}
                  × {line.quantity}
                </li>
              ))}
            </ul>
          )}
        </section>
      )}

      <fieldset className="min-w-0 space-y-5 border-0 p-0" disabled={!!review}>
        <div className="space-y-2">
          <h3 className="text-[14px] font-semibold text-[var(--fg)]">
            Sản phẩm
          </h3>
          <LinesEditor
            api={api}
            lines={lines}
            onChange={next =>
              // Bỏ rồi thêm lại cùng sản phẩm: máy chủ vẫn giữ giá đã chốt, nên màn hình cũng phải hiện giá đó.
              setLines(
                next.map(line =>
                  line.agreed
                    ? line
                    : (orderLineDrafts(base).find(
                        draft => draft.variantId === line.variantId
                      ) ?? line)
                )
              )
            }
            catalog={user.permissions.includes("catalog.read")}
            override={user.permissions.includes("orders.override_price")}
          />
        </div>

        <div className="space-y-2 border-t border-[var(--border-soft)] pt-4">
          <h3 className="text-[14px] font-semibold text-[var(--fg)]">
            Giao nhận
          </h3>
          <ShippingFields order={base} />
        </div>

        <div className="space-y-3 border-t border-[var(--border-soft)] pt-4">
          <h3 className="text-[14px] font-semibold text-[var(--fg)]">
            Giảm giá, phí giao hàng và ghi chú
          </h3>
          <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2">
            <Field
              label="Giảm giá (₫)"
              name="discountVnd"
              type="number"
              min={0}
              step={1}
              defaultValue={base.discountVnd}
            />
            <Field
              label="Lý do giảm giá"
              name="discountNote"
              defaultValue={base.discountNote ?? ""}
              maxLength={500}
            />
            <SelectField
              label="Cách tính phí giao hàng"
              value={feeMode}
              onValueChange={setFeeMode}
              options={FEE_MODE_OPTIONS}
              searchable={false}
            />
            {feeMode === "manual" && (
              <Field
                label="Phí giao hàng mới (₫)"
                name="shippingFeeVnd"
                type="number"
                min={0}
                step={1}
                required
                defaultValue={base.shippingFeeVnd}
              />
            )}
          </div>
          <Note
            label="Ghi chú nội bộ"
            name="internalNote"
            defaultValue={base.internalNote ?? ""}
          />
        </div>
      </fieldset>
    </OrderForm>
  );
}

const REORDER_METHOD_OPTIONS = mapToSelectOptions(
  { cod: paymentMethods.cod, bank_transfer: paymentMethods.bank_transfer },
  { value: "", label: "Giữ phương thức cũ" }
);

function Reorder({
  api,
  order,
  refresh,
  onClose
}: OrderPanelProps & { onClose: () => void }) {
  const { queries } = useAdmin();
  const toast = useToast();
  const router = useRouter();

  return (
    <PersistentOrderForm<OrderSchemas["AdminOrderCreatedView"]>
      scope={api.actorId + ":reorder:" + order.id}
      onReconcile={refresh}
      silentToast
      onSaved={created => {
        void queries.invalidateQueries({ queryKey: ordersKey });
        void queries.invalidateQueries({ queryKey: inventoryKey });
        void queries.invalidateQueries({ queryKey: customersRootKey });
        onClose();
        toast.success("Đã tạo đơn " + created.code);
        router.push("/orders/" + created.id);
      }}
      submit="Tạo đơn mới từ đơn này"
      footerExtra={
        <Button type="button" variant="outline" size="md" onClick={onClose}>
          Đóng
        </Button>
      }
      prepare={data => {
        const method = readText(
          data,
          "paymentMethod"
        ) as OrderSchemas["ReorderAdminOrderRequest"]["paymentMethod"];
        const body: OrderSchemas["ReorderAdminOrderRequest"] = {
          ...(method ? { paymentMethod: method } : {}),
          internalNote: readText(data, "internalNote") || undefined
        };
        const key = crypto.randomUUID();
        return dispatch => api.reorder(order.id, body, key, dispatch);
      }}
    >
      <Alert
        tone="info"
        description="Đơn mới áp dụng giá bán và tồn kho hiện tại của hệ thống."
      />
      <SelectField
        label="Thanh toán đơn mới"
        name="paymentMethod"
        defaultValue=""
        options={REORDER_METHOD_OPTIONS}
        searchable={false}
      />
      <Note label="Ghi chú nội bộ của đơn mới" name="internalNote" />
    </PersistentOrderForm>
  );
}

function Audit({ api, id }: { api: OrdersApi; id: string }) {
  const [page, setPage] = useState(1);
  const audit = useQuery({
    queryKey: [...ordersKey, "audit", id, page],
    queryFn: ({ signal }) => api.audit(id, page, signal),
    staleTime: 15_000,
    refetchOnWindowFocus: false
  });

  return (
    <OrderLoad
      pending={audit.isPending}
      error={audit.error}
      retry={() => void audit.refetch()}
      loadingLabel="Đang tải nhật ký thay đổi…"
    >
      {audit.data && (
        <div className="space-y-3">
          {audit.data.items.length > 0 ? (
            <ol className="space-y-3 border-l-2 border-[var(--border)] pl-3.5">
              {audit.data.items.map(entry => (
                <li key={entry.id} className="space-y-1 text-[12.5px]">
                  <time className="block text-[11.5px] tabular-nums text-[var(--muted)]">
                    {dateTime(entry.occurredAt)}
                  </time>
                  <p className="font-medium text-[var(--fg)]">
                    {entry.actorType === "system" ? "Hệ thống" : "Nhân viên"}{" "}
                    <span className="font-mono text-[11.5px] text-[var(--muted)]">
                      {entry.actorId}
                    </span>{" "}
                    · {entry.action}
                  </p>
                  {entry.changes.length > 0 && (
                    <ul className="space-y-0.5 rounded-[var(--radius-sm)] bg-[var(--canvas)] px-2.5 py-1.5 font-mono text-[11.5px] text-[var(--fg-2)]">
                      {entry.changes.map(change => (
                        <li key={change.field} className="break-all">
                          {change.field} · {change.before ?? "—"} →{" "}
                          {change.after ?? "—"}
                        </li>
                      ))}
                    </ul>
                  )}
                </li>
              ))}
            </ol>
          ) : (
            <p className="text-[13px] text-[var(--muted)]">
              Chưa có bản ghi thay đổi.
            </p>
          )}
          <Pages
            page={Number(audit.data.page)}
            size={Number(audit.data.pageSize)}
            total={Number(audit.data.totalItems)}
            change={setPage}
          />
        </div>
      )}
    </OrderLoad>
  );
}
