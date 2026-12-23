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
  const [submitting, setSubmitting] = useState(false);
  const [reconcileRequired, setReconcileRequired] = useState(false);

  const loadWards = useCallback(async (provCode: string, preselectWard?: string) => {
    if (!provCode) {
      setWards([]);
      setWardCode("");
      return;
    }
    try {
      const res = await storeApi.getWards(provCode);
      setWards(res.items);
      if (preselectWard && res.items.some((w) => w.code === preselectWard)) {
        setWardCode(preselectWard);
      } else {
        setWardCode(res.items[0]?.code ?? "");
      }
    } catch {
      setWards([]);
      setWardCode("");
    }
  }, []);

  const fetchQuote = useCallback(
    async (provCode: string, voucher?: string, referral?: string): Promise<StoreCheckoutQuoteView | null> => {
      if (!provCode) return null;
      setQuoteLoading(true);
      setQuoteError(null);
      try {
        const result = await storeApi.quoteCheckout({
          provinceCode: provCode,
          discountCode: voucher?.trim() || null,
          referralCode: referral?.trim() || null
        });
        setQuote(result);
        return result;
      } catch (err) {
        setQuoteError(err instanceof StoreApiError ? err.message : "Không thể tính báo giá đơn hàng.");
        return null;
      } finally {
        setQuoteLoading(false);
      }
    },
    []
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
    if (!quote || quote.hasUnavailableItems || quote.lines.length === 0) return;
    const items = quoteToGa4Items(quote);
    if (items.length === 0) return;
    const sent = trackEvent(
      "begin_checkout",
      buildBeginCheckoutParams({
        valueVnd: toNumber(quote.totalVnd),
        items
      })
    );
    if (sent) {
      beginCheckoutSentRef.current = true;
    }
  }, [analyticsGranted, loading, quote, trackEvent]);

  useEffect(() => {
    let active = true;
    async function init() {
      setLoading(true);
      try {
        const [cartData, provinceList] = await Promise.all([
          storeApi.getCart(),
          storeApi.getProvinces()
        ]);
        if (!active) return;
        setCart(cartData);
        setTotalQuantity(toNumber(cartData.totalQuantity));
        setProvinces(provinceList.items);

        let initialProvince = provinceList.items[0]?.code ?? "";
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
          setSubmitError(
            err instanceof StoreApiError ? err.message : "Không thể tải dữ liệu thanh toán."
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
  }, [fetchQuote, loadWards, setTotalQuantity]);

  async function handleProvinceChange(nextCode: string) {
    setProvinceCode(nextCode);
    setPriceChangedNotice(null);
    await loadWards(nextCode);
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
    await fetchQuote(provinceCode, discountCode, referralCode);
  }

  async function handleSelectSavedAddress(addr: AccountAddressView) {
    setReceiverName(addr.receiverName);
    setReceiverPhone(addr.receiverPhone);
    setSameAsContact(false);
    setAddressLine(addr.addressLine);
    setProvinceCode(addr.provinceCode);
    await loadWards(addr.provinceCode, addr.wardCode ?? undefined);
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

  async function handlePlaceOrder(event: React.FormEvent) {
    event.preventDefault();
    setSubmitError(null);
    setReconcileRequired(false);

    if (!quote || quote.hasUnavailableItems || quote.lines.length === 0) {
      setSubmitError("Giỏ hàng hiện không có sản phẩm hợp lệ để đặt đơn.");
      return;
    }

    const normalizedContactPhone = normalizeVnPhone(contactPhone);
    if (!normalizedContactPhone) {
      setSubmitError("Số điện thoại liên hệ chưa đúng định dạng di động Việt Nam.");
      return;
    }

    const effectiveReceiverName = sameAsContact ? contactName.trim() : receiverName.trim();
    const effectiveReceiverPhoneRaw = sameAsContact ? contactPhone : receiverPhone;
    const normalizedReceiverPhone = normalizeVnPhone(effectiveReceiverPhoneRaw);

    if (contactName.trim().length < 2 || effectiveReceiverName.length < 2) {
      setSubmitError("Vui lòng nhập họ tên đầy đủ (tối thiểu 2 ký tự).");
      return;
    }
    if (!normalizedReceiverPhone) {
      setSubmitError("Số điện thoại người nhận chưa đúng định dạng di động Việt Nam.");
      return;
    }
    if (!provinceCode || !wardCode || addressLine.trim().length < 5) {
      setSubmitError("Vui lòng chọn đầy đủ Tỉnh/Thành, Phường/Xã và địa chỉ chi tiết (tối thiểu 5 ký tự).");
      return;
    }
    if (!acceptTerms) {
      setSubmitError("Vui lòng đồng ý với điều khoản mua hàng trước khi đặt đơn.");
      return;
    }
    if (discountCode.trim() && referralCode.trim()) {
      setSubmitError("Mỗi đơn chỉ sử dụng tối đa 1 mã giảm giá hoặc mã giới thiệu.");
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

    const previousTotal = quote.totalVnd;
    setSubmitting(true);
    try {
      const created = await submitterRef.current.submit(payload);
      const snapshot = buildOrderConfirmationSnapshot(
        created,
        quote.lines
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
      setTotalQuantity(0);
      router.push(`/dat-hang-thanh-cong/${encodeURIComponent(created.orderCode)}`);
    } catch (error) {
      const freshQuote = extractPriceChangedQuote(error);
      if (freshQuote) {
        setQuote(freshQuote);
        setPriceChangedNotice({
          previousTotalVnd: previousTotal,
          newTotalVnd: freshQuote.totalVnd
        });
        setSubmitError(
          "Giá sản phẩm hoặc phí vận chuyển đã thay đổi. Vui lòng xem lại báo giá mới và bấm đặt hàng lại để xác nhận."
        );
      } else if (error instanceof StoreApiError && error.code === "idempotency_reconciliation_required") {
        setReconcileRequired(true);
        setSubmitError(error.message);
      } else {
        setSubmitError(
          error instanceof StoreApiError
            ? error.message
            : "Kết nối bị gián đoạn khi gửi đơn. Bạn có thể bấm Đặt hàng lại để kiểm tra an toàn không tạo đơn trùng."
        );
      }
    } finally {
      setSubmitting(false);
    }
  }

  if (loading) {
    return (
      <div className="rounded-none border border-[#EAEAEA] bg-white p-8 text-center text-sm text-[#474747]">
        Đang chuẩn bị thông tin thanh toán...
      </div>
    );
  }

  if (!cart || cart.items.length === 0) {
    return (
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
    );
  }

  if (cart.hasUnavailableItems) {
    return (
      <div className="rounded-[2px] border border-[var(--bad-fg)]/30 bg-[var(--bad-bg)] p-6 text-sm text-[var(--bad-fg)]">
        <p className="font-semibold">Giỏ hàng có sản phẩm không còn khả dụng.</p>
        <p className="mt-1">Vui lòng quay lại giỏ hàng để xóa các sản phẩm không khả dụng trước khi đặt đơn.</p>
        <Link
          href="/gio-hang"
          className="mt-4 inline-block rounded-[2px] bg-[#3B1F11] px-4 py-2 font-semibold text-white transition-colors hover:bg-[#522C19] focus-visible:outline-2 focus-visible:outline-[var(--tea-btn)]"
        >
          Quay lại giỏ hàng
        </Link>
      </div>
    );
  }

  return (
    <form onSubmit={handlePlaceOrder} className="grid gap-8 lg:grid-cols-[1fr_380px] lg:items-start" noValidate>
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
            {reconcileRequired ? (
              <Link href="/tra-cuu-don" className="mt-2 inline-block font-semibold text-[#8A4B16] transition-colors hover:text-[#3B1F11]">
                Đi tới trang Tra cứu đơn hàng →
              </Link>
            ) : null}
          </div>
        ) : null}

        <section className="space-y-4 rounded-none border border-[#EAEAEA] bg-white p-6">
          <h2 className="border-b border-[#EAEAEA] pb-3 text-lg font-bold text-[#0A0A0A]">1. Thông tin người đặt</h2>
          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <label htmlFor="contact-name" className="block text-sm font-medium text-[#0A0A0A]">
                Họ và tên *
              </label>
              <input
                id="contact-name"
                type="text"
                required
                value={contactName}
                onChange={(e) => setContactName(e.target.value)}
                className="mt-1 w-full rounded-[2px] border border-[#CCCCCC] bg-white px-3 py-2 text-sm text-[#0A0A0A] focus:border-[#3B1F11] focus-visible:outline-2 focus-visible:outline-[var(--tea-btn)]"
              />
            </div>
            <div>
              <label htmlFor="contact-phone" className="block text-sm font-medium text-[#0A0A0A]">
                Số điện thoại *
              </label>
              <input
                id="contact-phone"
                type="tel"
                required
                placeholder="09xxxxxxxx"
                value={contactPhone}
                onChange={(e) => setContactPhone(e.target.value)}
                className="mt-1 w-full rounded-[2px] border border-[#CCCCCC] bg-white px-3 py-2 text-sm text-[#0A0A0A] focus:border-[#3B1F11] focus-visible:outline-2 focus-visible:outline-[var(--tea-btn)]"
              />
            </div>
            <div className="sm:col-span-2">
              <label htmlFor="contact-email" className="block text-sm font-medium text-[#0A0A0A]">
                Email nhận xác nhận đơn (tùy chọn)
              </label>
              <input
                id="contact-email"
                type="email"
                value={contactEmail}
                onChange={(e) => setContactEmail(e.target.value)}
                className="mt-1 w-full rounded-[2px] border border-[#CCCCCC] bg-white px-3 py-2 text-sm text-[#0A0A0A] focus:border-[#3B1F11] focus-visible:outline-2 focus-visible:outline-[var(--tea-btn)]"
              />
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
                  type="text"
                  required
                  value={receiverName}
                  onChange={(e) => setReceiverName(e.target.value)}
                  className="mt-1 w-full rounded-[2px] border border-[#CCCCCC] bg-white px-3 py-2 text-sm text-[#0A0A0A] focus:border-[#3B1F11] focus-visible:outline-2 focus-visible:outline-[var(--tea-btn)]"
                />
              </div>
              <div>
                <label htmlFor="receiver-phone" className="block text-sm font-medium text-[#0A0A0A]">
                  Số điện thoại người nhận *
                </label>
                <input
                  id="receiver-phone"
                  type="tel"
                  required
                  value={receiverPhone}
                  onChange={(e) => setReceiverPhone(e.target.value)}
                  className="mt-1 w-full rounded-[2px] border border-[#CCCCCC] bg-white px-3 py-2 text-sm text-[#0A0A0A] focus:border-[#3B1F11] focus-visible:outline-2 focus-visible:outline-[var(--tea-btn)]"
                />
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
                value={provinceCode}
                onChange={(e) => handleProvinceChange(e.target.value)}
                className="mt-1 w-full rounded-[2px] border border-[#CCCCCC] bg-white px-3 py-2 text-sm text-[#0A0A0A] focus:border-[#3B1F11] focus-visible:outline-2 focus-visible:outline-[var(--tea-btn)]"
              >
                <option value="">-- Chọn Tỉnh/Thành --</option>
                {provinces.map((p) => (
                  <option key={p.code} value={p.code}>
                    {p.name}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label htmlFor="shipping-ward" className="block text-sm font-medium text-[#0A0A0A]">
                Phường / Xã *
              </label>
              <select
                id="shipping-ward"
                value={wardCode}
                onChange={(e) => setWardCode(e.target.value)}
                className="mt-1 w-full rounded-[2px] border border-[#CCCCCC] bg-white px-3 py-2 text-sm text-[#0A0A0A] focus:border-[#3B1F11] focus-visible:outline-2 focus-visible:outline-[var(--tea-btn)]"
              >
                <option value="">-- Chọn Phường/Xã --</option>
                {wards.map((w) => (
                  <option key={w.code} value={w.code}>
                    {w.name}
                  </option>
                ))}
              </select>
            </div>
            <div className="sm:col-span-2">
              <label htmlFor="shipping-address" className="block text-sm font-medium text-[#0A0A0A]">
                Địa chỉ chi tiết (số nhà, đường) *
              </label>
              <input
                id="shipping-address"
                type="text"
                required
                value={addressLine}
                onChange={(e) => setAddressLine(e.target.value)}
                placeholder="Ví dụ: 123 Nguyễn Trãi"
                className="mt-1 w-full rounded-[2px] border border-[#CCCCCC] bg-white px-3 py-2 text-sm text-[#0A0A0A] focus:border-[#3B1F11] focus-visible:outline-2 focus-visible:outline-[var(--tea-btn)]"
              />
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
              />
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
            />
            <span>
              Tôi đồng ý với{" "}
              <Link href="/trang/dieu-khoan-su-dung" className="font-semibold text-[#8A4B16] transition-colors hover:text-[#3B1F11]">
                Điều khoản sử dụng
              </Link>{" "}
              và{" "}
              <Link href="/trang/chinh-sach-doi-tra" className="font-semibold text-[#8A4B16] transition-colors hover:text-[#3B1F11]">
                Chính sách đổi trả
              </Link>{" "}
              của Trà Tâm Giao. *
            </span>
          </label>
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
                data-testid="checkout-manage-consents-link"
                className="font-semibold text-[#8A4B16] transition-colors hover:text-[#3B1F11]"
              >
                Quản lý tùy chọn nhận tin
              </Link>
              ).
            </span>
          </label>
        </section>
      </div>

      <aside className="min-w-0 space-y-4 rounded-none border border-[#EAEAEA] bg-white p-6">
        <div className="flex items-center justify-between">
          <h2 className="text-lg font-bold text-[#0A0A0A]">Báo giá đơn hàng</h2>
          <button
            type="button"
            onClick={handleApplyCodes}
            disabled={quoteLoading}
            className="inline-flex items-center gap-1 text-xs font-medium text-[#8A4B16] transition-colors hover:text-[#3B1F11] focus-visible:outline-2 focus-visible:outline-[var(--tea-btn)]"
          >
            <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
            Cập nhật
          </button>
        </div>

        <div className="space-y-3 border-y border-[#EAEAEA] py-4">
          <div>
            <label htmlFor="checkout-discount-code" className="block text-xs font-medium text-[#474747]">
              Mã giảm giá (Voucher)
            </label>
            <div className="mt-1 flex gap-2">
              <input
                id="checkout-discount-code"
                type="text"
                value={discountCode}
                onChange={(e) => setDiscountCode(e.target.value)}
                placeholder="Nhập mã giảm giá"
                className="min-w-0 flex-1 rounded-[2px] border border-[#CCCCCC] bg-white px-3 py-1.5 text-sm text-[#0A0A0A] focus:border-[#3B1F11] focus-visible:outline-2 focus-visible:outline-[var(--tea-btn)]"
              />
              <button
                type="button"
                onClick={handleApplyCodes}
                className="shrink-0 rounded-[2px] border border-[#3B1F11] bg-white px-3 py-1.5 text-xs font-semibold text-[#3B1F11] transition-colors hover:bg-[#3B1F11] hover:text-white focus-visible:outline-2 focus-visible:outline-[var(--tea-btn)]"
              >
                Áp dụng
              </button>
            </div>
          </div>

          <div>
            <label htmlFor="checkout-referral-code" className="block text-xs font-medium text-[#474747]">
              Mã giới thiệu từ bạn bè (chỉ dùng 1 trong 2 mã)
            </label>
            <div className="mt-1 flex gap-2">
              <input
                id="checkout-referral-code"
                type="text"
                value={referralCode}
                onChange={(e) => setReferralCode(e.target.value)}
                placeholder="Nhập mã giới thiệu (không bắt buộc)"
                className="min-w-0 flex-1 rounded-[2px] border border-[#CCCCCC] bg-white px-3 py-1.5 text-sm text-[#0A0A0A] focus:border-[#3B1F11] focus-visible:outline-2 focus-visible:outline-[var(--tea-btn)]"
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
          </div>

          {quoteError ? (
            <p role="alert" className="text-xs font-medium text-[var(--bad-fg)]">
              {quoteError}
            </p>
          ) : null}
        </div>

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
          <p className="text-sm text-[#474747]">
            {quoteLoading ? "Đang tính báo giá..." : "Chọn Tỉnh/Thành phố để xem phí giao hàng."}
          </p>
        )}

        <button
          type="submit"
          disabled={submitting || quoteLoading || !quote}
          data-testid="checkout-submit-btn"
          className="w-full rounded-[2px] bg-[#3B1F11] px-4 py-3 text-sm font-semibold text-white transition-colors hover:bg-[#522C19] focus-visible:outline-2 focus-visible:outline-[var(--tea-btn)] disabled:opacity-50"
        >
          {submitting
            ? "Đang xử lý đơn hàng..."
            : priceChangedNotice
              ? "Xác nhận đặt hàng với giá mới"
              : "Đặt hàng"}
        </button>
      </aside>
    </form>
  );
}
