"use client";

import { useId, useMemo, useRef, useState } from "react";
import { Check, Circle, Eye, EyeOff, Loader2, ShieldAlert } from "lucide-react";
import { z } from "zod";
import { ApiError, isConcurrencyConflict } from "../../lib/api";
import {
  STAFF_ROLES,
  STAFF_ROLE_META,
  buildPatchStaffRequest,
  getEffectivePermissions,
  getStaffPermissionLabel,
  isStaffRole,
  validateStaffPassword,
  type StaffApi,
  type StaffRole,
  type StaffView
} from "../../lib/staff-api";
import { cn } from "../../lib/cn";
import {
  Alert,
  Badge,
  Button,
  CheckboxField,
  ConfirmDialog,
  FormErrorBanner,
  FormField,
  Input,
  Modal,
  useToast
} from "../ui/index";

const emailValidator = z
  .string()
  .trim()
  .min(1, "Nhập địa chỉ email công việc.")
  .max(256, "Email tối đa 256 ký tự.")
  .pipe(z.email("Nhập địa chỉ email hợp lệ."));

function PasswordPolicyChecklist({
  password,
  id
}: {
  password: string;
  id: string;
}) {
  const result = validateStaffPassword(password);
  const rules = [
    {
      key: "length",
      ok: result.minLength && result.maxLength,
      label: "Từ 12 đến 1.024 ký tự"
    },
    {
      key: "upper",
      ok: result.hasUppercase,
      label: "Có ít nhất 1 chữ in hoa (A–Z)"
    },
    {
      key: "lower",
      ok: result.hasLowercase,
      label: "Có ít nhất 1 chữ thường (a–z)"
    },
    {
      key: "digit",
      ok: result.hasDigit,
      label: "Có ít nhất 1 chữ số (0–9)"
    },
    {
      key: "special",
      ok: result.hasNonAlphanumeric,
      label: "Có ít nhất 1 ký tự đặc biệt (!@#$…)"
    }
  ] as const;

  return (
    <div
      id={id}
      className="rounded-[var(--radius)] border border-[var(--border-soft)] bg-[var(--canvas)] px-3.5 py-2.5"
    >
      <p className="text-[12px] font-semibold text-[var(--fg-2)]">
        Tiêu chuẩn mật khẩu (BR-IAM-01)
      </p>
      <ul className="mt-1.5 space-y-1 text-[12px]" aria-label="Danh sách kiểm tra mật khẩu">
        {rules.map((rule) => (
          <li
            key={rule.key}
            data-rule={rule.key}
            data-satisfied={rule.ok ? "true" : "false"}
            className={cn(
              "flex items-center gap-2 leading-5",
              rule.ok ? "font-medium text-[var(--ok-fg)]" : "text-[var(--muted)]"
            )}
          >
            {rule.ok ? (
              <Check size={13} aria-hidden="true" className="shrink-0 text-[var(--ok-fg)]" />
            ) : (
              <Circle size={12} aria-hidden="true" className="shrink-0 text-[var(--muted)]" />
            )}
            <span>{rule.label}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

function PasswordToggleButton({
  visible,
  label,
  onToggle
}: {
  visible: boolean;
  label: string;
  onToggle: () => void;
}) {
  return (
    <button
      type="button"
      aria-label={`${visible ? "Ẩn" : "Hiện"} ${label}`}
      aria-pressed={visible}
      onClick={onToggle}
      className="inline-flex h-7 w-7 items-center justify-center rounded-[var(--radius-sm)] text-[var(--muted)] transition-colors hover:bg-[var(--accent)] hover:text-[var(--fg)]"
    >
      {visible ? (
        <EyeOff size={15} aria-hidden="true" />
      ) : (
        <Eye size={15} aria-hidden="true" />
      )}
    </button>
  );
}

function EffectivePermissionsPreview({ roles }: { roles: readonly string[] }) {
  const permissions = useMemo(() => getEffectivePermissions(roles), [roles]);

  return (
    <div className="rounded-[var(--radius)] border border-[var(--border-soft)] bg-[var(--canvas)] p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-[12.5px] font-semibold text-[var(--fg)]">
          Quyền hiệu lực dự kiến
        </p>
        <Badge tone={permissions.length > 0 ? "primary" : "neu"}>
          {permissions.length} quyền
        </Badge>
      </div>
      {permissions.length > 0 ? (
        <ul className="mt-2 grid grid-cols-1 gap-1 text-[12px] text-[var(--fg-2)] sm:grid-cols-2">
          {permissions.map((permission) => (
            <li key={permission} className="flex items-start gap-1.5 leading-5">
              <Check
                size={12}
                aria-hidden="true"
                className="mt-1 shrink-0 text-[var(--ok-fg)]"
              />
              <span className="min-w-0 break-words">
                {getStaffPermissionLabel(permission)}
              </span>
            </li>
          ))}
        </ul>
      ) : (
        <p className="mt-1.5 text-[12px] leading-relaxed text-[var(--muted)]">
          Chưa chọn vai trò nào. Tài khoản không có vai trò sẽ không thể truy cập các khu vực nghiệp vụ.
        </p>
      )}
    </div>
  );
}

function mapApiFieldErrors(error: unknown): Record<string, string> {
  if (!(error instanceof ApiError)) return {};
  const mapped: Record<string, string> = {};
  for (const [key, messages] of Object.entries(error.fieldTexts)) {
    if (messages.length > 0) {
      mapped[key.toLowerCase()] = messages.join(" ");
    }
  }
  return mapped;
}

export interface CreateStaffModalProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  actorIsOwner: boolean;
  api: StaffApi;
  onCreated: (staff: StaffView) => void;
}

export function CreateStaffModal(props: CreateStaffModalProps) {
  if (!props.open) return null;
  return <CreateStaffModalInner {...props} />;
}

function CreateStaffModalInner({
  open,
  onOpenChange,
  actorIsOwner,
  api,
  onCreated
}: CreateStaffModalProps) {
  const toast = useToast();
  const idPrefix = useId();
  const busyRef = useRef(false);

  const [displayName, setDisplayName] = useState("");
  const [email, setEmail] = useState("");
  const [initialPassword, setInitialPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [selectedRoles, setSelectedRoles] = useState<StaffRole[]>(["sales"]);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [submitError, setSubmitError] = useState<unknown>();
  const [submitting, setSubmitting] = useState(false);

  const resetForm = () => {
    setDisplayName("");
    setEmail("");
    setInitialPassword("");
    setShowPassword(false);
    setSelectedRoles(["sales"]);
    setFieldErrors({});
    setSubmitError(undefined);
  };

  const handleOpenChange = (nextOpen: boolean) => {
    if (submitting && !nextOpen) return;
    if (!nextOpen) {
      resetForm();
    }
    onOpenChange(nextOpen);
  };

  const toggleRole = (role: StaffRole, checked: boolean) => {
    if (role === "owner" && !actorIsOwner) return;
    setSelectedRoles((current) => {
      if (checked) {
        return current.includes(role) ? current : [...current, role];
      }
      return current.filter((item) => item !== role);
    });
    setFieldErrors((prev) => {
      if (!prev.roles) return prev;
      const next = { ...prev };
      delete next.roles;
      return next;
    });
  };

  const handleSubmit = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (busyRef.current) return;

    const trimmedName = displayName.trim();
    const trimmedEmail = email.trim();
    const nextErrors: Record<string, string> = {};

    if (trimmedName.length === 0) {
      nextErrors.displayName = "Nhập tên hiển thị của nhân viên.";
    } else if (trimmedName.length > 200) {
      nextErrors.displayName = "Tên hiển thị tối đa 200 ký tự.";
    }

    const emailCheck = emailValidator.safeParse(trimmedEmail);
    if (!emailCheck.success) {
      nextErrors.email = emailCheck.error.issues[0]?.message ?? "Email không hợp lệ.";
    }

    const passwordCheck = validateStaffPassword(initialPassword);
    if (!passwordCheck.maxLength) {
      nextErrors.initialPassword = "Mật khẩu tối đa 1.024 ký tự.";
    } else if (!passwordCheck.valid) {
      nextErrors.initialPassword =
        "Mật khẩu tạm thời chưa đáp ứng đủ 5 tiêu chuẩn bảo mật BR-IAM-01.";
    }

    const allowedRoles = selectedRoles.filter(
      (role) => role !== "owner" || actorIsOwner
    );
    if (allowedRoles.length === 0) {
      nextErrors.roles = "Chọn ít nhất một vai trò cho nhân viên.";
    }

    if (Object.keys(nextErrors).length > 0) {
      setFieldErrors(nextErrors);
      return;
    }

    busyRef.current = true;
    setSubmitting(true);
    setFieldErrors({});
    setSubmitError(undefined);

    try {
      const created = await api.create({
        displayName: trimmedName,
        email: trimmedEmail,
        initialPassword,
        roles: allowedRoles
      });
      // Immediately clear secret password state before notifying/closing.
      resetForm();
      toast.success(
        "Đã tạo tài khoản nhân viên",
        `${created.displayName} sẽ cần đổi mật khẩu ở lần đăng nhập đầu tiên.`
      );
      onCreated(created);
      onOpenChange(false);
    } catch (error) {
      setSubmitError(error);
      const serverFields = mapApiFieldErrors(error);
      if (Object.keys(serverFields).length > 0) {
        setFieldErrors({
          displayName: serverFields.displayname ?? "",
          email: serverFields.email ?? "",
          initialPassword: serverFields.initialpassword ?? "",
          roles: serverFields.roles ?? ""
        });
      }
    } finally {
      busyRef.current = false;
      setSubmitting(false);
    }
  };

  const formId = `${idPrefix}-create-staff-form`;
  const checklistId = `${idPrefix}-create-password-checklist`;

  return (
    <Modal
      open={open}
      onOpenChange={handleOpenChange}
      title="Thêm nhân viên mới"
      subtitle="Cấp tài khoản quản trị mới và mật khẩu tạm thời. Nhân viên bắt buộc đổi mật khẩu ở lần đăng nhập đầu tiên."
      size="lg"
      footer={
        <>
          <Button
            type="button"
            variant="outline"
            size="md"
            disabled={submitting}
            onClick={() => handleOpenChange(false)}
          >
            Hủy
          </Button>
          <Button
            type="submit"
            form={formId}
            variant="primary"
            size="md"
            disabled={submitting}
            aria-busy={submitting || undefined}
          >
            {submitting && (
              <Loader2 size={14} aria-hidden="true" className="animate-spin" />
            )}
            <span>{submitting ? "Đang tạo tài khoản…" : "Tạo tài khoản"}</span>
          </Button>
        </>
      }
    >
      <form id={formId} noValidate onSubmit={(event) => void handleSubmit(event)} className="space-y-4">
        <FormErrorBanner error={submitError} />

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <FormField
            id={`${idPrefix}-display-name`}
            label="Tên hiển thị"
            required
            error={fieldErrors.displayName || undefined}
          >
            <Input
              id={`${idPrefix}-display-name`}
              name="displayName"
              maxLength={200}
              autoComplete="name"
              placeholder="Ví dụ: Nguyễn Minh An"
              value={displayName}
              invalid={Boolean(fieldErrors.displayName)}
              onChange={(event) => {
                setDisplayName(event.target.value);
                if (fieldErrors.displayName) {
                  setFieldErrors((prev) => ({ ...prev, displayName: "" }));
                }
              }}
            />
          </FormField>

          <FormField
            id={`${idPrefix}-email`}
            label="Email công việc"
            required
            error={fieldErrors.email || undefined}
          >
            <Input
              id={`${idPrefix}-email`}
              name="email"
              type="email"
              maxLength={256}
              autoComplete="off"
              autoCapitalize="none"
              spellCheck={false}
              placeholder="nhanvien@tratamgiao.vn"
              value={email}
              invalid={Boolean(fieldErrors.email)}
              onChange={(event) => {
                setEmail(event.target.value);
                if (fieldErrors.email) {
                  setFieldErrors((prev) => ({ ...prev, email: "" }));
                }
              }}
            />
          </FormField>
        </div>

        <div className="space-y-2.5">
          <FormField
            id={`${idPrefix}-initial-password`}
            label="Mật khẩu tạm thời"
            required
            hint="Gửi mật khẩu tạm thời cho nhân viên qua kênh riêng an toàn. Mật khẩu không được lưu hay hiển thị lại."
            error={fieldErrors.initialPassword || undefined}
          >
            <Input
              id={`${idPrefix}-initial-password`}
              name="initialPassword"
              type={showPassword ? "text" : "password"}
              autoComplete="new-password"
              aria-describedby={checklistId}
              value={initialPassword}
              invalid={Boolean(fieldErrors.initialPassword)}
              onChange={(event) => {
                setInitialPassword(event.target.value);
                if (fieldErrors.initialPassword) {
                  setFieldErrors((prev) => ({ ...prev, initialPassword: "" }));
                }
              }}
              trailingAddon={
                <PasswordToggleButton
                  visible={showPassword}
                  label="mật khẩu tạm thời"
                  onToggle={() => setShowPassword((prev) => !prev)}
                />
              }
            />
          </FormField>

          <PasswordPolicyChecklist password={initialPassword} id={checklistId} />
        </div>

        <fieldset className="space-y-3 rounded-[var(--radius)] border border-[var(--border)] p-3.5">
          <legend className="px-1 text-[13px] font-semibold text-[var(--fg)]">
            Vai trò phân quyền <span aria-hidden="true" className="text-[var(--bad)]">*</span>
          </legend>

          <div className="space-y-3">
            {STAFF_ROLES.map((role) => {
              const meta = STAFF_ROLE_META[role];
              const lockedOwner = role === "owner" && !actorIsOwner;
              return (
                <CheckboxField
                  key={role}
                  id={`${idPrefix}-create-role-${role}`}
                  label={meta.label}
                  description={
                    lockedOwner
                      ? `${meta.summary} (Chỉ Chủ shop mới có thể gán vai trò này.)`
                      : meta.summary
                  }
                  checked={selectedRoles.includes(role)}
                  disabled={lockedOwner}
                  onChange={(checked) => toggleRole(role, checked)}
                />
              );
            })}
          </div>

          {fieldErrors.roles && (
            <p role="alert" className="text-[12px] font-medium text-[var(--bad-fg)]">
              {fieldErrors.roles}
            </p>
          )}
        </fieldset>

        <EffectivePermissionsPreview roles={selectedRoles} />
      </form>
    </Modal>
  );
}

export interface EditRolesModalProps {
  staff: StaffView | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  actorIsOwner: boolean;
  api: StaffApi;
  onUpdated: (updated: StaffView) => void;
  onRefreshed: () => void;
}

export function EditRolesModal(props: EditRolesModalProps) {
  if (!props.open || !props.staff) return null;
  return (
    <EditRolesModalInner
      key={`${props.staff.id}:${props.staff.rowVersion}`}
      {...props}
      staff={props.staff}
    />
  );
}

function EditRolesModalInner({
  staff,
  open,
  onOpenChange,
  actorIsOwner,
  api,
  onUpdated,
  onRefreshed
}: Omit<EditRolesModalProps, "staff"> & { staff: StaffView }) {
  const toast = useToast();
  const idPrefix = useId();
  const busyRef = useRef(false);

  const [currentStaff, setCurrentStaff] = useState<StaffView>(staff);
  const [selectedRoles, setSelectedRoles] = useState<StaffRole[]>(() =>
    staff.roles.filter(isStaffRole)
  );
  const [submitError, setSubmitError] = useState<unknown>();
  const [submitting, setSubmitting] = useState(false);
  const [reloading, setReloading] = useState(false);

  const conflict = isConcurrencyConflict(submitError);

  const handleOpenChange = (nextOpen: boolean) => {
    if ((submitting || reloading) && !nextOpen) return;
    onOpenChange(nextOpen);
  };

  const toggleRole = (role: StaffRole, checked: boolean) => {
    if (role === "owner" && !actorIsOwner) return;
    setSelectedRoles((current) => {
      if (checked) {
        return current.includes(role) ? current : [...current, role];
      }
      return current.filter((item) => item !== role);
    });
  };

  const handleReload = async () => {
    if (!currentStaff || reloading) return;
    setReloading(true);
    try {
      const fresh = await api.get(currentStaff.id);
      setCurrentStaff(fresh);
      setSelectedRoles(fresh.roles.filter(isStaffRole));
      setSubmitError(undefined);
      onRefreshed();
      toast.info(
        "Đã tải phiên bản mới nhất",
        "Vui lòng kiểm tra lại vai trò trước khi lưu."
      );
    } catch (error) {
      setSubmitError(error);
    } finally {
      setReloading(false);
    }
  };

  const handleSubmit = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!currentStaff || busyRef.current || conflict) return;

    busyRef.current = true;
    setSubmitting(true);
    setSubmitError(undefined);

    try {
      const payload = buildPatchStaffRequest(currentStaff.rowVersion, {
        roles: selectedRoles
      });
      const updated = await api.patch(currentStaff.id, payload);
      toast.success(
        "Đã cập nhật vai trò nhân viên",
        `${updated.displayName} đã được áp dụng phân quyền mới và thu hồi phiên cũ.`
      );
      onUpdated(updated);
      onOpenChange(false);
    } catch (error) {
      setSubmitError(error);
    } finally {
      busyRef.current = false;
      setSubmitting(false);
    }
  };

  const formId = `${idPrefix}-edit-roles-form`;

  return (
    <Modal
      open={open && currentStaff !== null}
      onOpenChange={handleOpenChange}
      title="Phân quyền nhân viên"
      subtitle={
        currentStaff ? `${currentStaff.displayName} · ${currentStaff.email}` : undefined
      }
      size="lg"
      footer={
        <>
          <Button
            type="button"
            variant="outline"
            size="md"
            disabled={submitting || reloading}
            onClick={() => handleOpenChange(false)}
          >
            Hủy
          </Button>
          <Button
            type="submit"
            form={formId}
            variant="primary"
            size="md"
            disabled={submitting || reloading || conflict}
            aria-busy={submitting || undefined}
          >
            {submitting && (
              <Loader2 size={14} aria-hidden="true" className="animate-spin" />
            )}
            <span>{submitting ? "Đang lưu phân quyền…" : "Lưu phân quyền"}</span>
          </Button>
        </>
      }
    >
      {currentStaff && (
        <form
          id={formId}
          noValidate
          onSubmit={(event) => void handleSubmit(event)}
          className="space-y-4"
        >
          <FormErrorBanner
            error={submitError}
            onReload={conflict ? () => void handleReload() : undefined}
            reloadLabel={reloading ? "Đang tải…" : "Tải lại bản mới"}
          />

          <Alert tone="info">
            Thay đổi vai trò sẽ thu hồi ngay các phiên đăng nhập hiện tại của nhân viên để
            áp dụng chính xác quyền mới.
          </Alert>

          <fieldset className="space-y-3 rounded-[var(--radius)] border border-[var(--border)] p-3.5">
            <legend className="px-1 text-[13px] font-semibold text-[var(--fg)]">
              Chọn vai trò
            </legend>

            <div className="space-y-3">
              {STAFF_ROLES.map((role) => {
                const meta = STAFF_ROLE_META[role];
                const lockedOwner = role === "owner" && !actorIsOwner;
                return (
                  <CheckboxField
                    key={role}
                    id={`${idPrefix}-edit-role-${role}`}
                    label={meta.label}
                    description={
                      lockedOwner
                        ? `${meta.summary} (Chỉ Chủ shop mới được gán hoặc gỡ vai trò này.)`
                        : meta.summary
                    }
                    checked={selectedRoles.includes(role)}
                    disabled={lockedOwner || submitting || reloading}
                    onChange={(checked) => toggleRole(role, checked)}
                  />
                );
              })}
            </div>
          </fieldset>

          <EffectivePermissionsPreview roles={selectedRoles} />
        </form>
      )}
    </Modal>
  );
}

export interface ResetPasswordModalProps {
  staff: StaffView | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  api: StaffApi;
  onUpdated: (updated: StaffView) => void;
  onRefreshed: () => void;
}

export function ResetPasswordModal(props: ResetPasswordModalProps) {
  if (!props.open || !props.staff) return null;
  return (
    <ResetPasswordModalInner
      key={`${props.staff.id}:${props.staff.rowVersion}`}
      {...props}
      staff={props.staff}
    />
  );
}

function ResetPasswordModalInner({
  staff,
  open,
  onOpenChange,
  api,
  onUpdated,
  onRefreshed
}: Omit<ResetPasswordModalProps, "staff"> & { staff: StaffView }) {
  const toast = useToast();
  const idPrefix = useId();
  const busyRef = useRef(false);

  const [currentStaff, setCurrentStaff] = useState<StaffView>(staff);
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [showNew, setShowNew] = useState(false);
  const [showConfirm, setShowConfirm] = useState(false);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [submitError, setSubmitError] = useState<unknown>();
  const [submitting, setSubmitting] = useState(false);
  const [reloading, setReloading] = useState(false);

  const clearSecrets = () => {
    setNewPassword("");
    setConfirmPassword("");
    setShowNew(false);
    setShowConfirm(false);
    setFieldErrors({});
    setSubmitError(undefined);
  };

  const conflict = isConcurrencyConflict(submitError);

  const handleOpenChange = (nextOpen: boolean) => {
    if ((submitting || reloading) && !nextOpen) return;
    if (!nextOpen) {
      clearSecrets();
    }
    onOpenChange(nextOpen);
  };

  const handleReload = async () => {
    if (!currentStaff || reloading) return;
    setReloading(true);
    try {
      const fresh = await api.get(currentStaff.id);
      setCurrentStaff(fresh);
      setSubmitError(undefined);
      onRefreshed();
      toast.info(
        "Đã tải phiên bản mới nhất",
        "Bạn có thể xác nhận đặt lại mật khẩu lại."
      );
    } catch (error) {
      setSubmitError(error);
    } finally {
      setReloading(false);
    }
  };

  const handleSubmit = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!currentStaff || busyRef.current || conflict) return;

    const nextErrors: Record<string, string> = {};
    const policy = validateStaffPassword(newPassword);
    if (!policy.maxLength) {
      nextErrors.newPassword = "Mật khẩu tối đa 1.024 ký tự.";
    } else if (!policy.valid) {
      nextErrors.newPassword =
        "Mật khẩu tạm thời chưa đáp ứng đủ 5 tiêu chuẩn bảo mật BR-IAM-01.";
    }

    if (confirmPassword !== newPassword) {
      nextErrors.confirmPassword = "Mật khẩu xác nhận chưa khớp.";
    }

    if (Object.keys(nextErrors).length > 0) {
      setFieldErrors(nextErrors);
      return;
    }

    busyRef.current = true;
    setSubmitting(true);
    setFieldErrors({});
    setSubmitError(undefined);

    try {
      const payload = buildPatchStaffRequest(currentStaff.rowVersion, {
        newPassword
      });
      const updated = await api.patch(currentStaff.id, payload);
      clearSecrets();
      toast.success(
        "Đã đặt lại mật khẩu tạm thời",
        `Các phiên đăng nhập cũ của ${updated.displayName} đã được thu hồi.`
      );
      onUpdated(updated);
      onOpenChange(false);
    } catch (error) {
      setSubmitError(error);
      const serverFields = mapApiFieldErrors(error);
      if (serverFields.newpassword) {
        setFieldErrors({ newPassword: serverFields.newpassword });
      }
    } finally {
      busyRef.current = false;
      setSubmitting(false);
    }
  };

  const formId = `${idPrefix}-reset-password-form`;
  const checklistId = `${idPrefix}-reset-password-checklist`;

  return (
    <Modal
      open={open && currentStaff !== null}
      onOpenChange={handleOpenChange}
      title="Đặt lại mật khẩu nhân viên"
      subtitle={
        currentStaff ? `${currentStaff.displayName} · ${currentStaff.email}` : undefined
      }
      size="md"
      footer={
        <>
          <Button
            type="button"
            variant="outline"
            size="md"
            disabled={submitting || reloading}
            onClick={() => handleOpenChange(false)}
          >
            Hủy
          </Button>
          <Button
            type="submit"
            form={formId}
            variant="primary"
            size="md"
            disabled={submitting || reloading || conflict}
            aria-busy={submitting || undefined}
          >
            {submitting && (
              <Loader2 size={14} aria-hidden="true" className="animate-spin" />
            )}
            <span>{submitting ? "Đang đặt lại…" : "Đặt lại mật khẩu"}</span>
          </Button>
        </>
      }
    >
      {currentStaff && (
        <form
          id={formId}
          noValidate
          onSubmit={(event) => void handleSubmit(event)}
          className="space-y-4"
        >
          <FormErrorBanner
            error={submitError}
            onReload={conflict ? () => void handleReload() : undefined}
            reloadLabel={reloading ? "Đang tải…" : "Tải lại bản mới"}
          />

          <Alert
            tone="warn"
            title="Thu hồi phiên ngay lập tức (BR-IAM-06)"
            icon={<ShieldAlert size={17} aria-hidden="true" />}
          >
            Mọi phiên đăng nhập hiện tại của tài khoản này sẽ bị đăng xuất ngay lập tức và
            nhân viên bắt buộc đổi mật khẩu ở lần đăng nhập kế tiếp.
          </Alert>

          <div className="space-y-2.5">
            <FormField
              id={`${idPrefix}-new-password`}
              label="Mật khẩu tạm thời mới"
              required
              error={fieldErrors.newPassword || undefined}
            >
              <Input
                id={`${idPrefix}-new-password`}
                name="newPassword"
                type={showNew ? "text" : "password"}
                autoComplete="new-password"
                aria-describedby={checklistId}
                value={newPassword}
                invalid={Boolean(fieldErrors.newPassword)}
                onChange={(event) => {
                  setNewPassword(event.target.value);
                  if (fieldErrors.newPassword) {
                    setFieldErrors((prev) => ({ ...prev, newPassword: "" }));
                  }
                }}
                trailingAddon={
                  <PasswordToggleButton
                    visible={showNew}
                    label="mật khẩu tạm thời mới"
                    onToggle={() => setShowNew((prev) => !prev)}
                  />
                }
              />
            </FormField>

            <PasswordPolicyChecklist password={newPassword} id={checklistId} />
          </div>

          <FormField
            id={`${idPrefix}-confirm-password`}
            label="Xác nhận mật khẩu tạm thời"
            required
            error={fieldErrors.confirmPassword || undefined}
          >
            <Input
              id={`${idPrefix}-confirm-password`}
              name="confirmPassword"
              type={showConfirm ? "text" : "password"}
              autoComplete="new-password"
              value={confirmPassword}
              invalid={Boolean(fieldErrors.confirmPassword)}
              onChange={(event) => {
                setConfirmPassword(event.target.value);
                if (fieldErrors.confirmPassword) {
                  setFieldErrors((prev) => ({ ...prev, confirmPassword: "" }));
                }
              }}
              trailingAddon={
                <PasswordToggleButton
                  visible={showConfirm}
                  label="xác nhận mật khẩu tạm thời"
                  onToggle={() => setShowConfirm((prev) => !prev)}
                />
              }
            />
          </FormField>
        </form>
      )}
    </Modal>
  );
}

