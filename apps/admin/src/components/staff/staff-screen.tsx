"use client";

import { memo, useCallback, useMemo, useState } from "react";
import { keepPreviousData, useQuery, useQueryClient } from "@tanstack/react-query";
import type { ColumnDef, PaginationState } from "@tanstack/react-table";
import {
  KeyRound,
  Lock,
  Shield,
  Unlock,
  UserCheck,
  UserPlus,
  UserX
} from "lucide-react";
import type { Auth } from "../../lib/api";
import {
  StaffApi,
  getStaffRoleLabel,
  getStaffRoleMeta,
  staffListKey,
  staffRootKey,
  type StaffView
} from "../../lib/staff-api";
import { keepListWarm } from "../../lib/query-cache";
import { useAdmin } from "../providers";
import { StatusPage } from "../shell/status-page";
import {
  Alert,
  Badge,
  Button,
  CopyableText,
  DataTable,
  PageHeader,
  RowContextMenu,
  RowContextMenuButton,
  paginationParams,
  useRowContextMenu,
  type RowContextMenuItem
} from "../ui/index";
import {
  CreateStaffModal,
  EditRolesModal,
  ResetPasswordModal,
  StaffStatusConfirmDialog,
  type StaffStatusConfirmTarget
} from "./staff-dialogs";

const STAFF_COLUMN_LABELS: Readonly<Record<string, string>> = {
  staff: "Nhân viên",
  email: "Email",
  roles: "Vai trò",
  status: "Trạng thái & Bảo mật",
  actions: "Thao tác"
};

const StaffRoleBadges = memo(function StaffRoleBadges({
  roles
}: {
  roles: readonly string[];
}) {
  if (roles.length === 0) {
    return <Badge tone="neu">Chưa gán vai trò</Badge>;
  }
  return (
    <div className="flex flex-wrap gap-1.5">
      {roles.map((role) => {
        const meta = getStaffRoleMeta(role);
        return (
          <Badge key={role} tone={meta?.tone ?? "neu"}>
            {getStaffRoleLabel(role)}
          </Badge>
        );
      })}
    </div>
  );
});

const StaffStatusBadges = memo(function StaffStatusBadges({
  staff
}: {
  staff: StaffView;
}) {
  return (
    <div className="flex flex-wrap gap-1.5">
      {staff.isActive ? (
        <Badge tone="ok" showDot>
          Hoạt động
        </Badge>
      ) : (
        <Badge tone="neu" showDot>
          Ngừng hoạt động
        </Badge>
      )}
      {staff.mustChangePassword && (
        <Badge tone="warn">Chờ đổi mật khẩu</Badge>
      )}
      {staff.totpEnabled ? (
        <Badge tone="ok">Đã bật 2FA</Badge>
      ) : (
        <Badge tone="neu">Chưa bật 2FA</Badge>
      )}
    </div>
  );
});

const StaffHeader = memo(function StaffHeader({
  totalItems,
  loaded,
  onOpenCreate
}: {
  totalItems: number;
  loaded: boolean;
  onOpenCreate: () => void;
}) {
  return (
    <PageHeader
      title="Nhân viên & Phân quyền"
      description="Quản lý tài khoản quản trị, gán vai trò theo ma trận quyền hạn và kiểm soát trạng thái đăng nhập."
      badge={loaded ? <Badge tone="primary">{totalItems} tài khoản</Badge> : undefined}
      actions={
        <Button variant="primary" size="md" onClick={onOpenCreate}>
          <UserPlus size={15} aria-hidden="true" />
          <span>Thêm nhân viên</span>
        </Button>
      }
    />
  );
});

const StaffSecurityNotice = memo(function StaffSecurityNotice() {
  return (
    <Alert tone="info" title="Lưu ý bảo mật tài khoản (BR-IAM-07)">
      <p>
        Hệ thống không hỗ trợ đặt lại xác thực hai lớp (TOTP) qua giao diện web; khi nhân viên
        mất thiết bị TOTP, cần xử lý khôi phục ngoại tuyến có kiểm soát theo quy trình vận hành.
      </p>
      <p className="mt-1">
        Danh sách hiện tại không hiển thị cờ khóa đăng nhập tạm thời của tài khoản, nhưng bạn
        vẫn có thể chọn <strong>Khóa đăng nhập</strong> hoặc <strong>Mở khóa đăng nhập</strong>{" "}
        trực tiếp trong menu thao tác của từng nhân viên.
      </p>
    </Alert>
  );
});

