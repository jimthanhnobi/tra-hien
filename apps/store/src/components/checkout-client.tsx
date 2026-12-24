"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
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
const RefreshCw = mkIcon("M3 12a9 9 0 0 1 15.5-6.36L21 8m0-5v5h-5M21 12a9 9 0 0 1-15.5 6.36L3 16m0 5v-5h5");
import { PanelSkeleton } from "@/components/ui/skeleton";
import type { PublicSettings } from "@/lib/server-api";
import {
  CheckoutOrderSubmitter,
  StoreApiError,
  extractPriceChangedQuote,
  storeApi,
  type AccountAddressView,
  type AccountProfileView,
  type PlaceStoreOrderRequest,
  type StoreCartView,
  type StoreCheckoutQuoteView
} from "@/lib/browser-api";
import {
  buildAddPaymentInfoParams,
  buildAddShippingInfoParams,
  buildBeginCheckoutParams,
  type Ga4ItemInput
} from "@/lib/analytics/ga4";
import {
  buildOrderConfirmationSnapshot,
  saveOrderConfirmationSnapshot
} from "@/lib/order-confirmation";
import { formatVnd, normalizeVnPhone, paymentMethodLabel, toNumber } from "@/lib/format";
import { useAnalyticsConsent } from "@/components/analytics-consent-provider";
import { LoadErrorPanel } from "@/components/load-error-panel";
import { clearOrderSent, hasUnansweredOrder, markOrderSent } from "@/lib/unanswered-order";
import { useStoreCart } from "@/components/store-cart-context";

type ProvinceOption = { code: string; name: string };
type WardOption = { code: string; name: string };

function quoteToGa4Items(quote: StoreCheckoutQuoteView): Ga4ItemInput[] {
  return quote.lines
    .filter((line) => line.isAvailable)
    .map((line) => ({
      itemId: line.sku,
      itemName: line.productName,
      itemVariant: line.variantName,
      price: toNumber(line.unitPriceVnd),
      quantity: toNumber(line.quantity)
    }));
}

function cartToGa4Items(cart: StoreCartView | null): Ga4ItemInput[] {
  if (!cart || cart.items.some((item) => !item.isAvailable)) return [];
  return cart.items.map((item) => ({
    itemId: item.sku,
    itemName: item.productName,
    itemVariant: item.variantName,
    price: toNumber(item.unitPriceVnd ?? 0),
    quantity: toNumber(item.quantity)
  }));
}

/** The input to send the customer to for each field name the API refuses. */
const FIELD_IDS: Record<string, string> = {
  "contact.name": "contact-name",
  "contact.phone": "contact-phone",
  "contact.email": "contact-email",
  "shipping.receiverName": "receiver-name",
  "shipping.receiverPhone": "receiver-phone",
  "shipping.provinceCode": "shipping-province",
  provinceCode: "shipping-province",
  "shipping.wardCode": "shipping-ward",
  "shipping.addressLine": "shipping-address",
  customerNote: "customer-note",
  acceptTerms: "checkout-accept-terms",
  discountCode: "checkout-discount-code",
  referralCode: "checkout-referral-code"
};

type AdjustedItem = { variantId: string; name: string; quantity: number };

const lineName = (line: { productName: string; variantName?: string | null }) =>
  line.variantName ? `${line.productName} (${line.variantName})` : line.productName;

/** Names the pieces the API refused for lack of stock; empty when it did not say which. */
function describeShortage(error: StoreApiError, lines: StoreCheckoutQuoteView["lines"]): string {
  const items = Array.isArray(error.data.items) ? (error.data.items as Array<Record<string, unknown>>) : [];
  return items
    .flatMap((item) => {
      const line = lines.find((l) => l.variantId === item?.variantId);
      if (!line) return [];
      const available = Number(item.available) || 0;
      return [`${lineName(line)} ${available > 0 ? `chỉ còn ${available}` : "đã hết hàng"}`];
    })
    .join("; ");
}

type OrderAttempt = {
  payload: PlaceStoreOrderRequest;
  lines: StoreCheckoutQuoteView["lines"];
};

/** Where to look for an order whose answer never came, and the way on when there is none. */
function CheckOrderFirst({ signedIn, onNoOrder }: { signedIn: boolean; onNoOrder: () => void }) {
  const linkClass = "font-semibold text-[#8A4B16] underline transition-colors hover:text-[#3B1F11]";
  return (
    <>
      <p className="mt-1">
        {signedIn
          ? "Hãy xem mục Đơn hàng trong tài khoản (đăng nhập lại nếu được yêu cầu), xem email xác nhận hoặc gọi cửa hàng để hỏi."
          : "Hãy xem email xác nhận, tra cứu nếu bạn có mã đơn, hoặc gọi cửa hàng để hỏi."}{" "}
        Nếu đã có đơn thì không cần đặt lại. Nếu chưa có, hoặc muốn mua thêm, bạn có thể đặt đơn mới.
      </p>
      <div className="mt-3 flex flex-wrap items-center gap-3">
        {signedIn ? (
          <Link href="/tai-khoan?tab=orders" target="_blank" className={linkClass}>
            Đơn hàng của tôi (mở trang mới)
          </Link>
        ) : null}
        <Link href="/tra-cuu-don" target="_blank" className={linkClass}>
          Tra cứu đơn hàng (mở trang mới)
        </Link>
        <button
          type="button"
          data-testid="checkout-confirm-no-order"
          onClick={onNoOrder}
          className="rounded-[2px] border border-[#3B1F11] bg-white px-3 py-1.5 font-semibold text-[#3B1F11] transition-colors hover:bg-[#3B1F11] hover:text-white focus-visible:outline-2 focus-visible:outline-[var(--tea-btn)]"
        >
          Tôi đã kiểm tra, cho tôi đặt đơn mới
        </button>
      </div>
    </>
  );
}

