"use client";

import { useEffect, useState } from "react";
import Image from "next/image";
import Link from "next/link";
type IconProps = { className?: string; "aria-hidden"?: boolean | "true" | "false" };
const mkIcon = (d: string) =>
  function Icon({ className }: IconProps) {
    return (
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className={className} aria-hidden="true">
        <path d={d} />
      </svg>
    );
  };
const AlertTriangle = mkIcon("m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3ZM12 9v4m0 4h.01");
const Minus = mkIcon("M5 12h14");
const Plus = mkIcon("M5 12h14M12 5v14");
const ShoppingBag = mkIcon("M6 2 3 6v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V6l-3-4ZM3 6h18M16 10a4 4 0 0 1-8 0");
const Trash2 = mkIcon("M3 6h18M8 6V4h8v2m1 0v14a2 2 0 0 1-2 2H9a2 2 0 0 1-2-2V6h10ZM10 11v6M14 11v6");
import { PanelSkeleton } from "@/components/ui/skeleton";
import { StoreApiError, storeApi, type StoreCartView } from "@/lib/browser-api";
import { buildAddToCartParams, buildRemoveFromCartParams } from "@/lib/analytics/ga4";
import { formatVnd, toNumber } from "@/lib/format";
import { useAnalyticsConsent } from "@/components/analytics-consent-provider";
import { LoadErrorPanel } from "@/components/load-error-panel";
import { useStoreCart } from "@/components/store-cart-context";

const UNAVAILABLE_TEXT: Record<string, string> = {
  out_of_stock: "Sản phẩm đã hết hàng",
  variant_not_sellable: "Sản phẩm hiện không còn mở bán"
};

