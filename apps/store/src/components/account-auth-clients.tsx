"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { StoreApiError, storeApi } from "@/lib/browser-api";
import { useStoreCart } from "@/components/store-cart-context";

export function AccountLoginRegisterClient({
  returnUrl = "/tai-khoan",
  initialMode = "login"
}: {
  returnUrl?: string;
  initialMode?: "login" | "register";
}) {
  const router = useRouter();
  const { refreshCartCount } = useStoreCart();
  const [mode, setMode] = useState<"login" | "register">(initialMode);
  const [phone, setPhone] = useState("");
  const [password, setPassword] = useState("");
  const [fullName, setFullName] = useState("");
  const [email, setEmail] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const safeReturnUrl = returnUrl.startsWith("/") && !returnUrl.startsWith("//") ? returnUrl : "/tai-khoan";

  async function handleSubmit(event: React.FormEvent) {
    event.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      if (mode === "login") {
        await storeApi.loginAccount(phone.trim(), password);
      } else {
        await storeApi.registerAccount({
          phone: phone.trim(),
          fullName: fullName.trim(),
          password,
          email: email.trim() || null
        });
      }
      await refreshCartCount();
      router.push(safeReturnUrl);
    } catch (err) {
      setError(err instanceof StoreApiError ? err.message : "Thao tác không thành công.");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="mx-auto max-w-md rounded-2xl border border-[#DFD6C8] bg-white p-6 space-y-5">
      <div className="grid grid-cols-2 gap-2 rounded-xl bg-[#FAF7F2] p-1">
        <button
          type="button"
          onClick={() => {
            setMode("login");
            setError(null);
          }}
          className={`rounded-lg py-2 text-sm font-semibold ${
            mode === "login" ? "bg-[#7C2D12] text-white" : "text-[#1C1917]"
          }`}
        >
          Đăng nhập
        </button>
        <button
          type="button"
          onClick={() => {
            setMode("register");
            setError(null);
          }}
          className={`rounded-lg py-2 text-sm font-semibold ${
            mode === "register" ? "bg-[#7C2D12] text-white" : "text-[#1C1917]"
          }`}
        >
          Đăng ký mới
        </button>
      </div>

      {error ? (
        <p role="alert" data-testid="auth-error" className="rounded-lg border border-red-300 bg-red-50 p-3 text-sm text-red-900">
          {error}
        </p>
      ) : null}

      <form onSubmit={handleSubmit} className="space-y-4">
        {mode === "register" ? (
          <div>
            <label htmlFor="auth-fullname" className="block text-sm font-medium text-[#1C1917]">
              Họ và tên *
            </label>
            <input
              id="auth-fullname"
              type="text"
              required
              value={fullName}
              onChange={(e) => setFullName(e.target.value)}
              className="mt-1 w-full rounded-lg border border-[#DFD6C8] px-3 py-2 text-sm"
            />
          </div>
        ) : null}

        <div>
          <label htmlFor="auth-phone" className="block text-sm font-medium text-[#1C1917]">
            Số điện thoại *
          </label>
          <input
            id="auth-phone"
            type="tel"
            required
            placeholder="09xxxxxxxx"
            value={phone}
            onChange={(e) => setPhone(e.target.value)}
            className="mt-1 w-full rounded-lg border border-[#DFD6C8] px-3 py-2 text-sm"
          />
        </div>

        <div>
          <label htmlFor="auth-password" className="block text-sm font-medium text-[#1C1917]">
            Mật khẩu {mode === "register" ? "(tối thiểu 8 ký tự) *" : "*"}
          </label>
          <input
            id="auth-password"
            type="password"
            required
            minLength={mode === "register" ? 8 : 1}
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            className="mt-1 w-full rounded-lg border border-[#DFD6C8] px-3 py-2 text-sm"
          />
        </div>

        {mode === "register" ? (
          <div>
            <label htmlFor="auth-email" className="block text-sm font-medium text-[#1C1917]">
              Email (tùy chọn, dùng khi cần đặt lại mật khẩu)
            </label>
            <input
              id="auth-email"
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              className="mt-1 w-full rounded-lg border border-[#DFD6C8] px-3 py-2 text-sm"
            />
          </div>
        ) : null}

        <button
          type="submit"
          disabled={submitting}
          data-testid="auth-submit-btn"
          className="w-full rounded-lg bg-[#7C2D12] px-4 py-2.5 text-sm font-semibold text-white hover:bg-[#62220D] disabled:opacity-50"
        >
          {submitting
            ? "Đang xử lý..."
            : mode === "login"
              ? "Đăng nhập bằng SĐT"
              : "Tạo tài khoản"}
        </button>
      </form>

      <div className="border-t border-[#EFE7DB] pt-4 space-y-3">
        <a
          href={`/api/v1/account/auth/google/start?returnUrl=${encodeURIComponent(safeReturnUrl)}`}
          className="block w-full rounded-lg border border-[#DFD6C8] bg-[#FAF7F2] px-4 py-2.5 text-center text-sm font-semibold text-[#1C1917] hover:border-[#7C2D12]"
        >
          Tiếp tục với Google
        </a>
        <div className="text-center text-xs">
          <Link href="/tai-khoan/quen-mat-khau" className="font-medium text-[#7C2D12] hover:underline">
            Quên mật khẩu?
          </Link>
        </div>
      </div>
    </div>
  );
}

