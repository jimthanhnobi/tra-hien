import type { Metadata } from "next";
import { OrderConfirmClient } from "@/components/order-confirm-client";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Đặt hàng thành công",
  robots: { index: false, follow: false }
};

export default async function OrderConfirmationPage({
  params
}: {
  params: Promise<{ orderCode: string }>;
}) {
  const { orderCode } = await params;
  return <OrderConfirmClient orderCode={decodeURIComponent(orderCode)} />;
}
