import type { Metadata } from "next";
import { Breadcrumbs } from "@/components/breadcrumbs";
import { OrderLookupClient } from "@/components/order-lookup-client";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Tra cứu đơn hàng",
  robots: { index: false, follow: false }
};

export default async function OrderLookupPage({
  searchParams
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const raw = await searchParams;
  const code = typeof raw.code === "string" ? raw.code : "";
  return (
    <div className="space-y-6">
      <div>
        <Breadcrumbs
          items={[
            { label: "Trang chủ", href: "/" },
            { label: "Tra cứu đơn hàng" }
          ]}
        />
        <h1 className="text-3xl font-bold text-[#1C1917]">Tra cứu đơn hàng</h1>
      </div>
      <OrderLookupClient initialCode={code} />
    </div>
  );
}