export function CompleteProfileClient() {
  const router = useRouter();
  const { refreshCartCount } = useStoreCart();
  const [fullName, setFullName] = useState("");
  const [phone, setPhone] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleSubmit(event: React.FormEvent) {
    event.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      const res = await storeApi.completeGoogleProfile(phone.trim(), fullName.trim());
      await refreshCartCount();
      router.push(res.returnUrl || "/tai-khoan");
    } catch (err) {
      setError(err instanceof StoreApiError ? err.message : "Không thể hoàn tất hồ sơ.");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <form
      onSubmit={handleSubmit}
      className="mx-auto max-w-md rounded-2xl border border-[#DFD6C8] bg-white p-6 space-y-4"
    >
      <p className="text-sm text-[#57534E]">
        Để liên kết tài khoản Google với hồ sơ mua hàng tại Trà Hiên, vui lòng nhập họ tên và số điện thoại di động của bạn.
      </p>
      {error ? (
        <p role="alert" className="rounded-lg border border-red-300 bg-red-50 p-3 text-sm text-red-900">
          {error}
        </p>
      ) : null}
      <div>
        <label htmlFor="cp-fullname" className="block text-sm font-medium text-[#1C1917]">
          Họ và tên *
        </label>
        <input
          id="cp-fullname"
          type="text"
          required
          value={fullName}
          onChange={(e) => setFullName(e.target.value)}
          className="mt-1 w-full rounded-lg border border-[#DFD6C8] px-3 py-2 text-sm"
        />
      </div>
      <div>
        <label htmlFor="cp-phone" className="block text-sm font-medium text-[#1C1917]">
          Số điện thoại *
        </label>
        <input
          id="cp-phone"
          type="tel"
          required
          placeholder="09xxxxxxxx"
          value={phone}
          onChange={(e) => setPhone(e.target.value)}
          className="mt-1 w-full rounded-lg border border-[#DFD6C8] px-3 py-2 text-sm"
        />
      </div>
      <button
        type="submit"
        disabled={submitting}
        className="w-full rounded-lg bg-[#7C2D12] px-4 py-2.5 text-sm font-semibold text-white hover:bg-[#62220D] disabled:opacity-50"
      >
        {submitting ? "Đang lưu..." : "Hoàn tất hồ sơ"}
      </button>
    </form>
  );
}

