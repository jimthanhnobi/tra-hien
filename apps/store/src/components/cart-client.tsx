"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { AlertTriangle, Minus, Plus, ShoppingBag, Trash2 } from "lucide-react";
import { StoreApiError, storeApi, type StoreCartView } from "@/lib/browser-api";
import { buildAddToCartParams, buildRemoveFromCartParams } from "@/lib/analytics/ga4";
import { formatVnd, toNumber } from "@/lib/format";
import { useAnalyticsConsent } from "@/components/analytics-consent-provider";
import { useStoreCart } from "@/components/store-cart-context";

export function CartClient() {
  const { setTotalQuantity } = useStoreCart();
  const { trackEvent } = useAnalyticsConsent();
  const [cart, setCart] = useState<StoreCartView | null>(null);
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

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
  }, [setTotalQuantity]);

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
    return (
      <div className="rounded-xl border border-[#DFD6C8] bg-white p-8 text-center text-sm text-[#57534E]">
        Đang tải giỏ hàng của bạn...
      </div>
    );
  }

  const items = cart?.items ?? [];
  const availableItems = items.filter((item) => item.isAvailable);

  return (
    <div className="space-y-6">
      {error ? (
        <div
          role="alert"
          className="rounded-xl border border-red-300 bg-red-50 p-4 text-sm text-red-900"
        >
          {error}
        </div>
      ) : null}

      {cart && cart.warnings.length > 0 ? (
        <div
          role="status"
          className="space-y-1 rounded-xl border border-amber-300 bg-amber-50 p-4 text-sm text-amber-950"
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
        <div className="rounded-2xl border border-[#DFD6C8] bg-white p-10 text-center">
          <ShoppingBag className="mx-auto h-10 w-10 text-[#7C2D12]" aria-hidden="true" />
          <p className="mt-3 text-lg font-semibold text-[#1C1917]">Giỏ hàng của bạn đang trống</p>
          <p className="mt-1 text-sm text-[#57534E]">
            Hãy khám phá các mẫu ấm tử sa và trà cụ tuyển chọn tại Trà Hiên.
          </p>
          <Link
            href="/"
            className="mt-5 inline-block rounded-lg bg-[#7C2D12] px-5 py-2.5 text-sm font-semibold text-white hover:bg-[#62220D]"
          >
            Tiếp tục xem sản phẩm
          </Link>
        </div>
      ) : (
        <div className="grid gap-8 lg:grid-cols-[1fr_340px] lg:items-start">
          <div className="space-y-4">
            <div className="flex items-center justify-between">
              <p className="text-sm text-[#57534E]">
                Tổng cộng <strong className="text-[#1C1917]">{toNumber(cart?.totalQuantity)}</strong> sản phẩm
              </p>
              <button
                type="button"
                disabled={busyId !== null}
                onClick={handleClearCart}
                className="text-sm font-medium text-[#7C2D12] hover:underline disabled:opacity-50"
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
                    className={`flex flex-col gap-4 rounded-xl border bg-white p-4 sm:flex-row sm:items-center ${
                      item.isAvailable ? "border-[#DFD6C8]" : "border-red-300 bg-red-50/40"
                    }`}
                  >
                    <Link
                      href={`/san-pham/${item.productSlug}`}
                      className="h-24 w-28 shrink-0 overflow-hidden rounded-lg bg-[#F3EDE4]"
                    >
                      {item.image?.url ? (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img
                          src={item.image.url}
                          alt={item.image.alt || item.productName}
                          width={112}
                          height={96}
                          className="h-full w-full object-cover"
                        />
                      ) : (
                        <div className="flex h-full w-full items-center justify-center text-xs text-[#57534E]">
                          Không ảnh
                        </div>
                      )}
                    </Link>

                    <div className="flex-1 space-y-1">
                      <Link
                        href={`/san-pham/${item.productSlug}`}
                        className="font-semibold text-[#1C1917] hover:text-[#7C2D12]"
                      >
                        {item.productName}
                      </Link>
                      <p className="text-xs text-[#57534E]">
                        {item.variantName ? `${item.variantName} · ` : ""}
                        <span className="font-mono">{item.sku}</span>
                        {item.isUniquePiece ? " · Hàng độc bản" : ""}
                      </p>
                      {!item.isAvailable ? (
                        <p className="text-xs font-semibold text-red-800">
                          Không khả dụng: {item.unavailableReason || "Hết hàng hoặc ngừng bán"}
                        </p>
                      ) : (
                        <div className="flex flex-wrap items-baseline gap-2 text-sm">
                          <span className="font-bold text-[#7C2D12]">{formatVnd(unitPrice)}</span>
                          {listPrice !== null && listPrice > unitPrice ? (
                            <span className="text-xs text-[#57534E] line-through">
                              {formatVnd(listPrice)}
                            </span>
                          ) : null}
                        </div>
                      )}
                    </div>

                    <div className="flex items-center justify-between gap-4 sm:flex-col sm:items-end">
                      <div className="flex items-center gap-2">
                        {item.isAvailable ? (
                          <div className="inline-flex items-center rounded-lg border border-[#DFD6C8] bg-[#FAF7F2]">
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() => updateQuantity(item.variantId, qty - 1)}
                              aria-label={`Giảm số lượng ${item.productName}`}
                              className="px-2.5 py-1.5 text-[#1C1917] hover:bg-[#EFE7DB] disabled:opacity-50"
                            >
                              <Minus className="h-3.5 w-3.5" aria-hidden="true" />
                            </button>
                            <span className="min-w-8 text-center text-sm font-semibold">{qty}</span>
                            <button
                              type="button"
                              disabled={isBusy || item.isUniquePiece}
                              onClick={() => updateQuantity(item.variantId, qty + 1)}
                              aria-label={`Tăng số lượng ${item.productName}`}
                              className="px-2.5 py-1.5 text-[#1C1917] hover:bg-[#EFE7DB] disabled:opacity-40"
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
                          className="rounded-lg border border-[#DFD6C8] p-2 text-[#57534E] hover:border-red-400 hover:text-red-800 disabled:opacity-50"
                        >
                          <Trash2 className="h-4 w-4" aria-hidden="true" />
                        </button>
                      </div>
                      {item.isAvailable ? (
                        <p className="text-sm font-bold text-[#1C1917]">{formatVnd(lineTotal)}</p>
                      ) : null}
                    </div>
                  </li>
                );
              })}
            </ul>
          </div>

          <aside className="rounded-2xl border border-[#DFD6C8] bg-white p-6 space-y-4">
            <h2 className="text-lg font-bold text-[#1C1917]">Tóm tắt đơn hàng</h2>
            <dl className="space-y-2 text-sm">
              <div className="flex justify-between">
                <dt className="text-[#57534E]">Tạm tính tiền hàng</dt>
                <dd className="font-bold text-[#1C1917]" data-testid="cart-merchandise-total">
                  {formatVnd(cart?.merchandiseVnd)}
                </dd>
              </div>
              <div className="flex justify-between text-xs text-[#57534E]">
                <dt>Phí vận chuyển</dt>
                <dd>Tính tại bước thanh toán</dd>
              </div>
            </dl>

            {cart?.hasUnavailableItems ? (
              <p className="rounded-lg border border-red-300 bg-red-50 p-3 text-xs font-medium text-red-900">
                Vui lòng xóa các sản phẩm không còn khả dụng trước khi tiến hành thanh toán.
              </p>
            ) : null}

            {!cart?.hasUnavailableItems && availableItems.length > 0 ? (
              <Link
                href="/thanh-toan"
                data-testid="cart-proceed-checkout"
                className="block w-full rounded-lg bg-[#7C2D12] px-4 py-3 text-center text-sm font-semibold text-white hover:bg-[#62220D]"
              >
                Tiến hành thanh toán
              </Link>
            ) : (
              <button
                type="button"
                disabled
                className="block w-full cursor-not-allowed rounded-lg bg-[#57534E]/40 px-4 py-3 text-center text-sm font-semibold text-white"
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