export function CartClient() {
  const { setTotalQuantity } = useStoreCart();
  const { trackEvent } = useAnalyticsConsent();
  const [cart, setCart] = useState<StoreCartView | null>(null);
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [reloadKey, setReloadKey] = useState(0);

  useEffect(() => {
    let active = true;
    storeApi
      .getCart()
      .then((data) => {
        if (!active) return;
        setCart(data);
        setTotalQuantity(toNumber(data.totalQuantity));
      })
      .catch((err) => {
        if (!active) return;
        setError(err instanceof StoreApiError ? err.message : "Không thể tải giỏ hàng.");
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [setTotalQuantity, reloadKey]);

  async function updateQuantity(variantId: string, nextQty: number) {
    setBusyId(variantId);
    setError(null);
    const prevItem = cart?.items.find((item) => item.variantId === variantId) ?? null;
    const prevQty = prevItem ? toNumber(prevItem.quantity) : 0;
    try {
      const updated = await storeApi.putCartItem(variantId, Math.max(0, nextQty));
      setCart(updated);
      setTotalQuantity(toNumber(updated.totalQuantity));
      if (prevItem) {
        const updatedItem = updated.items.find((item) => item.variantId === variantId) ?? null;
        const actualQty = updatedItem ? toNumber(updatedItem.quantity) : 0;
        const delta = actualQty - prevQty;
        if (delta > 0) {
          trackEvent(
            "add_to_cart",
            buildAddToCartParams([
              {
                itemId: prevItem.sku,
                itemName: prevItem.productName,
                itemVariant: prevItem.variantName,
                price: toNumber(prevItem.unitPriceVnd),
                quantity: delta
              }
            ])
          );
        } else if (delta < 0) {
          trackEvent(
            "remove_from_cart",
            buildRemoveFromCartParams([
              {
                itemId: prevItem.sku,
                itemName: prevItem.productName,
                itemVariant: prevItem.variantName,
                price: toNumber(prevItem.unitPriceVnd),
                quantity: Math.abs(delta)
              }
            ])
          );
        }
      }
    } catch (err) {
      setError(err instanceof StoreApiError ? err.message : "Không thể cập nhật số lượng.");
    } finally {
      setBusyId(null);
    }
  }

  async function handleClearCart() {
    setBusyId("__clear__");
    setError(null);
    const previousItems = (cart?.items ?? []).filter((item) => toNumber(item.quantity) > 0);
    try {
      await storeApi.clearCart();
      setCart({
        items: [],
        merchandiseVnd: 0,
        totalQuantity: 0,
        hasUnavailableItems: false,
        warnings: []
      });
      setTotalQuantity(0);
      if (previousItems.length > 0) {
        trackEvent(
          "remove_from_cart",
          buildRemoveFromCartParams(
            previousItems.map((item) => ({
              itemId: item.sku,
              itemName: item.productName,
              itemVariant: item.variantName,
              price: toNumber(item.unitPriceVnd),
              quantity: toNumber(item.quantity)
            }))
          )
        );
      }
    } catch (err) {
      setError(err instanceof StoreApiError ? err.message : "Không thể xóa giỏ hàng.");
    } finally {
      setBusyId(null);
    }
  }

  if (loading) {
    return <PanelSkeleton label="Đang tải giỏ hàng của bạn..." />;
  }

  if (!cart) {
    return (
      <LoadErrorPanel
        message={error ?? "Không thể tải giỏ hàng."}
        onRetry={() => {
          setLoading(true);
          setError(null);
          setReloadKey((n) => n + 1);
        }}
      />
    );
  }

  const items = cart.items;
  const availableItems = items.filter((item) => item.isAvailable);

  return (
    <div className="space-y-6">
      {error ? (
        <div
          role="alert"
          className="rounded-[2px] border border-[var(--bad-fg)]/30 bg-[var(--bad-bg)] p-4 text-sm text-[var(--bad-fg)]"
        >
          {error}
        </div>
      ) : null}

      {cart && cart.warnings.length > 0 ? (
        <div
          role="status"
          className="space-y-1 rounded-[2px] border border-[var(--warn-fg)]/30 bg-[var(--warn-bg)] p-4 text-sm text-[var(--warn-fg)]"
        >
          <p className="flex items-center gap-2 font-semibold">
            <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden="true" />
            Lưu ý cập nhật giỏ hàng
          </p>
          <ul className="list-disc pl-5">
            {cart.warnings.map((w, idx) => (
              <li key={`${w.code}-${idx}`}>{w.message}</li>
            ))}
          </ul>
        </div>
      ) : null}

      {items.length === 0 ? (
        <div className="rounded-none border border-[#EAEAEA] bg-white p-10 text-center">
          <ShoppingBag className="mx-auto h-10 w-10 text-[#8A4B16]" aria-hidden="true" />
          <p className="mt-3 text-lg font-semibold text-[#0A0A0A]">Giỏ hàng của bạn đang trống</p>
          <p className="mt-1 text-sm text-[#474747]">
            Hãy khám phá các mẫu ấm tử sa và trà cụ tuyển chọn tại Trà Tâm Giao.
          </p>
          <Link
            href="/"
            className="mt-5 inline-block rounded-[2px] bg-[#3B1F11] px-5 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-[#522C19] focus-visible:outline-2 focus-visible:outline-[var(--tea-btn)]"
          >
            Tiếp tục xem sản phẩm
          </Link>
        </div>
      ) : (
        <div className="grid gap-8 lg:grid-cols-[1fr_340px] lg:items-start">
          <div className="min-w-0 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-sm text-[#474747]">
                Tổng cộng <strong className="text-[#0A0A0A]">{toNumber(cart?.totalQuantity)}</strong> sản phẩm
              </p>
              <button
                type="button"
                disabled={busyId !== null}
                onClick={handleClearCart}
                className="text-sm font-medium text-[#8A4B16] transition-colors hover:text-[#3B1F11] focus-visible:outline-2 focus-visible:outline-[var(--tea-btn)] disabled:opacity-50"
              >
                Xóa toàn bộ giỏ
              </button>
            </div>

            <ul className="space-y-4" data-testid="cart-items-list">
              {items.map((item) => {
                const qty = toNumber(item.quantity);
                const unitPrice = toNumber(item.unitPriceVnd);
                const listPrice =
                  item.listPriceVnd != null ? toNumber(item.listPriceVnd) : null;
                const lineTotal = toNumber(item.lineTotalVnd);
                const isBusy = busyId === item.variantId;

                return (
                  <li
                    key={item.variantId}
                    data-testid={`cart-item-${item.sku}`}
                    className={`flex flex-col gap-4 rounded-none border p-4 sm:flex-row sm:items-center ${
                      item.isAvailable
                        ? "border-[#EAEAEA] bg-white"
                        : "border-[var(--bad-fg)]/40 bg-[var(--bad-bg)]"
                    }`}
                  >
                    <Link
                      href={`/san-pham/${item.productSlug}`}
                      className="h-24 w-28 shrink-0 overflow-hidden rounded-none border border-[#EAEAEA] bg-[#F7F7F7]"
                    >
                      {item.image?.url ? (
                        <Image
                          src={item.image.url}
                          alt={item.image.alt || item.productName}
                          width={112}
                          height={96}
                          sizes="112px"
                          className="h-full w-full object-cover"
                        />
                      ) : (
                        <div className="flex h-full w-full items-center justify-center text-xs text-[#474747]">
                          Không ảnh
                        </div>
                      )}
                    </Link>

                    <div className="min-w-0 flex-1 space-y-1">
                      <Link
                        href={`/san-pham/${item.productSlug}`}
                        className="font-semibold text-[#0A0A0A] transition-colors hover:text-[#8A4B16]"
                      >
                        {item.productName}
                      </Link>
                      <p className="text-xs text-[#474747]">
                        {item.variantName ? `${item.variantName} · ` : ""}
                        <span className="font-mono">{item.sku}</span>
                        {item.isUniquePiece ? " · Hàng độc bản" : ""}
                      </p>
                      {!item.isAvailable ? (
                        <p className="text-xs font-semibold text-[var(--bad-fg)]">
                          {UNAVAILABLE_TEXT[item.unavailableReason ?? ""] ?? "Sản phẩm hết hàng hoặc ngừng bán"}
                        </p>
                      ) : (
                        <div className="flex flex-wrap items-baseline gap-2 text-sm">
                          <span className="font-bold text-[#DF0000]">{formatVnd(unitPrice)}</span>
                          {listPrice !== null && listPrice > unitPrice ? (
                            <span className="text-xs text-[#474747] line-through">
                              {formatVnd(listPrice)}
                            </span>
                          ) : null}
                        </div>
                      )}
                    </div>

                    <div className="flex items-center justify-between gap-4 sm:flex-col sm:items-end">
                      <div className="flex items-center gap-2">
                        {item.isAvailable ? (
                          <div className="inline-flex items-center rounded-[2px] border border-[#CCCCCC] bg-[#F7F7F7]">
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() => updateQuantity(item.variantId, qty - 1)}
                              aria-label={`Giảm số lượng ${item.productName}`}
                              className="px-2.5 py-1.5 text-[#0A0A0A] hover:bg-[#EAEAEA] focus-visible:outline-2 focus-visible:outline-[var(--tea-btn)] disabled:opacity-50"
                            >
                              <Minus className="h-3.5 w-3.5" aria-hidden="true" />
                            </button>
                            <span className="min-w-8 text-center text-sm font-semibold text-[#0A0A0A]">{qty}</span>
                            <button
                              type="button"
                              disabled={isBusy || item.isUniquePiece}
                              onClick={() => updateQuantity(item.variantId, qty + 1)}
                              aria-label={`Tăng số lượng ${item.productName}`}
                              className="px-2.5 py-1.5 text-[#0A0A0A] hover:bg-[#EAEAEA] focus-visible:outline-2 focus-visible:outline-[var(--tea-btn)] disabled:opacity-40"
                            >
                              <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                            </button>
                          </div>
                        ) : null}
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => updateQuantity(item.variantId, 0)}
                          aria-label={`Xóa ${item.productName} khỏi giỏ`}
                          className="rounded-[2px] border border-[#CCCCCC] bg-white p-2 text-[#474747] hover:border-[var(--bad-fg)] hover:text-[var(--bad-fg)] focus-visible:outline-2 focus-visible:outline-[var(--tea-btn)] disabled:opacity-50"
                        >
                          <Trash2 className="h-4 w-4" aria-hidden="true" />
                        </button>
                      </div>
                      {item.isAvailable ? (
                        <p className="text-sm font-bold text-[#DF0000]">{formatVnd(lineTotal)}</p>
                      ) : null}
                    </div>
                  </li>
                );
              })}
            </ul>
          </div>

          <aside className="min-w-0 space-y-4 rounded-none border border-[#EAEAEA] bg-white p-6">
            <h2 className="border-b border-[#EAEAEA] pb-3 text-lg font-bold text-[#0A0A0A]">Tóm tắt đơn hàng</h2>
            <dl className="space-y-2 text-sm">
              <div className="flex justify-between gap-2">
                <dt className="text-[#474747]">Tạm tính tiền hàng</dt>
                <dd className="font-bold text-[#DF0000]" data-testid="cart-merchandise-total">
                  {formatVnd(cart?.merchandiseVnd)}
                </dd>
              </div>
              <div className="flex justify-between gap-2 text-xs text-[#474747]">
                <dt>Phí vận chuyển</dt>
                <dd>Tính tại bước thanh toán</dd>
              </div>
            </dl>

            {cart?.hasUnavailableItems ? (
              <p className="rounded-[2px] border border-[var(--bad-fg)]/30 bg-[var(--bad-bg)] p-3 text-xs font-medium text-[var(--bad-fg)]">
                Vui lòng xóa các sản phẩm không còn khả dụng trước khi tiến hành thanh toán.
              </p>
            ) : null}

            {!cart?.hasUnavailableItems && availableItems.length > 0 ? (
              <Link
                href="/thanh-toan"
                data-testid="cart-proceed-checkout"
                className="block w-full rounded-[2px] bg-[#3B1F11] px-4 py-3 text-center text-sm font-semibold text-white transition-colors hover:bg-[#522C19] focus-visible:outline-2 focus-visible:outline-[var(--tea-btn)]"
              >
                Tiến hành thanh toán
              </Link>
            ) : (
              <button
                type="button"
                disabled
                className="block w-full cursor-not-allowed rounded-[2px] border border-[#CCCCCC] bg-[#F7F7F7] px-4 py-3 text-center text-sm font-semibold text-[#474747]"
              >
                Tiến hành thanh toán
              </button>
            )}
          </aside>
        </div>
      )}
    </div>
  );
}
