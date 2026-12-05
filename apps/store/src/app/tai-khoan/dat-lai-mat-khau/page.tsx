import type { Metadata } from "next";
import { Breadcrumbs } from "@/components/breadcrumbs";
import { ResetPasswordClient } from "@/components/account-auth-clients";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Đặt lại mật khẩu",
  robots: { index: false, follow: false }
};

export default async function ResetPasswordPage({
  searchParams
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const raw = await searchParams;
  const token = typeof raw.token === "string" ? raw.token : "";

  return (
    <div className="space-y-6">
      <div>
        <Breadcrumbs
          items={[
            { label: "Trang chủ", href: "/" },
            { label: "Tài khoản", href: "/tai-khoan" },
            { label: "Đặt lại mật khẩu" }
          ]}
        />
        <h1 className="text-center text-3xl font-bold text-[#1C1917]">Đặt lại mật khẩu</h1>
      </div>
      <ResetPasswordClient token={token} />
    </div>
  );
}
