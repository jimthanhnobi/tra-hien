import type { ReactNode } from "react";
import { SystemModuleLayout } from "../../components/notifications/system-layout";

export default function SystemLayout({ children }: { children: ReactNode }) {
  return <SystemModuleLayout>{children}</SystemModuleLayout>;
}
