"use client";

import {
  forwardRef,
  useEffect,
  useId,
  useRef,
  useState,
  type InputHTMLAttributes,
  type ReactNode
} from "react";
import { useRouter } from "next/navigation";
import { useForm, type FieldValues, type Path, type UseFormSetError } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import { inventoryQrAtLocation, inventoryQrAuthHref } from "../lib/inventory-qr";
import QRCode from "qrcode";
import {
  ArrowRight,
  Check,
  Copy,
  Eye,
  EyeOff,
  LogOut,
  ShieldCheck,
  Sprout
} from "lucide-react";
import { ApiError, type Provisioning } from "../lib/api";
import { useAdmin } from "./providers";
import {
  Alert,
  Button,
  FormErrorBanner,
  FormField,
  Input,
  copyTextToClipboard,
  useToast
} from "./ui/index";

const code = z.string().regex(/^\d{6}$/, "Nhập đủ 6 chữ số từ ứng dụng xác thực.");
const loginSchema = z.object({
  email: z.email("Nhập địa chỉ email hợp lệ.").max(256, "Email tối đa 256 ký tự."),
  password: z.string().min(1, "Nhập mật khẩu.").max(1024, "Mật khẩu tối đa 1024 ký tự."),
  totpCode: z.union([z.literal(""), code])
});
const passwordSchema = z
  .object({
    currentPassword: z
      .string()
      .min(1, "Nhập mật khẩu hiện tại.")
      .max(1024, "Mật khẩu tối đa 1024 ký tự."),
    newPassword: z
      .string()
      .min(12, "Mật khẩu cần ít nhất 12 ký tự.")
      .max(1024, "Mật khẩu tối đa 1024 ký tự.")
      .regex(/[A-Z]/, "Cần có chữ hoa.")
      .regex(/[a-z]/, "Cần có chữ thường.")
      .regex(/[0-9]/, "Cần có chữ số.")
      .regex(/[^a-zA-Z0-9]/, "Cần có ký tự đặc biệt."),
    confirmPassword: z.string()
  })
  .refine(value => value.currentPassword !== value.newPassword, {
    path: ["newPassword"],
    message: "Mật khẩu mới cần khác mật khẩu hiện tại."
  })
  .refine(value => value.newPassword === value.confirmPassword, {
    path: ["confirmPassword"],
    message: "Mật khẩu xác nhận chưa khớp."
  });
const totpSchema = z.object({ code });

function serverErrors<T extends FieldValues>(
  error: unknown,
  setError: UseFormSetError<T>,
  fields: readonly Path<T>[]
) {
  if (!(error instanceof ApiError)) return;
  for (const field of fields) {
    const match = Object.entries(error.fields).find(
      ([key]) => key.toLowerCase() === field.toLowerCase()
    );
    if (match) setError(field, { message: match[1].join(" ") });
  }
}

function ValidationSummary({ invalid }: { invalid: boolean }) {
  if (!invalid) return null;
  return (
    <p
      role="alert"
      className="rounded-[var(--radius-md)] border border-[#f5c2c4] bg-[var(--bad-bg)] px-3 py-2 text-[12.5px] font-medium leading-relaxed text-[var(--bad-fg)]"
    >
      Vui lòng kiểm tra các trường được đánh dấu trước khi tiếp tục.
    </p>
  );
}

interface AuthInputFieldProps
  extends Omit<InputHTMLAttributes<HTMLInputElement>, "size"> {
  label: string;
  error?: string;
  hint?: string;
}

