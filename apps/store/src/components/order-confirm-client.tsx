"use client";

import { useEffect, useMemo, useSyncExternalStore } from "react";
import Link from "next/link";
import { CheckCircle2 } from "lucide-react";
import { buildPurchaseParams } from "@/lib/analytics/ga4";
import {
  markOrderPurchaseEventSent,
  orderConfirmationStorageKey,
  readOrderConfirmationSnapshot
} from "@/lib/order-confirmation";
import { formatVnd, orderStatusLabel, paymentMethodLabel } from "@/lib/format";
import { useAnalyticsConsent } from "@/components/analytics-consent-provider";
import { VietQrCard } from "@/components/vietqr-card";

const sentPurchaseOrderCodes = new Set<string>();

function subscribeStorage(onStoreChange: () => void) {
  window.addEventListener("storage", onStoreChange);
  return () => window.removeEventListener("storage", onStoreChange);
}

export function OrderConfirmClient({ orderCode }: { orderCode: string }) {
  const { analyticsGranted, trackEvent } = useAnalyticsConsent();
  const rawSnapshot = useSyncExternalStore(
    subscribeStorage,
    () => {
      try {
        return window.sessionStorage.getItem(orderConfirmationStorageKey(orderCode)) ?? "";
      } catch {
        return "";
      }
    },
    () => null
  );

  const checked = rawSnapshot !== null;
  const snapshot = useMemo(
    () => (rawSnapshot ? readOrderConfirmationSnapshot(orderCode) : null),
    [orderCode, rawSnapshot]
  );

  useEffect(() => {
    if (!analyticsGranted || !checked || !snapshot) return;
    if (snapshot.purchaseEventSent || sentPurchaseOrderCodes.has(snapshot.orderCode)) return;
    const sent = trackEvent(
      "purchase",
      buildPurchaseParams({
        orderCode: snapshot.orderCode,
        valueVnd: snapshot.totalVnd,
        items: snapshot.items.map((item) => ({
          itemId: item.sku,
          itemName: item.productName,
          itemVariant: item.variantName,
          price: item.unitPriceVnd,
          quantity: item.quantity
        }))
      })
    );
    if (sent) {
      sentPurchaseOrderCodes.add(snapshot.orderCode);
      markOrderPurchaseEventSent(snapshot.orderCode);
    }
  }, [analyticsGranted, checked, snapshot, trackEvent]);

  return (
    <div className="mx-auto max-w-3xl space-y-6">
      <section className="rounded-2xl border border-[#14532D]/30 bg-white p-6 sm:p-8">
        <div className="flex items-start gap-3">
          <CheckCircle2 className="mt-0.5 h-7 w-7 shrink-0 text-[#14532D]" aria-hidden="true" />
          <div>
            <p className="text-xs font-semibold uppercase tracking-wider text-[#14532D]">
              Đặt hàng thành công
            </p>
            <h1 className="mt-1 text-2xl font-bold text-[#1C1917] sm:text-3xl">
              Cảm ơn bạn đã đặt hàng — Mã đơn{" "}
              <span className="font-mono" data-testid="confirm-order-code">
                {orderCode}
              </span>
            </h1>
            <p className="mt-2 text-sm text-[#57534E]">
              Vui lòng lưu lại mã đơn hàng để tra cứu tiến trình xử lý và vận chuyển bất cứ lúc nào.
            </p>
          </div>
        </div>

        {checked && snapshot ? (
          <div className="mt-6 space-y-5 border-t border-[#EFE7DB] pt-5">
            <dl className="grid gap-4 text-sm sm:grid-cols-3">
              <div className="rounded-lg bg-[#FAF7F2] p-3">
                <dt className="text-xs text-[#57534E]">Trạng thái</dt>
                <dd className="mt-1 font-semibold text-[#1C1917]">
                  {orderStatusLabel(snapshot.status, snapshot.paymentMethod)}
                </dd>
              </div>
              <div className="rounded-lg bg-[#FAF7F2] p-3">
                <dt className="text-xs text-[#57534E]">Phương thức</dt>
                <dd className="mt-1 font-semibold text-[#1C1917]">
                  {paymentMethodLabel(snapshot.paymentMethod)}
                </dd>
              </div>
              <div className="rounded-lg bg-[#FAF7F2] p-3">
                <dt className="text-xs text-[#57534E]">Tổng thanh toán</dt>
                <dd className="mt-1 font-bold text-[#7C2D12]" data-testid="confirm-total-vnd">
                  {formatVnd(snapshot.totalVnd)}
                </dd>
              </div>
            </dl>

            {snapshot.items.length > 0 ? (
              <div>
                <h2 className="text-sm font-bold uppercase tracking-wider text-[#57534E]">
                  Sản phẩm trong đơn
                </h2>
                <ul className="mt-2 divide-y divide-[#EFE7DB] text-sm">
                  {snapshot.items.map((item) => (
                    <li key={item.sku} className="flex justify-between gap-4 py-2">
                      <span>
                        {item.productName}
                        {item.variantName ? ` (${item.variantName})` : ""} ·{" "}
                        <span className="font-mono text-xs text-[#57534E]">{item.sku}</span> ×{" "}
                        {item.quantity}
                      </span>
                      <span className="font-medium text-[#1C1917]">
                        {formatVnd(item.unitPriceVnd * item.quantity)}
                      </span>
                    </li>
                  ))}
                </ul>
              </div>
            ) : null}
          </div>
        ) : checked ? (
          <div className="mt-6 rounded-lg border border-[#DFD6C8] bg-[#FAF7F2] p-4 text-sm text-[#57534E]">
            Thông tin tóm tắt phiên đặt hàng không còn trong trình duyệt này (do bảo vệ quyền riêng tư). Bạn có thể xem chi tiết và mã VietQR tại trang Tra cứu đơn hàng bằng mã{" "}
            <strong className="font-mono text-[#1C1917]">{orderCode}</strong> và số điện thoại đặt đơn.
          </div>
        ) : null}
      </section>

      {snapshot?.paymentInstructions ? (
        <VietQrCard instructions={snapshot.paymentInstructions} />
      ) : null}

      <div className="flex flex-wrap gap-3">
        <Link
          href={`/tra-cuu-don?code=${encodeURIComponent(orderCode)}`}
          className="rounded-lg bg-[#7C2D12] px-5 py-2.5 text-sm font-semibold text-white hover:bg-[#62220D]"
        >
          Tra cứu trạng thái đơn hàng
        </Link>
        <Link
          href="/"
          className="rounded-lg border border-[#DFD6C8] bg-white px-5 py-2.5 text-sm font-semibold text-[#1C1917] hover:border-[#7C2D12]"
        >
          Tiếp tục khám phá Trà Hiên
        </Link>
      </div>
    </div>
  );
}
