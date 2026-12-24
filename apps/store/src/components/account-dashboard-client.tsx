"use client";

import { useCallback, useEffect, useRef, useState } from "react";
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
const Check = mkIcon("M20 6 9 17l-5-5");
const Copy = mkIcon("M8 8h12v12H8zM4 16V4h12");
const Gift = mkIcon("M20 12v10H4V12M2 7h20v5H2zM12 22V7m0 0H7.5a2.5 2.5 0 1 1 0-5C11 2 12 7 12 7Zm0 0h4.5a2.5 2.5 0 1 0 0-5C13 2 12 7 12 7Z");
const LogOut = mkIcon("M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4M16 17l5-5-5-5M21 12H9");
const ShieldAlert = mkIcon("M20 13c0 5-3.5 7.5-7.66 8.95a1 1 0 0 1-.67-.01C7.5 20.5 4 18 4 13V6a1 1 0 0 1 1-1c2 0 4.5-1.2 6.24-2.72a1.17 1.17 0 0 1 1.52 0C14.51 3.81 17 5 19 5a1 1 0 0 1 1 1ZM12 8v4m0 4h.01");
const Trash2 = mkIcon("M3 6h18M8 6V4h8v2m1 0v14a2 2 0 0 1-2 2H9a2 2 0 0 1-2-2V6h10ZM10 11v6M14 11v6");
import { PanelSkeleton } from "@/components/ui/skeleton";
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
import { ConfirmDialog } from "@/components/confirm-dialog";
import { LoadErrorPanel } from "@/components/load-error-panel";
import { useStoreCart } from "@/components/store-cart-context";
import { VietQrCard } from "@/components/vietqr-card";

function PhoneVerificationNotice({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div
      role="status"
      data-testid="phone-verification-notice"
      className="flex items-start gap-3 rounded-[2px] border border-[var(--warn-fg)]/30 bg-[var(--warn-bg)] p-4 text-sm text-[var(--warn-fg)]"
    >
      <ShieldAlert className="mt-0.5 h-5 w-5 shrink-0" aria-hidden="true" />
      <div className="min-w-0">
        <p className="font-semibold">{title}</p>
        <p className="mt-1">{children}</p>
      </div>
    </div>
  );
}

type AccountSection = "addresses" | "orders" | "provinces" | "privacy" | "referral";

export type AccountTab = "profile" | "addresses" | "orders" | "referral" | "privacy" | "security";

const ORDERS_PAGE_SIZE = 20;
const COPIED_MESSAGE = "Đã sao chép mã";