const AuthInputField = forwardRef<HTMLInputElement, AuthInputFieldProps>(
  function AuthInputField({ label, error, hint, id, type, ...props }, ref) {
    const generatedId = useId();
    const [visible, setVisible] = useState(false);
    const isPassword = type === "password";
    const fieldId = id ?? props.name ?? generatedId;
    const describedBy =
      [hint && `${fieldId}-hint`, error && `${fieldId}-error`]
        .filter(Boolean)
        .join(" ") || undefined;

    return (
      <FormField id={fieldId} label={label} hint={hint} error={error}>
        <Input
          {...props}
          id={fieldId}
          ref={ref}
          type={isPassword && visible ? "text" : type}
          invalid={Boolean(error)}
          aria-describedby={describedBy}
          trailingAddon={
            isPassword ? (
              <button
                type="button"
                aria-label={`${visible ? "Ẩn" : "Hiện"} ${label.toLowerCase()}`}
                aria-pressed={visible}
                onClick={() => setVisible(current => !current)}
                className="inline-flex h-7 w-7 items-center justify-center rounded-[var(--radius-sm)] text-[var(--muted)] transition-colors hover:bg-[var(--accent)] hover:text-[var(--fg)]"
              >
                {visible ? (
                  <EyeOff size={16} aria-hidden="true" />
                ) : (
                  <Eye size={16} aria-hidden="true" />
                )}
              </button>
            ) : undefined
          }
        />
      </FormField>
    );
  }
);

export function AuthFrame({
  title,
  description,
  children
}: {
  title: string;
  description: string;
  children: ReactNode;
}) {
  return (
    <main
      id="main-content"
      className="grid min-h-dvh min-w-0 grid-cols-1 bg-[var(--canvas)] lg:grid-cols-[minmax(360px,0.92fr)_minmax(0,1.08fr)]"
    >
      <aside
        aria-label="Trà Hiên"
        className="relative hidden min-w-0 flex-col justify-between overflow-hidden border-r border-[var(--primary-border)] bg-[var(--primary-soft)] px-12 py-12 text-[var(--primary-ink)] lg:flex xl:px-16"
      >
        <div className="flex items-center gap-3">
          <span
            aria-hidden="true"
            className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-[var(--radius)] bg-[var(--primary)] text-white shadow-[var(--shadow-xs)]"
          >
            <Sprout size={24} strokeWidth={1.8} />
          </span>
          <div className="min-w-0">
            <span className="block font-serif text-[23px] font-semibold leading-none tracking-[0.12em] text-[var(--primary-ink)]">
              TRÀ HIÊN
            </span>
            <small className="mt-1.5 block text-[10px] font-semibold uppercase tracking-[0.18em] text-[var(--ok-fg)]">
              KHÔNG GIAN QUẢN TRỊ
            </small>
          </div>
        </div>

        <div className="my-auto py-12">
          <span className="inline-flex items-center gap-2 text-[11px] font-semibold uppercase tracking-[0.18em] text-[var(--ok-fg)]">
            <span aria-hidden="true" className="h-[2px] w-5 rounded-full bg-[var(--tea)]" />
            TỪ NHỮNG ĐIỀU TỈ MỈ
          </span>
          <p className="mt-5 font-serif text-[40px] font-semibold leading-[1.2] tracking-[-0.01em] text-[var(--primary-ink)] xl:text-[48px]">
            Chăm chút từng
            <br />
            trải nghiệm trà.
          </p>
          <p className="mt-4 max-w-sm text-[14.5px] leading-7 text-[var(--fg-2)]">
            Một không gian làm việc gọn gàng,
            <br />
            để mỗi ngày vận hành thêm an tâm.
          </p>

          <div
            aria-hidden="true"
            className="mt-12 grid h-44 w-44 place-items-center rounded-t-full border border-[var(--primary-border)] bg-[var(--bg)]/60 text-[var(--primary)] shadow-[var(--shadow-xs)]"
          >
            <Sprout size={96} strokeWidth={0.85} />
          </div>
        </div>

        <p className="text-[11px] font-semibold uppercase tracking-[0.16em] text-[var(--ok-fg)]">
          TRÀ • TRÀ CỤ • NHỮNG GIÁ TRỊ BỀN LÂU
        </p>
      </aside>

      <section className="flex min-w-0 flex-col items-center justify-center px-4 py-8 sm:px-8 lg:px-12">
        <div className="w-full max-w-[432px] min-w-0 rounded-[var(--radius-card)] border border-[var(--border)] bg-[var(--bg)] p-6 shadow-[var(--shadow-sm)] sm:p-8">
          <div className="mb-6 flex items-center gap-2.5 lg:hidden">
            <span
              aria-hidden="true"
              className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-[var(--radius-md)] bg-[var(--primary)] text-white"
            >
              <Sprout size={19} strokeWidth={1.8} />
            </span>
            <span className="font-serif text-[23px] font-semibold tracking-[0.04em] text-[var(--primary-ink)]">
              Trà Hiên
            </span>
          </div>

          <span className="inline-flex items-center gap-1.5 rounded-full bg-[var(--primary-soft)] px-2.5 py-1 text-[12px] font-semibold text-[var(--primary-ink)]">
            <ShieldCheck size={14} aria-hidden="true" />
            <span>Dành cho nhân viên</span>
          </span>

          <h1 className="mt-4 text-[24px] font-bold leading-tight tracking-[-0.02em] text-[var(--fg)] sm:text-[27px]">
            {title}
          </h1>
          <p className="mt-2 mb-6 text-[13.5px] leading-relaxed text-[var(--muted)]">
            {description}
          </p>

          <div className="min-w-0 space-y-4">{children}</div>

          <p className="mt-6 flex items-start gap-2 border-t border-[var(--border-soft)] pt-5 text-[12px] leading-relaxed text-[var(--muted)]">
            <ShieldCheck
              size={15}
              aria-hidden="true"
              className="mt-0.5 shrink-0 text-[var(--ok-fg)]"
            />
            <span>Phiên làm việc được bảo vệ bằng kết nối an toàn.</span>
          </p>
        </div>
      </section>
    </main>
  );
}

