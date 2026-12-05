import type { Metadata } from "next";
import { getPublicSettings } from "@/lib/server-api";
import { Breadcrumbs } from "@/components/breadcrumbs";
import { CheckoutClient } from "@/components/checkout-client";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Thanh toán đơn hàng",
  robots: { index: false, follow: false }
};

export default async function CheckoutPage() {
  const settings = await getPublicSettings();
  return (
    <div className="space-y-6">
      <div>
        <Breadcrumbs
          items={[
            { label: "Trang chủ", href: "/" },
            { label: "Giỏ hàng", href: "/gio-hang" },
            { label: "Thanh toán" }
          ]}
        />
        <h1 className="text-3xl font-bold text-[#1C1917]">Thanh toán đơn hàng</h1>
      </div>
      <CheckoutClient settings={settings} />
    </div>
  );
}
