"use client";

import { useEffect } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Package } from "lucide-react";
import { destination, hasNavigationPermission, navigation } from "../lib/navigation";
import { inventoryQrAtLocation, inventoryQrAuthHref, inventoryQrHref, type InventoryQrTarget } from "../lib/inventory-qr";
import { ApiError, type Auth } from "../lib/api";
import { useSession } from "./providers";
import { LoginForm, PasswordForm, TotpForm } from "./auth-forms";
import {
  Badge,
  Button,
  FormErrorBanner,
  PageHeader,
  SectionCard,
  SectionCardBody,
  buttonClassName
} from "./ui/index";
import { AdminShell } from "./shell/admin-shell";
import { SessionPending } from "./shell/route-loading-skeleton";
import { StatusPage } from "./shell/status-page";
import { useOptionalWorkspaceAuth } from "./shell/workspace-auth";
import { CatalogScreen, type CatalogSection } from "./catalog/catalog-screen";
import { CustomersScreen, type CustomersPage } from "./customers/customers-screen";
import { ContentScreen } from "./content/content-screen";
import { DashboardScreen } from "./dashboard/dashboard-screen";
import { InventoryScreen, type InventoryPage } from "./inventory/inventory-screen";
import { ProductsScreen, type ProductsPage } from "./products/products-screen";
import { OrdersScreen, type OrdersPage } from "./orders/orders-screen";
import { SeoScreen } from "./seo/seo-screen";
import { FinanceScreen } from "./finance/finance-screen";
import { MarketingScreen } from "./marketing/marketing-screen";
import { SettingsScreen } from "./settings/settings-screen";
import { StaffScreen } from "./staff/staff-screen";

export { StatusPage } from "./shell/status-page";

const authPages = ["/login", "/change-password", "/totp-setup"];

export interface AdminScreenProps {
  path: string;
  catalogSection?: CatalogSection;
  productsPage?: ProductsPage;
  inventoryPage?: InventoryPage;
  inventoryQr?: InventoryQrTarget;
  invalidInventoryQr?: boolean;
  customersPage?: CustomersPage;
  ordersPage?: OrdersPage;
}

export function AdminScreen(props: AdminScreenProps) {
  const workspaceAuth = useOptionalWorkspaceAuth();
  if (workspaceAuth) {
    return <AdminScreenContent {...props} auth={workspaceAuth} />;
  }
  return <StandaloneAdminScreen {...props} />;
}

function AdminScreenContent({
  auth,
  path,
  catalogSection,
  productsPage,
  inventoryPage,
  inventoryQr,
  invalidInventoryQr,
  customersPage,
  ordersPage
}: AdminScreenProps & { auth: Auth }) {
  if (path === "/login" || path === "/change-password" || path === "/totp-setup") {
    return null;
  }

  const item = navigation.find((entry) => entry.path === path);
  const forbidden =
    path === "/403" ||
    Boolean(item && !hasNavigationPermission(item.permission, auth.user.permissions));

  if (forbidden) return <StatusPage status={403} embedded />;
  if (path === "/") return <DashboardScreen auth={auth} />;
  if (path === "/catalog") {
    return productsPage ? (
      <ProductsScreen page={productsPage} user={auth.user} />
    ) : (
      <CatalogScreen section={catalogSection} permissions={auth.user.permissions} />
    );
  }
  if (path === "/inventory") {
    return <InventoryScreen page={inventoryPage ?? "stock"} user={auth.user} inventoryQr={inventoryQr} invalidInventoryQr={invalidInventoryQr} />;
  }
  if (path === "/orders") {
    return <OrdersScreen page={ordersPage ?? "list"} user={auth.user} />;
  }
  if (path === "/customers") {
    return <CustomersScreen page={customersPage ?? "list"} user={auth.user} />;
  }
  if (path === "/marketing") return <MarketingScreen user={auth.user} />;
  if (path === "/content") return <ContentScreen permissions={auth.user.permissions} />;
  if (path === "/seo") return <SeoScreen permissions={auth.user.permissions} />;
  if (path === "/finance") return <FinanceScreen user={auth.user} />;
  if (path === "/settings") return <SettingsScreen user={auth.user} />;
  if (path === "/staff") return <StaffScreen user={auth.user} />;
  if (item) return <ModulePlaceholder title={item.label} />;
  return <StatusPage status={404} embedded />;
}

function StandaloneAdminScreen(props: AdminScreenProps) {
  const { path } = props;
  const session = useSession();
  const router = useRouter();
  const target = session.data === undefined ? undefined : destination(session.data);
  const optionalEnrollment =
    path === "/totp-setup" && Boolean(session.data && !session.data.user.totpEnabled);
  const redirect = Boolean(
    target &&
      (target !== "/" ? path !== target : authPages.includes(path) && !optionalEnrollment)
  );

  useEffect(() => {
    if (!redirect || !target) return;
    const qr = inventoryQrAtLocation(window.location);
    router.replace(target === "/" && qr ? inventoryQrHref(qr) : inventoryQrAuthHref(target, qr));
  }, [redirect, target, router]);

  // SSR includes only a neutral loading state, never auth data or provisioning secrets.
  if (session.isPending || redirect) return <SessionPending />;
  if (session.isError) {
    if (session.error instanceof ApiError && session.error.status === 403) {
      return <StatusPage status={403} />;
    }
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

  // Initial load and redirects are guarded above (session.isPending || redirect).
  // Keep the active workspace mounted and visible during background auth/me rechecks so polling
  // or window focus never blanks the full page; readSession() clears module caches and
  // redirect / forbidden / user-id key immediately hide stale UI if the session expires or changes.
  return (
    <div key={session.data?.user.id ?? "anonymous"}>
      {!session.data ? (
        <LoginForm />
      ) : path === "/change-password" ? (
        <PasswordForm />
      ) : path === "/totp-setup" ? (
        <TotpForm />
      ) : path === "/403" ? (
        <StatusPage status={403} />
      ) : (
        <AdminShell auth={session.data} path={path}>
          <AdminScreenContent {...props} auth={session.data} />
        </AdminShell>
      )}
    </div>
  );
}

function ModulePlaceholder({ title }: { title: string }) {
  return (
    <div className="min-w-0 space-y-5">
      <PageHeader
        title={title}
        description="Khu vực làm việc sẽ được hoàn thiện trong giai đoạn tiếp theo."
        badge={<Badge tone="neu">Đang xây dựng</Badge>}
      />
      <SectionCard>
        <SectionCardBody className="flex flex-col items-center justify-center gap-3 py-14 text-center">
          <span
            aria-hidden="true"
            className="inline-flex h-12 w-12 items-center justify-center rounded-full bg-[var(--primary-soft)] text-[var(--primary)]"
          >
            <Package size={24} strokeWidth={1.6} />
          </span>
          <h2 className="text-lg font-semibold text-[var(--fg)]">
            Chức năng chưa được triển khai
          </h2>
          <p className="max-w-md text-sm leading-relaxed text-[var(--muted)]">
            Khu vực này sẽ được bổ sung trong giai đoạn tiếp theo. Hiện chưa có thao tác xem hay
            chỉnh sửa dữ liệu nghiệp vụ.
          </p>
          <div className="pt-1">
            <Link
              className={buttonClassName({ variant: "outline", size: "md" })}
              href="/"
            >
              Về tổng quan
            </Link>
          </div>
        </SectionCardBody>
      </SectionCard>
    </div>
  );
}