export function ForgotPasswordClient() {
  const [email, setEmail] = useState("");
  const [submitted, setSubmitted] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleSubmit(event: React.FormEvent) {
    event.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      await storeApi.forgotPassword(email.trim());
      setSubmitted(true);
    } catch (err) {
      setError(err instanceof StoreApiError ? err.message : "Không thể gửi yêu cầu.");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="mx-auto max-w-md rounded-2xl border border-[#DFD6C8] bg-white p-6 space-y-4">
      {submitted ? (
        <div role="status" className="space-y-3 text-sm text-[#14532D]">
          <p className="font-semibold">Yêu cầu đã được tiếp nhận.</p>
          <p className="text-[#57534E]">
            Nếu địa chỉ email đã được xác minh trên hệ thống, bạn sẽ nhận được liên kết đặt lại mật khẩu (có hiệu lực 30 phút).
          </p>
          <Link href="/tai-khoan/dang-nhap" className="inline-block font-semibold text-[#7C2D12] underline">
            Quay lại trang đăng nhập
          </Link>
        </div>
      ) : (
        <form onSubmit={handleSubmit} className="space-y-4">
          <p className="text-sm text-[#57534E]">
            Nhập email đã xác minh của tài khoản để nhận liên kết đặt lại mật khẩu.
          </p>
          {error ? (
            <p role="alert" className="rounded-lg border border-red-300 bg-red-50 p-3 text-sm text-red-900">
              {error}
            </p>
          ) : null}
          <div>
            <label htmlFor="fp-email" className="block text-sm font-medium text-[#1C1917]">
              Email *
            </label>
            <input
              id="fp-email"
              type="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              className="mt-1 w-full rounded-lg border border-[#DFD6C8] px-3 py-2 text-sm"
            />
          </div>
          <button
            type="submit"
            disabled={submitting}
            className="w-full rounded-lg bg-[#7C2D12] px-4 py-2.5 text-sm font-semibold text-white hover:bg-[#62220D] disabled:opacity-50"
          >
            {submitting ? "Đang gửi..." : "Gửi liên kết đặt lại mật khẩu"}
          </button>
        </form>
      )}
    </div>
  );
}

export function ResetPasswordClient({ token }: { token: string }) {
  const [newPassword, setNewPassword] = useState("");
  const [done, setDone] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleSubmit(event: React.FormEvent) {
    event.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      await storeApi.resetPassword(token, newPassword);
      setDone(true);
    } catch (err) {
      setError(err instanceof StoreApiError ? err.message : "Liên kết đặt lại mật khẩu không hợp lệ hoặc đã hết hạn.");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="mx-auto max-w-md rounded-2xl border border-[#DFD6C8] bg-white p-6 space-y-4">
      {!token ? (
        <p role="alert" className="text-sm text-red-900">
          Thiếu mã xác thực đặt lại mật khẩu. Vui lòng mở đúng đường dẫn trong email.
        </p>
      ) : done ? (
        <div role="status" className="space-y-3 text-sm">
          <p className="font-semibold text-[#14532D]">Đặt lại mật khẩu thành công!</p>
          <p className="text-[#57534E]">
            Tất cả phiên đăng nhập trước đó đã được thu hồi. Bạn có thể đăng nhập bằng mật khẩu mới.
          </p>
          <Link
            href="/tai-khoan/dang-nhap"
            className="inline-block rounded-lg bg-[#7C2D12] px-4 py-2 font-semibold text-white"
          >
            Đăng nhập ngay
          </Link>
        </div>
      ) : (
        <form onSubmit={handleSubmit} className="space-y-4">
          {error ? (
            <p role="alert" className="rounded-lg border border-red-300 bg-red-50 p-3 text-sm text-red-900">
              {error}
            </p>
          ) : null}
          <div>
            <label htmlFor="rp-password" className="block text-sm font-medium text-[#1C1917]">
              Mật khẩu mới (tối thiểu 8 ký tự) *
            </label>
            <input
              id="rp-password"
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
            disabled={submitting}
            className="w-full rounded-lg bg-[#7C2D12] px-4 py-2.5 text-sm font-semibold text-white hover:bg-[#62220D] disabled:opacity-50"
          >
            {submitting ? "Đang cập nhật..." : "Đặt lại mật khẩu"}
          </button>
        </form>
      )}
    </div>
  );
}

export function VerifyEmailClient({ token }: { token: string }) {
  const [status, setStatus] = useState<"loading" | "ok" | "error">(() => (token ? "loading" : "error"));
  const [message, setMessage] = useState(() => (token ? "" : "Thiếu mã xác minh email."));

  useEffect(() => {
    if (!token) return;
    let active = true;
    storeApi
      .verifyEmail(token)
      .then(() => {
        if (active) {
          setStatus("ok");
          setMessage("Xác minh địa chỉ email thành công.");
        }
      })
      .catch((err) => {
        if (active) {
          setStatus("error");
          setMessage(
            err instanceof StoreApiError
              ? err.message
              : "Liên kết xác minh email không hợp lệ hoặc đã hết hạn."
          );
        }
      });
    return () => {
      active = false;
    };
  }, [token]);

  return (
    <div className="mx-auto max-w-md rounded-2xl border border-[#DFD6C8] bg-white p-6 text-center space-y-4">
      {status === "loading" ? (
        <p className="text-sm text-[#57534E]">Đang xác minh email của bạn...</p>
      ) : status === "ok" ? (
        <p role="status" className="text-sm font-semibold text-[#14532D]">
          {message}
        </p>
      ) : (
        <p role="alert" className="text-sm font-semibold text-red-900">
          {message}
        </p>
      )}
      <Link
        href="/tai-khoan"
        className="inline-block rounded-lg bg-[#7C2D12] px-4 py-2 text-sm font-semibold text-white"
      >
        Về trang tài khoản
      </Link>
    </div>
  );
}