export function LoginForm() {
  const runtime = useAdmin();
  const [error, setError] = useState<unknown>();
  const busy = useRef(false);
  const form = useForm({
    resolver: zodResolver(loginSchema),
    defaultValues: { email: "", password: "", totpCode: "" }
  });
  const { errors, isSubmitting } = form.formState;

  return (
    <AuthFrame
      title="Chào bạn trở lại"
      description="Đăng nhập để bắt đầu phiên làm việc tại Trà Hiên."
    >
      {runtime.notice && (
        <Alert tone="ok" role="status">
          {runtime.notice}
        </Alert>
      )}
      <form
        noValidate
        className="min-w-0 space-y-4"
        onSubmit={event => {
          void form.handleSubmit(async values => {
            if (busy.current) return;
            busy.current = true;
            setError(undefined);
            runtime.setNotice("");
            try {
              await runtime.api.login({
                email: values.email,
                password: values.password,
                totpCode: values.totpCode || null
              });
              form.reset();
              await runtime.authenticated();
            } catch (err) {
              setError(err);
              serverErrors(err, form.setError, ["email", "password", "totpCode"]);
            } finally {
              busy.current = false;
            }
          })(event);
        }}
      >
        <FormErrorBanner error={error} />
        <ValidationSummary invalid={Object.keys(errors).length > 0} />
        <AuthInputField
          label="Email công việc"
          type="email"
          autoComplete="username"
          autoCapitalize="none"
          spellCheck={false}
          {...form.register("email")}
          error={errors.email?.message}
        />
        <AuthInputField
          label="Mật khẩu"
          type="password"
          autoComplete="current-password"
          {...form.register("password")}
          error={errors.password?.message}
        />
        <AuthInputField
          label="Mã xác thực TOTP"
          inputMode="numeric"
          autoComplete="one-time-code"
          maxLength={6}
          {...form.register("totpCode")}
          error={errors.totpCode?.message}
          hint="Nếu đã bật xác thực hai lớp, nhập mã 6 số trong ứng dụng. Nếu chưa bật, để trống trường này."
        />
        <div className="pt-1">
          <Button
            variant="primary"
            size="lg"
            type="submit"
            disabled={isSubmitting}
            className="w-full"
          >
            {isSubmitting ? (
              "Đang đăng nhập…"
            ) : (
              <>
                <span>Đăng nhập</span>
                <ArrowRight size={17} aria-hidden="true" />
              </>
            )}
          </Button>
        </div>
      </form>
      <p className="text-center text-[12.5px] leading-relaxed text-[var(--muted)]">
        Cần hỗ trợ tài khoản? Liên hệ người quản lý của bạn.
      </p>
    </AuthFrame>
  );
}

