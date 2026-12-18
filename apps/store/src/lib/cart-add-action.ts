// Dynamically imported only on Add-to-Cart / Buy-Now click so cart & GA4 mutation logic
// stays out of initial page-load JS bundles.
import { storeApi } from "@/lib/browser-api";
import { buildAddToCartParams, type Ga4EcommerceEventName, type Ga4EventPayloadMap } from "@/lib/analytics/ga4";
import type { CartToastItem } from "@/components/store-cart-toast";

function toQty(value: number | string | null | undefined): number {
  const n = typeof value === "number" ? value : Number(value);
  return Number.isFinite(n) ? n : 0;
}

export async function addVariantToCart(params: {
  variantId: string;
  quantity: number;
  itemId: string;
  itemName: string;
  itemVariant?: string;
  priceVnd: number;
}) {
  const currentCart = await storeApi.getCart();
  const existingQty = toQty(
    currentCart.items.find((item) => item.variantId === params.variantId)?.quantity
  );
  const cart = await storeApi.putCartItem(params.variantId, existingQty + params.quantity);
  const totalQuantity = toQty(cart.totalQuantity);
  const actualNewQty = toQty(
    cart.items.find((item) => item.variantId === params.variantId)?.quantity
  );
  const addedDelta = actualNewQty - existingQty;
  const analyticsParams =
    addedDelta > 0
      ? buildAddToCartParams([
          {
            itemId: params.itemId,
            itemName: params.itemName,
            ...(params.itemVariant ? { itemVariant: params.itemVariant } : {}),
            price: params.priceVnd,
            quantity: addedDelta
          }
        ])
      : null;

  return { cart, totalQuantity, analyticsParams };
}

export async function runQuickCardAddToCart(args: {
  productSlug: string;
  productName: string;
  representativeVariantId: string;
  priceVnd: number;
  coverUrl: string | null;
  coverAlt: string | null;
  setTotalQuantity: (n: number) => void;
  showCartToast: (t: Omit<CartToastItem, "id">) => void;
  trackEvent: <K extends Ga4EcommerceEventName>(name: K, params: Ga4EventPayloadMap[K]) => boolean;
}): Promise<boolean> {
  try {
    const { totalQuantity, analyticsParams } = await addVariantToCart({
      variantId: args.representativeVariantId,
      quantity: 1,
      itemId: args.productSlug,
      itemName: args.productName,
      priceVnd: args.priceVnd
    });
    args.setTotalQuantity(totalQuantity);
    if (analyticsParams) args.trackEvent("add_to_cart", analyticsParams);
    args.showCartToast({
      kind: "success",
      title: "Đã thêm vào giỏ hàng",
      productName: args.productName,
      productSlug: args.productSlug,
      priceVnd: args.priceVnd,
      imageUrl: args.coverUrl,
      imageAlt: args.coverAlt ?? args.productName,
      addedQuantity: 1,
      totalCartQuantity: totalQuantity
    });
    return true;
  } catch (error) {
    args.showCartToast({
      kind: "error",
      title: "Không thể thêm vào giỏ",
      message:
        error instanceof Error && error.name === "StoreApiError"
          ? error.message
          : "Không thể thêm sản phẩm vào giỏ hàng. Vui lòng thử lại."
    });
    return false;
  }
}

export async function runPdpCartCommit(args: {
  mode: "add" | "buy";
  variantId: string;
  sku: string;
  variantName: string | null;
  productName: string;
  productSlug: string;
  priceVnd: number;
  quantity: number;
  imageUrl: string | null;
  imageAlt: string;
  setTotalQuantity: (n: number) => void;
  showCartToast: (t: Omit<CartToastItem, "id">) => void;
  trackEvent: <K extends Ga4EcommerceEventName>(name: K, params: Ga4EventPayloadMap[K]) => boolean;
  onBuySuccess: () => void;
}): Promise<{ type: "success" | "error"; message: string } | null> {
  try {
    const { cart, totalQuantity, analyticsParams } = await addVariantToCart({
      variantId: args.variantId,
      quantity: args.quantity,
      itemId: args.sku,
      itemName: args.productName,
      itemVariant: args.variantName ?? undefined,
      priceVnd: args.priceVnd
    });
    args.setTotalQuantity(totalQuantity);
    if (analyticsParams) args.trackEvent("add_to_cart", analyticsParams);
    if (args.mode === "buy") {
      args.onBuySuccess();
      return null;
    }
    const warningText =
      cart.warnings.length > 0 ? ` (${cart.warnings.map((w) => w.message).join("; ")})` : "";
    args.showCartToast({
      kind: "success",
      title: "Đã thêm vào giỏ hàng",
      productName: args.productName,
      productSlug: args.productSlug,
      variantName: args.variantName,
      priceVnd: args.priceVnd,
      imageUrl: args.imageUrl,
      imageAlt: args.imageAlt,
      addedQuantity: args.quantity,
      totalCartQuantity: totalQuantity
    });
    return {
      type: "success",
      message: `Đã thêm ${args.variantName || args.productName} vào giỏ hàng.${warningText}`
    };
  } catch (error) {
    return {
      type: "error",
      message:
        error instanceof Error && error.name === "StoreApiError"
          ? error.message
          : "Không thể thêm sản phẩm vào giỏ hàng. Vui lòng thử lại."
    };
  }
}
