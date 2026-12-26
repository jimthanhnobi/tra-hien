import type { Metadata } from "next";
import { Breadcrumbs } from "@/components/breadcrumbs";
import { AccountLoginRegisterClient } from "@/components/account-auth-clients";
import { getPublicSettings } from "@/lib/server-api";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Đăng nhập tài khoản",
  robots: { index: false, follow: false }
};

export default async function AccountLoginPage({
  searchParams
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const [raw, settings] = await Promise.all([searchParams, getPublicSettings()]);
  const returnUrl = typeof raw.returnUrl === "string" ? raw.returnUrl : "/tai-khoan";
  const initialMode = raw.tab === "register" ? "register" : "login";

  return (
    <div className="space-y-6">
      <div>
        <Breadcrumbs
          items={[
            { label: "Trang chủ", href: "/" },
            { label: "Tài khoản", href: "/tai-khoan" },
            { label: "Đăng nhập" }
          ]}
        />
        <h1 className="text-center text-3xl font-bold text-[#1C1917]">Đăng nhập / Đăng ký</h1>
      </div>
      <AccountLoginRegisterClient
        returnUrl={returnUrl}
        initialMode={initialMode}
        googleEnabled={settings?.googleLoginEnabled === true}
      />
    </div>
  );
}