export function PasswordForm() {
  const runtime = useAdmin();
  const router = useRouter();
  const busy = useRef(false);
  const [error, setError] = useState<unknown>();
  const form = useForm({
    resolver: zodResolver(passwordSchema),
    defaultValues: { currentPassword: "", newPassword: "", confirmPassword: "" }
  });
  const { errors, isSubmitting } = form.formState;

  return (
    <AuthFrame
      title="Đặt mật khẩu của bạn"
      description="Đổi mật khẩu được cấp để bảo vệ tài khoản. Sau đó, bạn sẽ đăng nhập lại bằng mật khẩu mới."
    >
      <form
        noValidate
        className="min-w-0 space-y-4"
        onSubmit={event => {
          void form.handleSubmit(async values => {
            if (busy.current) return;
            busy.current = true;
            setError(undefined);
            try {
              await runtime.api.changePassword({
                currentPassword: values.currentPassword,
                newPassword: values.newPassword
              });
              form.reset();
              await runtime.signedOut();
              runtime.setNotice("Đã đổi mật khẩu. Vui lòng đăng nhập lại bằng mật khẩu mới.");
              router.replace(inventoryQrAuthHref("/login", inventoryQrAtLocation(window.location)));
            } catch (err) {
              setError(err);
              serverErrors(err, form.setError, ["currentPassword", "newPassword"]);
            } finally {
              busy.current = false;
            }
          })(event);
        }}
      >
        <FormErrorBanner error={error} />
        <ValidationSummary invalid={Object.keys(errors).length > 0} />
        <AuthInputField
          label="Mật khẩu hiện tại"
          type="password"
          autoComplete="current-password"
          {...form.register("currentPassword")}
          error={errors.currentPassword?.message}
        />
        <AuthInputField
          label="Mật khẩu mới"
          type="password"
          autoComplete="new-password"
          {...form.register("newPassword")}
          error={errors.newPassword?.message}
          hint="Ít nhất 12 ký tự, gồm chữ hoa, chữ thường, số và ký tự đặc biệt."
        />
        <AuthInputField
          label="Xác nhận mật khẩu mới"
          type="password"
          autoComplete="new-password"
          {...form.register("confirmPassword")}
          error={errors.confirmPassword?.message}
        />
        <div className="pt-1">
          <Button
            variant="primary"
            size="lg"
            type="submit"
            disabled={isSubmitting}
            className="w-full"
          >
            {isSubmitting ? "Đang lưu…" : "Lưu mật khẩu mới"}
          </Button>
        </div>
      </form>
      <OnboardingLogout />
    </AuthFrame>
  );
}