export type StaffStatusActionKind = "deactivate" | "activate" | "lock" | "unlock";

export interface StaffStatusConfirmTarget {
  readonly staff: StaffView;
  readonly kind: StaffStatusActionKind;
}

export interface StaffStatusConfirmDialogProps {
  target: StaffStatusConfirmTarget | null;
  onClose: () => void;
  api: StaffApi;
  onUpdated: (updated: StaffView) => void;
  onRefreshed: () => void;
}

const STATUS_ACTION_COPY: Readonly<
  Record<
    StaffStatusActionKind,
    {
      title: string;
      confirmLabel: string;
      tone: "primary" | "danger";
      successTitle: string;
      describe: (staff: StaffView) => string;
      patch: (rowVersion: string) => ReturnType<typeof buildPatchStaffRequest>;
    }
  >
> = {
  deactivate: {
    title: "Ngừng hoạt động tài khoản?",
    confirmLabel: "Ngừng hoạt động",
    tone: "danger",
    successTitle: "Đã ngừng hoạt động tài khoản",
    describe: (staff) =>
      `Tài khoản ${staff.displayName} (${staff.email}) sẽ không thể đăng nhập. Toàn bộ phiên đăng nhập đang mở sẽ bị thu hồi ngay lập tức (xoay dấu bảo mật phiên).`,
    patch: (rowVersion) => buildPatchStaffRequest(rowVersion, { isActive: false })
  },
  activate: {
    title: "Kích hoạt lại tài khoản?",
    confirmLabel: "Kích hoạt lại",
    tone: "primary",
    successTitle: "Đã kích hoạt lại tài khoản",
    describe: (staff) =>
      `Tài khoản ${staff.displayName} (${staff.email}) sẽ được phép đăng nhập trở lại. Dấu bảo mật phiên cũng được làm mới để đảm bảo phiên sạch.`,
    patch: (rowVersion) => buildPatchStaffRequest(rowVersion, { isActive: true })
  },
  lock: {
    title: "Khóa đăng nhập tài khoản?",
    confirmLabel: "Khóa đăng nhập",
    tone: "danger",
    successTitle: "Đã khóa đăng nhập tài khoản",
    describe: (staff) =>
      `Tài khoản ${staff.displayName} (${staff.email}) sẽ bị khóa đăng nhập cho tới khi được mở khóa. Toàn bộ phiên đăng nhập hiện tại sẽ bị thu hồi ngay lập tức (xoay dấu bảo mật phiên).`,
    patch: (rowVersion) => buildPatchStaffRequest(rowVersion, { locked: true })
  },
  unlock: {
    title: "Mở khóa đăng nhập tài khoản?",
    confirmLabel: "Mở khóa đăng nhập",
    tone: "primary",
    successTitle: "Đã mở khóa đăng nhập tài khoản",
    describe: (staff) =>
      `Xóa trạng thái khóa đăng nhập cho tài khoản ${staff.displayName} (${staff.email}) và làm mới dấu bảo mật phiên để nhân viên có thể đăng nhập lại.`,
    patch: (rowVersion) => buildPatchStaffRequest(rowVersion, { locked: false })
  }
};

