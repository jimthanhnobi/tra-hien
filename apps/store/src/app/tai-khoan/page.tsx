import type { Metadata } from "next";
import { Breadcrumbs } from "@/components/breadcrumbs";
import { AccountDashboardClient } from "@/components/account-dashboard-client";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Tài khoản khách hàng",
  robots: { index: false, follow: false }
};

export default function AccountPage() {
  return (
    <div className="space-y-6">
      <div>
        <Breadcrumbs
          items={[
            { label: "Trang chủ", href: "/" },
            { label: "Tài khoản" }
          ]}
        />
        <h1 className="text-3xl font-bold text-[#1C1917]">Tài khoản khách hàng</h1>
      </div>
      <AccountDashboardClient />
    </div>
  );
}
