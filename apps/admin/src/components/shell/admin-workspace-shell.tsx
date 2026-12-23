"use client";

import {
  Suspense,
  useCallback,
  useEffect,
  useRef,
  useState,
  type ReactNode
} from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { inventoryQrAtLocation, inventoryQrAuthHref, inventoryQrHref } from "../../lib/inventory-qr";
import { ApiError } from "../../lib/api";
import { destination, hasNavigationPermission, navigation } from "../../lib/navigation";
import { LoginForm, PasswordForm, TotpForm } from "../auth-forms";
import { useSession } from "../providers";
import { Alert, Button, FormErrorBanner } from "../ui/index";
import { AdminShell } from "./admin-shell";
import { SessionPending } from "./route-loading-skeleton";
import { StatusPage } from "./status-page";
import { WorkspaceAuthProvider } from "./workspace-auth";

const AUTH_PATHS = new Set(["/login", "/change-password", "/totp-setup"]);

function normalizePath(value: string): string {
  if (!value) return "/";
  return value.length > 1 && value.endsWith("/") ? value.slice(0, -1) : value;
}

function RouteProgressReset({
  pathname,
  onReset
}: {
  pathname: string;
  onReset: () => void;
}) {
  const searchParams = useSearchParams();
  const searchParamsKey = searchParams.toString();

  useEffect(() => {
    onReset();
  }, [pathname, searchParamsKey, onReset]);

  return null;
}

