"use client";

import { useEffect, useMemo, useSyncExternalStore } from "react";
import Link from "next/link";
function CheckCircle2({ className }: { className?: string; "aria-hidden"?: boolean | "true" | "false" }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className={className} aria-hidden="true">
      <path d="M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20Zm-3 10 2 2 4-4" />
    </svg>
  );
}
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
      <section className="rounded-none border border-[var(--ok-fg)]/35 bg-white p-6 sm:p-8">
        <div className="flex items-start gap-3">
          <CheckCircle2 className="mt-0.5 h-7 w-7 shrink-0 text-[var(--ok-fg)]" aria-hidden="true" />
          <div className="min-w-0 flex-1">
            <p className="text-xs font-semibold uppercase tracking-wider text-[var(--ok-fg)]">
              Đặt hàng thành công
            </p>
            <h1 className="mt-1 break-words text-2xl font-bold text-[#0A0A0A] sm:text-3xl">
              Cảm ơn bạn đã đặt hàng — Mã đơn{" "}
              <span className="font-mono" data-testid="confirm-order-code">
                {orderCode}
              </span>
            </h1>
            <p className="mt-2 text-sm text-[#474747]">
              Vui lòng lưu lại mã đơn hàng để tra cứu tiến trình xử lý và vận chuyển bất cứ lúc nào.
            </p>
          </div>
        </div>

        {checked && snapshot ? (
          <div className="mt-6 space-y-5 border-t border-[#EAEAEA] pt-5">
            <dl className="grid gap-4 text-sm sm:grid-cols-3">
              <div className="rounded-none border border-[#EAEAEA] bg-[#F7F7F7] p-3">
                <dt className="text-xs text-[#474747]">Trạng thái</dt>
                <dd className="mt-1 font-semibold text-[#0A0A0A]">
                  {orderStatusLabel(snapshot.status, snapshot.paymentMethod)}
                </dd>
              </div>
              <div className="rounded-none border border-[#EAEAEA] bg-[#F7F7F7] p-3">
                <dt className="text-xs text-[#474747]">Phương thức</dt>
                <dd className="mt-1 font-semibold text-[#0A0A0A]">
                  {paymentMethodLabel(snapshot.paymentMethod)}
                </dd>
              </div>
              <div className="rounded-none border border-[#EAEAEA] bg-[#FAF6F0] p-3">
                <dt className="text-xs text-[#474747]">Tổng thanh toán</dt>
                <dd className="mt-1 font-bold text-[#DF0000]" data-testid="confirm-total-vnd">
                  {formatVnd(snapshot.totalVnd)}
                </dd>
              </div>
            </dl>

            {snapshot.items.length > 0 ? (
              <div>
                <h2 className="text-sm font-bold uppercase tracking-wider text-[#474747]">
                  Sản phẩm trong đơn
                </h2>
                <ul className="mt-2 divide-y divide-[#EAEAEA] text-sm">
                  {snapshot.items.map((item) => (
                    <li key={item.sku} className="flex justify-between gap-4 py-2">
                      <span className="min-w-0 text-[#0A0A0A]">
                        {item.productName}
                        {item.variantName ? ` (${item.variantName})` : ""} ·{" "}
                        <span className="font-mono text-xs text-[#474747]">{item.sku}</span> ×{" "}
                        {item.quantity}
                      </span>
                      <span className="shrink-0 font-bold text-[#DF0000]">
                        {formatVnd(item.unitPriceVnd * item.quantity)}
                      </span>
                    </li>
                  ))}
                </ul>
              </div>
            ) : null}
          </div>
        ) : checked ? (
          <div className="mt-6 rounded-[2px] border border-[#EAEAEA] bg-[#F7F7F7] p-4 text-sm text-[#474747]">
            Thông tin tóm tắt phiên đặt hàng không còn trong trình duyệt này (do bảo vệ quyền riêng tư). Bạn có thể xem chi tiết và mã VietQR tại trang Tra cứu đơn hàng bằng mã{" "}
            <strong className="font-mono text-[#0A0A0A]">{orderCode}</strong> và số điện thoại đặt đơn.
          </div>
        ) : null}
      </section>

      {snapshot?.paymentInstructions ? (
        <VietQrCard instructions={snapshot.paymentInstructions} />
      ) : null}

      <div className="flex flex-wrap gap-3">
        <Link
          href={`/tra-cuu-don?code=${encodeURIComponent(orderCode)}`}
          className="rounded-[2px] bg-[#3B1F11] px-5 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-[#522C19] focus-visible:outline-2 focus-visible:outline-[var(--tea-btn)]"
        >
          Tra cứu trạng thái đơn hàng
        </Link>
        <Link
          href="/"
          className="rounded-[2px] border border-[#3B1F11] bg-white px-5 py-2.5 text-sm font-semibold text-[#3B1F11] transition-colors hover:bg-[#3B1F11] hover:text-white focus-visible:outline-2 focus-visible:outline-[var(--tea-btn)]"
        >
          Tiếp tục khám phá Trà Tâm Giao
        </Link>
      </div>
    </div>
  );
}
