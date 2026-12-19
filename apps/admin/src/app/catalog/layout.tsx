import type { ReactNode } from "react";
import { CatalogModuleLayout } from "../../components/catalog/catalog-layout";

export default function CatalogLayout({ children }: { children: ReactNode }) {
  return <CatalogModuleLayout>{children}</CatalogModuleLayout>;
}
