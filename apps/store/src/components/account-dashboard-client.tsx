"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { LogOut, ShieldAlert, Trash2 } from "lucide-react";
import {
  StoreApiError,
  storeApi,
  type AccountAddressView,
  type AccountOrderDetailView,
  type AccountOrderSummaryView,
  type AccountProfileView
} from "@/lib/browser-api";
import { formatDateTimeVn, formatVnd, paymentMethodLabel, paymentStatusLabel } from "@/lib/format";
import { useStoreCart } from "@/components/store-cart-context";
import { VietQrCard } from "@/components/vietqr-card";

type Tab = "profile" | "addresses" | "orders" | "security";

export function AccountDashboardClient() {
  const { refreshCartCount } = useStoreCart();
  const [loading, setLoading] = useState(true);
  const [profile, setProfile] = useState<AccountProfileView | null>(null);
  const [tab, setTab] = useState<Tab>("profile");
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

        const [addrList, orderPage, provList] = await Promise.all([
          storeApi.getAccountAddresses(),
          storeApi.getAccountOrders(1, 20),
          storeApi.getProvinces()
        ]);
        if (!active) return;
        setAddresses(addrList);
        setOrders(orderPage.items);
        setProvinces(provList.items);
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
    return (
      <div className="mx-auto max-w-xl rounded-2xl border border-[#DFD6C8] bg-white p-8 text-center space-y-4">
        <h2 className="text-xl font-bold text-[#1C1917]">Bạn chưa đăng nhập tài khoản</h2>
        <p className="text-sm text-[#57534E]">
          Đăng nhập bằng số điện thoại hoặc Google để quản lý sổ địa chỉ và theo dõi lịch sử đơn hàng của bạn.
        </p>
        <div className="flex flex-wrap justify-center gap-3 pt-2">
          <Link
            href="/tai-khoan/dang-nhap"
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
              ["security", "Mật khẩu & bảo mật"]
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              role="tab"
              aria-selected={tab === id}
              onClick={() => setTab(id)}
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
        <div className="grid gap-6 lg:grid-cols-2">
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
        <div className="space-y-6">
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

      {tab === "security" ? (
        <form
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
