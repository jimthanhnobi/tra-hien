"use client";

import { useState } from "react";
function Search({ className }: { className?: string; "aria-hidden"?: boolean | "true" | "false" }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className={className} aria-hidden="true">
      <circle cx="11" cy="11" r="8" />
      <path d="m21 21-4.3-4.3" />
    </svg>
  );
}
import { StoreApiError, storeApi, type StoreOrderLookupView } from "@/lib/browser-api";
import {
  formatDateTimeVn,
  formatVnd,
  paymentMethodLabel,
  paymentStatusLabel,
  shipmentStatusLabel
} from "@/lib/format";
import { ConfirmDialog } from "@/components/confirm-dialog";
import { VietQrCard } from "@/components/vietqr-card";

export function OrderLookupClient({ initialCode = "" }: { initialCode?: string }) {
  const [code, setCode] = useState(initialCode);
  const [phone, setPhone] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [order, setOrder] = useState<StoreOrderLookupView | null>(null);

  const [cancelReason, setCancelReason] = useState("");
  const [cancelling, setCancelling] = useState(false);
  const [cancelMessage, setCancelMessage] = useState<string | null>(null);
  const [confirmingCancel, setConfirmingCancel] = useState(false);

  async function handleLookup(event: React.FormEvent) {
    event.preventDefault();
    setError(null);
    setCancelMessage(null);
    if (!code.trim() || !phone.trim()) {
      setError("Vui lòng nhập đầy đủ mã đơn hàng và số điện thoại đặt hàng hoặc người nhận.");
      return;
    }
    setLoading(true);
    try {
      const result = await storeApi.lookupOrder(code.trim(), phone.trim());
      setOrder(result);
    } catch (err) {
      setOrder(null);
      setError(
        err instanceof StoreApiError
          ? err.status === 404
            ? "Không tìm thấy đơn hàng khớp với mã đơn và số điện thoại đã nhập."
            : err.message
          : "Không thể tra cứu đơn hàng lúc này."
      );
    } finally {
      setLoading(false);
    }
  }

  async function handleCancelOrder() {
    if (!order || !order.canCancel) return;
    setCancelling(true);
    setError(null);
    setCancelMessage(null);
    try {
      const updated = await storeApi.cancelLookupOrder(
        order.orderCode,
        phone.trim(),
        cancelReason
      );
      setOrder(updated);
      setCancelReason("");
      setCancelMessage("Đơn hàng đã được hủy thành công.");
    } catch (err) {
      setError(err instanceof StoreApiError ? err.message : "Mất kết nối khi hủy đơn, chưa rõ đơn đã hủy hay chưa. Vui lòng tra cứu lại để xem trạng thái đơn.");
    } finally {
      setCancelling(false);
      setConfirmingCancel(false);
    }
  }

  return (
    <div className="mx-auto max-w-3xl space-y-6">
      <form
        onSubmit={handleLookup}
        className="space-y-4 rounded-none border border-[#EAEAEA] bg-white p-6"
        noValidate
      >
        <p className="text-sm text-[#474747]">
          Nhập mã đơn hàng và số điện thoại đặt hàng (hoặc số điện thoại người nhận) để xem trạng thái đơn. Thông tin cá nhân luôn được ẩn bớt để bảo vệ quyền riêng tư.
        </p>

        <div className="grid gap-4 sm:grid-cols-2">
          <div>
            <label htmlFor="lookup-code" className="block text-sm font-medium text-[#0A0A0A]">
              Mã đơn hàng *
            </label>
            <input
              id="lookup-code"
              type="text"
              required
              placeholder="Ví dụ: TP261205K7QM"
              value={code}
              onChange={(e) => setCode(e.target.value)}
              className="mt-1 w-full rounded-[2px] border border-[#CCCCCC] bg-white px-3 py-2 font-mono text-sm text-[#0A0A0A] focus:border-[#3B1F11] focus-visible:outline-2 focus-visible:outline-[var(--tea-btn)]"
            />
          </div>
          <div>
            <label htmlFor="lookup-phone" className="block text-sm font-medium text-[#0A0A0A]">
              Số điện thoại *
            </label>
            <input
              id="lookup-phone"
              autoComplete="tel"
              type="tel"
              required
              placeholder="09xxxxxxxx"
              value={phone}
              onChange={(e) => setPhone(e.target.value)}
              className="mt-1 w-full rounded-[2px] border border-[#CCCCCC] bg-white px-3 py-2 text-sm text-[#0A0A0A] focus:border-[#3B1F11] focus-visible:outline-2 focus-visible:outline-[var(--tea-btn)]"
            />
          </div>
        </div>

        <button
          type="submit"
          disabled={loading}
          data-testid="lookup-submit-btn"
          className="inline-flex items-center gap-2 rounded-[2px] bg-[#3B1F11] px-5 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-[#522C19] focus-visible:outline-2 focus-visible:outline-[var(--tea-btn)] disabled:opacity-50"
        >
          <Search className="h-4 w-4" aria-hidden="true" />
          {loading ? "Đang tra cứu..." : "Tra cứu đơn hàng"}
        </button>

        {error ? (
          <p
            role="alert"
            data-testid="lookup-error"
            className="rounded-[2px] border border-[var(--bad-fg)]/30 bg-[var(--bad-bg)] p-3 text-sm text-[var(--bad-fg)]"
          >
            {error}
          </p>
        ) : null}

        {cancelMessage ? (
          <p
            role="status"
            data-testid="lookup-cancel-success"
            className="rounded-[2px] border border-[var(--ok-fg)]/30 bg-[var(--ok-bg)] p-3 text-sm text-[var(--ok-fg)]"
          >
            {cancelMessage}
          </p>
        ) : null}
      </form>

      {order ? (
        <div className="space-y-6" data-testid="lookup-order-result">
          <section className="space-y-5 rounded-none border border-[#EAEAEA] bg-white p-6">
            <div className="flex flex-wrap items-start justify-between gap-3 border-b border-[#EAEAEA] pb-4">
              <div className="min-w-0">
                <p className="text-xs text-[#474747]">Mã đơn hàng</p>
                <h2 className="break-all font-mono text-xl font-bold text-[#0A0A0A]">{order.orderCode}</h2>
                <p className="mt-1 text-xs text-[#474747]">
                  Đặt lúc {formatDateTimeVn(order.placedAt)}
                </p>
              </div>
              <div className="text-left sm:text-right">
                <span
                  data-testid="lookup-status-label"
                  className="inline-block rounded-[2px] border border-[var(--info-fg)]/25 bg-[var(--info-bg)] px-3 py-1 text-sm font-semibold text-[var(--info-fg)]"
                >
                  {order.statusLabel}
                </span>
                <p className="mt-1 text-xs text-[#474747]">
                  {paymentMethodLabel(order.paymentMethod)} · {paymentStatusLabel(order.paymentStatus)}
                </p>
              </div>
            </div>

            <div className="grid gap-4 text-sm sm:grid-cols-2">
              <div className="rounded-none border border-[#EAEAEA] bg-[#F7F7F7] p-4">
                <h3 className="text-xs font-semibold uppercase tracking-wider text-[#474747]">
                  Người đặt (đã ẩn bớt)
                </h3>
                <p className="mt-1 break-words font-medium text-[#0A0A0A]">{order.contactNameMasked}</p>
                <p className="text-[#474747]">{order.contactPhoneMasked}</p>
              </div>
              <div className="rounded-none border border-[#EAEAEA] bg-[#F7F7F7] p-4">
                <h3 className="text-xs font-semibold uppercase tracking-wider text-[#474747]">
                  Giao tới (đã ẩn bớt)
                </h3>
                <p className="mt-1 break-words font-medium text-[#0A0A0A]">
                  {order.shipping.receiverNameMasked} · {order.shipping.receiverPhoneMasked}
                </p>
                <p className="break-words text-[#474747]">
                  {order.shipping.wardName}, {order.shipping.provinceName}
                </p>
              </div>
            </div>

            <div>
              <h3 className="text-sm font-bold text-[#0A0A0A]">Chi tiết sản phẩm</h3>
              <ul className="mt-2 divide-y divide-[#EAEAEA] text-sm">
                {order.lines.map((line) => (
                  <li key={`${line.sku}-${line.productName}`} className="flex justify-between gap-4 py-2.5">
                    <div className="min-w-0">
                      <p className="font-medium text-[#0A0A0A]">{line.productName}</p>
                      <p className="text-xs text-[#474747]">
                        {line.variantName ? `${line.variantName} · ` : ""}
                        <span className="font-mono">{line.sku}</span> × {line.quantity}
                      </p>
                    </div>
                    <span className="shrink-0 font-bold text-[#DF0000]">{formatVnd(line.lineTotalVnd)}</span>
                  </li>
                ))}
              </ul>
            </div>

            <dl className="space-y-1.5 border-t border-[#EAEAEA] pt-4 text-sm">
              <div className="flex justify-between gap-2">
                <dt className="text-[#474747]">Tiền hàng</dt>
                <dd className="text-[#0A0A0A]">{formatVnd(order.subtotalVnd)}</dd>
              </div>
              {order.discountVnd > 0 ? (
                <div className="flex justify-between gap-2 text-[var(--ok-fg)]">
                  <dt>Giảm giá</dt>
                  <dd>−{formatVnd(order.discountVnd)}</dd>
                </div>
              ) : null}
              <div className="flex justify-between gap-2">
                <dt className="text-[#474747]">Phí vận chuyển</dt>
                <dd className="text-[#0A0A0A]">{order.shippingFeeVnd === 0 ? "Miễn phí" : formatVnd(order.shippingFeeVnd)}</dd>
              </div>
              <div className="flex justify-between gap-2 border-t border-[#EAEAEA] pt-2 text-base font-bold text-[#DF0000]">
                <dt className="text-[#0A0A0A]">Tổng cộng</dt>
                <dd>{formatVnd(order.totalVnd)}</dd>
              </div>
              <div className="flex justify-between gap-2 text-xs text-[#474747]">
                <dt>Đã thanh toán / Còn lại</dt>
                <dd>
                  {formatVnd(order.paidVnd)} / {formatVnd(order.remainingVnd)}
                </dd>
              </div>
            </dl>

            {order.shipments.length > 0 ? (
              <div className="border-t border-[#EAEAEA] pt-4">
                <h3 className="text-sm font-bold text-[#0A0A0A]">Vận đơn</h3>
                <ul className="mt-2 space-y-2 text-sm">
                  {order.shipments.map((s, idx) => (
                    <li
                      key={`${s.carrierName}-${s.trackingCode ?? idx}`}
                      className="rounded-none border border-[#EAEAEA] bg-[#F7F7F7] p-3"
                    >
                      <p className="break-words font-medium text-[#0A0A0A]">
                        {s.carrierName}
                        {s.trackingCode ? ` · Mã vận đơn: ${s.trackingCode}` : ""}
                      </p>
                      <p className="text-xs text-[#474747]">
                        Trạng thái: {shipmentStatusLabel(s.status)}
                      </p>
                    </li>
                  ))}
                </ul>
              </div>
            ) : null}

            {order.canCancel ? (
              <form
                onSubmit={(event) => {
                  event.preventDefault();
                  setConfirmingCancel(true);
                }}
                className="space-y-3 border-t border-[#EAEAEA] pt-4"
              >
                <h3 className="text-sm font-bold text-[#0A0A0A]">Hủy đơn hàng đang chờ</h3>
                <div>
                  <label htmlFor="lookup-cancel-reason" className="block text-xs text-[#474747]">
                    Lý do hủy (tùy chọn)
                  </label>
                  <input
                    id="lookup-cancel-reason"
                    type="text"
                    maxLength={250}
                    value={cancelReason}
                    onChange={(e) => setCancelReason(e.target.value)}
                    placeholder="Ví dụ: Đổi mẫu ấm khác"
                    className="mt-1 w-full rounded-[2px] border border-[#CCCCCC] bg-white px-3 py-2 text-sm text-[#0A0A0A] focus:border-[#3B1F11] focus-visible:outline-2 focus-visible:outline-[var(--tea-btn)]"
                  />
                </div>
                <button
                  type="submit"
                  disabled={cancelling}
                  data-testid="lookup-cancel-btn"
                  className="rounded-[2px] border border-[var(--bad-fg)] bg-white px-4 py-2 text-sm font-semibold text-[var(--bad-fg)] transition-colors hover:bg-[var(--bad-bg)] focus-visible:outline-2 focus-visible:outline-[var(--tea-btn)] disabled:opacity-50"
                >
                  Hủy đơn hàng này
                </button>
                {confirmingCancel ? (
                  <ConfirmDialog
                    title={`Hủy đơn ${order.orderCode}?`}
                    confirmLabel="Hủy đơn"
                    busyLabel="Đang hủy đơn..."
                    cancelLabel="Giữ đơn"
                    busy={cancelling}
                    onConfirm={() => void handleCancelOrder()}
                    onClose={() => setConfirmingCancel(false)}
                  >
                    Đơn đã hủy không khôi phục được. Muốn mua lại, bạn cần đặt đơn mới.
                  </ConfirmDialog>
                ) : null}
              </form>
            ) : null}
          </section>

          {order.paymentInstructions && order.remainingVnd > 0 ? (
            <VietQrCard instructions={order.paymentInstructions} />
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
