import type { Metadata } from "next";
import { Breadcrumbs } from "@/components/breadcrumbs";
import { AccountDashboardClient, type AccountTab } from "@/components/account-dashboard-client";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Tài khoản khách hàng",
  robots: { index: false, follow: false }
};

const VALID_TABS = new Set<AccountTab>(["profile", "orders", "addresses", "referral", "privacy", "security"]);

export default async function AccountPage({
  searchParams
}: {
  searchParams?: Promise<Record<string, string | string[] | undefined>>;
}) {
  const raw = searchParams ? await searchParams : {};
  const tabParam = typeof raw.tab === "string" ? raw.tab : "";
  const initialTab: AccountTab = VALID_TABS.has(tabParam as AccountTab)
    ? (tabParam as AccountTab)
    : "profile";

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
      <AccountDashboardClient initialTab={initialTab} />
    </div>
  );
}