export function CheckoutClient({ settings }: { settings: PublicSettings | null }) {
  const router = useRouter();
  const { setTotalQuantity } = useStoreCart();
  const { analyticsGranted, trackEvent } = useAnalyticsConsent();
  const submitterRef = useRef(new CheckoutOrderSubmitter(storeApi));
  const beginCheckoutSentRef = useRef(false);
  const lastShippingTierSentRef = useRef<string | null>(null);
  const lastPaymentMethodSentRef = useRef<string | null>(null);

  const enabledPaymentMethods = useMemo(() => {
    const raw = settings?.paymentMethodsEnabled ?? ["bank_transfer", "cod"];
    const valid = raw.filter((m): m is "bank_transfer" | "cod" => m === "bank_transfer" || m === "cod");
    return valid.length > 0 ? valid : (["bank_transfer", "cod"] as const);
  }, [settings]);

  const [loading, setLoading] = useState(true);
  const [cart, setCart] = useState<StoreCartView | null>(null);
  const [provinces, setProvinces] = useState<ProvinceOption[]>([]);
  const [wards, setWards] = useState<WardOption[]>([]);
  const [account, setAccount] = useState<AccountProfileView | null>(null);
  const [savedAddresses, setSavedAddresses] = useState<AccountAddressView[]>([]);

  const [contactName, setContactName] = useState("");
  const [contactPhone, setContactPhone] = useState("");
  const [contactEmail, setContactEmail] = useState("");
  const [sameAsContact, setSameAsContact] = useState(true);
  const [receiverName, setReceiverName] = useState("");
  const [receiverPhone, setReceiverPhone] = useState("");
  const [provinceCode, setProvinceCode] = useState("");
  const [wardCode, setWardCode] = useState("");
  const [addressLine, setAddressLine] = useState("");
  const [customerNote, setCustomerNote] = useState("");
  const [saveAddress, setSaveAddress] = useState(false);

  const [paymentMethod, setPaymentMethod] = useState<"bank_transfer" | "cod">(
    enabledPaymentMethods[0]
  );
  const [discountCode, setDiscountCode] = useState("");
  const [referralCode, setReferralCode] = useState("");
  const [acceptTerms, setAcceptTerms] = useState(false);
  // BR-CRM-09: marketing consent checkbox MUST default to unchecked.
  const [marketingConsent, setMarketingConsent] = useState(false);
  const [websiteHoneypot, setWebsiteHoneypot] = useState("");

  const [quote, setQuote] = useState<StoreCheckoutQuoteView | null>(null);
  const [quoteLoading, setQuoteLoading] = useState(false);
  const [quoteError, setQuoteError] = useState<string | null>(null);

  const [priceChangedNotice, setPriceChangedNotice] = useState<{
    previousTotalVnd: number;
    newTotalVnd: number;
  } | null>(null);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [adjustedItems, setAdjustedItems] = useState<AdjustedItem[]>([]);
  const messagesRef = useRef<HTMLDivElement>(null);
  const [invalid, setInvalid] = useState<{ fieldId: string } | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [reconcileRequired, setReconcileRequired] = useState(false);
  // The order whose answer never arrived. Until it is settled the form is locked: the server may have
  // created it and emptied the cart, so nothing typed or quoted now can describe it.
  const [unsettled, setUnsettled] = useState<OrderAttempt | null>(null);
  // An order sent before this page was reloaded, still without an answer.
  const [earlierOrder, setEarlierOrder] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [wardsError, setWardsError] = useState(false);
  const [reloadKey, setReloadKey] = useState(0);
  const wardRequestRef = useRef(0);
  const quoteRequestRef = useRef(0);

  const loadWards = useCallback(async (provCode: string, preselectWard?: string) => {
    // The customer picks the ward: a guessed one sends the parcel to the wrong place.
    const request = ++wardRequestRef.current;
    setWards([]);
    setWardCode("");
    setWardsError(false);
    if (!provCode) return;
    try {
      const res = await storeApi.getWards(provCode);
      if (request !== wardRequestRef.current) return;
      setWards(res.items);
      if (preselectWard && res.items.some((w) => w.code === preselectWard)) {
        setWardCode(preselectWard);
      }
    } catch {
      if (request === wardRequestRef.current) setWardsError(true);
    }
  }, []);

  /**
   * BR-CRT-02/05: a quote lowers a quantity the stock no longer covers, but an order is checked against the quantity
   * saved in the cart. Saves the lowered numbers, so the order asks for exactly what the quote shows.
   */
  const saveAdjustedQuantities = useCallback(
    async (result: StoreCheckoutQuoteView) => {
      const lowered = result.lines.filter(
        (line) =>
          line.isAvailable &&
          result.warnings.some((w) => w.code === "quantity_adjusted" && w.variantId === line.variantId)
      );
      for (const line of lowered) {
        const quantity = toNumber(line.quantity);
        const updated = await storeApi.putCartItem(line.variantId, quantity);
        setCart(updated);
        setTotalQuantity(toNumber(updated.totalQuantity));
        setAdjustedItems((current) => [
          ...current.filter((item) => item.variantId !== line.variantId),
          { variantId: line.variantId, name: lineName(line), quantity }
        ]);
      }
    },
    [setTotalQuantity]
  );

  const fetchQuote = useCallback(
    async (provCode: string, voucher?: string, referral?: string): Promise<StoreCheckoutQuoteView | null> => {
      const request = ++quoteRequestRef.current; // Only the latest province or code may set the total.
      if (!provCode) {
        setQuote(null);
        setQuoteLoading(false);
        return null;
      }
      setQuoteLoading(true);
      setQuoteError(null);
      try {
        const result = await storeApi.quoteCheckout({
          provinceCode: provCode,
          discountCode: voucher?.trim() || null,
          referralCode: referral?.trim() || null
        });
        if (request !== quoteRequestRef.current) return null;
        try {
          await saveAdjustedQuantities(result);
        } catch {
          if (request !== quoteRequestRef.current) return null;
          // Without the saved numbers the order would be refused, so there is nothing to confirm yet.
          setQuote(null);
          setQuoteError("Tồn kho vừa thay đổi nhưng chưa cập nhật được giỏ hàng. Vui lòng bấm “Cập nhật” để thử lại.");
          return null;
        }
        if (request !== quoteRequestRef.current) return null;
        setQuote(result);
        return result;
      } catch (err) {
        if (request !== quoteRequestRef.current) return null;
        setQuoteError(err instanceof StoreApiError ? err.message : "Không thể tính báo giá đơn hàng.");
        return null;
      } finally {
        if (request === quoteRequestRef.current) setQuoteLoading(false);
      }
    },
    [saveAdjustedQuantities]
  );

  const emitShippingInfo = useCallback(
    (targetQuote: StoreCheckoutQuoteView | null) => {
      if (!targetQuote || targetQuote.hasUnavailableItems || targetQuote.lines.length === 0) return;
      const items = quoteToGa4Items(targetQuote);
      if (items.length === 0) return;
      const params = buildAddShippingInfoParams({
        valueVnd: toNumber(targetQuote.totalVnd),
        shippingFeeVnd: toNumber(targetQuote.shippingFeeVnd),
        items
      });
      if (lastShippingTierSentRef.current === params.shipping_tier) return;
      if (trackEvent("add_shipping_info", params)) {
        lastShippingTierSentRef.current = params.shipping_tier;
      }
    },
    [trackEvent]
  );

  const emitPaymentInfo = useCallback(
    (method: "bank_transfer" | "cod", targetQuote: StoreCheckoutQuoteView | null) => {
      if (!targetQuote || targetQuote.hasUnavailableItems || targetQuote.lines.length === 0) return;
      const items = quoteToGa4Items(targetQuote);
      if (items.length === 0) return;
      if (lastPaymentMethodSentRef.current === method) return;
      const params = buildAddPaymentInfoParams({
        valueVnd: toNumber(targetQuote.totalVnd),
        paymentMethod: method,
        items
      });
      if (trackEvent("add_payment_info", params)) {
        lastPaymentMethodSentRef.current = method;
      }
    },
    [trackEvent]
  );

  useEffect(() => {
    if (!analyticsGranted || loading || beginCheckoutSentRef.current) return;
    if (quote?.hasUnavailableItems) return;
    // Checkout begins when the page opens; a guest has no quote until a province is chosen.
    const items = quote ? quoteToGa4Items(quote) : cartToGa4Items(cart);
    if (items.length === 0) return;
    const sent = trackEvent(
      "begin_checkout",
      buildBeginCheckoutParams({
        valueVnd: toNumber(quote?.totalVnd ?? cart?.merchandiseVnd ?? 0),
        items
      })
    );
    if (sent) {
      beginCheckoutSentRef.current = true;
    }
  }, [analyticsGranted, cart, loading, quote, trackEvent]);

  useEffect(() => {
    let active = true;
    async function init() {
      setLoading(true);
      setLoadError(null);
      try {
        const [cartData, provinceList] = await Promise.all([
          storeApi.getCart(),
          storeApi.getProvinces()
        ]);
        if (!active) return;
        setEarlierOrder(hasUnansweredOrder());
        setCart(cartData);
        setTotalQuantity(toNumber(cartData.totalQuantity));
        setProvinces(provinceList.items);

        let initialProvince = "";
        let initialWard: string | undefined;

        try {
          const [profile, addresses] = await Promise.all([
            storeApi.getAccountProfile(),
            storeApi.getAccountAddresses()
          ]);
          if (active) {
            setAccount(profile);
            setSavedAddresses(addresses);
            setContactName(profile.fullName ?? "");
            setContactPhone(profile.phoneE164);
            if (profile.email) setContactEmail(profile.email);
            const defaultAddr = addresses.find((a) => a.isDefault) ?? addresses[0];
            if (defaultAddr && defaultAddr.isLocationActive) {
              initialProvince = defaultAddr.provinceCode;
              initialWard = defaultAddr.wardCode ?? undefined;
              setAddressLine(defaultAddr.addressLine);
              setReceiverName(defaultAddr.receiverName);
              setReceiverPhone(defaultAddr.receiverPhone);
              if (
                defaultAddr.receiverName !== profile.fullName ||
                defaultAddr.receiverPhone !== profile.phoneE164
              ) {
                setSameAsContact(false);
              }
            }
          }
        } catch {
          // Guest checkout when unauthenticated (401).
        }

        if (active && initialProvince) {
          setProvinceCode(initialProvince);
          await loadWards(initialProvince, initialWard);
          if (cartData.items.some((item) => item.isAvailable)) {
            await fetchQuote(initialProvince);
          }
        }
      } catch (err) {
        if (active) {
          setLoadError(
            err instanceof StoreApiError ? err.message : "Không thể tải dữ liệu thanh toán. Vui lòng kiểm tra kết nối mạng."
          );
        }
      } finally {
        if (active) setLoading(false);
      }
    }
    void init();
    return () => {
      active = false;
    };
  }, [fetchQuote, loadWards, setTotalQuantity, reloadKey]);

  async function handleProvinceChange(nextCode: string) {
    setProvinceCode(nextCode);
    setPriceChangedNotice(null);
    // Side by side: a slow ward list must not start a quote after a newer province or code did.
    void loadWards(nextCode);
    const updatedQuote = await fetchQuote(nextCode, discountCode, referralCode);
    if (nextCode && updatedQuote) {
      // Zero-PII shipping tier event only; never sends address, province, ward, name, or phone.
      lastShippingTierSentRef.current = null;
      emitShippingInfo(updatedQuote);
    }
  }

  async function handleApplyCodes() {
    setPriceChangedNotice(null);
    if (discountCode.trim() && referralCode.trim()) {
      setQuoteError("Mỗi đơn chỉ áp dụng tối đa 1 mã (mã giảm giá hoặc mã giới thiệu).");
      return;
    }
    if (!provinceCode) {
      setQuoteError("Vui lòng chọn Tỉnh/Thành phố trước khi áp dụng mã.");
      return;
    }
    await fetchQuote(provinceCode, discountCode, referralCode);
  }

  async function handleSelectSavedAddress(addr: AccountAddressView) {
    setReceiverName(addr.receiverName);
    setReceiverPhone(addr.receiverPhone);
    setSameAsContact(false);
    setAddressLine(addr.addressLine);
    setProvinceCode(addr.provinceCode);
    void loadWards(addr.provinceCode, addr.wardCode ?? undefined);
    const updatedQuote = await fetchQuote(addr.provinceCode, discountCode, referralCode);
    if (updatedQuote) {
      lastShippingTierSentRef.current = null;
      emitShippingInfo(updatedQuote);
    }
  }

  function handlePaymentMethodChange(method: "bank_transfer" | "cod") {
    setPaymentMethod(method);
    emitPaymentInfo(method, quote);
  }

  // Runs after the render that shows the message and unlocks the form.
  useEffect(() => {
    if (invalid && !submitting) document.getElementById(invalid.fieldId)?.focus();
  }, [invalid, submitting]);

  // A message that belongs to no field has no focus to bring it into view.
  useEffect(() => {
    if (submitError && !invalid && !submitting) messagesRef.current?.scrollIntoView({ block: "nearest" });
  }, [submitError, invalid, submitting]);

  function refuse(fieldId: string, message: string) {
    setSubmitError(message);
    setInvalid({ fieldId });
  }

  /** Marks the field at fault for screen readers and shows its message beside it. */
  const invalidProps = (fieldId: string) =>
    invalid?.fieldId === fieldId ? { "aria-invalid": true, "aria-describedby": `${fieldId}-invalid` } : {};
  const fieldError = (fieldId: string) =>
    invalid?.fieldId === fieldId && submitError ? (
      <p id={`${fieldId}-invalid`} className="mt-1 text-xs font-medium text-[var(--bad-fg)]">
        {submitError}
      </p>
    ) : null;

  async function handlePlaceOrder(event: React.FormEvent) {
    event.preventDefault();
    if (submitting || reconcileRequired || earlierOrder) return;
    setSubmitError(null);
    setInvalid(null);

    if (unsettled) {
      await sendOrder(unsettled);
      return;
    }

    if (!quote || quote.hasUnavailableItems || quote.lines.length === 0) {
      setSubmitError("Giỏ hàng hiện không có sản phẩm hợp lệ để đặt đơn.");
      return;
    }

    const normalizedContactPhone = normalizeVnPhone(contactPhone);
    if (!normalizedContactPhone) {
      refuse("contact-phone", "Số điện thoại liên hệ chưa đúng định dạng di động Việt Nam.");
      return;
    }

    const effectiveReceiverName = sameAsContact ? contactName.trim() : receiverName.trim();
    const effectiveReceiverPhoneRaw = sameAsContact ? contactPhone : receiverPhone;
    const normalizedReceiverPhone = normalizeVnPhone(effectiveReceiverPhoneRaw);

    if (contactName.trim().length < 2 || effectiveReceiverName.length < 2) {
      refuse(
        contactName.trim().length < 2 ? "contact-name" : "receiver-name",
        "Vui lòng nhập họ tên đầy đủ (tối thiểu 2 ký tự)."
      );
      return;
    }
    if (!normalizedReceiverPhone) {
      refuse("receiver-phone", "Số điện thoại người nhận chưa đúng định dạng di động Việt Nam.");
      return;
    }
    if (!provinceCode || !wardCode || addressLine.trim().length < 5) {
      refuse(
        !provinceCode ? "shipping-province" : !wardCode ? "shipping-ward" : "shipping-address",
        "Vui lòng chọn đầy đủ Tỉnh/Thành, Phường/Xã và địa chỉ chi tiết (tối thiểu 5 ký tự)."
      );
      return;
    }
    if (!acceptTerms) {
      refuse("checkout-accept-terms", "Vui lòng đồng ý với điều khoản mua hàng trước khi đặt đơn.");
      return;
    }
    if (discountCode.trim() && referralCode.trim()) {
      refuse("checkout-discount-code", "Mỗi đơn chỉ sử dụng tối đa 1 mã giảm giá hoặc mã giới thiệu.");
      return;
    }

    const payload: PlaceStoreOrderRequest = {
      contact: {
        name: contactName.trim(),
        phone: normalizedContactPhone,
        email: contactEmail.trim() || null
      },
      shipping: {
        receiverName: effectiveReceiverName,
        receiverPhone: normalizedReceiverPhone,
        provinceCode,
        wardCode,
        addressLine: addressLine.trim()
      },
      saveAddress: Boolean(account && saveAddress),
      customerNote: customerNote.trim() || null,
      paymentMethod,
      discountCode: discountCode.trim() || null,
      referralCode: referralCode.trim() || null,
      acceptTerms,
      marketingConsent,
      expectedTotalVnd: quote.totalVnd,
      website: websiteHoneypot || null
    };

    if (lastShippingTierSentRef.current === null) {
      emitShippingInfo(quote);
    }
    if (lastPaymentMethodSentRef.current !== paymentMethod) {
      emitPaymentInfo(paymentMethod, quote);
    }

    await sendOrder({ payload, lines: quote.lines });
  }

  /** The stock changed under the order: reads the cart and the quote again so that the next press can succeed. */
  async function refreshAfterShortage(attempt: OrderAttempt, error: StoreApiError) {
    const { shipping, discountCode: voucher, referralCode: referral } = attempt.payload;
    const [freshCart, freshQuote] = await Promise.all([
      storeApi.getCart().catch(() => null),
      fetchQuote(shipping.provinceCode, voucher ?? undefined, referral ?? undefined)
    ]);
    if (freshCart) {
      setCart(freshCart);
      setTotalQuantity(toNumber(freshCart.totalQuantity));
    }
    const shortage = describeShortage(error, attempt.lines);
    setSubmitError(
      `${shortage ? `Chưa đặt được đơn: ${shortage}.` : error.message} ${
        freshCart && freshQuote
          ? "Báo giá đã được cập nhật, vui lòng xem lại rồi bấm đặt hàng."
          : "Vui lòng bấm “Cập nhật” ở phần báo giá trước khi đặt lại."
      }`
    );
  }

  async function sendOrder(attempt: OrderAttempt) {
    setSubmitting(true);
    setPriceChangedNotice(null);
    const mark = markOrderSent();
    try {
      const created = await submitterRef.current.submit(attempt.payload);
      const snapshot = buildOrderConfirmationSnapshot(
        created,
        attempt.lines
          .filter((l) => l.isAvailable)
          .map((l) => ({
            sku: l.sku,
            productName: l.productName,
            variantName: l.variantName ?? null,
            unitPriceVnd: l.unitPriceVnd,
            quantity: l.quantity
          }))
      );
      saveOrderConfirmationSnapshot(snapshot);
      clearOrderSent(mark);
      setTotalQuantity(0);
      // The button stays off until the confirmation page opens: another press would be a new order.
      router.push(`/dat-hang-thanh-cong/${encodeURIComponent(created.orderCode)}`);
    } catch (error) {
      const phase = submitterRef.current.getState().phase;
      setUnsettled(phase === "uncertain" || phase === "reconcile" ? attempt : null);
      if (phase === "idle") clearOrderSent(mark);
      const refusedField =
        phase === "idle" && error instanceof StoreApiError
          ? Object.keys(error.fields).map((name) => FIELD_IDS[name]).find(Boolean)
          : undefined;
      if (refusedField) {
        // The receiver's own fields are hidden while the buyer is the receiver.
        const shown = document.getElementById(refusedField);
        setInvalid({ fieldId: shown ? refusedField : refusedField.replace("receiver-", "contact-") });
      }
      const freshQuote = phase === "idle" ? extractPriceChangedQuote(error) : null;
      if (freshQuote) {
        setQuote(freshQuote);
        setPriceChangedNotice({
          previousTotalVnd: attempt.payload.expectedTotalVnd,
          newTotalVnd: freshQuote.totalVnd
        });
        setSubmitError(
          "Giá sản phẩm hoặc phí vận chuyển đã thay đổi. Vui lòng xem lại báo giá mới và bấm đặt hàng lại để xác nhận."
        );
      } else if (
        phase === "idle" &&
        error instanceof StoreApiError &&
        (error.code === "out_of_stock" || error.code === "cart_has_unavailable_items")
      ) {
        await refreshAfterShortage(attempt, error);
      } else if (phase === "reconcile") {
        setReconcileRequired(true);
        setSubmitError("Chưa xác định được đơn vừa gửi đã được tạo hay chưa.");
      } else if (phase === "uncertain" && error instanceof StoreApiError && error.status === 429) {
        setSubmitError(`${error.message} Đơn vừa gửi vẫn đang chờ kiểm tra.`);
      } else if (phase === "idle" && error instanceof StoreApiError && error.fields.cart?.includes("cart_empty")) {
        setSubmitError(
          "Giỏ hàng đã trống, có thể bạn đã đặt đơn này ở một tab khác. Hãy xem email xác nhận hoặc tra cứu đơn trước khi đặt lại."
        );
      } else {
        setSubmitError(
          phase === "uncertain"
            ? "Kết nối bị gián đoạn khi gửi đơn. Đơn có thể đã được tạo. Bấm “Kiểm tra đơn vừa gửi” để xem kết quả; hệ thống không tạo đơn trùng."
            : error instanceof Error
              ? error.message
              : "Không thể đặt đơn. Vui lòng thử lại."
        );
      }
      setSubmitting(false);
    }
  }

  function handleNoOrder() {
    submitterRef.current.confirmNoOrder();
    clearOrderSent();
    setEarlierOrder(false);
    setReconcileRequired(false);
    setUnsettled(null);
    setSubmitError(null);
  }

  if (loading) {
    return <PanelSkeleton label="Đang chuẩn bị thông tin thanh toán..." />;
  }

  if (loadError || !cart) {
    return (
      <LoadErrorPanel
        message={loadError ?? "Không thể tải dữ liệu thanh toán."}
        onRetry={() => setReloadKey((n) => n + 1)}
      />
    );
  }

  const earlierOrderNotice = earlierOrder ? (
    <div
      role="alert"
      data-testid="checkout-earlier-order"
      className="rounded-[2px] border border-[var(--warn-fg)]/35 bg-[var(--warn-bg)] p-4 text-sm text-[var(--warn-fg)]"
    >
      <p className="font-bold">Lần đặt hàng trước chưa nhận được kết quả, đơn có thể đã được tạo.</p>
      <CheckOrderFirst signedIn={account !== null} onNoOrder={handleNoOrder} />
    </div>
  ) : null;

  if (cart.items.length === 0) {
    return (
      <div className="space-y-6">
      {earlierOrderNotice}
      <div className="rounded-none border border-[#EAEAEA] bg-white p-10 text-center">
        <p className="text-lg font-semibold text-[#0A0A0A]">Giỏ hàng của bạn đang trống</p>
        <p className="mt-2 text-sm text-[#474747]">
          Vui lòng thêm sản phẩm vào giỏ trước khi tiến hành thanh toán.
        </p>
        <Link
          href="/"
          className="mt-5 inline-block rounded-[2px] bg-[#3B1F11] px-5 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-[#522C19] focus-visible:outline-2 focus-visible:outline-[var(--tea-btn)]"
        >
          Về trang chủ
        </Link>
      </div>
      </div>
    );
  }

  if (cart.hasUnavailableItems) {
    return (
      <div className="space-y-6">
      {earlierOrderNotice}
      <div
        ref={messagesRef}
        role="alert"
        data-testid="checkout-unavailable-items"
        className="scroll-mt-28 rounded-[2px] border border-[var(--bad-fg)]/30 bg-[var(--bad-bg)] p-6 text-sm text-[var(--bad-fg)]"
      >
        <p className="font-semibold">Giỏ hàng có sản phẩm không còn khả dụng.</p>
        <ul className="mt-1 list-disc pl-5">
          {cart.items.filter((item) => !item.isAvailable).map((item) => (
            <li key={item.variantId}>{lineName(item)}</li>
          ))}
        </ul>
        <p className="mt-1">Vui lòng quay lại giỏ hàng để xóa các sản phẩm không khả dụng trước khi đặt đơn.</p>
        <Link
          href="/gio-hang"
          className="mt-4 inline-block rounded-[2px] bg-[#3B1F11] px-4 py-2 font-semibold text-white transition-colors hover:bg-[#522C19] focus-visible:outline-2 focus-visible:outline-[var(--tea-btn)]"
        >
          Quay lại giỏ hàng
        </Link>
      </div>
      </div>
    );
  }

  return (
    <form
      onSubmit={handlePlaceOrder}
      onChange={(event) => {
        if ((event.target as HTMLElement).id === invalid?.fieldId) setInvalid(null);
      }}
      className="grid gap-8 lg:grid-cols-[1fr_380px] lg:items-start"
      noValidate
    >
      {/* Hidden honeypot field per BR-CRT-09 */}
      <div className="hidden" aria-hidden="true">
        <label htmlFor="checkout-website">Website</label>
        <input
          id="checkout-website"
          name="website"
          type="text"
          tabIndex={-1}
          autoComplete="off"
          value={websiteHoneypot}
          onChange={(e) => setWebsiteHoneypot(e.target.value)}
        />
      </div>

      <div className="min-w-0 space-y-6">
        {earlierOrderNotice}
        <fieldset disabled={unsettled !== null} data-testid="checkout-form-fields" className="min-w-0 space-y-6">
        <legend className="sr-only">Thông tin đặt hàng</legend>
        <section className="space-y-4 rounded-none border border-[#EAEAEA] bg-white p-6">
          <h2 className="border-b border-[#EAEAEA] pb-3 text-lg font-bold text-[#0A0A0A]">1. Thông tin người đặt</h2>
          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <label htmlFor="contact-name" className="block text-sm font-medium text-[#0A0A0A]">
                Họ và tên *
              </label>
              <input
                id="contact-name"
                autoComplete="name"
                type="text"
                required
                value={contactName}
                onChange={(e) => setContactName(e.target.value)}
                className="mt-1 w-full rounded-[2px] border border-[#CCCCCC] bg-white px-3 py-2 text-sm text-[#0A0A0A] focus:border-[#3B1F11] focus-visible:outline-2 focus-visible:outline-[var(--tea-btn)]"
                {...invalidProps("contact-name")}
              />
              {fieldError("contact-name")}
            </div>
            <div>
              <label htmlFor="contact-phone" className="block text-sm font-medium text-[#0A0A0A]">
                Số điện thoại *
              </label>
              <input
                id="contact-phone"
                autoComplete="tel"
                type="tel"
                required
                placeholder="09xxxxxxxx"
                value={contactPhone}
                onChange={(e) => setContactPhone(e.target.value)}
                className="mt-1 w-full rounded-[2px] border border-[#CCCCCC] bg-white px-3 py-2 text-sm text-[#0A0A0A] focus:border-[#3B1F11] focus-visible:outline-2 focus-visible:outline-[var(--tea-btn)]"
                {...invalidProps("contact-phone")}
              />
              {fieldError("contact-phone")}
            </div>
            <div className="sm:col-span-2">
              <label htmlFor="contact-email" className="block text-sm font-medium text-[#0A0A0A]">
                Email nhận xác nhận đơn (tùy chọn)
              </label>
              <input
                id="contact-email"
                autoComplete="email"
                type="email"
                value={contactEmail}
                onChange={(e) => setContactEmail(e.target.value)}
                className="mt-1 w-full rounded-[2px] border border-[#CCCCCC] bg-white px-3 py-2 text-sm text-[#0A0A0A] focus:border-[#3B1F11] focus-visible:outline-2 focus-visible:outline-[var(--tea-btn)]"
                {...invalidProps("contact-email")}
              />
              {fieldError("contact-email")}
            </div>
          </div>
        </section>

        <section className="space-y-4 rounded-none border border-[#EAEAEA] bg-white p-6">
          <h2 className="border-b border-[#EAEAEA] pb-3 text-lg font-bold text-[#0A0A0A]">2. Địa chỉ nhận hàng</h2>

          {savedAddresses.length > 0 ? (
            <div className="space-y-2">
              <p className="text-xs font-semibold uppercase tracking-wider text-[#474747]">
                Chọn nhanh từ sổ địa chỉ
              </p>
              <div className="flex flex-wrap gap-2">
                {savedAddresses
                  .filter((a) => a.isLocationActive)
                  .map((addr) => (
                    <button
                      key={addr.id}
                      type="button"
                      onClick={() => handleSelectSavedAddress(addr)}
                      className="rounded-[2px] border border-[#CCCCCC] bg-[#FAF6F0] px-3 py-1.5 text-left text-xs transition-colors hover:border-[#3B1F11] focus-visible:outline-2 focus-visible:outline-[var(--tea-btn)]"
                    >
                      <span className="font-semibold text-[#0A0A0A]">
                        {addr.label || addr.receiverName}
                      </span>
                      <span className="block text-[#474747]">
                        {addr.addressLine}, {addr.provinceName}
                      </span>
                    </button>
                  ))}
              </div>
            </div>
          ) : null}

          <label className="flex items-center gap-2 text-sm text-[#0A0A0A]">
            <input
              type="checkbox"
              checked={sameAsContact}
              onChange={(e) => setSameAsContact(e.target.checked)}
              className="h-4 w-4 accent-[#3B1F11]"
            />
            Người nhận là người đặt hàng
          </label>

          {!sameAsContact ? (
            <div className="grid gap-4 sm:grid-cols-2">
              <div>
                <label htmlFor="receiver-name" className="block text-sm font-medium text-[#0A0A0A]">
                  Họ tên người nhận *
                </label>
                <input
                  id="receiver-name"
                  autoComplete="shipping name"
                  type="text"
                  required
                  value={receiverName}
                  onChange={(e) => setReceiverName(e.target.value)}
                  className="mt-1 w-full rounded-[2px] border border-[#CCCCCC] bg-white px-3 py-2 text-sm text-[#0A0A0A] focus:border-[#3B1F11] focus-visible:outline-2 focus-visible:outline-[var(--tea-btn)]"
                  {...invalidProps("receiver-name")}
                />
                {fieldError("receiver-name")}
              </div>
              <div>
                <label htmlFor="receiver-phone" className="block text-sm font-medium text-[#0A0A0A]">
                  Số điện thoại người nhận *
                </label>
                <input
                  id="receiver-phone"
                  autoComplete="shipping tel"
                  type="tel"
                  required
                  value={receiverPhone}
                  onChange={(e) => setReceiverPhone(e.target.value)}
                  className="mt-1 w-full rounded-[2px] border border-[#CCCCCC] bg-white px-3 py-2 text-sm text-[#0A0A0A] focus:border-[#3B1F11] focus-visible:outline-2 focus-visible:outline-[var(--tea-btn)]"
                  {...invalidProps("receiver-phone")}
                />
                {fieldError("receiver-phone")}
              </div>
            </div>
          ) : null}

          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <label htmlFor="shipping-province" className="block text-sm font-medium text-[#0A0A0A]">
                Tỉnh / Thành phố *
              </label>
              <select
                id="shipping-province"
                autoComplete="shipping address-level1"
                required
                value={provinceCode}
                onChange={(e) => handleProvinceChange(e.target.value)}
                {...invalidProps("shipping-province")}
                className="mt-1 w-full rounded-[2px] border border-[#CCCCCC] bg-white px-3 py-2 text-sm text-[#0A0A0A] focus:border-[#3B1F11] focus-visible:outline-2 focus-visible:outline-[var(--tea-btn)]"
              >
                <option value="">-- Chọn Tỉnh/Thành --</option>
                {provinces.map((p) => (
                  <option key={p.code} value={p.code}>
                    {p.name}
                  </option>
                ))}
              </select>
              {fieldError("shipping-province")}
            </div>
            <div>
              <label htmlFor="shipping-ward" className="block text-sm font-medium text-[#0A0A0A]">
                Phường / Xã *
              </label>
              <select
                id="shipping-ward"
                required
                disabled={!provinceCode}
                aria-describedby={wardsError ? "shipping-ward-error" : undefined}
                value={wardCode}
                onChange={(e) => setWardCode(e.target.value)}
                {...invalidProps("shipping-ward")}
                className="mt-1 w-full rounded-[2px] border border-[#CCCCCC] bg-white px-3 py-2 text-sm text-[#0A0A0A] focus:border-[#3B1F11] focus-visible:outline-2 focus-visible:outline-[var(--tea-btn)]"
              >
                <option value="">-- Chọn Phường/Xã --</option>
                {wards.map((w) => (
                  <option key={w.code} value={w.code}>
                    {w.name}
                  </option>
                ))}
              </select>
              {fieldError("shipping-ward")}
              {wardsError ? (
                <p id="shipping-ward-error" role="alert" className="mt-1 text-xs text-[var(--bad-fg)]">
                  Không tải được danh sách phường/xã.{" "}
                  <button type="button" onClick={() => void loadWards(provinceCode)} className="font-semibold underline">
                    Thử lại
                  </button>
                </p>
              ) : null}
            </div>
            <div className="sm:col-span-2">
              <label htmlFor="shipping-address" className="block text-sm font-medium text-[#0A0A0A]">
                Địa chỉ chi tiết (số nhà, đường) *
              </label>
              <input
                id="shipping-address"
                autoComplete="shipping address-line1"
                type="text"
                required
                value={addressLine}
                onChange={(e) => setAddressLine(e.target.value)}
                placeholder="Ví dụ: 123 Nguyễn Trãi"
                className="mt-1 w-full rounded-[2px] border border-[#CCCCCC] bg-white px-3 py-2 text-sm text-[#0A0A0A] focus:border-[#3B1F11] focus-visible:outline-2 focus-visible:outline-[var(--tea-btn)]"
                {...invalidProps("shipping-address")}
              />
              {fieldError("shipping-address")}
            </div>
            <div className="sm:col-span-2">
              <label htmlFor="customer-note" className="block text-sm font-medium text-[#0A0A0A]">
                Ghi chú giao hàng (tùy chọn)
              </label>
              <textarea
                id="customer-note"
                rows={2}
                maxLength={500}
                value={customerNote}
                onChange={(e) => setCustomerNote(e.target.value)}
                className="mt-1 w-full rounded-[2px] border border-[#CCCCCC] bg-white px-3 py-2 text-sm text-[#0A0A0A] focus:border-[#3B1F11] focus-visible:outline-2 focus-visible:outline-[var(--tea-btn)]"
                {...invalidProps("customer-note")}
              />
              {fieldError("customer-note")}
            </div>
          </div>

          {account ? (
            <label className="flex items-center gap-2 text-sm text-[#0A0A0A]">
              <input
                type="checkbox"
                checked={saveAddress}
                onChange={(e) => setSaveAddress(e.target.checked)}
                className="h-4 w-4 accent-[#3B1F11]"
              />
              Lưu địa chỉ này vào sổ địa chỉ tài khoản
            </label>
          ) : null}
        </section>

        <section className="space-y-4 rounded-none border border-[#EAEAEA] bg-white p-6">
          <h2 className="border-b border-[#EAEAEA] pb-3 text-lg font-bold text-[#0A0A0A]">3. Phương thức thanh toán</h2>
          <div className="space-y-2.5" role="radiogroup" aria-label="Phương thức thanh toán">
            {enabledPaymentMethods.map((method) => (
              <label
                key={method}
                className={`flex cursor-pointer items-start gap-3 rounded-[2px] border p-3.5 text-sm ${
                  paymentMethod === method
                    ? "border-[#3B1F11] bg-[#FAF6F0]"
                    : "border-[#EAEAEA] bg-white hover:border-[#CCCCCC]"
                }`}
              >
                <input
                  type="radio"
                  name="paymentMethod"
                  value={method}
                  checked={paymentMethod === method}
                  onChange={() => handlePaymentMethodChange(method)}
                  className="mt-1 h-4 w-4 accent-[#3B1F11]"
                />
                <span>
                  <span className="block font-semibold text-[#0A0A0A]">
                    {paymentMethodLabel(method)}
                  </span>
                  <span className="block text-xs text-[#474747]">
                    {method === "bank_transfer"
                      ? "Quét mã VietQR trên trang xác nhận đơn; đơn được tự động xác nhận ngay khi nhận đủ thanh toán."
                      : "Thanh toán tiền mặt khi nhận hàng và kiểm tra gói trà cụ."}
                  </span>
                </span>
              </label>
            ))}
          </div>
        </section>

        <section className="space-y-4 rounded-none border border-[#EAEAEA] bg-white p-6">
          <h2 className="border-b border-[#EAEAEA] pb-3 text-lg font-bold text-[#0A0A0A]">4. Xác nhận &amp; đồng ý</h2>
          <label className="flex items-start gap-2.5 text-sm text-[#0A0A0A]">
            <input
              id="checkout-accept-terms"
              type="checkbox"
              checked={acceptTerms}
              onChange={(e) => setAcceptTerms(e.target.checked)}
              className="mt-0.5 h-4 w-4 shrink-0 accent-[#3B1F11]"
              {...invalidProps("checkout-accept-terms")}
            />
            <span>
              Tôi đồng ý với{" "}
              <Link href="/trang/dieu-khoan-su-dung" target="_blank" className="font-semibold text-[#8A4B16] transition-colors hover:text-[#3B1F11]">
                Điều khoản sử dụng (mở trang mới)
              </Link>{" "}
              và{" "}
              <Link href="/trang/chinh-sach-doi-tra" target="_blank" className="font-semibold text-[#8A4B16] transition-colors hover:text-[#3B1F11]">
                Chính sách đổi trả (mở trang mới)
              </Link>{" "}
              của Trà Tâm Giao. *
            </span>
          </label>
          {fieldError("checkout-accept-terms")}
          <label className="flex items-start gap-2.5 text-sm text-[#474747]">
            <input
              id="checkout-marketing-consent"
              type="checkbox"
              checked={marketingConsent}
              onChange={(e) => setMarketingConsent(e.target.checked)}
              className="mt-0.5 h-4 w-4 shrink-0 accent-[#3B1F11]"
            />
            <span>
              Tôi đồng ý nhận thông tin tác phẩm mới qua Zalo cá nhân từ Trà Tâm Giao (tùy chọn, có thể thay đổi hoặc rút lại bất cứ lúc nào tại{" "}
              <Link
                href="/tai-khoan?tab=privacy"
                target="_blank"
                data-testid="checkout-manage-consents-link"
                className="font-semibold text-[#8A4B16] transition-colors hover:text-[#3B1F11]"
              >
                Quản lý tùy chọn nhận tin (mở trang mới)
              </Link>
              ).
            </span>
          </label>
        </section>
        </fieldset>
      </div>

      <aside className="min-w-0 space-y-4 rounded-none border border-[#EAEAEA] bg-white p-6">
        <div className="flex items-center justify-between">
          <h2 className="text-lg font-bold text-[#0A0A0A]">Báo giá đơn hàng</h2>
          <button
            type="button"
            onClick={handleApplyCodes}
            disabled={quoteLoading || unsettled !== null}
            className="inline-flex items-center gap-1 text-xs font-medium text-[#8A4B16] transition-colors hover:text-[#3B1F11] focus-visible:outline-2 focus-visible:outline-[var(--tea-btn)]"
          >
            <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
            Cập nhật
          </button>
        </div>

        <fieldset disabled={unsettled !== null} className="min-w-0 space-y-3 border-y border-[#EAEAEA] py-4">
          <legend className="sr-only">Mã giảm giá hoặc mã giới thiệu</legend>
          <div>
            <label htmlFor="checkout-discount-code" className="block text-xs font-medium text-[#474747]">
              Mã giảm giá (Voucher)
            </label>
            <div className="mt-1 flex gap-2">
              <input
                id="checkout-discount-code"
                autoComplete="off"
                type="text"
                value={discountCode}
                onChange={(e) => setDiscountCode(e.target.value)}
                placeholder="Nhập mã giảm giá"
                className="min-w-0 flex-1 rounded-[2px] border border-[#CCCCCC] bg-white px-3 py-1.5 text-sm text-[#0A0A0A] focus:border-[#3B1F11] focus-visible:outline-2 focus-visible:outline-[var(--tea-btn)]"
                {...invalidProps("checkout-discount-code")}
              />
              <button
                type="button"
                onClick={handleApplyCodes}
                className="shrink-0 rounded-[2px] border border-[#3B1F11] bg-white px-3 py-1.5 text-xs font-semibold text-[#3B1F11] transition-colors hover:bg-[#3B1F11] hover:text-white focus-visible:outline-2 focus-visible:outline-[var(--tea-btn)]"
              >
                Áp dụng
              </button>
            </div>
            {fieldError("checkout-discount-code")}
          </div>

          <div>
            <label htmlFor="checkout-referral-code" className="block text-xs font-medium text-[#474747]">
              Mã giới thiệu từ bạn bè (chỉ dùng 1 trong 2 mã)
            </label>
            <div className="mt-1 flex gap-2">
              <input
                id="checkout-referral-code"
                autoComplete="off"
                type="text"
                value={referralCode}
                onChange={(e) => setReferralCode(e.target.value)}
                placeholder="Nhập mã giới thiệu (không bắt buộc)"
                className="min-w-0 flex-1 rounded-[2px] border border-[#CCCCCC] bg-white px-3 py-1.5 text-sm text-[#0A0A0A] focus:border-[#3B1F11] focus-visible:outline-2 focus-visible:outline-[var(--tea-btn)]"
                {...invalidProps("checkout-referral-code")}
              />
              <button
                type="button"
                data-testid="checkout-apply-referral-btn"
                onClick={handleApplyCodes}
                className="shrink-0 rounded-[2px] border border-[#3B1F11] bg-white px-3 py-1.5 text-xs font-semibold text-[#3B1F11] transition-colors hover:bg-[#3B1F11] hover:text-white focus-visible:outline-2 focus-visible:outline-[var(--tea-btn)]"
              >
                Áp dụng
              </button>
            </div>
            {fieldError("checkout-referral-code")}
          </div>

          {quoteError ? (
            <p role="alert" className="text-xs font-medium text-[var(--bad-fg)]">
              {quoteError}
            </p>
          ) : null}
        </fieldset>

        {quote ? (
          <>
            <ul className="space-y-2 text-sm">
              {quote.lines.map((line) => (
                <li key={line.variantId} className="flex justify-between gap-3">
                  <span className="min-w-0 text-[#0A0A0A]">
                    {line.productName}
                    {line.variantName ? ` (${line.variantName})` : ""} × {line.quantity}
                  </span>
                  <span className="shrink-0 font-medium text-[#0A0A0A]">
                    {formatVnd(line.lineTotalVnd)}
                  </span>
                </li>
              ))}
            </ul>

            <dl className="space-y-2 border-t border-[#EAEAEA] pt-4 text-sm">
              <div className="flex justify-between gap-2">
                <dt className="text-[#474747]">Tiền hàng</dt>
                <dd className="font-medium text-[#0A0A0A]">{formatVnd(quote.merchandiseVnd)}</dd>
              </div>
              {quote.discountVnd > 0 ? (
                <div className="flex justify-between gap-2 text-[var(--ok-fg)]">
                  <dt>Giảm giá {quote.discountLabel ? `(${quote.discountLabel})` : ""}</dt>
                  <dd className="font-medium">−{formatVnd(quote.discountVnd)}</dd>
                </div>
              ) : null}
              <div className="flex justify-between gap-2">
                <dt className="text-[#474747]">Phí vận chuyển</dt>
                <dd className="font-medium text-[#0A0A0A]">
                  {quote.shippingFeeVnd === 0 ? "Miễn phí" : formatVnd(quote.shippingFeeVnd)}
                </dd>
              </div>
              <div className="flex justify-between gap-2 border-t border-[#EAEAEA] pt-3 text-base font-bold text-[#DF0000]">
                <dt className="text-[#0A0A0A]">Tổng thanh toán</dt>
                <dd data-testid="checkout-total-vnd">{formatVnd(quote.totalVnd)}</dd>
              </div>
            </dl>
          </>
        ) : (
          <div className="space-y-3 text-sm text-[#474747]">
            <ul className="space-y-2">
              {cart.items.map((item) => (
                <li key={item.variantId} className="flex justify-between gap-3 text-[#0A0A0A]">
                  <span className="min-w-0">
                    {item.productName}
                    {item.variantName ? ` (${item.variantName})` : ""} × {item.quantity}
                  </span>
                  <span className="shrink-0 font-medium">{formatVnd(toNumber(item.lineTotalVnd))}</span>
                </li>
              ))}
            </ul>
            <p data-testid="checkout-quote-hint">
              {quoteLoading ? "Đang tính báo giá..." : "Chọn Tỉnh/Thành phố để xem phí giao hàng và đặt đơn."}
            </p>
          </div>
        )}

        {/* Right above the button: on a phone the top of the form is far out of sight when it is pressed. */}
        <div ref={messagesRef} className="scroll-mt-28 space-y-4 empty:hidden">
        {adjustedItems.length > 0 ? (
          <div
            role="status"
            data-testid="checkout-quantity-adjusted"
            className="rounded-[2px] border border-[var(--warn-fg)]/35 bg-[var(--warn-bg)] p-4 text-sm text-[var(--warn-fg)]"
          >
            <p className="font-bold">Số lượng đã được giảm về mức tối đa có thể mua</p>
            <ul className="mt-1 list-disc pl-5">
              {adjustedItems.map((item) => (
                <li key={item.variantId}>
                  {item.name}: số lượng mới là {item.quantity}
                </li>
              ))}
            </ul>
          </div>
        ) : null}
        {priceChangedNotice ? (
          <div
            role="alert"
            data-testid="price-changed-banner"
            className="rounded-[2px] border border-[var(--warn-fg)]/35 bg-[var(--warn-bg)] p-4 text-sm text-[var(--warn-fg)]"
          >
            <p className="flex items-center gap-2 font-bold">
              <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden="true" />
              Giá đơn hàng đã được cập nhật
            </p>
            <p className="mt-1">
              Tổng đơn thay đổi từ{" "}
              <span className="line-through">{formatVnd(priceChangedNotice.previousTotalVnd)}</span>{" "}
              thành{" "}
              <strong data-testid="price-changed-new-total">
                {formatVnd(priceChangedNotice.newTotalVnd)}
              </strong>
              . Chưa có đơn hàng nào được tạo — hãy kiểm tra và bấm xác nhận đặt hàng lại.
            </p>
          </div>
        ) : null}

        {submitError ? (
          <div
            role="alert"
            data-testid="checkout-error-banner"
            className="rounded-[2px] border border-[var(--bad-fg)]/30 bg-[var(--bad-bg)] p-4 text-sm text-[var(--bad-fg)]"
          >
            <p>{submitError}</p>
            {reconcileRequired ? <CheckOrderFirst signedIn={account !== null} onNoOrder={handleNoOrder} /> : null}
          </div>
        ) : null}
        </div>

        <button
          type="submit"
          disabled={submitting || reconcileRequired || earlierOrder || (!unsettled && (quoteLoading || !quote))}
          data-testid="checkout-submit-btn"
          className="w-full rounded-[2px] bg-[#3B1F11] px-4 py-3 text-sm font-semibold text-white transition-colors hover:bg-[#522C19] focus-visible:outline-2 focus-visible:outline-[var(--tea-btn)] disabled:opacity-50"
        >
          {submitting
            ? "Đang xử lý đơn hàng..."
            : unsettled
              ? "Kiểm tra đơn vừa gửi"
              : priceChangedNotice
              ? "Xác nhận đặt hàng với giá mới"
              : "Đặt hàng"}
        </button>
      </aside>
    </form>
  );
}
