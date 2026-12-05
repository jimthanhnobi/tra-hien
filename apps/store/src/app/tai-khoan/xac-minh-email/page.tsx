import type { Metadata } from "next";
import { Breadcrumbs } from "@/components/breadcrumbs";
import { VerifyEmailClient } from "@/components/account-auth-clients";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Xác minh email",
  robots: { index: false, follow: false }
};

export default async function VerifyEmailPage({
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
            { label: "Xác minh email" }
          ]}
        />
        <h1 className="text-center text-3xl font-bold text-[#1C1917]">Xác minh email</h1>
      </div>
      <VerifyEmailClient token={token} />
    </div>
  );
}
