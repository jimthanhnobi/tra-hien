"use client";

import { useState } from "react";
import Link from "next/link";
import { Banknote, Ban, Plus, RefreshCw, RotateCcw } from "lucide-react";
import type { Order, OrderSchemas } from "../../lib/orders-api";
import {
  dateTime,
  invalidField,
  label,
  optionalInteger,
  paymentMethods,
  readInteger,
  readText,
  refundKinds,
  transactionTime,
  vietnamNow,
  vnd
} from "../../lib/orders-forms";
import {
  Alert,
  Badge,
  Button,
  CopyableText,
  Modal,
  PAYMENT_STATUS_BADGE,
  SectionCard,
  SectionCardBody,
  SectionCardHeader,
  buttonClassName,
  useToast
} from "../ui/index";
import type { OrderPanelProps } from "./order-detail";
import {
  DateTimeField,
  Field,
  Note,
  OrderError,
  OrderForm,
  OrderStatusBadge,
  PersistentOrderForm,
  SelectField,
  mapToSelectOptions,
  usePendingOrderAttempt
} from "./order-ui";

const methods = {
  bank_transfer: paymentMethods.bank_transfer,
  cash: paymentMethods.cash
};
const METHOD_OPTIONS = mapToSelectOptions(methods);

export function Payments(props: OrderPanelProps) {
  const { api, order, user, refresh } = props;
  const toast = useToast();
  const [paymentRevision, setPaymentRevision] = useState(0);
  const [paymentReady, setPaymentReady] = useState(false);
  const [refreshFailure, setRefreshFailure] = useState<unknown>();
  const [recordModalOpen, setRecordModalOpen] = useState(false);
  const [refundModalOpen, setRefundModalOpen] = useState(false);
  const [voidTarget, setVoidTarget] = useState<Order["payments"][number]>();

  const paymentScope = api.actorId + ":payment:" + order.id;
  const refundScope = api.actorId + ":refund:" + order.id;
  const pendingPayment = usePendingOrderAttempt(paymentScope);
  const pendingRefund = usePendingOrderAttempt(refundScope);
  const hasPendingPayment =
    Boolean(pendingPayment) && pendingPayment?.phase !== "rejected";
  const hasPendingRefund =
    Boolean(pendingRefund) && pendingRefund?.phase !== "rejected";

  async function refreshAfterPayment() {
    try {
      await refresh();
      setRefreshFailure(undefined);
    } catch (failure) {
      setRefreshFailure(failure);
    }
  }

  const writable = !order.isBackfilled && user.permissions.includes("payments.write");
  const owner = user.roles.includes("owner");
  const canRefund =
    !order.isBackfilled &&
    user.permissions.includes("refunds.write") &&
    order.netPaidVnd > 0;
  // The carrier's money for this order arrives through reconciliation; typing it in here as well counts it twice.
  const awaitingCodVnd = order.payments
    .filter(payment => payment.method === "cod" && payment.status === "awaiting_settlement")
    .reduce((total, payment) => total + payment.amountVnd, 0);
  const terminalFailure =
    order.status === "cancelled" || order.status === "delivery_failed";
  const kinds: Partial<typeof refundKinds> = terminalFailure
    ? { cancellation: refundKinds.cancellation }
    : {
        ...(order.overpaidVnd > 0
          ? { overpayment: refundKinds.overpayment }
          : {}),
        ...(order.status === "delivered"
          ? { adjustment: refundKinds.adjustment }
          : {})
      };

  const canOpenRefund = (canRefund && Object.keys(kinds).length > 0) || hasPendingRefund;

  return (
    <SectionCard id="order-payments" className="scroll-mt-28">
      <SectionCardHeader>
        <div className="flex flex-wrap items-center gap-2">
          <h2 className="text-[15px] font-semibold text-[var(--fg)]">
            Thanh toán và hoàn tiền
          </h2>
          <OrderStatusBadge
            value={order.paymentStatus}
            map={PAYMENT_STATUS_BADGE}
          />
          <Badge tone="neu">{label(paymentMethods, order.paymentMethod)}</Badge>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {(writable || hasPendingPayment) && (
            <Button
              type="button"
              variant={hasPendingPayment ? "danger" : "outline"}
              size="sm"
              onClick={() => setRecordModalOpen(true)}
            >
              <Plus size={14} aria-hidden="true" />
              <span>
                {hasPendingPayment
                  ? "Đối chiếu khoản thu"
                  : "Ghi nhận thanh toán"}
              </span>
            </Button>
          )}
          {canOpenRefund && (
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => setRefundModalOpen(true)}
            >
              <RotateCcw size={14} aria-hidden="true" />
              <span>
                {hasPendingRefund
                  ? "Đối chiếu khoản hoàn"
                  : "Ghi nhận hoàn tiền"}
              </span>
            </Button>
          )}
        </div>
      </SectionCardHeader>

      <SectionCardBody className="space-y-5">
        {hasPendingPayment && (
          <Alert
            tone="warn"
            title="Có yêu cầu ghi nhận thanh toán chưa rõ kết quả"
            description="Mở hộp thoại Ghi nhận thanh toán để thử lại hoặc đối chiếu trước khi tạo khoản thu mới."
            action={
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => setRecordModalOpen(true)}
              >
                Mở hộp thoại
              </Button>
            }
          />
        )}

        {hasPendingRefund && (
          <Alert
            tone="warn"
            title="Có yêu cầu hoàn tiền chưa rõ kết quả"
            description="Mở hộp thoại Ghi nhận hoàn tiền để thử lại hoặc đối chiếu trước khi tạo khoản hoàn mới."
            action={
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => setRefundModalOpen(true)}
              >
                Mở hộp thoại
              </Button>
            }
          />
        )}

        {Boolean(refreshFailure) && (
          <div className="space-y-2">
            <OrderError error={refreshFailure} />
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => void refreshAfterPayment()}
            >
              <RefreshCw size={14} aria-hidden="true" />
              <span>Tải lại sổ thu</span>
            </Button>
          </div>
        )}

        <dl className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          <div className="rounded-[var(--radius)] border border-[var(--border-soft)] bg-[var(--canvas)] p-3">
            <dt className="text-[12px] text-[var(--muted)]">Đã thu</dt>
            <dd className="mt-0.5 text-[15px] font-semibold tabular-nums text-[var(--fg)]">
              {vnd(order.paidVnd)}
            </dd>
          </div>
          <div className="rounded-[var(--radius)] border border-[var(--border-soft)] bg-[var(--canvas)] p-3">
            <dt className="text-[12px] text-[var(--muted)]">Đã hoàn</dt>
            <dd className="mt-0.5 text-[15px] font-semibold tabular-nums text-[var(--fg)]">
              {vnd(order.refundedVnd)}
            </dd>
          </div>
          <div className="rounded-[var(--radius)] border border-[var(--border-soft)] bg-[var(--canvas)] p-3">
            <dt className="text-[12px] text-[var(--muted)]">Còn phải thu</dt>
            <dd className="mt-0.5 text-[15px] font-semibold tabular-nums text-[var(--primary-ink)]">
              {vnd(order.remainingToPayVnd)}
            </dd>
          </div>
          {order.isOverpaid && (
            <div className="rounded-[var(--radius)] border border-[#f2d080] bg-[var(--warn-bg)]/60 p-3">
              <dt className="text-[12px] text-[var(--warn-fg)]">Thu thừa</dt>
              <dd className="mt-0.5 text-[15px] font-semibold tabular-nums text-[var(--warn-fg)]">
                {vnd(order.overpaidVnd)}
              </dd>
            </div>
          )}
        </dl>

        <div className="space-y-2.5">
          <div className="flex items-center gap-2">
            <Banknote size={15} aria-hidden="true" className="text-[var(--muted)]" />
            <h3 className="text-[13.5px] font-semibold text-[var(--fg)]">
              Sổ thu ({order.payments.length})
            </h3>
          </div>

          {order.payments.length > 0 ? (
            <ul className="divide-y divide-[var(--border-soft)] rounded-[var(--radius)] border border-[var(--border-soft)]">
              {order.payments.map(payment => (
                <li
                  key={payment.id}
                  className="flex flex-col gap-2.5 p-3 sm:flex-row sm:items-start sm:justify-between"
                >
                  <div className="min-w-0 space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <strong className="text-[13.5px] font-semibold tabular-nums text-[var(--fg)]">
                        {vnd(payment.amountVnd)}
                      </strong>
                      <span className="text-[12.5px] text-[var(--fg-2)]">
                        · {label(paymentMethods, payment.method)}
                      </span>
                      <OrderStatusBadge
                        value={payment.status}
                        map={PAYMENT_STATUS_BADGE}
                      />
                    </div>
                    <div className="flex flex-wrap items-center gap-2 text-[12px] text-[var(--muted)]">
                      <span className="tabular-nums">
                        {dateTime(payment.receivedAt ?? payment.createdAt)}
                      </span>
                      {payment.bankReference && (
                        <CopyableText
                          variant="code-badge"
                          size="xs"
                          value={payment.bankReference}
                          label="mã giao dịch"
                        />
                      )}
                    </div>
                    {payment.note && (
                      <p className="text-[12.5px] text-[var(--fg-2)]">
                        {payment.note}
                      </p>
                    )}
                    {payment.voidReason && (
                      <p className="text-[12.5px] text-[var(--bad-fg)]">
                        Lý do hủy: {payment.voidReason}
                      </p>
                    )}
                  </div>

                  {canVoid(order, payment, owner) && (
                    <div className="shrink-0">
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        onClick={() => setVoidTarget(payment)}
                      >
                        <Ban size={13} aria-hidden="true" />
                        <span>Hủy khoản thu</span>
                      </Button>
                    </div>
                  )}
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-[13px] text-[var(--muted)]">Chưa có khoản thu.</p>
          )}
        </div>

        <div className="space-y-2.5">
          <div className="flex items-center gap-2">
            <RotateCcw size={15} aria-hidden="true" className="text-[var(--muted)]" />
            <h3 className="text-[13.5px] font-semibold text-[var(--fg)]">
              Sổ hoàn tiền ({order.refunds.length})
            </h3>
          </div>

          {order.refunds.length > 0 ? (
            <ul className="divide-y divide-[var(--border-soft)] rounded-[var(--radius)] border border-[var(--border-soft)]">
              {order.refunds.map(refund => (
                <li
                  key={refund.id}
                  className="flex flex-col gap-2 p-3 sm:flex-row sm:items-start sm:justify-between"
                >
                  <div className="min-w-0 space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <strong className="text-[13.5px] font-semibold tabular-nums text-[var(--fg)]">
                        {vnd(refund.amountVnd)}
                      </strong>
                      <span className="text-[12.5px] text-[var(--fg-2)]">
                        · {label(refundKinds, refund.kind)}
                      </span>
                    </div>
                    <div className="flex flex-wrap items-center gap-2 text-[12px] text-[var(--muted)]">
                      <span className="tabular-nums">
                        {dateTime(refund.refundedAt)} ·{" "}
                        {label(paymentMethods, refund.method)}
                      </span>
                      {refund.bankReference && (
                        <CopyableText
                          variant="code-badge"
                          size="xs"
                          value={refund.bankReference}
                          label="mã giao dịch hoàn"
                        />
                      )}
                    </div>
                    <p className="text-[12.5px] text-[var(--fg-2)]">
                      {refund.reason}
                    </p>
                  </div>
                  {refund.shippingAmountVnd > 0 && (
                    <Badge tone="neu" className="shrink-0">
                      Phí giao hàng: {vnd(refund.shippingAmountVnd)}
                    </Badge>
                  )}
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-[13px] text-[var(--muted)]">
              Chưa có khoản hoàn.
            </p>
          )}
        </div>
      </SectionCardBody>

      <Modal
        open={recordModalOpen}
        onOpenChange={setRecordModalOpen}
        title="Ghi nhận thanh toán"
        subtitle={`Đơn ${order.code} · Còn phải thu ${vnd(order.remainingToPayVnd)}`}
        size="lg"
      >
        <div className="space-y-4">
          <OrderError error={refreshFailure} />
          {Boolean(refreshFailure) && (
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => void refreshAfterPayment()}
            >
              Tải lại sổ thu
            </Button>
          )}

          {awaitingCodVnd > 0 && (
            <Alert
              tone="warn"
              role="alert"
              title={`Đơn này đang chờ hãng vận chuyển trả ${vnd(awaitingCodVnd)} tiền COD`}
              description="Hãng đã trả tiền thì ghi ở màn Đối soát, đừng ghi ở đây kẻo tính hai lần. Chỉ ghi ở đây khi khách trả thẳng cho shop, rồi nhờ chủ shop hủy khoản COD đang chờ."
              action={
                <Link
                  href="/orders/settlements?type=cod"
                  className={buttonClassName({ variant: "outline", size: "sm" })}
                >
                  Mở màn Đối soát
                </Link>
              }
            />
          )}

          <PersistentOrderForm
            key={paymentRevision}
            scope={paymentScope}
            onReconcile={refresh}
            silentToast
            onSaved={() => {
              void refreshAfterPayment();
              setPaymentReady(false);
              setPaymentRevision(revision => revision + 1);
              setRecordModalOpen(false);
              toast.success("Đã ghi nhận khoản thu.");
            }}
            submit="Ghi nhận khoản thu"
            disabled={
              Boolean(refreshFailure) || (paymentRevision > 0 && !paymentReady)
            }
            onInputChange={data =>
              setPaymentReady(readText(data, "amount") !== "")
            }
            footerExtra={
              <Button
                type="button"
                variant="outline"
                size="md"
                onClick={() => setRecordModalOpen(false)}
              >
                Đóng
              </Button>
            }
            prepare={data => {
              const body: OrderSchemas["RecordOrderPaymentRequest"] = {
                method: readText(data, "method") as keyof typeof methods,
                amountVnd: readInteger(readText(data, "amount"), "amount", 1),
                receivedAt: transactionTime(readText(data, "transactionAt")),
                bankReference: readText(data, "bankReference") || undefined,
                note: readText(data, "note") || undefined
              };
              const key = crypto.randomUUID();
              return dispatch => api.recordPayment(order.id, body, key, dispatch);
            }}
          >
            <MethodFields
              amount={
                paymentRevision === 0 && awaitingCodVnd === 0
                  ? order.remainingToPayVnd || undefined
                  : undefined
              }
              dateLabel="Thu lúc (giờ Việt Nam)"
            />
            <Note name="note" label="Ghi chú thu tiền" />
          </PersistentOrderForm>
        </div>
      </Modal>

      <Modal
        open={refundModalOpen}
        onOpenChange={setRefundModalOpen}
        title="Ghi nhận hoàn tiền"
        subtitle={`Đơn ${order.code} · Đã thu ròng ${vnd(order.netPaidVnd)}`}
        size="lg"
      >
        <RefundForm
          {...props}
          kinds={kinds}
          onClose={() => setRefundModalOpen(false)}
          afterSave={() => {
            setRefundModalOpen(false);
          }}
        />
      </Modal>

      <Modal
        open={Boolean(voidTarget)}
        onOpenChange={open => {
          if (!open) setVoidTarget(undefined);
        }}
        title="Hủy khoản thu"
        subtitle={
          voidTarget
            ? `Khoản thu ${vnd(voidTarget.amountVnd)} · ${label(paymentMethods, voidTarget.method)}`
            : undefined
        }
        size="md"
      >
        {voidTarget && (
          <OrderForm
            submit="Xác nhận hủy khoản thu"
            danger
            successMessage="Đã hủy khoản thu."
            onReconcile={async () => {
              await refresh();
            }}
            onSaved={() => {
              setVoidTarget(undefined);
            }}
            footerExtra={
              <Button
                type="button"
                variant="outline"
                size="md"
                onClick={() => setVoidTarget(undefined)}
              >
                Đóng
              </Button>
            }
            prepare={data => {
              const reason = readText(data, "reason");
              return async () => {
                await api.voidPayment(voidTarget.id, { reason });
                void refresh().catch(() => {});
              };
            }}
          >
            <Alert
              tone="warn"
              description="Thao tác hủy khoản thu sẽ cập nhật lại số tiền đã thu và trạng thái thanh toán của đơn."
            />
            <Note label="Lý do hủy khoản thu" name="reason" required />
          </OrderForm>
        )}
      </Modal>
    </SectionCard>
  );
}

function canVoid(
  order: Order,
  payment: Order["payments"][number],
  owner: boolean
) {
  return (
    owner &&
    !order.isBackfilled &&
    payment.status !== "voided" &&
    !payment.codSettlementId &&
    (payment.status !== "confirmed" || order.netPaidVnd >= payment.amountVnd)
  );
}

function MethodFields({
  amount,
  max,
  dateLabel
}: {
  amount?: number;
  max?: number;
  dateLabel: string;
}) {
  return (
    <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2">
      <SelectField
        label="Cách giao dịch"
        name="method"
        defaultValue="bank_transfer"
        options={METHOD_OPTIONS}
        searchable={false}
      />
      <Field
        label="Số tiền (₫)"
        name="amount"
        type="number"
        min={1}
        max={max}
        step={1}
        required
        defaultValue={amount}
      />
      <DateTimeField
        label={dateLabel}
        name="transactionAt"
        max={vietnamNow()}
        clearable
        hint="Để trống để dùng thời điểm gửi."
      />
      <Field
        label="Mã giao dịch ngân hàng"
        name="bankReference"
        maxLength={128}
      />
    </div>
  );
}

export function RefundForm({
  api,
  order,
  refresh,
  kinds,
  returnRequestId,
  afterSave,
  onClose
}: OrderPanelProps & {
  kinds: Partial<typeof refundKinds>;
  returnRequestId?: string;
  afterSave?: () => void;
  onClose?: () => void;
}) {
  type Kind = OrderSchemas["CreateOrderRefundRequest"]["kind"];
  const kindList = Object.keys(kinds) as Kind[];
  const [selection, setSelection] = useState<Kind | undefined>(kindList[0]);
  const kind =
    selection && kindList.includes(selection) ? selection : kindList[0];
  const max =
    kind === "overpayment"
      ? Math.min(order.netPaidVnd, order.overpaidVnd)
      : order.netPaidVnd;
  const shipping = kind === "return" || kind === "adjustment";
  const kindOptions = mapToSelectOptions(kinds as Record<string, string>);

  return (
    <PersistentOrderForm
      scope={
        api.actorId +
        ":refund:" +
        order.id +
        (returnRequestId ? ":" + returnRequestId : "")
      }
      onReconcile={refresh}
      successMessage="Đã ghi nhận khoản hoàn."
      onSaved={() => {
        afterSave?.();
        void refresh().catch(() => {});
      }}
      submit="Ghi nhận khoản hoàn"
      danger
      disabled={!kind || max <= 0}
      footerExtra={
        onClose ? (
          <Button type="button" variant="outline" size="md" onClick={onClose}>
            Đóng
          </Button>
        ) : undefined
      }
      prepare={data => {
        if (!kind) throw invalidField("kind", "Chọn loại hoàn tiền.");
        const amountVnd = readInteger(readText(data, "amount"), "amount", 1, max);
        const shippingAmountVnd = shipping
          ? (optionalInteger(data, "shippingAmount") ?? 0)
          : 0;
        if (shippingAmountVnd > amountVnd) {
          throw invalidField(
            "shippingAmount",
            "Phí giao hàng hoàn lại không thể vượt tổng khoản hoàn."
          );
        }
        const body: OrderSchemas["CreateOrderRefundRequest"] = {
          kind,
          amountVnd,
          shippingAmountVnd,
          returnRequestId,
          method: readText(data, "method") as keyof typeof methods,
          refundedAt: transactionTime(readText(data, "transactionAt")),
          bankReference: readText(data, "bankReference") || undefined,
          reason: readText(data, "reason")
        };
        const key = crypto.randomUUID();
        return dispatch => api.refund(order.id, body, key, dispatch);
      }}
    >
      {returnRequestId ? (
        <div className="rounded-[var(--radius-sm)] border border-[var(--border-soft)] bg-[var(--canvas)] px-3 py-2 text-[13px] font-medium text-[var(--fg)]">
          Loại hoàn tiền: {refundKinds.return}
        </div>
      ) : (
        <SelectField
          label="Loại hoàn tiền"
          value={kind ?? ""}
          onValueChange={val => setSelection(val as Kind)}
          options={kindOptions}
          searchable={false}
        />
      )}
      <MethodFields max={max} dateLabel="Hoàn lúc (giờ Việt Nam)" />
      {shipping && (
        <Field
          label="Phần hoàn phí giao hàng (₫)"
          name="shippingAmount"
          type="number"
          min={0}
          max={order.shippingFeeVnd}
          step={1}
          hint="Hệ thống xác nhận phần phí giao hàng đủ điều kiện và giới hạn hoàn tích lũy."
        />
      )}
      <Note name="reason" label="Lý do hoàn tiền" required />
    </PersistentOrderForm>
  );
}