export function StaffScreen({ user }: { user: Auth["user"] }) {
  // Permission guard before mounting query hooks: zero /api/v1/admin/staff calls when unauthorized.
  if (!user.permissions.includes("staff.manage")) {
    return <StatusPage status={403} embedded />;
  }
  return <StaffWorkspace user={user} />;
}

function StaffWorkspace({ user }: { user: Auth["user"] }) {
  const { api: admin } = useAdmin();
  const queryClient = useQueryClient();
  const api = useMemo(() => new StaffApi(admin), [admin]);
  const actorIsOwner = user.roles.includes("owner");

  const [pagination, setPagination] = useState<PaginationState>({
    pageIndex: 0,
    pageSize: 20
  });
  const [createOpen, setCreateOpen] = useState(false);
  const [editRolesTarget, setEditRolesTarget] = useState<StaffView | null>(null);
  const [resetPasswordTarget, setResetPasswordTarget] = useState<StaffView | null>(
    null
  );
  const [statusTarget, setStatusTarget] =
    useState<StaffStatusConfirmTarget | null>(null);

  const actionMenu = useRowContextMenu<StaffView>();
  const { openAtElement: openActionMenu } = actionMenu;
  const { page, pageSize } = paginationParams(pagination);

  const staffQuery = useQuery({
    queryKey: staffListKey(page, pageSize),
    queryFn: ({ signal }) => api.list(page, pageSize, signal),
    placeholderData: keepPreviousData,
    ...keepListWarm,
    staleTime: 15_000,
    refetchOnWindowFocus: false
  });

  const invalidateStaff = useCallback(() => {
    void queryClient.invalidateQueries({ queryKey: staffRootKey });
  }, [queryClient]);

  const buildRowMenu = useCallback(
    (row: StaffView): { title: string; items: readonly RowContextMenuItem[] } => ({
      title: row.displayName,
      items: [
        {
          id: "edit-roles",
          label: "Phân quyền vai trò",
          icon: <Shield size={14} />,
          onSelect: () => setEditRolesTarget(row)
        },
        {
          id: "reset-password",
          label: "Đặt lại mật khẩu",
          icon: <KeyRound size={14} />,
          onSelect: () => setResetPasswordTarget(row)
        },
        {
          id: "toggle-active",
          label: row.isActive ? "Ngừng hoạt động" : "Kích hoạt lại",
          icon: row.isActive ? <UserX size={14} /> : <UserCheck size={14} />,
          tone: row.isActive ? "danger" : "default",
          dividerBefore: true,
          onSelect: () =>
            setStatusTarget({
              staff: row,
              kind: row.isActive ? "deactivate" : "activate"
            })
        },
        {
          id: "lock",
          label: "Khóa đăng nhập",
          icon: <Lock size={14} />,
          tone: "danger",
          onSelect: () => setStatusTarget({ staff: row, kind: "lock" })
        },
        {
          id: "unlock",
          label: "Mở khóa đăng nhập",
          icon: <Unlock size={14} />,
          onSelect: () => setStatusTarget({ staff: row, kind: "unlock" })
        },
        {
          id: "copy-name",
          label: "Sao chép tên nhân viên",
          copyValue: row.displayName,
          copyLabel: "tên nhân viên",
          dividerBefore: true
        },
        {
          id: "copy-email",
          label: "Sao chép email",
          copyValue: row.email,
          copyLabel: "email"
        }
      ]
    }),
    []
  );

  const columns = useMemo<ColumnDef<StaffView>[]>(
    () => [
      {
        id: "staff",
        header: "Nhân viên",
        cell: ({ row }) => {
          const staff = row.original;
          const isSelf = staff.id === user.id;
          return (
            <div className="flex min-w-0 flex-wrap items-center gap-2">
              <CopyableText
                value={staff.displayName}
                label="tên nhân viên"
                variant="inline-hover"
                textClassName="font-semibold text-[var(--fg)]"
              />
              {isSelf && <Badge tone="primary">Bạn</Badge>}
            </div>
          );
        }
      },
      {
        id: "email",
        header: "Email",
        cell: ({ row }) => (
          <CopyableText
            value={row.original.email}
            label="email"
            variant="code-badge"
            size="xs"
          />
        )
      },
      {
        id: "roles",
        header: "Vai trò",
        cell: ({ row }) => <StaffRoleBadges roles={row.original.roles} />
      },
      {
        id: "status",
        header: "Trạng thái & Bảo mật",
        cell: ({ row }) => <StaffStatusBadges staff={row.original} />
      },
      {
        id: "actions",
        header: "Thao tác",
        enableHiding: false,
        meta: { align: "right" as const },
        cell: ({ row }) => {
          const staff = row.original;
          return (
            <div className="inline-flex items-center justify-end gap-1.5">
              <Button
                variant="outline"
                size="sm"
                onClick={() => setEditRolesTarget(staff)}
              >
                Phân quyền
              </Button>
              <RowContextMenuButton
                ariaLabel={`Mở thao tác cho ${staff.displayName}`}
                onOpen={(anchor) => openActionMenu(anchor, staff)}
              />
            </div>
          );
        }
      }
    ],
    [openActionMenu, user.id]
  );

  const totalItems = Number(staffQuery.data?.totalItems ?? 0);
  const safeTotalItems = Number.isFinite(totalItems) ? totalItems : 0;
  const rows = staffQuery.data?.items ?? [];
  const activeMenu = actionMenu.state ? buildRowMenu(actionMenu.state.payload) : null;

  return (
    <div className="min-w-0 space-y-4">
      <StaffHeader
        totalItems={safeTotalItems}
        loaded={staffQuery.data !== undefined}
        onOpenCreate={() => setCreateOpen(true)}
      />

      <StaffSecurityNotice />

      <DataTable<StaffView>
        caption="Danh sách tài khoản nhân viên"
        data={rows}
        columns={columns}
        totalItems={safeTotalItems}
        pagination={pagination}
        onPaginationChange={setPagination}
        loading={staffQuery.isPending && !staffQuery.data}
        fetching={staffQuery.isFetching}
        error={staffQuery.error}
        onRetry={() => {
          void staffQuery.refetch();
        }}
        onRefresh={() => {
          void staffQuery.refetch();
        }}
        getRowId={(row) => row.id}
        enableColumnVisibility
        columnLabels={STAFF_COLUMN_LABELS}
        getRowContextMenu={buildRowMenu}
        itemUnitLabel="tài khoản"
        emptyMessage="Chưa có tài khoản nhân viên nào."
        renderMobileCard={(staff, meta) => {
          const isSelf = staff.id === user.id;
          return (
            <div className="min-w-0 space-y-2.5">
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0 flex-1 space-y-1">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <CopyableText
                      value={staff.displayName}
                      label="tên nhân viên"
                      variant="inline-hover"
                      textClassName="font-semibold text-[var(--fg)]"
                    />
                    {isSelf && <Badge tone="primary">Bạn</Badge>}
                  </div>
                  <div className="min-w-0">
                    <CopyableText
                      value={staff.email}
                      label="email"
                      variant="code-badge"
                      size="xs"
                    />
                  </div>
                </div>
                {meta.openContextMenu && (
                  <RowContextMenuButton
                    ariaLabel={`Mở thao tác cho ${staff.displayName}`}
                    onOpen={meta.openContextMenu}
                  />
                )}
              </div>

              <div className="space-y-1.5">
                <StaffRoleBadges roles={staff.roles} />
                <StaffStatusBadges staff={staff} />
              </div>

              <div className="flex flex-wrap gap-2 pt-1">
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => setEditRolesTarget(staff)}
                >
                  Phân quyền
                </Button>
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => setResetPasswordTarget(staff)}
                >
                  Đặt lại mật khẩu
                </Button>
              </div>
            </div>
          );
        }}
      />

      <RowContextMenu
        open={Boolean(actionMenu.state && activeMenu)}
        position={actionMenu.state?.position ?? null}
        title={activeMenu?.title}
        items={activeMenu?.items ?? []}
        onClose={actionMenu.close}
      />

      <CreateStaffModal
        open={createOpen}
        onOpenChange={setCreateOpen}
        actorIsOwner={actorIsOwner}
        api={api}
        onCreated={() => invalidateStaff()}
      />

      <EditRolesModal
        staff={editRolesTarget}
        open={editRolesTarget !== null}
        onOpenChange={(open) => {
          if (!open) setEditRolesTarget(null);
        }}
        actorIsOwner={actorIsOwner}
        api={api}
        onUpdated={() => invalidateStaff()}
        onRefreshed={invalidateStaff}
      />

      <ResetPasswordModal
        staff={resetPasswordTarget}
        open={resetPasswordTarget !== null}
        onOpenChange={(open) => {
          if (!open) setResetPasswordTarget(null);
        }}
        api={api}
        onUpdated={() => invalidateStaff()}
        onRefreshed={invalidateStaff}
      />

      <StaffStatusConfirmDialog
        target={statusTarget}
        onClose={() => setStatusTarget(null)}
        api={api}
        onUpdated={() => invalidateStaff()}
        onRefreshed={invalidateStaff}
      />
    </div>
  );
}
