"use client";

import { useState } from "react";
import { Feedback } from "../ui";
import type { OrderPanelProps } from "./order-detail";
import { type Order, type OrderSchemas } from "../../lib/orders-api";
import { dateTime, invalidField, label, optionalInteger, paymentMethods, paymentStatuses, readInteger, readText, refundKinds, transactionTime, vietnamNow, vnd } from "../../lib/orders-forms";
import { Field, Action, Note, Options, OrderError, OrderForm, PersistentOrderForm, SelectField, Status } from "./order-ui";

const methods = { bank_transfer: paymentMethods.bank_transfer, cash: paymentMethods.cash };

export function Payments(props: OrderPanelProps) {
  const { api, order, user, refresh } = props;
  const [paymentRevision, setPaymentRevision] = useState(0);
  const [paymentReady, setPaymentReady] = useState(false);
  const [refreshFailure, setRefreshFailure] = useState<unknown>();
  async function refreshAfterPayment() {
    try { await refresh(); setRefreshFailure(undefined); }
    catch (failure) { setRefreshFailure(failure); }
  }
  const writable = !order.isBackfilled && user.permissions.includes("payments.write");
  const owner = user.roles.includes("owner");
  const canRefund = !order.isBackfilled && user.permissions.includes("refunds.write") && order.netPaidVnd > 0;
  const terminalFailure = order.status === "cancelled" || order.status === "delivery_failed";
  const kinds: Partial<typeof refundKinds> = terminalFailure ? { cancellation: refundKinds.cancellation }
    : {
      ...(order.overpaidVnd > 0 ? { overpayment: refundKinds.overpayment } : {}),
      ...(order.status === "delivered" ? { adjustment: refundKinds.adjustment } : {})
    };

  return <section className="panel order-panel">
    <div className="order-heading"><h2>Thanh toán và hoàn tiền</h2><Status value={order.paymentStatus} labels={paymentStatuses} /></div>
    <p>{label(paymentMethods, order.paymentMethod)}</p>
    <dl className="order-totals">
      <div><dt>Đã thu</dt><dd>{vnd(order.paidVnd)}</dd></div>
      <div><dt>Đã hoàn</dt><dd>{vnd(order.refundedVnd)}</dd></div>
      <div><dt>Còn phải thu</dt><dd>{vnd(order.remainingToPayVnd)}</dd></div>
      {order.isOverpaid && <div><dt>Thu thừa</dt><dd>{vnd(order.overpaidVnd)}</dd></div>}
    </dl>
    {writable && <Action title="Ghi nhận thanh toán">
      {!!paymentRevision && <Feedback>Đã ghi nhận khoản thu.</Feedback>}
      <OrderError error={refreshFailure} />
      {Boolean(refreshFailure) && <button className="button secondary" onClick={() => void refreshAfterPayment()}>Tải lại sổ thu</button>}
      <PersistentOrderForm key={paymentRevision} scope={api.actorId + ":payment:" + order.id} onReconcile={refresh}
        onSaved={() => {
          void refreshAfterPayment();
          setPaymentReady(false);
          setPaymentRevision(revision => revision + 1);
        }} submit="Ghi nhận khoản thu" disabled={Boolean(refreshFailure) || (paymentRevision > 0 && !paymentReady)}
        onInputChange={data => setPaymentReady(readText(data, "amount") !== "")} prepare={data => {
        const body: OrderSchemas["RecordOrderPaymentRequest"] = {
          method: readText(data, "method") as keyof typeof methods,
          amountVnd: readInteger(readText(data, "amount"), "amount", 1),
          receivedAt: transactionTime(readText(data, "transactionAt")),
          bankReference: readText(data, "bankReference") || undefined,
          note: readText(data, "note") || undefined
        };
        const key = crypto.randomUUID();
        return dispatch => api.recordPayment(order.id, body, key, dispatch);
      }}>
        <MethodFields amount={paymentRevision === 0 ? order.remainingToPayVnd || undefined : undefined} dateLabel="Thu lúc (giờ Việt Nam)" />
        <Note name="note" label="Ghi chú thu tiền" />
      </PersistentOrderForm>
    </Action>}
    <h3>Sổ thu</h3>
    {order.payments.length ? <ul className="order-list">
      {order.payments.map(payment => <li className="order-ledger-row" key={payment.id}>
        <div><strong>{vnd(payment.amountVnd)} · {label(paymentMethods, payment.method)}</strong>
          <p>{dateTime(payment.receivedAt ?? payment.createdAt)}{payment.bankReference && " · " + payment.bankReference}</p>
          {payment.note && <p>{payment.note}</p>}
          {payment.voidReason && <p>Lý do hủy {payment.voidReason}</p>}</div>
        <Status value={payment.status} labels={paymentStatuses} />
        {canVoid(order, payment, owner) && <Action title="Hủy khoản thu">
          <OrderForm submit="Xác nhận hủy khoản thu" danger onReconcile={async () => { await refresh(); }} prepare={data => {
            const reason = readText(data, "reason");
            return async () => { await api.voidPayment(payment.id, { reason }); void refresh().catch(() => {}); };
          }}><Note label="Lý do hủy khoản thu" name="reason" required /></OrderForm>
        </Action>}
      </li>)}
    </ul> : <p>Chưa có khoản thu.</p>}
    <h3>Sổ hoàn tiền</h3>
    {order.refunds.length ? <ul className="order-list">
      {order.refunds.map(refund => <li className="order-ledger-row" key={refund.id}>
        <div><strong>{vnd(refund.amountVnd)} · {label(refundKinds, refund.kind)}</strong>
          <p>{dateTime(refund.refundedAt)} · {label(paymentMethods, refund.method)}{refund.bankReference && " · " + refund.bankReference}</p>
          <p>{refund.reason}</p></div>
        {refund.shippingAmountVnd > 0 && <span>Phí giao hàng {vnd(refund.shippingAmountVnd)}</span>}
      </li>)}
    </ul> : <p>Chưa có khoản hoàn.</p>}
    {canRefund && Object.keys(kinds).length > 0 && <Action title="Ghi nhận hoàn tiền">
      <RefundForm {...props} kinds={kinds} />
    </Action>}
  </section>;
}