export function TotpForm() {
  const runtime = useAdmin();
  const router = useRouter();
  const toast = useToast();
  const busy = useRef(false);
  const copyTimerRef = useRef<number | null>(null);
  const [provisioning, setProvisioning] = useState<Provisioning>();
  const [qr, setQr] = useState<string>();
  const [starting, setStarting] = useState(false);
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState<unknown>();
  const form = useForm({
    resolver: zodResolver(totpSchema),
    defaultValues: { code: "" }
  });
  const { errors, isSubmitting } = form.formState;

  useEffect(() => {
    return () => {
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
        copyTimerRef.current = null;
      }
    };
  }, []);

  const handleCopySecret = async (secret: string) => {
    const ok = await copyTextToClipboard(secret);
    if (ok) {
      setCopied(true);
      toast.success(
        "Đã sao chép khóa thiết lập TOTP",
        "Dán khóa vào ứng dụng xác thực của bạn."
      );
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
      }
      copyTimerRef.current = window.setTimeout(() => {
        setCopied(false);
        copyTimerRef.current = null;
      }, 2000);
    } else {
      toast.warning(
        "Không thể tự động sao chép",
        "Hãy chọn trực tiếp chuỗi khóa và nhấn Ctrl+C."
      );
    }
  };

  return (
    <AuthFrame
      title="Bảo vệ bằng xác thực hai lớp"
      description="Thiết lập ứng dụng xác thực trên điện thoại. Mỗi lần đăng nhập, bạn sẽ dùng thêm một mã TOTP."
    >
      <FormErrorBanner error={error} />
      {!provisioning ? (
        <div className="space-y-5">
          <ol className="m-0 list-none space-y-2.5 p-0 text-[13.5px] leading-relaxed text-[var(--fg-2)]">
            <li className="flex items-start gap-2.5 rounded-[var(--radius)] border border-[var(--border-soft)] bg-[var(--canvas)] px-3.5 py-2.5">
              <span
                aria-hidden="true"
                className="mt-0.5 inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-[var(--primary-soft)] text-[11px] font-bold text-[var(--primary-ink)]"
              >
                1
              </span>
              <span>
                Mở ứng dụng như Google Authenticator hoặc Microsoft Authenticator.
              </span>
            </li>
            <li className="flex items-start gap-2.5 rounded-[var(--radius)] border border-[var(--border-soft)] bg-[var(--canvas)] px-3.5 py-2.5">
              <span
                aria-hidden="true"
                className="mt-0.5 inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-[var(--primary-soft)] text-[11px] font-bold text-[var(--primary-ink)]"
              >
                2
              </span>
              <span>Chọn thêm tài khoản và quét mã QR ở bước tiếp theo.</span>
            </li>
            <li className="flex items-start gap-2.5 rounded-[var(--radius)] border border-[var(--border-soft)] bg-[var(--canvas)] px-3.5 py-2.5">
              <span
                aria-hidden="true"
                className="mt-0.5 inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-[var(--primary-soft)] text-[11px] font-bold text-[var(--primary-ink)]"
              >
                3
              </span>
              <span>Nhập mã 6 số để hoàn tất.</span>
            </li>
          </ol>

          <Button
            type="button"
            variant="primary"
            size="lg"
            disabled={starting}
            className="w-full"
            onClick={async () => {
              if (busy.current) return;
              busy.current = true;
              setStarting(true);
              setError(undefined);
              try {
                const data = await runtime.api.setupTotp();
                // Generate locally: provisioning data never leaves this origin.
                const image = await QRCode.toDataURL(data.provisioningUri, {
                  width: 224,
                  margin: 2,
                  errorCorrectionLevel: "M"
                });
                setProvisioning(data);
                setQr(image);
              } catch (err) {
                setError(err);
              } finally {
                busy.current = false;
                setStarting(false);
              }
            }}
          >
            {starting ? "Đang chuẩn bị…" : "Bắt đầu thiết lập"}
          </Button>
        </div>
      ) : (
        <div className="min-w-0 space-y-5">
          {/* Keep .provisioning class hook for live onboarding/catalog/products tests */}
          <div className="provisioning m-0 min-w-0 space-y-3 rounded-[var(--radius-card)] border border-[var(--border)] bg-[var(--canvas)] p-4">
            {/* Local data URI only, no remote QR service or image optimization. */}
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={qr}
              alt="Mã QR để thêm tài khoản vào ứng dụng xác thực"
              width={224}
              height={224}
              className="mx-auto mb-0 block h-56 w-56 max-w-full rounded-[var(--radius)] border border-[var(--border-soft)] bg-white p-2 shadow-[var(--shadow-xs)]"
            />

            <details className="rounded-[var(--radius)] border border-[var(--border-soft)] bg-[var(--bg)] px-3.5 py-2">
              <summary className="min-h-0 cursor-pointer py-1.5 text-[13px] font-semibold text-[var(--ok-fg)] select-none hover:text-[var(--primary-ink)]">
                Không quét được mã QR?
              </summary>
              <div className="space-y-2.5 pt-2 pb-1">
                <p className="text-[12px] leading-relaxed text-[var(--muted)]">
                  Nhập thủ công khóa này vào ứng dụng (TOTP, 6 số, 30 giây):
                </p>
                <div className="flex min-w-0 flex-wrap items-center gap-2">
                  <code className="m-0 min-w-0 flex-1 break-all rounded-[var(--radius-md)] border border-[var(--border)] bg-[var(--canvas)] px-3 py-2 font-mono text-[13.5px] font-semibold tracking-wider text-[var(--fg)] select-all">
                    {provisioning.sharedKey}
                  </code>
                  <Button
                    type="button"
                    variant="outline"
                    size="md"
                    aria-label="Sao chép khóa thiết lập TOTP"
                    onClick={() => {
                      void handleCopySecret(provisioning.sharedKey);
                    }}
                  >
                    {copied ? (
                      <Check size={15} aria-hidden="true" className="text-[var(--ok-fg)]" />
                    ) : (
                      <Copy size={15} aria-hidden="true" />
                    )}
                    <span>{copied ? "Đã chép" : "Sao chép"}</span>
                  </Button>
                </div>
              </div>
            </details>

            <p className="text-[12px] leading-relaxed text-[var(--muted)]">
              Không chia sẻ mã QR hoặc khóa này. Thiết lập có hiệu lực trong 10 phút; nếu hết hạn,
              đăng xuất và thực hiện lại.
            </p>
          </div>

          <form
            noValidate
            className="min-w-0 space-y-4"
            onSubmit={event => {
              void form.handleSubmit(async values => {
                if (busy.current) return;
                busy.current = true;
                setError(undefined);
                try {
                  await runtime.api.verifyTotp(values);
                  setProvisioning(undefined);
                  setQr(undefined);
                  setCopied(false);
                  form.reset();
                  await runtime.signedOut();
                  runtime.setNotice(
                    "Đã bật xác thực hai lớp. Hãy đợi mã TOTP mới rồi đăng nhập lại bằng mật khẩu và mã đó."
                  );
                  router.replace(inventoryQrAuthHref("/login", inventoryQrAtLocation(window.location)));
                } catch (err) {
                  setError(err);
                  serverErrors(err, form.setError, ["code"]);
                } finally {
                  busy.current = false;
                }
              })(event);
            }}
          >
            <ValidationSummary invalid={!!errors.code} />
            <AuthInputField
              label="Mã xác thực 6 số"
              inputMode="numeric"
              autoComplete="one-time-code"
              maxLength={6}
              {...form.register("code")}
              error={errors.code?.message}
            />
            <Button
              variant="primary"
              size="lg"
              type="submit"
              disabled={isSubmitting}
              className="w-full"
            >
              {isSubmitting ? "Đang xác minh…" : "Xác minh và hoàn tất"}
            </Button>
          </form>
        </div>
      )}
      <OnboardingLogout />
    </AuthFrame>
  );
}

function OnboardingLogout() {
  const runtime = useAdmin();
  const router = useRouter();
  const [pending, setPending] = useState(false);
  const busy = useRef(false);
  const [error, setError] = useState<unknown>();

  return (
    <div className="space-y-3 pt-1">
      <FormErrorBanner error={error} />
      <Button
        type="button"
        variant="ghost"
        size="md"
        className="w-full"
        disabled={pending}
        onClick={async () => {
          if (busy.current) return;
          busy.current = true;
          setPending(true);
          try {
            await runtime.api.logout();
            await runtime.signedOut();
            router.replace("/login");
          } catch (err) {
            setError(err);
          } finally {
            busy.current = false;
            setPending(false);
          }
        }}
      >
        <LogOut size={15} aria-hidden="true" />
        <span>{pending ? "Đang đăng xuất…" : "Đăng xuất và quay lại sau"}</span>
      </Button>
    </div>
  );
}