export function StaffStatusConfirmDialog(props: StaffStatusConfirmDialogProps) {
  if (!props.target) return null;
  return (
    <StaffStatusConfirmDialogInner
      key={`${props.target.kind}:${props.target.staff.id}:${props.target.staff.rowVersion}`}
      {...props}
      target={props.target}
    />
  );
}

function StaffStatusConfirmDialogInner({
  target,
  onClose,
  api,
  onUpdated,
  onRefreshed
}: Omit<StaffStatusConfirmDialogProps, "target"> & {
  target: StaffStatusConfirmTarget;
}) {
  const toast = useToast();
  const busyRef = useRef(false);

  const [currentStaff, setCurrentStaff] = useState<StaffView>(target.staff);
  const [submitError, setSubmitError] = useState<unknown>();
  const [submitting, setSubmitting] = useState(false);
  const [reloading, setReloading] = useState(false);

  const copy = STATUS_ACTION_COPY[target.kind];
  const conflict = isConcurrencyConflict(submitError);

  const handleReload = async () => {
    if (reloading) return;
    setReloading(true);
    try {
      const fresh = await api.get(currentStaff.id);
      setCurrentStaff(fresh);
      setSubmitError(undefined);
      onRefreshed();
      toast.info(
        "Đã tải phiên bản mới nhất",
        "Bạn có thể xác nhận lại thao tác."
      );
    } catch (error) {
      setSubmitError(error);
    } finally {
      setReloading(false);
    }
  };

  const handleConfirm = async () => {
    if (busyRef.current || conflict) return;
    busyRef.current = true;
    setSubmitting(true);
    setSubmitError(undefined);
    try {
      const payload = copy.patch(currentStaff.rowVersion);
      const updated = await api.patch(currentStaff.id, payload);
      toast.success(copy.successTitle, updated.displayName);
      onUpdated(updated);
      onClose();
    } catch (error) {
      setSubmitError(error);
    } finally {
      busyRef.current = false;
      setSubmitting(false);
    }
  };

  return (
    <ConfirmDialog
      open={Boolean(target)}
      onOpenChange={(nextOpen) => {
        if (!nextOpen && !submitting && !reloading) {
          onClose();
        }
      }}
      title={copy.title}
      confirmLabel={copy.confirmLabel}
      tone={copy.tone}
      busy={submitting || reloading}
      onConfirm={() => void handleConfirm()}
      description={
        <div className="space-y-3">
          <p>{copy.describe(currentStaff)}</p>
          <FormErrorBanner
            error={submitError}
            onReload={conflict ? () => void handleReload() : undefined}
            reloadLabel={reloading ? "Đang tải…" : "Tải lại bản mới"}
          />
        </div>
      }
    />
  );
}
