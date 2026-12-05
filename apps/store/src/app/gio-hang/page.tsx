import type { Metadata } from "next";
import { Breadcrumbs } from "@/components/breadcrumbs";
import { CartClient } from "@/components/cart-client";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Giỏ hàng",
  robots: { index: false, follow: false }
};

export default function CartPage() {
  return (
    <div className="space-y-6">
      <div>
        <Breadcrumbs
          items={[
            { label: "Trang chủ", href: "/" },
            { label: "Giỏ hàng" }
          ]}
        />
        <h1 className="text-3xl font-bold text-[#1C1917]">Giỏ hàng của bạn</h1>
      </div>
      <CartClient />
    </div>
  );
}
