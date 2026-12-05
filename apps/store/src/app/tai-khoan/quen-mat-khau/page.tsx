import type { Metadata } from "next";
import { Breadcrumbs } from "@/components/breadcrumbs";
import { ForgotPasswordClient } from "@/components/account-auth-clients";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Quên mật khẩu",
  robots: { index: false, follow: false }
};

export default function ForgotPasswordPage() {
  return (
    <div className="space-y-6">
      <div>
        <Breadcrumbs
          items={[
            { label: "Trang chủ", href: "/" },
            { label: "Tài khoản", href: "/tai-khoan" },
            { label: "Quên mật khẩu" }
          ]}
        />
        <h1 className="text-center text-3xl font-bold text-[#1C1917]">Quên mật khẩu</h1>
      </div>
      <ForgotPasswordClient />
    </div>
  );
}
