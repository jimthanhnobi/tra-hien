import type { ReactNode } from "react";
import { OrdersModuleLayout } from "../../components/orders/orders-layout";

export default function OrdersLayout({ children }: { children: ReactNode }) {
  return <OrdersModuleLayout>{children}</OrdersModuleLayout>;
}
