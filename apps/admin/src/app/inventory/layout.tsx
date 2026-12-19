import type { ReactNode } from "react";
import { InventoryModuleLayout } from "../../components/inventory/inventory-layout";

export default function InventoryLayout({ children }: { children: ReactNode }) {
  return <InventoryModuleLayout>{children}</InventoryModuleLayout>;
}