export function AdminWorkspaceShell({ children }: { children: ReactNode }) {
  const session = useSession();
  const rawPathname = usePathname();
  const router = useRouter();

  const effectivePath = normalizePath(rawPathname || "/");
  const sectionPath =
    effectivePath === "/" ? "/" : `/${effectivePath.split("/")[1]}`;

  const [navigating, setNavigating] = useState(false);
  const safetyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const stopNavigating = useCallback(() => {
    if (safetyTimerRef.current !== null) {
      clearTimeout(safetyTimerRef.current);
      safetyTimerRef.current = null;
    }
    setNavigating(false);
  }, []);

  const startNavigating = useCallback(() => {
    if (safetyTimerRef.current !== null) {
      clearTimeout(safetyTimerRef.current);
    }
    setNavigating(true);
    safetyTimerRef.current = setTimeout(() => {
      safetyTimerRef.current = null;
      setNavigating(false);
    }, 8_000);
  }, []);

  useEffect(() => {
    return () => {
      if (safetyTimerRef.current !== null) {
        clearTimeout(safetyTimerRef.current);
        safetyTimerRef.current = null;
      }
    };
  }, []);

  useEffect(() => {
    // Capture phase runs before Next.js <Link> calls event.preventDefault().
    function handleClick(event: MouseEvent) {
      if (
        event.defaultPrevented ||
        event.button !== 0 ||
        event.metaKey ||
        event.ctrlKey ||
        event.shiftKey ||
        event.altKey
      ) {
        return;
      }
      const targetElement = event.target;
      if (!(targetElement instanceof Element)) return;
      const anchor = targetElement.closest("a[href]");
      if (!(anchor instanceof HTMLAnchorElement)) return;
      if (anchor.getAttribute("aria-disabled") === "true") return;
      if (anchor.target === "_blank" || (anchor.target && anchor.target !== "_self")) {
        return;
      }
      if (anchor.hasAttribute("download")) return;

      const rawHref = anchor.getAttribute("href");
      if (!rawHref || rawHref.startsWith("#")) return;

      let nextUrl: URL;
      try {
        nextUrl = new URL(anchor.href, window.location.href);
      } catch {
        return;
      }
      if (nextUrl.protocol !== "http:" && nextUrl.protocol !== "https:") return;
      if (nextUrl.origin !== window.location.origin) return;

      const currentUrl = new URL(window.location.href);
      if (
        normalizePath(nextUrl.pathname) === normalizePath(currentUrl.pathname) &&
        nextUrl.search === currentUrl.search
      ) {
        return;
      }

      startNavigating();
    }

    document.addEventListener("click", handleClick, true);
    return () => document.removeEventListener("click", handleClick, true);
  }, [startNavigating]);

  const target =
    session.data === undefined ? undefined : destination(session.data);
  const optionalEnrollment =
    effectivePath === "/totp-setup" &&
    Boolean(session.data && !session.data.user.totpEnabled);
  const needsRedirect = Boolean(
    target &&
      (target !== "/"
        ? effectivePath !== target
        : AUTH_PATHS.has(effectivePath) && !optionalEnrollment)
  );

  useEffect(() => {
    if (needsRedirect && target) {
      const qr = inventoryQrAtLocation(window.location);
      router.replace(target === "/" && qr ? inventoryQrHref(qr) : inventoryQrAuthHref(target, qr));
    }
  }, [needsRedirect, target, router]);

  // A refused account stays closed when a later check only fails to connect; a good answer opens it again.
  const refusedNow =
    session.isError && session.error instanceof ApiError && session.error.status === 403;
  const [forbiddenAccount, setForbiddenAccount] = useState(false);
  if (refusedNow !== forbiddenAccount && (refusedNow || session.isSuccess)) {
    setForbiddenAccount(refusedNow);
  }

  // SSR includes only a neutral loading state, never auth data or provisioning secrets.
  if (session.isPending || needsRedirect) {
    return <SessionPending />;
  }

  if (forbiddenAccount) {
    return <StatusPage status={403} />;
  }

  // Only the first load may take the whole page. A failed recheck keeps what staff are typing; an expired
  // session is not an error here, it arrives as `null` and still hides the workspace at once.
  if (session.data === undefined) {
    return (
      <main
        id="main-content"
        className="mx-auto flex min-h-dvh w-full max-w-[640px] flex-col justify-center gap-4 px-6 py-12"
      >
        <h1 className="text-2xl font-bold text-[var(--fg)]">
          Chưa thể mở không gian quản trị
        </h1>
        <FormErrorBanner error={session.error} />
        <div>
          <Button
            type="button"
            variant="primary"
            size="md"
            onClick={() => {
              void session.refetch();
            }}
          >
            Thử kết nối lại
          </Button>
        </div>
      </main>
    );
  }

  const navItem = navigation.find((item) => item.path === sectionPath);
  const forbidden = Boolean(
    navItem &&
      !hasNavigationPermission(
        navItem.permission,
        session.data?.user.permissions ?? []
      )
  );

  // Initial load and redirects are guarded above (session.isPending || needsRedirect).
  // Keep the active workspace mounted and visible during background auth/me rechecks so polling
  // or window focus never blanks the full page; readSession() clears module caches and
  // needsRedirect / forbidden / user-id key immediately hide stale UI if the session expires or changes.
  return (
    <div key={session.data?.user.id ?? "anonymous"}>
      {!session.data ? (
        <LoginForm />
      ) : effectivePath === "/change-password" ? (
        <PasswordForm />
      ) : effectivePath === "/totp-setup" ? (
        <TotpForm />
      ) : effectivePath === "/403" ? (
        <StatusPage status={403} />
      ) : (
        <WorkspaceAuthProvider auth={session.data}>
          <AdminShell
            auth={session.data}
            path={sectionPath}
            navigating={navigating}
          >
            <Suspense fallback={null}>
              <RouteProgressReset
                pathname={effectivePath}
                onReset={stopNavigating}
              />
            </Suspense>
            {session.isError ? (
              <Alert tone="warn" role="status" className="mb-4" title="Đang mất kết nối tới máy chủ">
                Nội dung đang nhập vẫn còn trên màn hình. Hệ thống tự thử lại sau ít phút; hãy chờ thông báo này tắt rồi
                mới lưu.
              </Alert>
            ) : null}
            {forbidden ? <StatusPage status={403} embedded /> : children}
          </AdminShell>
        </WorkspaceAuthProvider>
      )}
    </div>
  );
}
