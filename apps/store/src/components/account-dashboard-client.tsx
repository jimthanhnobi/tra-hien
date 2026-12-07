"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { Check, Copy, Gift, LogOut, ShieldAlert, Trash2 } from "lucide-react";
import {
  StoreApiError,
  storeApi,
  type AccountAddressView,
  type AccountAvailableVoucherView,
  type AccountConsentItemView,
  type AccountConsentsView,
  type AccountOrderDetailView,
  type AccountOrderSummaryView,
  type AccountProfileView,
  type AccountReferralView
} from "@/lib/browser-api";
import {
  ACCOUNT_CONSENT_CHANNELS,
  ACCOUNT_CONSENT_PURPOSES,
  buildConsentDraft,
  buildConsentPutPayload,
  consentPairKey,
  consentSourceLabel,
  consentStatusLabel,
  countWithdrawnTransitions
} from "@/lib/account-consents";
import { formatDateTimeVn, formatVnd, paymentMethodLabel, paymentStatusLabel } from "@/lib/format";
import { useStoreCart } from "@/components/store-cart-context";
import { VietQrCard } from "@/components/vietqr-card";

export type AccountTab = "profile" | "addresses" | "orders" | "referral" | "privacy" | "security";

export function AccountDashboardClient({ initialTab = "profile" }: { initialTab?: AccountTab }) {
  const { refreshCartCount } = useStoreCart();
  const [loading, setLoading] = useState(true);
  const [profile, setProfile] = useState<AccountProfileView | null>(null);
  const [tab, setTab] = useState<AccountTab>(initialTab);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  // Profile form
  const [fullName, setFullName] = useState("");
  const [email, setEmail] = useState("");

  // Addresses
  const [addresses, setAddresses] = useState<AccountAddressView[]>([]);
  const [provinces, setProvinces] = useState<Array<{ code: string; name: string }>>([]);
  const [wards, setWards] = useState<Array<{ code: string; name: string }>>([]);
  const [addrLabel, setAddrLabel] = useState("");
  const [addrReceiver, setAddrReceiver] = useState("");
  const [addrPhone, setAddrPhone] = useState("");
  const [addrProvince, setAddrProvince] = useState("");
  const [addrWard, setAddrWard] = useState("");
  const [addrLine, setAddrLine] = useState("");
  const [addrDefault, setAddrDefault] = useState(false);

  // Orders
  const [orders, setOrders] = useState<AccountOrderSummaryView[]>([]);
  const [selectedOrder, setSelectedOrder] = useState<AccountOrderDetailView | null>(null);

  // Security
  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");

  // Privacy & Consents (P5-06 / GAP-P5-05)
  const [consents, setConsents] = useState<AccountConsentsView | null>(null);
  const [consentDraft, setConsentDraft] = useState<Record<string, boolean>>(() => buildConsentDraft([]));
  const [savingConsents, setSavingConsents] = useState(false);

  // Referral & Vouchers (P5-05 / GAP-P5-09)
  const [referral, setReferral] = useState<AccountReferralView | null>(null);
  const [copiedCode, setCopiedCode] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    async function init() {
      try {
        const p = await storeApi.getAccountProfile();
        if (!active) return;
        setProfile(p);
        setFullName(p.fullName);
        setEmail(p.email ?? "");
        setAddrReceiver(p.fullName);
        setAddrPhone(p.phoneE164);

        const [addrList, orderPage, provList, consentView, referralView] = await Promise.all([
          storeApi.getAccountAddresses(),
          storeApi.getAccountOrders(1, 20),
          storeApi.getProvinces(),
          storeApi.getAccountConsents(),
          storeApi.getAccountReferral()
        ]);
        if (!active) return;
        setAddresses(addrList);
        setOrders(orderPage.items);
        setProvinces(provList.items);
        setConsents(consentView);
        setConsentDraft(buildConsentDraft(consentView.items));
        setReferral(referralView);
        const firstProv = provList.items[0]?.code ?? "";
        if (firstProv) {
          setAddrProvince(firstProv);
          const wardRes = await storeApi.getWards(firstProv);
          if (!active) return;
          setWards(wardRes.items);
          setAddrWard(wardRes.items[0]?.code ?? "");
        }
      } catch (err) {
        if (!active) return;
        if (err instanceof StoreApiError && err.status === 401) {
          setProfile(null);
        } else {
          setErrorMessage(err instanceof StoreApiError ? err.message : "Không thể tải tài khoản.");
        }
      } finally {
        if (active) setLoading(false);
      }
    }
    void init();
    return () => {
      active = false;
    };
  }, []);

  async function handleSaveProfile(event: React.FormEvent) {
    event.preventDefault();
    setStatusMessage(null);
    setErrorMessage(null);
    try {
      const updated = await storeApi.patchAccountProfile(fullName.trim(), email.trim() || null);
      setProfile(updated);
      setStatusMessage("Đã cập nhật thông tin hồ sơ.");
    } catch (err) {
      setErrorMessage(err instanceof StoreApiError ? err.message : "Không thể cập nhật hồ sơ.");
    }
  }

  async function handleSendVerification() {
    setStatusMessage(null);
    setErrorMessage(null);
    try {
      await storeApi.sendEmailVerification();
      setStatusMessage("Đã gửi email xác minh. Vui lòng kiểm tra hộp thư của bạn.");
    } catch (err) {
      setErrorMessage(err instanceof StoreApiError ? err.message : "Không thể gửi email xác minh.");
    }
  }

  async function handleProvinceChange(code: string) {
    setAddrProvince(code);
    try {
      const res = await storeApi.getWards(code);
      setWards(res.items);
      setAddrWard(res.items[0]?.code ?? "");
    } catch {
      setWards([]);
      setAddrWard("");
    }
  }

  async function handleCreateAddress(event: React.FormEvent) {
    event.preventDefault();
    setStatusMessage(null);
    setErrorMessage(null);
    try {
      const created = await storeApi.createAccountAddress({
        label: addrLabel.trim() || null,
        receiverName: addrReceiver.trim(),
        receiverPhone: addrPhone.trim(),
        provinceCode: addrProvince,
        wardCode: addrWard,
        addressLine: addrLine.trim(),
        isDefault: addrDefault
      });
      setAddresses((prev) => [created, ...prev.filter((a) => a.id !== created.id)]);
      setAddrLabel("");
      setAddrLine("");
      setAddrDefault(false);
      setStatusMessage("Đã thêm địa chỉ mới vào sổ địa chỉ.");
    } catch (err) {
      setErrorMessage(err instanceof StoreApiError ? err.message : "Không thể thêm địa chỉ.");
    }
  }

  async function handleDeleteAddress(id: string) {
    setStatusMessage(null);
    setErrorMessage(null);
    try {
      await storeApi.deleteAccountAddress(id);
      setAddresses((prev) => prev.filter((a) => a.id !== id));
      setStatusMessage("Đã xóa địa chỉ.");
    } catch (err) {
      setErrorMessage(err instanceof StoreApiError ? err.message : "Không thể xóa địa chỉ.");
    }
  }

  async function handleOpenOrder(orderCode: string) {
    setErrorMessage(null);
    try {
      const detail = await storeApi.getAccountOrderDetail(orderCode);
      setSelectedOrder(detail);
    } catch (err) {
      setErrorMessage(err instanceof StoreApiError ? err.message : "Không thể tải chi tiết đơn.");
    }
  }

  async function handleCancelAccountOrder(orderCode: string) {
    setStatusMessage(null);
    setErrorMessage(null);
    try {
      const updated = await storeApi.cancelAccountOrder(orderCode, "Khách tự hủy trong tài khoản");
      setSelectedOrder(updated);
      setOrders((prev) =>
        prev.map((o) =>
          o.orderCode === orderCode
            ? { ...o, status: updated.status, statusLabel: updated.statusLabel, canCancel: updated.canCancel }
            : o
        )
      );
      setStatusMessage(`Đã hủy đơn hàng ${orderCode}.`);
    } catch (err) {
      setErrorMessage(err instanceof StoreApiError ? err.message : "Không thể hủy đơn hàng.");
    }
  }

  async function handleSaveConsents(event: React.FormEvent) {
    event.preventDefault();
    setStatusMessage(null);
    setErrorMessage(null);
    setSavingConsents(true);
    try {
      const withdrawnCount = consents
        ? countWithdrawnTransitions(consents.items, consentDraft)
        : 0;
      const updated = await storeApi.putAccountConsents(buildConsentPutPayload(consentDraft));
      setConsents(updated);
      setConsentDraft(buildConsentDraft(updated.items));
      setStatusMessage(
        withdrawnCount > 0
          ? "Đã lưu tùy chọn nhận tin và ghi nhận yêu cầu rút lại đồng ý của bạn."
          : "Đã lưu tùy chọn nhận tin của bạn."
      );
    } catch (err) {
      setErrorMessage(err instanceof StoreApiError ? err.message : "Không thể cập nhật tùy chọn nhận tin.");
    } finally {
      setSavingConsents(false);
    }
  }

  async function handleChangePassword(event: React.FormEvent) {
    event.preventDefault();
    setStatusMessage(null);
    setErrorMessage(null);
    try {
      await storeApi.changePassword(currentPassword, newPassword);
      setCurrentPassword("");
      setNewPassword("");
      setStatusMessage("Đổi mật khẩu thành công. Các phiên đăng nhập cũ đã bị thu hồi.");
    } catch (err) {
      setErrorMessage(err instanceof StoreApiError ? err.message : "Không thể đổi mật khẩu.");
    }
  }

  async function handleCopyCode(code: string) {
    try {
      if (typeof navigator !== "undefined" && navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(code);
      }
      setCopiedCode(code);
      setStatusMessage(`Đã sao chép mã ${code}.`);
      setTimeout(() => {
        setCopiedCode((prev) => (prev === code ? null : prev));
      }, 2000);
    } catch {
      setStatusMessage(`Mã của bạn: ${code}`);
    }
  }

  async function handleLogout() {
    try {
      await storeApi.logoutAccount();
    } finally {
      setProfile(null);
      await refreshCartCount();
    }
  }

  if (loading) {
    return (
      <div className="rounded-xl border border-[#DFD6C8] bg-white p-8 text-center text-sm text-[#57534E]">
        Đang tải thông tin tài khoản...
      </div>
    );
  }

  if (!profile) {
    const loginHref =
      initialTab === "privacy"
        ? "/tai-khoan/dang-nhap?returnUrl=%2Ftai-khoan%3Ftab%3Dprivacy"
        : initialTab === "referral"
          ? "/tai-khoan/dang-nhap?returnUrl=%2Ftai-khoan%3Ftab%3Dreferral"
          : "/tai-khoan/dang-nhap";
    return (
      <div className="mx-auto max-w-xl rounded-2xl border border-[#DFD6C8] bg-white p-8 text-center space-y-4">
        <h2 className="text-xl font-bold text-[#1C1917]">Bạn chưa đăng nhập tài khoản</h2>
        <p className="text-sm text-[#57534E]">
          Đăng nhập bằng số điện thoại hoặc Google để quản lý sổ địa chỉ, theo dõi đơn hàng và tùy chọn nhận tin của bạn.
        </p>
        <div className="flex flex-wrap justify-center gap-3 pt-2">
          <Link
            href={loginHref}
            data-testid="account-goto-login"
            className="rounded-lg bg-[#7C2D12] px-5 py-2.5 text-sm font-semibold text-white hover:bg-[#62220D]"
          >
            Đăng nhập / Đăng ký
          </Link>
          <Link
            href="/tra-cuu-don"
            className="rounded-lg border border-[#DFD6C8] px-5 py-2.5 text-sm font-semibold text-[#1C1917]"
          >
            Tra cứu đơn không cần đăng nhập
          </Link>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {!profile.historyUnlockedAt ? (
        <div
          role="status"
          data-testid="history-locked-banner"
          className="flex items-start gap-3 rounded-xl border border-amber-300 bg-amber-50 p-4 text-sm text-amber-950"
        >
          <ShieldAlert className="mt-0.5 h-5 w-5 shrink-0" aria-hidden="true" />
          <div>
            <p className="font-semibold">Lịch sử đơn hàng cũ trước khi tạo tài khoản đang được bảo vệ</p>
            <p className="mt-1">
              Theo quy định bảo mật, tài khoản mới chỉ hiển thị đơn hàng và địa chỉ tạo sau khi đăng ký. Để mở khóa lịch sử đơn hàng cũ từng mua qua Zalo/điện thoại, vui lòng nhắn cho nhân viên Trà Hiên xác minh số điện thoại{" "}
              <strong className="font-mono">{profile.phoneE164}</strong>.
            </p>
          </div>
        </div>
      ) : null}

      {statusMessage ? (
        <div role="status" className="rounded-xl border border-[#14532D]/30 bg-[#DCFCE7] p-4 text-sm text-[#14532D]">
          {statusMessage}
        </div>
      ) : null}
      {errorMessage ? (
        <div role="alert" className="rounded-xl border border-red-300 bg-red-50 p-4 text-sm text-red-900">
          {errorMessage}
        </div>
      ) : null}

      <div className="flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-[#DFD6C8] bg-white p-4">
        <div className="flex flex-wrap gap-2" role="tablist" aria-label="Mục tài khoản">
          {(
            [
              ["profile", "Hồ sơ"],
              ["orders", `Đơn hàng (${orders.length})`],
              ["addresses", `Sổ địa chỉ (${addresses.length})`],
              ["referral", "Giới thiệu bạn bè"],
              ["privacy", "Quyền riêng tư & Nhận tin"],
              ["security", "Mật khẩu & bảo mật"]
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              id={`account-tab-${id}`}
              type="button"
              role="tab"
              aria-selected={tab === id}
              aria-controls={tab === id ? `account-panel-${id}` : undefined}
              onClick={() => {
                setTab(id);
                setStatusMessage(null);
                setErrorMessage(null);
              }}
              data-testid={`account-tab-${id}`}
              className={`rounded-lg px-4 py-2 text-sm font-semibold ${
                tab === id
                  ? "bg-[#7C2D12] text-white"
                  : "bg-[#FAF7F2] text-[#1C1917] hover:bg-[#F3EDE4]"
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        <button
          type="button"
          onClick={handleLogout}
          className="inline-flex items-center gap-1.5 rounded-lg border border-[#DFD6C8] px-3.5 py-2 text-sm font-medium text-[#1C1917] hover:border-red-400 hover:text-red-800"
        >
          <LogOut className="h-4 w-4" aria-hidden="true" />
          Đăng xuất
        </button>
      </div>

      {tab === "profile" ? (
        <form
          id="account-panel-profile"
          role="tabpanel"
          aria-labelledby="account-tab-profile"
          onSubmit={handleSaveProfile}
          className="max-w-2xl rounded-2xl border border-[#DFD6C8] bg-white p-6 space-y-4"
        >
          <h2 className="text-xl font-bold text-[#1C1917]">Thông tin cá nhân</h2>
          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <label htmlFor="profile-fullname" className="block text-sm font-medium text-[#1C1917]">
                Họ và tên
              </label>
              <input
                id="profile-fullname"
                type="text"
                required
                value={fullName}
                onChange={(e) => setFullName(e.target.value)}
                className="mt-1 w-full rounded-lg border border-[#DFD6C8] px-3 py-2 text-sm"
              />
            </div>
            <div>
              <p className="text-sm font-medium text-[#1C1917]">Số điện thoại</p>
              <p className="mt-1 rounded-lg border border-[#EFE7DB] bg-[#FAF7F2] px-3 py-2 font-mono text-sm text-[#57534E]">
                {profile.phoneE164}
              </p>
            </div>
            <div className="sm:col-span-2">
              <label htmlFor="profile-email" className="block text-sm font-medium text-[#1C1917]">
                Email
              </label>
              <input
                id="profile-email"
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                className="mt-1 w-full rounded-lg border border-[#DFD6C8] px-3 py-2 text-sm"
              />
              {profile.email ? (
                <div className="mt-2 flex flex-wrap items-center gap-3 text-xs">
                  <span className={profile.emailVerifiedAt ? "text-[#14532D] font-medium" : "text-[#7C2D12]"}>
                    {profile.emailVerifiedAt ? "Email đã xác minh" : "Email chưa xác minh"}
                  </span>
                  {!profile.emailVerifiedAt ? (
                    <button
                      type="button"
                      onClick={handleSendVerification}
                      className="font-semibold text-[#7C2D12] underline"
                    >
                      Gửi email xác minh
                    </button>
                  ) : null}
                </div>
              ) : null}
            </div>
          </div>

          <button
            type="submit"
            className="rounded-lg bg-[#7C2D12] px-5 py-2.5 text-sm font-semibold text-white hover:bg-[#62220D]"
          >
            Lưu thay đổi
          </button>
        </form>
      ) : null}

      {tab === "addresses" ? (
        <div
          id="account-panel-addresses"
          role="tabpanel"
          aria-labelledby="account-tab-addresses"
          className="grid gap-6 lg:grid-cols-2"
        >
          <div className="space-y-3">
            <h2 className="text-xl font-bold text-[#1C1917]">Sổ địa chỉ đã lưu</h2>
            {addresses.length === 0 ? (
              <p className="rounded-xl border border-[#DFD6C8] bg-white p-6 text-sm text-[#57534E]">
                Chưa có địa chỉ nào được lưu.
              </p>
            ) : (
              addresses.map((addr) => (
                <div
                  key={addr.id}
                  className="flex items-start justify-between gap-4 rounded-xl border border-[#DFD6C8] bg-white p-4 text-sm"
                >
                  <div>
                    <p className="font-semibold text-[#1C1917]">
                      {addr.receiverName} · {addr.receiverPhone}
                      {addr.isDefault ? (
                        <span className="ml-2 rounded-full bg-[#DCFCE7] px-2 py-0.5 text-xs text-[#14532D]">
                          Mặc định
                        </span>
                      ) : null}
                    </p>
                    <p className="mt-1 text-[#57534E]">
                      {addr.addressLine}, {addr.wardName || addr.wardNameText}, {addr.provinceName}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => handleDeleteAddress(addr.id)}
                    aria-label={`Xóa địa chỉ ${addr.addressLine}`}
                    className="rounded border border-[#DFD6C8] p-1.5 text-[#57534E] hover:text-red-800"
                  >
                    <Trash2 className="h-4 w-4" aria-hidden="true" />
                  </button>
                </div>
              ))
            )}
          </div>

          <form
            onSubmit={handleCreateAddress}
            className="rounded-2xl border border-[#DFD6C8] bg-white p-6 space-y-4"
          >
            <h2 className="text-xl font-bold text-[#1C1917]">Thêm địa chỉ mới</h2>
            <div className="grid gap-3 sm:grid-cols-2">
              <div>
                <label htmlFor="addr-label" className="block text-xs font-medium text-[#1C1917]">
                  Nhãn (Nhà riêng, Văn phòng...)
                </label>
                <input
                  id="addr-label"
                  type="text"
                  value={addrLabel}
                  onChange={(e) => setAddrLabel(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-[#DFD6C8] px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label htmlFor="addr-receiver" className="block text-xs font-medium text-[#1C1917]">
                  Người nhận *
                </label>
                <input
                  id="addr-receiver"
                  type="text"
                  required
                  value={addrReceiver}
                  onChange={(e) => setAddrReceiver(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-[#DFD6C8] px-3 py-2 text-sm"
                />
              </div>
              <div className="sm:col-span-2">
                <label htmlFor="addr-phone" className="block text-xs font-medium text-[#1C1917]">
                  Số điện thoại nhận hàng *
                </label>
                <input
                  id="addr-phone"
                  type="tel"
                  required
                  value={addrPhone}
                  onChange={(e) => setAddrPhone(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-[#DFD6C8] px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label htmlFor="addr-province" className="block text-xs font-medium text-[#1C1917]">
                  Tỉnh / Thành phố *
                </label>
                <select
                  id="addr-province"
                  value={addrProvince}
                  onChange={(e) => handleProvinceChange(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-[#DFD6C8] bg-white px-3 py-2 text-sm"
                >
                  {provinces.map((p) => (
                    <option key={p.code} value={p.code}>
                      {p.name}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label htmlFor="addr-ward" className="block text-xs font-medium text-[#1C1917]">
                  Phường / Xã *
                </label>
                <select
                  id="addr-ward"
                  value={addrWard}
                  onChange={(e) => setAddrWard(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-[#DFD6C8] bg-white px-3 py-2 text-sm"
                >
                  {wards.map((w) => (
                    <option key={w.code} value={w.code}>
                      {w.name}
                    </option>
                  ))}
                </select>
              </div>
              <div className="sm:col-span-2">
                <label htmlFor="addr-line" className="block text-xs font-medium text-[#1C1917]">
                  Địa chỉ chi tiết *
                </label>
                <input
                  id="addr-line"
                  type="text"
                  required
                  value={addrLine}
                  onChange={(e) => setAddrLine(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-[#DFD6C8] px-3 py-2 text-sm"
                />
              </div>
            </div>
            <label className="flex items-center gap-2 text-sm">
              <input
                type="checkbox"
                checked={addrDefault}
                onChange={(e) => setAddrDefault(e.target.checked)}
                className="h-4 w-4 accent-[#7C2D12]"
              />
              Đặt làm địa chỉ mặc định
            </label>
            <button
              type="submit"
              className="rounded-lg bg-[#7C2D12] px-4 py-2 text-sm font-semibold text-white hover:bg-[#62220D]"
            >
              Lưu địa chỉ
            </button>
          </form>
        </div>
      ) : null}

      {tab === "orders" ? (
        <div
          id="account-panel-orders"
          role="tabpanel"
          aria-labelledby="account-tab-orders"
          className="space-y-6"
        >
          <h2 className="text-xl font-bold text-[#1C1917]">Lịch sử đơn hàng</h2>
          {orders.length === 0 ? (
            <p className="rounded-xl border border-[#DFD6C8] bg-white p-6 text-sm text-[#57534E]">
              Chưa có đơn hàng nào trong danh sách hiện tại.
            </p>
          ) : (
            <div className="space-y-3" data-testid="account-orders-list">
              {orders.map((order) => (
                <div
                  key={order.orderCode}
                  className="flex flex-wrap items-center justify-between gap-4 rounded-xl border border-[#DFD6C8] bg-white p-4 text-sm"
                >
                  <div>
                    <p className="font-mono font-bold text-[#1C1917]">{order.orderCode}</p>
                    <p className="text-xs text-[#57534E]">
                      {formatDateTimeVn(order.placedAt)} · {order.itemCount} sản phẩm ·{" "}
                      {paymentMethodLabel(order.paymentMethod)}
                    </p>
                  </div>
                  <div className="flex items-center gap-3">
                    <div className="text-right">
                      <p className="font-bold text-[#7C2D12]">{formatVnd(order.totalVnd)}</p>
                      <p className="text-xs text-[#57534E]">{order.statusLabel}</p>
                    </div>
                    <button
                      type="button"
                      onClick={() => handleOpenOrder(order.orderCode)}
                      className="rounded-lg border border-[#7C2D12] px-3 py-1.5 text-xs font-semibold text-[#7C2D12] hover:bg-[#7C2D12] hover:text-white"
                    >
                      Chi tiết
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}

          {selectedOrder ? (
            <section className="rounded-2xl border border-[#7C2D12]/40 bg-white p-6 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#EFE7DB] pb-3">
                <h3 className="font-mono text-lg font-bold text-[#1C1917]">
                  Đơn hàng {selectedOrder.orderCode}
                </h3>
                <span className="rounded-full bg-[#F3EDE4] px-3 py-1 text-xs font-semibold text-[#7C2D12]">
                  {selectedOrder.statusLabel} · {paymentStatusLabel(selectedOrder.paymentStatus)}
                </span>
              </div>
              <p className="text-sm text-[#57534E]">
                Giao tới: {selectedOrder.shipping.receiverName} ({selectedOrder.shipping.receiverPhone}) —{" "}
                {selectedOrder.shipping.addressLine}, {selectedOrder.shipping.wardName},{" "}
                {selectedOrder.shipping.provinceName}
              </p>
              <ul className="divide-y divide-[#EFE7DB] text-sm">
                {selectedOrder.lines.map((line) => (
                  <li key={line.sku} className="flex justify-between py-2">
                    <span>
                      {line.productName} × {line.quantity}
                    </span>
                    <span className="font-medium">{formatVnd(line.lineTotalVnd)}</span>
                  </li>
                ))}
              </ul>
              {selectedOrder.paymentInstructions && selectedOrder.remainingVnd > 0 ? (
                <VietQrCard instructions={selectedOrder.paymentInstructions} />
              ) : null}
              {selectedOrder.canCancel ? (
                <button
                  type="button"
                  onClick={() => handleCancelAccountOrder(selectedOrder.orderCode)}
                  className="rounded-lg border border-red-700 px-4 py-2 text-sm font-semibold text-red-800 hover:bg-red-50"
                >
                  Hủy đơn hàng này
                </button>
              ) : null}
            </section>
          ) : null}
        </div>
      ) : null}

      {tab === "privacy" ? (
        <section
          id="account-panel-privacy"
          role="tabpanel"
          aria-labelledby="account-tab-privacy"
          className="rounded-2xl border border-[#DFD6C8] bg-white p-6 space-y-5"
        >
          <div className="space-y-1">
            <h2 className="text-xl font-bold text-[#1C1917]">Quyền riêng tư &amp; Nhận tin</h2>
            <p className="text-sm text-[#57534E]">
              Chọn kênh và loại thông tin tiếp thị bạn muốn nhận từ Trà Hiên. Bạn có thể bật, tắt hoặc rút lại sự đồng ý bất cứ lúc nào; mọi lần rút lại đồng ý sẽ được ghi nhận tự động trong hệ thống.
            </p>
          </div>

          {consents?.doNotContact ? (
            <div
              role="status"
              data-testid="consents-do-not-contact-banner"
              className="rounded-xl border border-amber-300 bg-amber-50 p-4 text-sm text-amber-950"
            >
              Hồ sơ của bạn hiện đang bật chế độ <strong>ngừng liên hệ mọi kênh</strong>. Trà Hiên sẽ không gửi tin tiếp thị qua bất kỳ kênh nào cho tới khi bạn liên hệ trực tiếp để mở lại.
            </div>
          ) : null}

          <form onSubmit={handleSaveConsents} className="space-y-5" data-testid="account-consents-form">
            <div className="grid gap-4 md:grid-cols-2">
              {ACCOUNT_CONSENT_CHANNELS.map((channel) => {
                const itemsByKey = new Map<string, AccountConsentItemView>(
                  (consents?.items ?? []).map((item) => [
                    consentPairKey(item.channel, item.purpose),
                    item
                  ])
                );

                return (
                  <fieldset
                    key={channel.code}
                    className="rounded-xl border border-[#EFE7DB] bg-[#FAF7F2] p-4 space-y-3"
                  >
                    <legend className="px-1 text-base font-semibold text-[#1C1917]">
                      {channel.label}
                    </legend>
                    <p className="text-xs text-[#57534E]">{channel.description}</p>
                    <div className="space-y-3">
                      {ACCOUNT_CONSENT_PURPOSES.map((purpose) => {
                        const key = consentPairKey(channel.code, purpose.code);
                        const item = itemsByKey.get(key);
                        const checked = Boolean(consentDraft[key]);
                        const inputId = `consent-${channel.code}-${purpose.code}`;
                        const status = item?.status ?? "not_set";
                        const sourceText = item ? consentSourceLabel(item.source) : null;
                        const statusBadgeClass =
                          status === "granted"
                            ? "bg-[#DCFCE7] text-[#14532D]"
                            : status === "revoked"
                              ? "bg-[#FEE2E2] text-[#991B1B]"
                              : "bg-[#EFE7DB] text-[#57534E]";

                        return (
                          <div
                            key={key}
                            className="rounded-lg border border-[#DFD6C8] bg-white p-3 space-y-1.5"
                          >
                            <div className="flex flex-wrap items-start justify-between gap-2">
                              <label
                                htmlFor={inputId}
                                className="flex items-start gap-2.5 text-sm font-medium text-[#1C1917] cursor-pointer"
                              >
                                <input
                                  id={inputId}
                                  data-testid={inputId}
                                  type="checkbox"
                                  checked={checked}
                                  onChange={(e) => {
                                    const nextChecked = e.target.checked;
                                    setConsentDraft((prev) => ({
                                      ...prev,
                                      [key]: nextChecked
                                    }));
                                  }}
                                  className="mt-0.5 h-4 w-4 shrink-0 accent-[#7C2D12]"
                                />
                                <span>
                                  <span className="block">{purpose.label}</span>
                                  <span className="block text-xs font-normal text-[#57534E]">
                                    {purpose.description}
                                  </span>
                                </span>
                              </label>
                              <span
                                data-testid={`consent-status-${channel.code}-${purpose.code}`}
                                className={`rounded-full px-2.5 py-0.5 text-xs font-semibold ${statusBadgeClass}`}
                              >
                                {consentStatusLabel(status)}
                              </span>
                            </div>
                            {item?.capturedAt ? (
                              <p className="pl-6 text-xs text-[#57534E]">
                                Cập nhật: {formatDateTimeVn(item.capturedAt)}
                                {sourceText ? ` · Nguồn: ${sourceText}` : ""}
                              </p>
                            ) : null}
                          </div>
                        );
                      })}
                    </div>
                  </fieldset>
                );
              })}
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[#EFE7DB] pt-4">
              <p className="text-xs text-[#57534E]">
                Các tùy chọn này áp dụng cho tin tiếp thị và tách biệt với tùy chọn cookie đo lường. Xem thêm{" "}
                <Link
                  href="/trang/chinh-sach-bao-mat"
                  className="font-medium text-[#7C2D12] underline hover:text-[#62220D]"
                >
                  Chính sách bảo mật
                </Link>
                .
              </p>
              <button
                type="submit"
                disabled={savingConsents}
                data-testid="save-consents-btn"
                className="rounded-lg bg-[#7C2D12] px-5 py-2.5 text-sm font-semibold text-white hover:bg-[#62220D] disabled:opacity-60"
              >
                {savingConsents ? "Đang lưu..." : "Lưu tùy chọn nhận tin"}
              </button>
            </div>
          </form>
        </section>
      ) : null}

      {tab === "referral" ? (
        <section
          id="account-panel-referral"
          role="tabpanel"
          aria-labelledby="account-tab-referral"
          data-testid="account-referral-panel"
          className="space-y-6"
        >
          <div className="rounded-2xl border border-[#DFD6C8] bg-white p-6 space-y-5">
            <div className="space-y-1">
              <h2 className="flex items-center gap-2 text-xl font-bold text-[#1C1917]">
                <Gift className="h-5 w-5 text-[#7C2D12]" aria-hidden="true" />
                <span>Giới thiệu bạn bè</span>
              </h2>
              <p className="text-sm text-[#57534E]">
                Chia sẻ mã giới thiệu cho bạn bè chưa từng mua hàng tại Trà Hiên: bạn bè được giảm{" "}
                <strong className="text-[#1C1917]">{formatVnd(referral?.welcomeDiscountVnd ?? 100_000)}</strong> cho đơn đầu tiên từ{" "}
                <strong className="text-[#1C1917]">{formatVnd(referral?.welcomeMinOrderVnd ?? 500_000)}</strong>, và bạn nhận mã quà tặng tri ân sau{" "}
                <strong className="text-[#1C1917]">{referral?.qualifyAfterDays ?? 7} ngày</strong> kể từ khi đơn giao thành công không đổi trả/hoàn tiền.
              </p>
            </div>

            {referral?.referralCode ? (
              <div className="flex flex-wrap items-center justify-between gap-4 rounded-xl border border-[#7C2D12]/30 bg-[#FAF7F2] p-5">
                <div>
                  <p className="text-xs font-semibold uppercase tracking-wide text-[#57534E]">
                    Mã giới thiệu của bạn
                  </p>
                  <p
                    data-testid="account-referral-code"
                    className="mt-1 font-mono text-2xl font-bold tracking-widest text-[#7C2D12]"
                  >
                    {referral.referralCode}
                  </p>
                  <p className="mt-1 text-xs text-[#57534E]">
                    {referral.isCodeActive
                      ? "Đang hoạt động — gửi mã này cho bạn bè nhập tại trang thanh toán."
                      : "Mã hiện đang tạm ngưng."}
                  </p>
                </div>
                <button
                  type="button"
                  data-testid="copy-referral-code-btn"
                  onClick={() => void handleCopyCode(referral.referralCode!)}
                  className="inline-flex items-center gap-2 rounded-lg bg-[#7C2D12] px-4 py-2.5 text-sm font-semibold text-white hover:bg-[#62220D]"
                >
                  {copiedCode === referral.referralCode ? (
                    <Check className="h-4 w-4" aria-hidden="true" />
                  ) : (
                    <Copy className="h-4 w-4" aria-hidden="true" />
                  )}
                  <span>{copiedCode === referral.referralCode ? "Đã sao chép" : "Sao chép mã"}</span>
                </button>
              </div>
            ) : (
              <div
                data-testid="account-referral-empty-code"
                className="rounded-xl border border-[#DFD6C8] bg-[#FAF7F2] p-5 text-sm text-[#57534E]"
              >
                Bạn chưa có mã giới thiệu. Mã giới thiệu riêng sẽ được hệ thống tự động cấp ngay sau khi đơn hàng đầu tiên của bạn được giao thành công (hoặc liên hệ cửa hàng để được hỗ trợ).
              </div>
            )}

            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
              <div className="rounded-xl border border-[#EFE7DB] bg-[#FAF7F2] p-4">
                <p className="text-xs text-[#57534E]">Tổng lượt giới thiệu</p>
                <p className="mt-1 text-2xl font-bold text-[#1C1917]" data-testid="referral-stat-total">
                  {referral?.summary.totalReferrals ?? 0}
                </p>
              </div>
              <div className="rounded-xl border border-[#EFE7DB] bg-[#FAF7F2] p-4">
                <p className="text-xs text-[#57534E]">Đang chờ xét thưởng</p>
                <p className="mt-1 text-2xl font-bold text-amber-800" data-testid="referral-stat-pending">
                  {referral?.summary.pendingCount ?? 0}
                </p>
              </div>
              <div className="rounded-xl border border-[#EFE7DB] bg-[#FAF7F2] p-4">
                <p className="text-xs text-[#57534E]">Đã nhận quà</p>
                <p className="mt-1 text-2xl font-bold text-[#14532D]" data-testid="referral-stat-rewarded">
                  {referral?.summary.rewardedCount ?? 0}
                </p>
              </div>
              <div className="rounded-xl border border-[#EFE7DB] bg-[#FAF7F2] p-4">
                <p className="text-xs text-[#57534E]">Hạn mức quà trong năm</p>
                <p className="mt-1 text-2xl font-bold text-[#1C1917]" data-testid="referral-stat-cap">
                  {referral?.rewardedThisYearCount ?? 0} / {referral?.maxRewardsPerYear ?? 20}
                </p>
              </div>
            </div>
          </div>

          <div className="rounded-2xl border border-[#DFD6C8] bg-white p-6 space-y-4">
            <h3 className="text-lg font-bold text-[#1C1917]">Mã giảm giá của bạn</h3>
            {referral && referral.vouchers.length > 0 ? (
              <ul className="grid gap-3 sm:grid-cols-2" data-testid="account-vouchers-list">
                {referral.vouchers.map((voucher: AccountAvailableVoucherView) => {
                  const discountLabel =
                    voucher.discountType === "percent"
                      ? voucher.maxDiscountVnd
                        ? `Giảm ${voucher.discountValue}% (tối đa ${formatVnd(voucher.maxDiscountVnd)})`
                        : `Giảm ${voucher.discountValue}%`
                      : `Giảm ${formatVnd(voucher.discountValue)}`;
                  return (
                    <li
                      key={voucher.id}
                      className="rounded-xl border border-[#DFD6C8] bg-[#FAF7F2] p-4 space-y-2"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <code className="font-mono text-base font-bold text-[#7C2D12]">{voucher.code}</code>
                        <span
                          className={`rounded-full px-2.5 py-0.5 text-xs font-semibold ${
                            voucher.isUsable
                              ? "bg-[#DCFCE7] text-[#14532D]"
                              : "bg-[#EFE7DB] text-[#57534E]"
                          }`}
                        >
                          {voucher.isUsable ? "Có thể dùng" : "Đã dùng / Hết hạn"}
                        </span>
                      </div>
                      <p className="text-sm font-semibold text-[#1C1917]">{discountLabel}</p>
                      <p className="text-xs text-[#57534E]">
                        Đơn tối thiểu: {formatVnd(voucher.minOrderVnd)} · Hạn dùng: {formatDateTimeVn(voucher.endsAt)}
                      </p>
                      {voucher.isUsable ? (
                        <button
                          type="button"
                          onClick={() => void handleCopyCode(voucher.code)}
                          className="inline-flex items-center gap-1.5 rounded-lg border border-[#7C2D12] px-3 py-1.5 text-xs font-semibold text-[#7C2D12] hover:bg-[#7C2D12] hover:text-white"
                        >
                          <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                          <span>{copiedCode === voucher.code ? "Đã sao chép" : "Sao chép mã"}</span>
                        </button>
                      ) : null}
                    </li>
                  );
                })}
              </ul>
            ) : (
              <p className="text-sm text-[#57534E]">Bạn chưa có mã giảm giá riêng nào.</p>
            )}
          </div>

          <div className="rounded-2xl border border-[#DFD6C8] bg-white p-6 space-y-4">
            <h3 className="text-lg font-bold text-[#1C1917]">Lịch sử giới thiệu</h3>
            {referral && referral.referrals.length > 0 ? (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-sm" data-testid="account-referral-history">
                  <thead>
                    <tr className="border-b border-[#EFE7DB] text-xs uppercase text-[#57534E]">
                      <th className="py-2 pr-4">Người được giới thiệu</th>
                      <th className="py-2 pr-4">Ngày đặt</th>
                      <th className="py-2 pr-4">Trạng thái</th>
                      <th className="py-2">Quà tặng</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#EFE7DB]">
                    {referral.referrals.map((item) => {
                      const statusText =
                        item.status === "rewarded"
                          ? "Đã nhận quà"
                          : item.status === "qualified"
                            ? "Đủ điều kiện (đạt hạn mức năm)"
                            : item.status === "rejected"
                              ? "Không đạt điều kiện"
                              : "Đang chờ xét";
                      const badgeClass =
                        item.status === "rewarded"
                          ? "bg-[#DCFCE7] text-[#14532D]"
                          : item.status === "rejected"
                            ? "bg-[#FEE2E2] text-[#991B1B]"
                            : "bg-amber-100 text-amber-900";
                      return (
                        <tr key={item.id}>
                          <td className="py-3 pr-4 font-medium text-[#1C1917]">{item.refereeDisplayName}</td>
                          <td className="py-3 pr-4 text-[#57534E]">{formatDateTimeVn(item.createdAt)}</td>
                          <td className="py-3 pr-4">
                            <span className={`rounded-full px-2.5 py-0.5 text-xs font-semibold ${badgeClass}`}>
                              {statusText}
                            </span>
                          </td>
                          <td className="py-3 font-mono text-xs text-[#7C2D12]">
                            {item.rewardVoucherCode ?? "—"}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            ) : (
              <p className="text-sm text-[#57534E]">Chưa có lượt giới thiệu nào được ghi nhận.</p>
            )}
          </div>
        </section>
      ) : null}

      {tab === "security" ? (
        <form
          id="account-panel-security"
          role="tabpanel"
          aria-labelledby="account-tab-security"
          onSubmit={handleChangePassword}
          className="max-w-lg rounded-2xl border border-[#DFD6C8] bg-white p-6 space-y-4"
        >
          <h2 className="text-xl font-bold text-[#1C1917]">Đổi mật khẩu</h2>
          <p className="text-xs text-[#57534E]">
            Mật khẩu mới tối thiểu 8 ký tự. Sau khi đổi, mọi phiên đăng nhập trên thiết bị khác sẽ tự động đăng xuất.
          </p>
          <div>
            <label htmlFor="sec-current-pw" className="block text-sm font-medium text-[#1C1917]">
              Mật khẩu hiện tại
            </label>
            <input
              id="sec-current-pw"
              type="password"
              required
              value={currentPassword}
              onChange={(e) => setCurrentPassword(e.target.value)}
              className="mt-1 w-full rounded-lg border border-[#DFD6C8] px-3 py-2 text-sm"
            />
          </div>
          <div>
            <label htmlFor="sec-new-pw" className="block text-sm font-medium text-[#1C1917]">
              Mật khẩu mới (≥ 8 ký tự)
            </label>
            <input
              id="sec-new-pw"
              type="password"
              required
              minLength={8}
              value={newPassword}
              onChange={(e) => setNewPassword(e.target.value)}
              className="mt-1 w-full rounded-lg border border-[#DFD6C8] px-3 py-2 text-sm"
            />
          </div>
          <button
            type="submit"
            className="rounded-lg bg-[#7C2D12] px-5 py-2.5 text-sm font-semibold text-white hover:bg-[#62220D]"
          >
            Cập nhật mật khẩu
          </button>
        </form>
      ) : null}
    </div>
  );
}
