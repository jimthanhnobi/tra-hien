import type { ReactNode } from "react";
import { CustomersModuleLayout } from "../../components/customers/customers-layout";

export default function CustomersLayout({ children }: { children: ReactNode }) {
  return <CustomersModuleLayout>{children}</CustomersModuleLayout>;
}