function canVoid(order: Order, payment: Order["payments"][number], owner: boolean) {
  return owner && !order.isBackfilled && payment.status !== "voided" && !payment.codSettlementId
    && (payment.status !== "confirmed" || order.netPaidVnd >= payment.amountVnd);
}

function MethodFields({ amount, max, dateLabel }: { amount?: number; max?: number; dateLabel: string }) {
  return <div className="order-grid">
    <SelectField label="Cách giao dịch" name="method"><Options labels={methods} /></SelectField>
    <Field label="Số tiền (₫)" name="amount" type="number" min={1} max={max} step={1} required defaultValue={amount} />
    <Field label={dateLabel} name="transactionAt" type="datetime-local" max={vietnamNow()} hint="Để trống để dùng thời điểm gửi." />
    <Field label="Mã giao dịch ngân hàng" name="bankReference" maxLength={200} />
  </div>;
}

export function RefundForm({ api, order, refresh, kinds, returnRequestId, afterSave }: OrderPanelProps & {
  kinds: Partial<typeof refundKinds>; returnRequestId?: string; afterSave?: () => void;
}) {
  type Kind = OrderSchemas["CreateOrderRefundRequest"]["kind"];
  const kindList = Object.keys(kinds) as Kind[];
  const [selection, setSelection] = useState<Kind | undefined>(kindList[0]);
  const kind = selection && kindList.includes(selection) ? selection : kindList[0];
  const max = kind === "overpayment" ? Math.min(order.netPaidVnd, order.overpaidVnd) : order.netPaidVnd;
  const shipping = kind === "return" || kind === "adjustment";

  return <PersistentOrderForm scope={api.actorId + ":refund:" + order.id + (returnRequestId ? ":" + returnRequestId : "")}
    onReconcile={refresh} onSaved={() => { afterSave?.(); void refresh().catch(() => {}); }} submit="Ghi nhận khoản hoàn" danger disabled={!kind || max <= 0} prepare={data => {
    if (!kind) throw invalidField("kind", "Chọn loại hoàn tiền.");
    const amountVnd = readInteger(readText(data, "amount"), "amount", 1, max);
    const shippingAmountVnd = shipping ? optionalInteger(data, "shippingAmount") ?? 0 : 0;
    if (shippingAmountVnd > amountVnd) throw invalidField("shippingAmount", "Phí giao hàng hoàn lại không thể vượt tổng khoản hoàn.");
    const body: OrderSchemas["CreateOrderRefundRequest"] = {
      kind, amountVnd, shippingAmountVnd, returnRequestId,
      method: readText(data, "method") as keyof typeof methods,
      refundedAt: transactionTime(readText(data, "transactionAt")), bankReference: readText(data, "bankReference") || undefined,
      reason: readText(data, "reason")
    };
    const key = crypto.randomUUID();
    return dispatch => api.refund(order.id, body, key, dispatch);
  }}>
    {returnRequestId ? <p>{refundKinds.return}</p> : <SelectField label="Loại hoàn tiền" value={kind}
      onChange={event => setSelection(event.target.value as Kind)}><Options labels={kinds as Record<string, string>} /></SelectField>}
    <MethodFields max={max} dateLabel="Hoàn lúc (giờ Việt Nam)" />
    {shipping && <Field label="Phần hoàn phí giao hàng (₫)" name="shippingAmount" type="number" min={0} max={order.shippingFeeVnd} step={1}
      hint="Hệ thống xác nhận phần phí giao hàng đủ điều kiện và giới hạn hoàn tích lũy." />}
    <Note name="reason" label="Lý do hoàn tiền" required />
  </PersistentOrderForm>;
}
