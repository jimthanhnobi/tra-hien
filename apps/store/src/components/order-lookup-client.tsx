"use client";

import { useState } from "react";
import { Search } from "lucide-react";
import { StoreApiError, storeApi, type StoreOrderLookupView } from "@/lib/browser-api";
import {
  formatDateTimeVn,
  formatVnd,
  paymentMethodLabel,
  paymentStatusLabel,
  shipmentStatusLabel
} from "@/lib/format";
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

  async function handleCancelOrder(event: React.FormEvent) {
    event.preventDefault();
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
      setError(err instanceof StoreApiError ? err.message : "Không thể hủy đơn hàng.");
    } finally {
      setCancelling(false);
    }
  }

  return (
    <div className="mx-auto max-w-3xl space-y-6">
      <form
        onSubmit={handleLookup}
        className="rounded-2xl border border-[#DFD6C8] bg-white p-6 space-y-4"
        noValidate
      >
        <p className="text-sm text-[#57534E]">
          Nhập mã đơn hàng và số điện thoại đặt hàng (hoặc số điện thoại người nhận) để xem trạng thái đơn. Thông tin cá nhân luôn được ẩn bớt để bảo vệ quyền riêng tư.
        </p>

        <div className="grid gap-4 sm:grid-cols-2">
          <div>
            <label htmlFor="lookup-code" className="block text-sm font-medium text-[#1C1917]">
              Mã đơn hàng *
            </label>
            <input
              id="lookup-code"
              type="text"
              required
              placeholder="Ví dụ: TH261205-0001"
              value={code}
              onChange={(e) => setCode(e.target.value)}
              className="mt-1 w-full rounded-lg border border-[#DFD6C8] px-3 py-2 text-sm font-mono"
            />
          </div>
          <div>
            <label htmlFor="lookup-phone" className="block text-sm font-medium text-[#1C1917]">
              Số điện thoại *
            </label>
            <input
              id="lookup-phone"
              type="tel"
              required
              placeholder="09xxxxxxxx"
              value={phone}
              onChange={(e) => setPhone(e.target.value)}
              className="mt-1 w-full rounded-lg border border-[#DFD6C8] px-3 py-2 text-sm"
            />
          </div>
        </div>

        <button
          type="submit"
          disabled={loading}
          data-testid="lookup-submit-btn"
          className="inline-flex items-center gap-2 rounded-lg bg-[#7C2D12] px-5 py-2.5 text-sm font-semibold text-white hover:bg-[#62220D] disabled:opacity-50"
        >
          <Search className="h-4 w-4" aria-hidden="true" />
          {loading ? "Đang tra cứu..." : "Tra cứu đơn hàng"}
        </button>

        {error ? (
          <p role="alert" data-testid="lookup-error" className="rounded-lg border border-red-300 bg-red-50 p-3 text-sm text-red-900">
            {error}
          </p>
        ) : null}

        {cancelMessage ? (
          <p role="status" data-testid="lookup-cancel-success" className="rounded-lg border border-[#14532D]/30 bg-[#DCFCE7] p-3 text-sm text-[#14532D]">
            {cancelMessage}
          </p>
        ) : null}
      </form>

      {order ? (
        <div className="space-y-6" data-testid="lookup-order-result">
          <section className="rounded-2xl border border-[#DFD6C8] bg-white p-6 space-y-5">
            <div className="flex flex-wrap items-start justify-between gap-3 border-b border-[#EFE7DB] pb-4">
              <div>
                <p className="text-xs text-[#57534E]">Mã đơn hàng</p>
                <h2 className="font-mono text-xl font-bold text-[#1C1917]">{order.orderCode}</h2>
                <p className="mt-1 text-xs text-[#57534E]">
                  Đặt lúc {formatDateTimeVn(order.placedAt)}
                </p>
              </div>
              <div className="text-right">
                <span
                  data-testid="lookup-status-label"
                  className="inline-block rounded-full bg-[#F3EDE4] px-3 py-1 text-sm font-semibold text-[#7C2D12]"
                >
                  {order.statusLabel}
                </span>
                <p className="mt-1 text-xs text-[#57534E]">
                  {paymentMethodLabel(order.paymentMethod)} · {paymentStatusLabel(order.paymentStatus)}
                </p>
              </div>
            </div>

            <div className="grid gap-4 text-sm sm:grid-cols-2">
              <div className="rounded-lg bg-[#FAF7F2] p-4">
                <h3 className="text-xs font-semibold uppercase tracking-wider text-[#57534E]">
                  Người đặt (đã ẩn bớt)
                </h3>
                <p className="mt-1 font-medium text-[#1C1917]">{order.contactNameMasked}</p>
                <p className="text-[#57534E]">{order.contactPhoneMasked}</p>
              </div>
              <div className="rounded-lg bg-[#FAF7F2] p-4">
                <h3 className="text-xs font-semibold uppercase tracking-wider text-[#57534E]">
                  Giao tới (đã ẩn bớt)
                </h3>
                <p className="mt-1 font-medium text-[#1C1917]">
                  {order.shipping.receiverNameMasked} · {order.shipping.receiverPhoneMasked}
                </p>
                <p className="text-[#57534E]">
                  {order.shipping.wardName}, {order.shipping.provinceName}
                </p>
              </div>
            </div>

            <div>
              <h3 className="text-sm font-bold text-[#1C1917]">Chi tiết sản phẩm</h3>
              <ul className="mt-2 divide-y divide-[#EFE7DB] text-sm">
                {order.lines.map((line) => (
                  <li key={`${line.sku}-${line.productName}`} className="flex justify-between gap-4 py-2.5">
                    <div>
                      <p className="font-medium text-[#1C1917]">{line.productName}</p>
                      <p className="text-xs text-[#57534E]">
                        {line.variantName ? `${line.variantName} · ` : ""}
                        <span className="font-mono">{line.sku}</span> × {line.quantity}
                      </p>
                    </div>
                    <span className="font-semibold text-[#1C1917]">{formatVnd(line.lineTotalVnd)}</span>
                  </li>
                ))}
              </ul>
            </div>

            <dl className="space-y-1.5 border-t border-[#EFE7DB] pt-4 text-sm">
              <div className="flex justify-between">
                <dt className="text-[#57534E]">Tiền hàng</dt>
                <dd>{formatVnd(order.subtotalVnd)}</dd>
              </div>
              {order.discountVnd > 0 ? (
                <div className="flex justify-between text-[#14532D]">
                  <dt>Giảm giá</dt>
                  <dd>−{formatVnd(order.discountVnd)}</dd>
                </div>
              ) : null}
              <div className="flex justify-between">
                <dt className="text-[#57534E]">Phí vận chuyển</dt>
                <dd>{order.shippingFeeVnd === 0 ? "Miễn phí" : formatVnd(order.shippingFeeVnd)}</dd>
              </div>
              <div className="flex justify-between font-bold text-[#7C2D12]">
                <dt>Tổng cộng</dt>
                <dd>{formatVnd(order.totalVnd)}</dd>
              </div>
              <div className="flex justify-between text-xs text-[#57534E]">
                <dt>Đã thanh toán / Còn lại</dt>
                <dd>
                  {formatVnd(order.paidVnd)} / {formatVnd(order.remainingVnd)}
                </dd>
              </div>
            </dl>

            {order.shipments.length > 0 ? (
              <div className="border-t border-[#EFE7DB] pt-4">
                <h3 className="text-sm font-bold text-[#1C1917]">Vận đơn</h3>
                <ul className="mt-2 space-y-2 text-sm">
                  {order.shipments.map((s, idx) => (
                    <li
                      key={`${s.carrierName}-${s.trackingCode ?? idx}`}
                      className="rounded-lg bg-[#FAF7F2] p-3"
                    >
                      <p className="font-medium text-[#1C1917]">
                        {s.carrierName}
                        {s.trackingCode ? ` · Mã vận đơn: ${s.trackingCode}` : ""}
                      </p>
                      <p className="text-xs text-[#57534E]">
                        Trạng thái: {shipmentStatusLabel(s.status)}
                      </p>
                    </li>
                  ))}
                </ul>
              </div>
            ) : null}

            {order.canCancel ? (
              <form
                onSubmit={handleCancelOrder}
                className="space-y-3 border-t border-[#EFE7DB] pt-4"
              >
                <h3 className="text-sm font-bold text-[#1C1917]">Hủy đơn hàng đang chờ</h3>
                <div>
                  <label htmlFor="lookup-cancel-reason" className="block text-xs text-[#57534E]">
                    Lý do hủy (tùy chọn)
                  </label>
                  <input
                    id="lookup-cancel-reason"
                    type="text"
                    maxLength={250}
                    value={cancelReason}
                    onChange={(e) => setCancelReason(e.target.value)}
                    placeholder="Ví dụ: Đổi mẫu ấm khác"
                    className="mt-1 w-full rounded-lg border border-[#DFD6C8] px-3 py-2 text-sm"
                  />
                </div>
                <button
                  type="submit"
                  disabled={cancelling}
                  data-testid="lookup-cancel-btn"
                  className="rounded-lg border border-red-700 bg-white px-4 py-2 text-sm font-semibold text-red-800 hover:bg-red-50 disabled:opacity-50"
                >
                  {cancelling ? "Đang hủy đơn..." : "Hủy đơn hàng này"}
                </button>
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
