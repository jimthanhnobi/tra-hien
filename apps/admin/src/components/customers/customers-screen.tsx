"use client";

import Link from "next/link";
import { Plus } from "lucide-react";
import type { Auth } from "../../lib/api";
import { customerPermissions } from "../../lib/customers-forms";
import { StatusPage } from "../shell/status-page";
import {
  PageHeader,
  SegmentedTabs,
  buttonClassName,
  type SegmentedTabItem
} from "../ui/index";
import { CustomerCreatePanel } from "./customer-create-panel";
import { CustomerDetailScreen } from "./customer-detail-screen";
import { CustomerImportPanel } from "./customer-import-panel";
import { CustomerListPanel } from "./customer-list-panel";
import { CustomerTagsPanel } from "./customer-tags-panel";
import { useCustomersLayout } from "./customers-layout";
import { FollowUpsPanel } from "./follow-ups-panel";

export type CustomersPage =
  | "list"
  | "new"
  | "follow-ups"
  | "import"
  | "tags"
  | { kind: "detail"; id: string };

export function CustomersScreen({ page, user }: { page: CustomersPage; user: Auth["user"] }) {
  const inCustomersLayout = useCustomersLayout();
  const perms = customerPermissions(user.permissions, user.roles);

  // Route-level permission gate before mounting child panels: 0 unauthorized requests fired.
  if (!perms.canRead) return <StatusPage status={403} embedded />;
  if (page === "new" && !perms.canCreate) return <StatusPage status={403} embedded />;
  if (page === "import" && !perms.canImport) return <StatusPage status={403} embedded />;
  if (page === "tags" && !perms.canManageTags) return <StatusPage status={403} embedded />;

  const content = (
    <>
      {page === "list" && <CustomerListPanel perms={perms} />}
      {page === "new" && <CustomerCreatePanel />}
      {page === "follow-ups" && <FollowUpsPanel canWrite={perms.canWrite} />}
      {page === "import" && <CustomerImportPanel />}
      {page === "tags" && <CustomerTagsPanel />}
      {typeof page === "object" && page.kind === "detail" && (
        <CustomerDetailScreen key={page.id} id={page.id} perms={perms} />
      )}
    </>
  );

  if (inCustomersLayout) {
    return <div className="min-w-0 space-y-4">{content}</div>;
  }

  const isHubPage =
    page === "list" || page === "follow-ups" || page === "import" || page === "tags";

  if (!isHubPage) {
    return <div className="min-w-0 space-y-4">{content}</div>;
  }

  const activeTab =
    page === "follow-ups"
      ? "follow-ups"
      : page === "import"
        ? "import"
        : page === "tags"
          ? "tags"
          : "list";

  const visibleTabs: SegmentedTabItem[] = [
    ...(perms.canRead
      ? [{ value: "list", href: "/customers", label: "Khách hàng" }]
      : []),
    ...(perms.canRead
      ? [{ value: "follow-ups", href: "/customers/follow-ups", label: "Hẹn chăm sóc" }]
      : []),
    ...(perms.canImport
      ? [{ value: "import", href: "/customers/import", label: "Import khách cũ" }]
      : []),
    ...(perms.canManageTags
      ? [{ value: "tags", href: "/customers/tags", label: "Nhãn (Tags)" }]
      : [])
  ];

  const showCreateCta = (page === "list" || page === "follow-ups") && perms.canCreate;

  return (
    <div className="min-w-0 space-y-4">
      <PageHeader
        title="Khách hàng"
        description="Quản lý hồ sơ khách 360°, lịch sử tương tác, hẹn chăm sóc Zalo/điện thoại và nhập danh sách khách cũ."
        actions={
          showCreateCta ? (
            <Link
              href="/customers/new"
              className={buttonClassName({ variant: "primary", size: "md" })}
            >
              <Plus size={15} aria-hidden="true" />
              <span>Tạo khách mới</span>
            </Link>
          ) : undefined
        }
      />

      <div className="flex flex-wrap items-center justify-between gap-2">
        <SegmentedTabs
          items={visibleTabs}
          value={activeTab}
          ariaLabel="Điều hướng khách hàng"
        />
      </div>

      {content}
    </div>
  );
}
