"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { StoreApiError, storeApi } from "@/lib/browser-api";
import { isSafeInternalRedirectPath } from "@/lib/seo/config";
import { useStoreCart } from "@/components/store-cart-context";

export function AccountLoginRegisterClient({
  returnUrl = "/tai-khoan",
  initialMode = "login",
  googleEnabled = false
}: {
  returnUrl?: string;
  initialMode?: "login" | "register";
  googleEnabled?: boolean;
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

  const safeReturnUrl = isSafeInternalRedirectPath(returnUrl) ? returnUrl : "/tai-khoan";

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
    <div className="mx-auto max-w-md space-y-5 rounded-none border border-[#EAEAEA] bg-white p-6">
      <div className="grid grid-cols-2 gap-1 rounded-[2px] border border-[#EAEAEA] bg-[#F7F7F7] p-1">
        <button
          type="button"
          onClick={() => {
            setMode("login");
            setError(null);
          }}
          className={`rounded-[2px] py-2 text-sm font-semibold transition-colors focus-visible:outline-2 focus-visible:outline-[var(--tea-btn)] ${
            mode === "login"
              ? "bg-[#3B1F11] text-white"
              : "text-[#0A0A0A] hover:bg-[#EAEAEA]"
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
          className={`rounded-[2px] py-2 text-sm font-semibold transition-colors focus-visible:outline-2 focus-visible:outline-[var(--tea-btn)] ${
            mode === "register"
              ? "bg-[#3B1F11] text-white"
              : "text-[#0A0A0A] hover:bg-[#EAEAEA]"
          }`}
        >
          Đăng ký mới
        </button>
      </div>

      {error ? (
        <p
          role="alert"
          data-testid="auth-error"
          className="rounded-[2px] border border-[var(--bad-fg)]/30 bg-[var(--bad-bg)] p-3 text-sm text-[var(--bad-fg)]"
        >
          {error}
        </p>
      ) : null}

      <form onSubmit={handleSubmit} className="space-y-4">
        {mode === "register" ? (
          <div>
            <label htmlFor="auth-fullname" className="block text-sm font-medium text-[#0A0A0A]">
              Họ và tên *
            </label>
            <input
              id="auth-fullname"
              autoComplete="name"
              type="text"
              required
              value={fullName}
              onChange={(e) => setFullName(e.target.value)}
              className="mt-1 w-full rounded-[2px] border border-[#CCCCCC] bg-white px-3 py-2 text-sm text-[#0A0A0A] focus:border-[#3B1F11] focus-visible:outline-2 focus-visible:outline-[var(--tea-btn)]"
            />
          </div>
        ) : null}

        <div>
          <label htmlFor="auth-phone" className="block text-sm font-medium text-[#0A0A0A]">
            Số điện thoại *
          </label>
          <input
            id="auth-phone"
            autoComplete={mode === "login" ? "username" : "tel"}
            type="tel"
            required
            placeholder="09xxxxxxxx"
            value={phone}
            onChange={(e) => setPhone(e.target.value)}
            className="mt-1 w-full rounded-[2px] border border-[#CCCCCC] bg-white px-3 py-2 text-sm text-[#0A0A0A] focus:border-[#3B1F11] focus-visible:outline-2 focus-visible:outline-[var(--tea-btn)]"
          />
        </div>

        <div>
          <label htmlFor="auth-password" className="block text-sm font-medium text-[#0A0A0A]">
            Mật khẩu {mode === "register" ? "(tối thiểu 8 ký tự) *" : "*"}
          </label>
          <input
            id="auth-password"
            autoComplete={mode === "login" ? "current-password" : "new-password"}
            type="password"
            required
            minLength={mode === "register" ? 8 : 1}
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            className="mt-1 w-full rounded-[2px] border border-[#CCCCCC] bg-white px-3 py-2 text-sm text-[#0A0A0A] focus:border-[#3B1F11] focus-visible:outline-2 focus-visible:outline-[var(--tea-btn)]"
          />
        </div>

        {mode === "register" ? (
          <div>
            <label htmlFor="auth-email" className="block text-sm font-medium text-[#0A0A0A]">
              Email (tùy chọn, dùng khi cần đặt lại mật khẩu)
            </label>
            <input
              id="auth-email"
              autoComplete="email"
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              className="mt-1 w-full rounded-[2px] border border-[#CCCCCC] bg-white px-3 py-2 text-sm text-[#0A0A0A] focus:border-[#3B1F11] focus-visible:outline-2 focus-visible:outline-[var(--tea-btn)]"
            />
          </div>
        ) : null}

        <button
          type="submit"
          disabled={submitting}
          data-testid="auth-submit-btn"
          className="w-full rounded-[2px] bg-[#3B1F11] px-4 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-[#522C19] focus-visible:outline-2 focus-visible:outline-[var(--tea-btn)] disabled:opacity-50"
        >
          {submitting
            ? "Đang xử lý..."
            : mode === "login"
              ? "Đăng nhập bằng SĐT"
              : "Tạo tài khoản"}
        </button>
      </form>

      <div className="space-y-3 border-t border-[#EAEAEA] pt-4">
        {googleEnabled ? (
          <a
            href={`/api/v1/account/auth/google/start?returnUrl=${encodeURIComponent(safeReturnUrl)}`}
            className="block w-full rounded-[2px] border border-[#3B1F11] bg-white px-4 py-2.5 text-center text-sm font-semibold text-[#3B1F11] transition-colors hover:bg-[#3B1F11] hover:text-white focus-visible:outline-2 focus-visible:outline-[var(--tea-btn)]"
          >
            Tiếp tục với Google
          </a>
        ) : null}
        <div className="text-center text-xs">
          <Link href="/tai-khoan/quen-mat-khau" className="font-medium text-[#8A4B16] transition-colors hover:text-[#3B1F11]">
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
      className="mx-auto max-w-md space-y-4 rounded-none border border-[#EAEAEA] bg-white p-6"
    >
      <p className="text-sm text-[#474747]">
        Để liên kết tài khoản Google với hồ sơ mua hàng tại Trà Tâm Giao, vui lòng nhập họ tên và số điện thoại di động của bạn.
      </p>
      {error ? (
        <p role="alert" className="rounded-[2px] border border-[var(--bad-fg)]/30 bg-[var(--bad-bg)] p-3 text-sm text-[var(--bad-fg)]">
          {error}
        </p>
      ) : null}
      <div>
        <label htmlFor="cp-fullname" className="block text-sm font-medium text-[#0A0A0A]">
          Họ và tên *
        </label>
        <input
          id="cp-fullname"
          autoComplete="name"
          type="text"
          required
          value={fullName}
          onChange={(e) => setFullName(e.target.value)}
          className="mt-1 w-full rounded-[2px] border border-[#CCCCCC] bg-white px-3 py-2 text-sm text-[#0A0A0A] focus:border-[#3B1F11] focus-visible:outline-2 focus-visible:outline-[var(--tea-btn)]"
        />
      </div>
      <div>
        <label htmlFor="cp-phone" className="block text-sm font-medium text-[#0A0A0A]">
          Số điện thoại *
        </label>
        <input
          id="cp-phone"
          autoComplete="tel"
          type="tel"
          required
          placeholder="09xxxxxxxx"
          value={phone}
          onChange={(e) => setPhone(e.target.value)}
          className="mt-1 w-full rounded-[2px] border border-[#CCCCCC] bg-white px-3 py-2 text-sm text-[#0A0A0A] focus:border-[#3B1F11] focus-visible:outline-2 focus-visible:outline-[var(--tea-btn)]"
        />
      </div>
      <button
        type="submit"
        disabled={submitting}
        className="w-full rounded-[2px] bg-[#3B1F11] px-4 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-[#522C19] focus-visible:outline-2 focus-visible:outline-[var(--tea-btn)] disabled:opacity-50"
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
    <div className="mx-auto max-w-md space-y-4 rounded-none border border-[#EAEAEA] bg-white p-6">
      {submitted ? (
        <div role="status" className="space-y-3 rounded-[2px] border border-[var(--ok-fg)]/30 bg-[var(--ok-bg)] p-4 text-sm text-[var(--ok-fg)]">
          <p className="font-semibold">Yêu cầu đã được tiếp nhận.</p>
          <p className="text-[#474747]">
            Nếu địa chỉ email đã được xác minh trên hệ thống, bạn sẽ nhận được liên kết đặt lại mật khẩu (có hiệu lực 30 phút).
          </p>
          <Link href="/tai-khoan/dang-nhap" className="inline-block font-semibold text-[#8A4B16] transition-colors hover:text-[#3B1F11]">
            Quay lại trang đăng nhập
          </Link>
        </div>
      ) : (
        <form onSubmit={handleSubmit} className="space-y-4">
          <p className="text-sm text-[#474747]">
            Nhập email đã xác minh của tài khoản để nhận liên kết đặt lại mật khẩu.
          </p>
          {error ? (
            <p role="alert" className="rounded-[2px] border border-[var(--bad-fg)]/30 bg-[var(--bad-bg)] p-3 text-sm text-[var(--bad-fg)]">
              {error}
            </p>
          ) : null}
          <div>
            <label htmlFor="fp-email" className="block text-sm font-medium text-[#0A0A0A]">
              Email *
            </label>
            <input
              id="fp-email"
              autoComplete="email"
              type="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              className="mt-1 w-full rounded-[2px] border border-[#CCCCCC] bg-white px-3 py-2 text-sm text-[#0A0A0A] focus:border-[#3B1F11] focus-visible:outline-2 focus-visible:outline-[var(--tea-btn)]"
            />
          </div>
          <button
            type="submit"
            disabled={submitting}
            className="w-full rounded-[2px] bg-[#3B1F11] px-4 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-[#522C19] focus-visible:outline-2 focus-visible:outline-[var(--tea-btn)] disabled:opacity-50"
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
    <div className="mx-auto max-w-md space-y-4 rounded-none border border-[#EAEAEA] bg-white p-6">
      {!token ? (
        <p role="alert" className="rounded-[2px] border border-[var(--bad-fg)]/30 bg-[var(--bad-bg)] p-3 text-sm text-[var(--bad-fg)]">
          Thiếu mã xác thực đặt lại mật khẩu. Vui lòng mở đúng đường dẫn trong email.
        </p>
      ) : done ? (
        <div role="status" className="space-y-3 text-sm">
          <p className="font-semibold text-[var(--ok-fg)]">Đặt lại mật khẩu thành công!</p>
          <p className="text-[#474747]">
            Tất cả phiên đăng nhập trước đó đã được thu hồi. Bạn có thể đăng nhập bằng mật khẩu mới.
          </p>
          <Link
            href="/tai-khoan/dang-nhap"
            className="inline-block rounded-[2px] bg-[#3B1F11] px-4 py-2 font-semibold text-white transition-colors hover:bg-[#522C19] focus-visible:outline-2 focus-visible:outline-[var(--tea-btn)]"
          >
            Đăng nhập ngay
          </Link>
        </div>
      ) : (
        <form onSubmit={handleSubmit} className="space-y-4">
          {error ? (
            <p role="alert" className="rounded-[2px] border border-[var(--bad-fg)]/30 bg-[var(--bad-bg)] p-3 text-sm text-[var(--bad-fg)]">
              {error}
            </p>
          ) : null}
          <div>
            <label htmlFor="rp-password" className="block text-sm font-medium text-[#0A0A0A]">
              Mật khẩu mới (tối thiểu 8 ký tự) *
            </label>
            <input
              id="rp-password"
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
            disabled={submitting}
            className="w-full rounded-[2px] bg-[#3B1F11] px-4 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-[#522C19] focus-visible:outline-2 focus-visible:outline-[var(--tea-btn)] disabled:opacity-50"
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
    <div className="mx-auto max-w-md space-y-4 rounded-none border border-[#EAEAEA] bg-white p-6 text-center">
      {status === "loading" ? (
        <p className="text-sm text-[#474747]">Đang xác minh email của bạn...</p>
      ) : status === "ok" ? (
        <p role="status" className="rounded-[2px] border border-[var(--ok-fg)]/30 bg-[var(--ok-bg)] p-3 text-sm font-semibold text-[var(--ok-fg)]">
          {message}
        </p>
      ) : (
        <p role="alert" className="rounded-[2px] border border-[var(--bad-fg)]/30 bg-[var(--bad-bg)] p-3 text-sm font-semibold text-[var(--bad-fg)]">
          {message}
        </p>
      )}
      <Link
        href="/tai-khoan"
        className="inline-block rounded-[2px] bg-[#3B1F11] px-4 py-2 text-sm font-semibold text-white transition-colors hover:bg-[#522C19] focus-visible:outline-2 focus-visible:outline-[var(--tea-btn)]"
      >
        Về trang tài khoản
      </Link>
    </div>
  );
}
