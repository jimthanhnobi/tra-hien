"use client";

import { type ReactNode } from "react";
import { usePathname } from "next/navigation";
import { StatusPage } from "../shell/status-page";
import { useWorkspaceAuth } from "../shell/workspace-auth";
import { PageHeader, SegmentedTabs, type SegmentedTabItem } from "../ui/index";

const TABS: readonly (SegmentedTabItem & { value: string; ownerOnly?: boolean })[] = [
  { value: "/system/audit", href: "/system/audit", label: "Nhật ký thao tác" },
  { value: "/system/notifications", href: "/system/notifications", label: "Thông báo đã gửi", ownerOnly: true },
  { value: "/system/outbox", href: "/system/outbox", label: "Việc bị lỗi", ownerOnly: true }
];

export function SystemModuleLayout({ children }: { children: ReactNode }) {
  const { user } = useWorkspaceAuth();
  const pathname = usePathname() || "/system/audit";
  const isOwner = user.roles.includes("owner");
  // The API opens the audit log by permission and the delivery screens to the owner role only.
  if (!user.permissions.includes("audit.read")) return <StatusPage status={403} embedded />;
  const active = TABS.find(tab => pathname === tab.value || pathname === `${tab.value}/`);
  if (active?.ownerOnly && !isOwner) return <StatusPage status={403} embedded />;

  return (
    <div className="min-w-0 space-y-4">
      <PageHeader
        title="Nhật ký hệ thống"
        description="Ai đã làm gì, thông báo nào đã gửi và việc nào hệ thống chưa làm được."
      />
      <SegmentedTabs
        ariaLabel="Điều hướng nhật ký hệ thống"
        items={TABS.filter(tab => !tab.ownerOnly || isOwner)}
        value={active?.value}
      />
      {children}
    </div>
  );
}
