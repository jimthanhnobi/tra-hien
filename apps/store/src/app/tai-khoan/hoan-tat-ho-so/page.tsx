import type { Metadata } from "next";
import { Breadcrumbs } from "@/components/breadcrumbs";
import { CompleteProfileClient } from "@/components/account-auth-clients";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Hoàn tất hồ sơ",
  robots: { index: false, follow: false }
};

export default function CompleteProfilePage() {
  return (
    <div className="space-y-6">
      <div>
        <Breadcrumbs
          items={[
            { label: "Trang chủ", href: "/" },
            { label: "Tài khoản", href: "/tai-khoan" },
            { label: "Hoàn tất hồ sơ" }
          ]}
        />
        <h1 className="text-center text-3xl font-bold text-[#1C1917]">Hoàn tất hồ sơ tài khoản</h1>
      </div>
      <CompleteProfileClient />
    </div>
  );
}