export function AccountDashboardClient({ initialTab = "profile" }: { initialTab?: AccountTab }) {
  const { refreshCartCount } = useStoreCart();
  const [loading, setLoading] = useState(true);
  const [profile, setProfile] = useState<AccountProfileView | null>(null);
  const [tab, setTab] = useState<AccountTab>(initialTab);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const messagesRef = useRef<HTMLDivElement>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [failedSections, setFailedSections] = useState<ReadonlySet<AccountSection>>(new Set());
  const [reloadKey, setReloadKey] = useState(0);

  // One write at a time: a second press on a slow network must not send it twice.
  const [saving, setSaving] = useState<"profile" | "address" | "delete-address" | "password" | null>(null);

  // Profile form
  const [fullName, setFullName] = useState("");
  const [email, setEmail] = useState("");

  // Addresses
  const [addresses, setAddresses] = useState<AccountAddressView[]>([]);
  const wardRequestRef = useRef(0);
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
  const [ordersPage, setOrdersPage] = useState(1);
  const [ordersTotal, setOrdersTotal] = useState(0);
  const [loadingOlderOrders, setLoadingOlderOrders] = useState(false);
  const [selectedOrder, setSelectedOrder] = useState<AccountOrderDetailView | null>(null);
  const [cancelCode, setCancelCode] = useState<string | null>(null);
  const [cancelling, setCancelling] = useState(false);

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

  // Each part stands alone: one that fails says so instead of showing "none", the others still work,
  // and trying it again does not touch what the customer typed in another part.
  // One request per part at a time: a slower second answer must not undo what was changed after the first.
  const sectionRequestsRef = useRef(new Map<AccountSection, Promise<void>>());
  const addressWritesRef = useRef(0);
  const loadSection = useCallback((section: AccountSection): Promise<void> => {
    const running = sectionRequestsRef.current.get(section);
    if (running) return running;
    const request = (async () => {
      try {
        if (section === "addresses") {
          let list: AccountAddressView[];
          let writes: number;
          do {
            writes = addressWritesRef.current; // An address saved meanwhile is missing from this list.
            list = await storeApi.getAccountAddresses();
          } while (writes !== addressWritesRef.current);
          setAddresses(list);
        }
        else if (section === "orders") {
          const first = await storeApi.getAccountOrders(1, ORDERS_PAGE_SIZE);
          setOrders(first.items);
          setOrdersPage(1);
          setOrdersTotal(Number(first.totalItems));
        }
        else if (section === "provinces") setProvinces((await storeApi.getProvinces()).items);
        else if (section === "referral") setReferral(await storeApi.getAccountReferral());
        else {
          const view = await storeApi.getAccountConsents();
          setConsents(view);
          setConsentDraft(buildConsentDraft(view.items));
        }
        setFailedSections((current) => new Set([...current].filter((item) => item !== section)));
      } catch (err) {
        if (err instanceof StoreApiError && err.status === 401) setProfile(null);
        else setFailedSections((current) => new Set(current).add(section));
      }
    })().finally(() => sectionRequestsRef.current.delete(section));
    sectionRequestsRef.current.set(section, request);
    return request;
  }, []);

  useEffect(() => {
    let active = true;
    async function init() {
      try {
        const p = await storeApi.getAccountProfile();
        if (!active) return;
        setProfile(p);
        setFullName(p.fullName ?? "");
        setEmail(p.email ?? "");
        setAddrReceiver(p.fullName ?? "");
        setAddrPhone(p.phoneE164);

        const sections: AccountSection[] = ["addresses", "orders", "provinces"];
        if (!p.profileLocked) sections.push("privacy");
        if (p.historyUnlockedAt) sections.push("referral");
        await Promise.all(sections.map(loadSection));
      } catch (err) {
        if (!active) return;
        if (err instanceof StoreApiError && err.status === 401) {
          setProfile(null);
        } else {
          setLoadError(
            err instanceof StoreApiError ? err.message : "Không thể tải tài khoản. Vui lòng kiểm tra kết nối mạng."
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
  }, [reloadKey, loadSection]);

  function reload() {
    setLoading(true);
    setLoadError(null);
    setReloadKey((n) => n + 1);
  }

  // The buttons sit far below the message on a phone. Copying a code already says so on its own button.
  useEffect(() => {
    if (errorMessage || (statusMessage && !statusMessage.startsWith(COPIED_MESSAGE))) {
      messagesRef.current?.scrollIntoView({ block: "nearest" });
    }
  }, [statusMessage, errorMessage]);

  async function handleSaveProfile(event: React.FormEvent) {
    event.preventDefault();
    setStatusMessage(null);
    setErrorMessage(null);
    setSaving("profile");
    try {
      const updated = await storeApi.patchAccountProfile(
        profile?.profileLocked ? null : fullName.trim(),
        email.trim() || null
      );
      setProfile(updated);
      setStatusMessage("Đã cập nhật thông tin hồ sơ.");
    } catch (err) {
      setErrorMessage(err instanceof StoreApiError ? err.message : "Không thể cập nhật hồ sơ.");
    } finally {
      setSaving(null);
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
    const request = ++wardRequestRef.current;
    setAddrProvince(code);
    setWards([]);
    setAddrWard("");
    if (!code) return;
    try {
      const res = await storeApi.getWards(code);
      if (request === wardRequestRef.current) setWards(res.items);
    } catch {
      if (request !== wardRequestRef.current) return;
      setAddrProvince("");
      setErrorMessage("Không tải được danh sách phường/xã. Vui lòng chọn lại tỉnh/thành phố.");
    }
  }

  async function handleCreateAddress(event: React.FormEvent) {
    event.preventDefault();
    setStatusMessage(null);
    setErrorMessage(null);
    setSaving("address");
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
      addressWritesRef.current += 1;
      setAddresses((prev) => [created, ...prev.filter((a) => a.id !== created.id)]);
      setAddrLabel("");
      setAddrLine("");
      setAddrWard("");
      setAddrDefault(false);
      setStatusMessage("Đã thêm địa chỉ mới vào sổ địa chỉ.");
    } catch (err) {
      setErrorMessage(err instanceof StoreApiError ? err.message : "Không thể thêm địa chỉ.");
    } finally {
      setSaving(null);
    }
  }

  async function handleDeleteAddress(id: string) {
    setStatusMessage(null);
    setErrorMessage(null);
    setSaving("delete-address");
    try {
      await storeApi.deleteAccountAddress(id);
      addressWritesRef.current += 1;
      setAddresses((prev) => prev.filter((a) => a.id !== id));
      setStatusMessage("Đã xóa địa chỉ.");
    } catch (err) {
      setErrorMessage(err instanceof StoreApiError ? err.message : "Không thể xóa địa chỉ.");
    } finally {
      setSaving(null);
    }
  }

  async function handleLoadOlderOrders() {
    setErrorMessage(null);
    setLoadingOlderOrders(true);
    try {
      const next = await storeApi.getAccountOrders(ordersPage + 1, ORDERS_PAGE_SIZE);
      // An order placed meanwhile moves the pages by one, so an order already shown can come again.
      setOrders((prev) => [...prev, ...next.items.filter((o) => !prev.some((p) => p.orderCode === o.orderCode))]);
      setOrdersPage(ordersPage + 1);
      setOrdersTotal(Number(next.totalItems));
    } catch (err) {
      setErrorMessage(err instanceof StoreApiError ? err.message : "Không thể tải thêm đơn cũ. Vui lòng thử lại.");
    } finally {
      setLoadingOlderOrders(false);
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
    setCancelling(true);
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
      setErrorMessage(err instanceof StoreApiError ? err.message : "Mất kết nối khi hủy đơn, chưa rõ đơn đã hủy hay chưa. Vui lòng tải lại trang để xem trạng thái đơn.");
    } finally {
      setCancelling(false);
      setCancelCode(null);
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
    setSaving("password");
    try {
      await storeApi.changePassword(currentPassword, newPassword);
      setCurrentPassword("");
      setNewPassword("");
      setStatusMessage("Đổi mật khẩu thành công. Các phiên đăng nhập cũ đã bị thu hồi.");
    } catch (err) {
      setErrorMessage(err instanceof StoreApiError ? err.message : "Không thể đổi mật khẩu.");
    } finally {
      setSaving(null);
    }
  }

  async function handleCopyCode(code: string) {
    try {
      if (typeof navigator !== "undefined" && navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(code);
      }
      setCopiedCode(code);
      setStatusMessage(`${COPIED_MESSAGE} ${code}.`);
      setTimeout(() => {
        setCopiedCode((prev) => (prev === code ? null : prev));
      }, 2000);
    } catch {
      setStatusMessage(`Mã của bạn: ${code}`);
    }
  }

  async function handleLogout() {
    setStatusMessage(null);
    setErrorMessage(null);
    try {
      await storeApi.logoutAccount();
    } catch (err) {
      // On a shared computer, looking signed out while the session is alive is worse than an error.
      if (!(err instanceof StoreApiError && err.status === 401)) {
        setErrorMessage("Chưa đăng xuất được, tài khoản vẫn đang mở trên máy này. Vui lòng thử lại.");
        return;
      }
    }
    setProfile(null);
    await refreshCartCount();
  }

  if (loading) {
    return <PanelSkeleton label="Đang tải thông tin tài khoản..." />;
  }

  if (loadError) {
    return <LoadErrorPanel message={loadError} onRetry={reload} />;
  }

  if (!profile) {
    const loginHref =
      initialTab === "privacy"
        ? "/tai-khoan/dang-nhap?returnUrl=%2Ftai-khoan%3Ftab%3Dprivacy"
        : initialTab === "referral"
          ? "/tai-khoan/dang-nhap?returnUrl=%2Ftai-khoan%3Ftab%3Dreferral"
          : "/tai-khoan/dang-nhap";
    return (
      <div className="mx-auto max-w-xl">
        <div className="space-y-4 rounded-none border border-[#EAEAEA] bg-white p-8 text-center">
          <h2 className="text-xl font-bold text-[#0A0A0A]">Bạn chưa đăng nhập tài khoản</h2>
          <p className="text-sm text-[#474747]">
            Đăng nhập bằng số điện thoại hoặc Google để quản lý sổ địa chỉ, theo dõi đơn hàng và tùy chọn nhận tin của bạn.
          </p>
          <div className="flex flex-wrap justify-center gap-3 pt-2">
            <Link
              href={loginHref}
              data-testid="account-goto-login"
              className="rounded-[2px] bg-[#3B1F11] px-5 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-[#522C19] focus-visible:outline-2 focus-visible:outline-[var(--tea-btn)]"
            >
              Đăng nhập / Đăng ký
            </Link>
            <Link
              href="/tra-cuu-don"
              className="rounded-[2px] border border-[#3B1F11] bg-white px-5 py-2.5 text-sm font-semibold text-[#3B1F11] transition-colors hover:bg-[#3B1F11] hover:text-white focus-visible:outline-2 focus-visible:outline-[var(--tea-btn)]"
            >
              Tra cứu đơn không cần đăng nhập
            </Link>
          </div>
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
          className="flex items-start gap-3 rounded-[2px] border border-[var(--warn-fg)]/30 bg-[var(--warn-bg)] p-4 text-sm text-[var(--warn-fg)]"
        >
          <ShieldAlert className="mt-0.5 h-5 w-5 shrink-0" aria-hidden="true" />
          <div className="min-w-0">
            <p className="font-semibold">Lịch sử đơn hàng cũ trước khi tạo tài khoản đang được bảo vệ</p>
            <p className="mt-1">
              Theo quy định bảo mật, tài khoản mới chỉ hiển thị đơn hàng và địa chỉ tạo sau khi đăng ký. Để mở khóa lịch sử đơn hàng cũ từng mua qua Zalo/điện thoại, vui lòng nhắn cho nhân viên Trà Tâm Giao xác minh số điện thoại{" "}
              <strong className="font-mono">{profile.phoneE164}</strong>.
            </p>
          </div>
        </div>
      ) : null}

      <div ref={messagesRef} className="scroll-mt-28 space-y-6 empty:hidden" data-testid="account-messages">
      {statusMessage ? (
        <div role="status" className="rounded-[2px] border border-[var(--ok-fg)]/30 bg-[var(--ok-bg)] p-4 text-sm text-[var(--ok-fg)]">
          {statusMessage}
        </div>
      ) : null}
      {errorMessage ? (
        <div role="alert" className="rounded-[2px] border border-[var(--bad-fg)]/30 bg-[var(--bad-bg)] p-4 text-sm text-[var(--bad-fg)]">
          {errorMessage}
        </div>
      ) : null}
      </div>

      <div className="flex flex-wrap items-center justify-between gap-4 rounded-none border border-[#EAEAEA] bg-white p-4">
        <div className="flex flex-wrap gap-2" role="tablist" aria-label="Mục tài khoản">
          {(
            [
              ["profile", "Hồ sơ"],
              ["orders", failedSections.has("orders") ? "Đơn hàng" : `Đơn hàng (${ordersTotal})`],
              ["addresses", failedSections.has("addresses") ? "Sổ địa chỉ" : `Sổ địa chỉ (${addresses.length})`],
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
              className={`rounded-[2px] px-4 py-2 text-sm font-semibold transition-colors focus-visible:outline-2 focus-visible:outline-[var(--tea-btn)] ${
                tab === id
                  ? "bg-[#3B1F11] text-white"
                  : "border border-[#EAEAEA] bg-[#F7F7F7] text-[#0A0A0A] hover:border-[#3B1F11]"
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        <button
          type="button"
          onClick={handleLogout}
          className="inline-flex items-center gap-1.5 rounded-[2px] border border-[#CCCCCC] bg-white px-3.5 py-2 text-sm font-medium text-[#0A0A0A] transition-colors hover:border-[var(--bad-fg)] hover:text-[var(--bad-fg)] focus-visible:outline-2 focus-visible:outline-[var(--tea-btn)]"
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
          className="max-w-2xl space-y-4 rounded-none border border-[#EAEAEA] bg-white p-6"
        >
          <h2 className="border-b border-[#EAEAEA] pb-3 text-xl font-bold text-[#0A0A0A]">Thông tin cá nhân</h2>
          {profile.profileLocked ? (
            <PhoneVerificationNotice title="Số điện thoại này đã có hồ sơ khách hàng tại Trà Tâm Giao">
              Để bảo vệ thông tin của chủ số, họ tên và tùy chọn nhận tin chỉ hiển thị sau khi nhân viên xác minh số điện thoại. Bạn vẫn đặt hàng và lưu địa chỉ mới bình thường.
            </PhoneVerificationNotice>
          ) : null}
          <div className="grid gap-4 sm:grid-cols-2">
            {profile.profileLocked ? null : (
              <div>
                <label htmlFor="profile-fullname" className="block text-sm font-medium text-[#0A0A0A]">
                  Họ và tên
                </label>
                <input
                  id="profile-fullname"
                  autoComplete="name"
                  type="text"
                  required
                  value={fullName}
                  onChange={(e) => setFullName(e.target.value)}
                  className="mt-1 w-full rounded-[2px] border border-[#CCCCCC] bg-white px-3 py-2 text-sm text-[#0A0A0A] focus:border-[#3B1F11] focus-visible:outline-2 focus-visible:outline-[var(--tea-btn)]"
                />
              </div>
            )}
            <div>
              <p className="text-sm font-medium text-[#0A0A0A]">Số điện thoại</p>
              <p className="mt-1 rounded-[2px] border border-[#EAEAEA] bg-[#F7F7F7] px-3 py-2 font-mono text-sm text-[#474747]">
                {profile.phoneE164}
              </p>
            </div>
            <div className="sm:col-span-2">
              <label htmlFor="profile-email" className="block text-sm font-medium text-[#0A0A0A]">
                Email
              </label>
              <input
                id="profile-email"
                autoComplete="email"
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                className="mt-1 w-full rounded-[2px] border border-[#CCCCCC] bg-white px-3 py-2 text-sm text-[#0A0A0A] focus:border-[#3B1F11] focus-visible:outline-2 focus-visible:outline-[var(--tea-btn)]"
              />
              {profile.email ? (
                <div className="mt-2 flex flex-wrap items-center gap-3 text-xs">
                  <span className={profile.emailVerifiedAt ? "font-medium text-[var(--ok-fg)]" : "font-medium text-[#8A4B16]"}>
                    {profile.emailVerifiedAt ? "Email đã xác minh" : "Email chưa xác minh"}
                  </span>
                  {!profile.emailVerifiedAt ? (
                    <button
                      type="button"
                      onClick={handleSendVerification}
                      className="font-semibold text-[#8A4B16] transition-colors hover:text-[#3B1F11] focus-visible:outline-2 focus-visible:outline-[var(--tea-btn)]"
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
            disabled={saving !== null}
            className="rounded-[2px] bg-[#3B1F11] px-5 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-[#522C19] focus-visible:outline-2 focus-visible:outline-[var(--tea-btn)] disabled:opacity-60"
          >
            {saving === "profile" ? "Đang lưu..." : "Lưu thay đổi"}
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
          <div className="min-w-0 space-y-3">
            <h2 className="text-xl font-bold text-[#0A0A0A]">Sổ địa chỉ đã lưu</h2>
            {failedSections.has("addresses") ? (
              <LoadErrorPanel message="Chưa tải được sổ địa chỉ." onRetry={() => loadSection("addresses")} />
            ) : addresses.length === 0 ? (
              <p className="rounded-none border border-[#EAEAEA] bg-white p-6 text-sm text-[#474747]">
                Chưa có địa chỉ nào được lưu.
              </p>
            ) : (
              addresses.map((addr) => (
                <div
                  key={addr.id}
                  className="flex items-start justify-between gap-4 rounded-none border border-[#EAEAEA] bg-white p-4 text-sm"
                >
                  <div className="min-w-0">
                    <p className="font-semibold text-[#0A0A0A]">
                      {addr.receiverName} · {addr.receiverPhone}
                      {addr.isDefault ? (
                        <span className="ml-2 inline-block rounded-[2px] bg-[var(--ok-bg)] px-2 py-0.5 text-xs font-semibold text-[var(--ok-fg)]">
                          Mặc định
                        </span>
                      ) : null}
                    </p>
                    <p className="mt-1 break-words text-[#474747]">
                      {addr.addressLine}, {addr.wardName || addr.wardNameText}, {addr.provinceName}
                    </p>
                  </div>
                  <button
                    type="button"
                    disabled={saving !== null}
                    onClick={() => handleDeleteAddress(addr.id)}
                    aria-label={`Xóa địa chỉ ${addr.addressLine}`}
                    className="shrink-0 rounded-[2px] border border-[#CCCCCC] bg-white p-1.5 text-[#474747] transition-colors hover:border-[var(--bad-fg)] hover:text-[var(--bad-fg)] focus-visible:outline-2 focus-visible:outline-[var(--tea-btn)] disabled:opacity-50"
                  >
                    <Trash2 className="h-4 w-4" aria-hidden="true" />
                  </button>
                </div>
              ))
            )}
          </div>

          <form
            onSubmit={handleCreateAddress}
            className="min-w-0 space-y-4 rounded-none border border-[#EAEAEA] bg-white p-6"
          >
            <h2 className="border-b border-[#EAEAEA] pb-3 text-xl font-bold text-[#0A0A0A]">Thêm địa chỉ mới</h2>
            <div className="grid gap-3 sm:grid-cols-2">
              <div>
                <label htmlFor="addr-label" className="block text-xs font-medium text-[#0A0A0A]">
                  Nhãn (Nhà riêng, Văn phòng...)
                </label>
                <input
                  id="addr-label"
                  type="text"
                  value={addrLabel}
                  onChange={(e) => setAddrLabel(e.target.value)}
                  className="mt-1 w-full rounded-[2px] border border-[#CCCCCC] bg-white px-3 py-2 text-sm text-[#0A0A0A] focus:border-[#3B1F11] focus-visible:outline-2 focus-visible:outline-[var(--tea-btn)]"
                />
              </div>
              <div>
                <label htmlFor="addr-receiver" className="block text-xs font-medium text-[#0A0A0A]">
                  Người nhận *
                </label>
                <input
                  id="addr-receiver"
                  autoComplete="name"
                  type="text"
                  required
                  value={addrReceiver}
                  onChange={(e) => setAddrReceiver(e.target.value)}
                  className="mt-1 w-full rounded-[2px] border border-[#CCCCCC] bg-white px-3 py-2 text-sm text-[#0A0A0A] focus:border-[#3B1F11] focus-visible:outline-2 focus-visible:outline-[var(--tea-btn)]"
                />
              </div>
              <div className="sm:col-span-2">
                <label htmlFor="addr-phone" className="block text-xs font-medium text-[#0A0A0A]">
                  Số điện thoại nhận hàng *
                </label>
                <input
                  id="addr-phone"
                  autoComplete="tel"
                  type="tel"
                  required
                  value={addrPhone}
                  onChange={(e) => setAddrPhone(e.target.value)}
                  className="mt-1 w-full rounded-[2px] border border-[#CCCCCC] bg-white px-3 py-2 text-sm text-[#0A0A0A] focus:border-[#3B1F11] focus-visible:outline-2 focus-visible:outline-[var(--tea-btn)]"
                />
              </div>
              <div>
                <label htmlFor="addr-province" className="block text-xs font-medium text-[#0A0A0A]">
                  Tỉnh / Thành phố *
                </label>
                <select
                  id="addr-province"
                  required
                  value={addrProvince}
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
                {failedSections.has("provinces") ? (
                  <p role="alert" className="mt-1 text-xs text-[var(--bad-fg)]">
                    Không tải được danh sách tỉnh/thành.{" "}
                    <button type="button" onClick={() => void loadSection("provinces")} className="font-semibold underline">
                      Tải lại
                    </button>
                  </p>
                ) : null}
              </div>
              <div>
                <label htmlFor="addr-ward" className="block text-xs font-medium text-[#0A0A0A]">
                  Phường / Xã *
                </label>
                <select
                  id="addr-ward"
                  required
                  disabled={!addrProvince}
                  value={addrWard}
                  onChange={(e) => setAddrWard(e.target.value)}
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
                <label htmlFor="addr-line" className="block text-xs font-medium text-[#0A0A0A]">
                  Địa chỉ chi tiết *
                </label>
                <input
                  id="addr-line"
                  autoComplete="address-line1"
                  type="text"
                  required
                  value={addrLine}
                  onChange={(e) => setAddrLine(e.target.value)}
                  className="mt-1 w-full rounded-[2px] border border-[#CCCCCC] bg-white px-3 py-2 text-sm text-[#0A0A0A] focus:border-[#3B1F11] focus-visible:outline-2 focus-visible:outline-[var(--tea-btn)]"
                />
              </div>
            </div>
            <label className="flex items-center gap-2 text-sm text-[#0A0A0A]">
              <input
                type="checkbox"
                checked={addrDefault}
                onChange={(e) => setAddrDefault(e.target.checked)}
                className="h-4 w-4 accent-[#3B1F11]"
              />
              Đặt làm địa chỉ mặc định
            </label>
            <button
              type="submit"
              disabled={saving !== null}
              className="rounded-[2px] bg-[#3B1F11] px-4 py-2 text-sm font-semibold text-white transition-colors hover:bg-[#522C19] focus-visible:outline-2 focus-visible:outline-[var(--tea-btn)] disabled:opacity-60"
            >
              {saving === "address" ? "Đang lưu..." : "Lưu địa chỉ"}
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
          <h2 className="text-xl font-bold text-[#0A0A0A]">Lịch sử đơn hàng</h2>
          {failedSections.has("orders") ? (
            <LoadErrorPanel message="Chưa tải được danh sách đơn hàng." onRetry={() => loadSection("orders")} />
          ) : orders.length === 0 ? (
            <p className="rounded-none border border-[#EAEAEA] bg-white p-6 text-sm text-[#474747]">
              Chưa có đơn hàng nào trong danh sách hiện tại.
            </p>
          ) : (
            <div className="space-y-3" data-testid="account-orders-list">
              {orders.map((order) => (
                <div
                  key={order.orderCode}
                  className="flex flex-wrap items-center justify-between gap-4 rounded-none border border-[#EAEAEA] bg-white p-4 text-sm"
                >
                  <div className="min-w-0">
                    <p className="font-mono font-bold text-[#0A0A0A]">{order.orderCode}</p>
                    <p className="text-xs text-[#474747]">
                      {formatDateTimeVn(order.placedAt)} · {order.itemCount} sản phẩm ·{" "}
                      {paymentMethodLabel(order.paymentMethod)}
                    </p>
                  </div>
                  <div className="flex items-center gap-3">
                    <div className="text-right">
                      <p className="font-bold text-[#DF0000]">{formatVnd(order.totalVnd)}</p>
                      <p className="text-xs text-[#474747]">{order.statusLabel}</p>
                    </div>
                    <button
                      type="button"
                      onClick={() => handleOpenOrder(order.orderCode)}
                      className="rounded-[2px] border border-[#3B1F11] bg-white px-3 py-1.5 text-xs font-semibold text-[#3B1F11] transition-colors hover:bg-[#3B1F11] hover:text-white focus-visible:outline-2 focus-visible:outline-[var(--tea-btn)]"
                    >
                      Chi tiết
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
          {!failedSections.has("orders") && ordersPage * ORDERS_PAGE_SIZE < ordersTotal ? (
            <button
              type="button"
              disabled={loadingOlderOrders}
              onClick={() => void handleLoadOlderOrders()}
              data-testid="account-orders-more"
              className="rounded-[2px] border border-[#3B1F11] bg-white px-4 py-2 text-sm font-semibold text-[#3B1F11] transition-colors hover:bg-[#3B1F11] hover:text-white focus-visible:outline-2 focus-visible:outline-[var(--tea-btn)] disabled:opacity-60"
            >
              {loadingOlderOrders ? "Đang tải..." : "Xem thêm đơn cũ"}
            </button>
          ) : null}

          {selectedOrder ? (
            <section className="space-y-4 rounded-none border border-[#3B1F11]/40 bg-white p-6">
              <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#EAEAEA] pb-3">
                <h3 className="break-all font-mono text-lg font-bold text-[#0A0A0A]">
                  Đơn hàng {selectedOrder.orderCode}
                </h3>
                <span className="rounded-[2px] border border-[var(--info-fg)]/25 bg-[var(--info-bg)] px-3 py-1 text-xs font-semibold text-[var(--info-fg)]">
                  {selectedOrder.statusLabel} · {paymentStatusLabel(selectedOrder.paymentStatus)}
                </span>
              </div>
              <p className="break-words text-sm text-[#474747]">
                Giao tới: {selectedOrder.shipping.receiverName} ({selectedOrder.shipping.receiverPhone}) —{" "}
                {selectedOrder.shipping.addressLine}, {selectedOrder.shipping.wardName},{" "}
                {selectedOrder.shipping.provinceName}
              </p>
              <ul className="divide-y divide-[#EAEAEA] text-sm">
                {selectedOrder.lines.map((line) => (
                  <li key={line.sku} className="flex justify-between gap-4 py-2">
                    <span className="min-w-0 text-[#0A0A0A]">
                      {line.productName} × {line.quantity}
                    </span>
                    <span className="shrink-0 font-bold text-[#DF0000]">{formatVnd(line.lineTotalVnd)}</span>
                  </li>
                ))}
              </ul>
              {selectedOrder.paymentInstructions && selectedOrder.remainingVnd > 0 ? (
                <VietQrCard instructions={selectedOrder.paymentInstructions} />
              ) : null}
              {selectedOrder.canCancel ? (
                <button
                  type="button"
                  onClick={() => setCancelCode(selectedOrder.orderCode)}
                  className="rounded-[2px] border border-[var(--bad-fg)] bg-white px-4 py-2 text-sm font-semibold text-[var(--bad-fg)] transition-colors hover:bg-[var(--bad-bg)] focus-visible:outline-2 focus-visible:outline-[var(--tea-btn)]"
                >
                  Hủy đơn hàng này
                </button>
              ) : null}
              {cancelCode ? (
                <ConfirmDialog
                  title={`Hủy đơn ${cancelCode}?`}
                  confirmLabel="Hủy đơn"
                  busyLabel="Đang hủy đơn..."
                  cancelLabel="Giữ đơn"
                  busy={cancelling}
                  onConfirm={() => void handleCancelAccountOrder(cancelCode)}
                  onClose={() => setCancelCode(null)}
                >
                  Đơn đã hủy không khôi phục được. Muốn mua lại, bạn cần đặt đơn mới.
                </ConfirmDialog>
              ) : null}
            </section>
          ) : null}
        </div>
      ) : null}

      {tab === "privacy" && profile.profileLocked ? (
        <section
          id="account-panel-privacy"
          role="tabpanel"
          aria-labelledby="account-tab-privacy"
          className="space-y-5 rounded-none border border-[#EAEAEA] bg-white p-6"
        >
          <h2 className="text-xl font-bold text-[#0A0A0A]">Quyền riêng tư &amp; Nhận tin</h2>
          <PhoneVerificationNotice title="Cần xác minh số điện thoại">
            Vui lòng nhắn nhân viên Trà Tâm Giao xác minh số điện thoại để xem và thay đổi tùy chọn nhận tin của hồ sơ này.
          </PhoneVerificationNotice>
        </section>
      ) : null}

      {tab === "privacy" && !profile.profileLocked ? (
        <section
          id="account-panel-privacy"
          role="tabpanel"
          aria-labelledby="account-tab-privacy"
          className="space-y-5 rounded-none border border-[#EAEAEA] bg-white p-6"
        >
          <div className="space-y-1">
            <h2 className="text-xl font-bold text-[#0A0A0A]">Quyền riêng tư &amp; Nhận tin</h2>
            <p className="text-sm text-[#474747]">
              Chọn kênh và loại thông tin tiếp thị bạn muốn nhận từ Trà Tâm Giao. Bạn có thể bật, tắt hoặc rút lại sự đồng ý bất cứ lúc nào; mọi lần rút lại đồng ý sẽ được ghi nhận tự động trong hệ thống.
            </p>
          </div>

          {consents?.doNotContact ? (
            <div
              role="status"
              data-testid="consents-do-not-contact-banner"
              className="rounded-[2px] border border-[var(--warn-fg)]/30 bg-[var(--warn-bg)] p-4 text-sm text-[var(--warn-fg)]"
            >
              Hồ sơ của bạn hiện đang bật chế độ <strong>ngừng liên hệ mọi kênh</strong>. Trà Tâm Giao sẽ không gửi tin tiếp thị qua bất kỳ kênh nào cho tới khi bạn liên hệ trực tiếp để mở lại.
            </div>
          ) : null}

          {consents ? (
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
                    className="min-w-0 space-y-3 rounded-none border border-[#EAEAEA] bg-[#FAF6F0] p-4"
                  >
                    <legend className="px-1 text-base font-semibold text-[#0A0A0A]">
                      {channel.label}
                    </legend>
                    <p className="text-xs text-[#474747]">{channel.description}</p>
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
                            ? "bg-[var(--ok-bg)] text-[var(--ok-fg)]"
                            : status === "revoked"
                              ? "bg-[var(--bad-bg)] text-[var(--bad-fg)]"
                              : "bg-[#F7F7F7] text-[#474747] border border-[#EAEAEA]";

                        return (
                          <div
                            key={key}
                            className="space-y-1.5 rounded-none border border-[#EAEAEA] bg-white p-3"
                          >
                            <div className="flex flex-wrap items-start justify-between gap-2">
                              <label
                                htmlFor={inputId}
                                className="flex min-w-0 flex-1 cursor-pointer items-start gap-2.5 text-sm font-medium text-[#0A0A0A]"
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
                                  className="mt-0.5 h-4 w-4 shrink-0 accent-[#3B1F11]"
                                />
                                <span className="min-w-0">
                                  <span className="block">{purpose.label}</span>
                                  <span className="block text-xs font-normal text-[#474747]">
                                    {purpose.description}
                                  </span>
                                </span>
                              </label>
                              <span
                                data-testid={`consent-status-${channel.code}-${purpose.code}`}
                                className={`shrink-0 rounded-[2px] px-2.5 py-0.5 text-xs font-semibold ${statusBadgeClass}`}
                              >
                                {consentStatusLabel(status)}
                              </span>
                            </div>
                            {item?.capturedAt ? (
                              <p className="pl-6 text-xs text-[#474747]">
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

            <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[#EAEAEA] pt-4">
              <p className="text-xs text-[#474747]">
                Các tùy chọn này áp dụng cho tin tiếp thị và tách biệt với tùy chọn cookie đo lường. Xem thêm{" "}
                <Link
                  href="/trang/chinh-sach-bao-mat"
                  className="font-semibold text-[#8A4B16] transition-colors hover:text-[#3B1F11]"
                >
                  Chính sách bảo mật
                </Link>
                .
              </p>
              <button
                type="submit"
                disabled={savingConsents}
                data-testid="save-consents-btn"
                className="rounded-[2px] bg-[#3B1F11] px-5 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-[#522C19] focus-visible:outline-2 focus-visible:outline-[var(--tea-btn)] disabled:opacity-60"
              >
                {savingConsents ? "Đang lưu..." : "Lưu tùy chọn nhận tin"}
              </button>
            </div>
          </form>
          ) : (
            <LoadErrorPanel message="Chưa tải được tùy chọn nhận tin của bạn." onRetry={() => loadSection("privacy")} />
          )}
        </section>
      ) : null}

      {tab === "referral" && !profile.historyUnlockedAt ? (
        <section
          id="account-panel-referral"
          role="tabpanel"
          aria-labelledby="account-tab-referral"
          data-testid="account-referral-panel"
          className="space-y-5 rounded-none border border-[#EAEAEA] bg-white p-6"
        >
          <h2 className="flex items-center gap-2 text-xl font-bold text-[#0A0A0A]">
            <Gift className="h-5 w-5 text-[#8A4B16]" aria-hidden="true" />
            <span>Giới thiệu bạn bè</span>
          </h2>
          <PhoneVerificationNotice title="Cần xác minh số điện thoại">
            Mã giới thiệu và mã giảm giá riêng dùng được như tiền, nên chỉ hiển thị sau khi nhân viên Trà Tâm Giao xác minh số điện thoại của bạn.
          </PhoneVerificationNotice>
        </section>
      ) : null}

      {tab === "referral" && failedSections.has("referral") ? (
        <div id="account-panel-referral" role="tabpanel" aria-labelledby="account-tab-referral">
          <LoadErrorPanel message="Chưa tải được mã giới thiệu và mã giảm giá." onRetry={() => loadSection("referral")} />
        </div>
      ) : null}

      {tab === "referral" && profile.historyUnlockedAt && !failedSections.has("referral") ? (
        <section
          id="account-panel-referral"
          role="tabpanel"
          aria-labelledby="account-tab-referral"
          data-testid="account-referral-panel"
          className="space-y-6"
        >
          <div className="space-y-5 rounded-none border border-[#EAEAEA] bg-white p-6">
            <div className="space-y-1">
              <h2 className="flex items-center gap-2 text-xl font-bold text-[#0A0A0A]">
                <Gift className="h-5 w-5 text-[#8A4B16]" aria-hidden="true" />
                <span>Giới thiệu bạn bè</span>
              </h2>
              <p className="text-sm text-[#474747]">
                Chia sẻ mã giới thiệu cho bạn bè chưa từng mua hàng tại Trà Tâm Giao: bạn bè được giảm{" "}
                <strong className="text-[#0A0A0A]">{formatVnd(referral?.welcomeDiscountVnd ?? 100_000)}</strong> cho đơn đầu tiên từ{" "}
                <strong className="text-[#0A0A0A]">{formatVnd(referral?.welcomeMinOrderVnd ?? 500_000)}</strong>, và bạn nhận mã quà tặng tri ân sau{" "}
                <strong className="text-[#0A0A0A]">{referral?.qualifyAfterDays ?? 7} ngày</strong> kể từ khi đơn giao thành công không đổi trả/hoàn tiền.
              </p>
            </div>

            {referral?.referralCode ? (
              <div className="flex flex-wrap items-center justify-between gap-4 rounded-none border border-[#3B1F11]/30 bg-[#FAF6F0] p-5">
                <div className="min-w-0">
                  <p className="text-xs font-semibold uppercase tracking-wide text-[#474747]">
                    Mã giới thiệu của bạn
                  </p>
                  <p
                    data-testid="account-referral-code"
                    className="mt-1 break-all font-mono text-2xl font-bold tracking-widest text-[#3B1F11]"
                  >
                    {referral.referralCode}
                  </p>
                  <p className="mt-1 text-xs text-[#474747]">
                    {referral.isCodeActive
                      ? "Đang hoạt động — gửi mã này cho bạn bè nhập tại trang thanh toán."
                      : "Mã hiện đang tạm ngưng."}
                  </p>
                </div>
                <button
                  type="button"
                  data-testid="copy-referral-code-btn"
                  onClick={() => void handleCopyCode(referral.referralCode!)}
                  className="inline-flex items-center gap-2 rounded-[2px] bg-[#3B1F11] px-4 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-[#522C19] focus-visible:outline-2 focus-visible:outline-[var(--tea-btn)]"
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
                className="rounded-none border border-[#EAEAEA] bg-[#F7F7F7] p-5 text-sm text-[#474747]"
              >
                Bạn chưa có mã giới thiệu. Mã giới thiệu riêng sẽ được hệ thống tự động cấp ngay sau khi đơn hàng đầu tiên của bạn được giao thành công (hoặc liên hệ cửa hàng để được hỗ trợ).
              </div>
            )}

            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
              <div className="rounded-none border border-[#EAEAEA] bg-[#F7F7F7] p-4">
                <p className="text-xs text-[#474747]">Tổng lượt giới thiệu</p>
                <p className="mt-1 text-2xl font-bold text-[#0A0A0A]" data-testid="referral-stat-total">
                  {referral?.summary.totalReferrals ?? 0}
                </p>
              </div>
              <div className="rounded-none border border-[#EAEAEA] bg-[#F7F7F7] p-4">
                <p className="text-xs text-[#474747]">Đang chờ xét thưởng</p>
                <p className="mt-1 text-2xl font-bold text-[var(--warn-fg)]" data-testid="referral-stat-pending">
                  {referral?.summary.pendingCount ?? 0}
                </p>
              </div>
              <div className="rounded-none border border-[#EAEAEA] bg-[#F7F7F7] p-4">
                <p className="text-xs text-[#474747]">Đã nhận quà</p>
                <p className="mt-1 text-2xl font-bold text-[var(--ok-fg)]" data-testid="referral-stat-rewarded">
                  {referral?.summary.rewardedCount ?? 0}
                </p>
              </div>
              <div className="rounded-none border border-[#EAEAEA] bg-[#F7F7F7] p-4">
                <p className="text-xs text-[#474747]">Hạn mức quà trong năm</p>
                <p className="mt-1 text-2xl font-bold text-[#0A0A0A]" data-testid="referral-stat-cap">
                  {referral?.rewardedThisYearCount ?? 0} / {referral?.maxRewardsPerYear ?? 20}
                </p>
              </div>
            </div>
          </div>

          <div className="space-y-4 rounded-none border border-[#EAEAEA] bg-white p-6">
            <h3 className="text-lg font-bold text-[#0A0A0A]">Mã giảm giá của bạn</h3>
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
                      className="space-y-2 rounded-none border border-[#EAEAEA] bg-[#FAF6F0] p-4"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <code className="break-all font-mono text-base font-bold text-[#3B1F11]">{voucher.code}</code>
                        <span
                          className={`rounded-[2px] px-2.5 py-0.5 text-xs font-semibold ${
                            voucher.isUsable
                              ? "bg-[var(--ok-bg)] text-[var(--ok-fg)]"
                              : "border border-[#EAEAEA] bg-[#F7F7F7] text-[#474747]"
                          }`}
                        >
                          {voucher.isUsable ? "Có thể dùng" : "Đã dùng / Hết hạn"}
                        </span>
                      </div>
                      <p className="text-sm font-semibold text-[#0A0A0A]">{discountLabel}</p>
                      <p className="text-xs text-[#474747]">
                        Đơn tối thiểu: {formatVnd(voucher.minOrderVnd)} · Hạn dùng: {formatDateTimeVn(voucher.endsAt)}
                      </p>
                      {voucher.isUsable ? (
                        <button
                          type="button"
                          onClick={() => void handleCopyCode(voucher.code)}
                          className="inline-flex items-center gap-1.5 rounded-[2px] border border-[#3B1F11] bg-white px-3 py-1.5 text-xs font-semibold text-[#3B1F11] transition-colors hover:bg-[#3B1F11] hover:text-white focus-visible:outline-2 focus-visible:outline-[var(--tea-btn)]"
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
              <p className="text-sm text-[#474747]">Bạn chưa có mã giảm giá riêng nào.</p>
            )}
          </div>

          <div className="space-y-4 rounded-none border border-[#EAEAEA] bg-white p-6">
            <h3 className="text-lg font-bold text-[#0A0A0A]">Lịch sử giới thiệu</h3>
            {referral && referral.referrals.length > 0 ? (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-sm" data-testid="account-referral-history">
                  <thead>
                    <tr className="border-b border-[#EAEAEA] text-xs uppercase text-[#474747]">
                      <th className="py-2 pr-4">Người được giới thiệu</th>
                      <th className="py-2 pr-4">Ngày đặt</th>
                      <th className="py-2 pr-4">Trạng thái</th>
                      <th className="py-2">Quà tặng</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#EAEAEA]">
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
                          ? "bg-[var(--ok-bg)] text-[var(--ok-fg)]"
                          : item.status === "rejected"
                            ? "bg-[var(--bad-bg)] text-[var(--bad-fg)]"
                            : "bg-[var(--warn-bg)] text-[var(--warn-fg)]";
                      return (
                        <tr key={item.id}>
                          <td className="py-3 pr-4 font-medium text-[#0A0A0A]">{item.refereeDisplayName}</td>
                          <td className="py-3 pr-4 text-[#474747]">{formatDateTimeVn(item.createdAt)}</td>
                          <td className="py-3 pr-4">
                            <span className={`inline-block rounded-[2px] px-2.5 py-0.5 text-xs font-semibold ${badgeClass}`}>
                              {statusText}
                            </span>
                          </td>
                          <td className="py-3 font-mono text-xs text-[#8A4B16]">
                            {item.rewardVoucherCode ?? "—"}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            ) : (
              <p className="text-sm text-[#474747]">Chưa có lượt giới thiệu nào được ghi nhận.</p>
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
          className="max-w-lg space-y-4 rounded-none border border-[#EAEAEA] bg-white p-6"
        >
          <h2 className="border-b border-[#EAEAEA] pb-3 text-xl font-bold text-[#0A0A0A]">Đổi mật khẩu</h2>
          <p className="text-xs text-[#474747]">
            Mật khẩu mới tối thiểu 8 ký tự. Sau khi đổi, mọi phiên đăng nhập trên thiết bị khác sẽ tự động đăng xuất.
          </p>
          <div>
            <label htmlFor="sec-current-pw" className="block text-sm font-medium text-[#0A0A0A]">
              Mật khẩu hiện tại
            </label>
            <input
              id="sec-current-pw"
              autoComplete="current-password"
              type="password"
              required
              value={currentPassword}
              onChange={(e) => setCurrentPassword(e.target.value)}
              className="mt-1 w-full rounded-[2px] border border-[#CCCCCC] bg-white px-3 py-2 text-sm text-[#0A0A0A] focus:border-[#3B1F11] focus-visible:outline-2 focus-visible:outline-[var(--tea-btn)]"
            />
          </div>
          <div>
            <label htmlFor="sec-new-pw" className="block text-sm font-medium text-[#0A0A0A]">
              Mật khẩu mới (≥ 8 ký tự)
            </label>
            <input
              id="sec-new-pw"
              autoComplete="new-password"
              type="password"
              required
              minLength={8}
              value={newPassword}
              onChange={(e) => setNewPassword(e.target.value)}
              className="mt-1 w-full rounded-[2px] border border-[#CCCCCC] bg-white px-3 py-2 text-sm text-[#0A0A0A] focus:border-[#3B1F11] focus-visible:outline-2 focus-visible:outline-[var(--tea-btn)]"
            />
          </div>
          <button
            type="submit"
            disabled={saving !== null}
            className="rounded-[2px] bg-[#3B1F11] px-5 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-[#522C19] focus-visible:outline-2 focus-visible:outline-[var(--tea-btn)] disabled:opacity-60"
          >
            {saving === "password" ? "Đang lưu..." : "Cập nhật mật khẩu"}
          </button>
        </form>
      ) : null}
    </div>
  );
}
