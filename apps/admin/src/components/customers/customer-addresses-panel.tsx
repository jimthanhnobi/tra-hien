"use client";

import { useMemo, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Loader2, MapPin, Pencil, Plus, Star, Trash2 } from "lucide-react";
import { isConcurrencyConflict } from "../../lib/api";
import {
  AdministrativeGeoClient,
  PROVINCE_CODE_PATTERN,
  adminGeoProvincesKey,
  adminGeoWardsKey,
  isAdministrativeDataNotReady,
  selectWardsForProvince
} from "../../lib/administrative-geo";
import { CustomersApi, type CustomerAddress } from "../../lib/customers-api";
import {
  buildCreateAddressPayload,
  buildPatchAddressPayload,
  formatPhoneDisplay,
  toLocalPhone,
  type AddressFormErrors,
  type CustomerAddressDraft
} from "../../lib/customers-forms";
import { useAdmin } from "../providers";
import {
  Alert,
  Badge,
  Button,
  CheckboxField,
  ConfirmDialog,
  CopyableText,
  EmptyState,
  FormErrorBanner,
  FormField,
  InlineLoading,
  Input,
  Modal,
  SectionCard,
  SectionCardBody,
  SectionCardHeader,
  Select,
  useToast,
  type SelectOption
} from "../ui/index";

function emptyDraft(
  defaultReceiverName: string,
  defaultReceiverPhone: string | null
): CustomerAddressDraft {
  return {
    label: "",
    receiverName: defaultReceiverName,
    receiverPhone: toLocalPhone(defaultReceiverPhone) ?? "",
    provinceCode: "",
    wardCode: "",
    wardNameText: "",
    addressLine: "",
    isDefault: false
  };
}

function draftFromAddress(addr: CustomerAddress): CustomerAddressDraft {
  return {
    label: addr.label ?? "",
    receiverName: addr.receiverName,
    receiverPhone: toLocalPhone(addr.receiverPhone) ?? addr.receiverPhone,
    provinceCode: addr.provinceCode,
    wardCode: addr.wardCode ?? "",
    wardNameText: addr.wardNameText ?? "",
    addressLine: addr.addressLine,
    isDefault: addr.isDefault
  };
}

export function CustomerAddressesPanel({
  customerId,
  customerFullName,
  customerPhoneE164,
  rowVersion,
  addresses,
  canEdit,
  onMutated,
  onConflict
}: {
  customerId: string;
  customerFullName: string;
  customerPhoneE164: string | null;
  rowVersion: string;
  addresses: readonly CustomerAddress[];
  canEdit: boolean;
  onMutated: () => Promise<void>;
  onConflict: () => void;
}) {
  const { api: admin } = useAdmin();
  const api = useMemo(() => new CustomersApi(admin), [admin]);
  const geo = useMemo(() => new AdministrativeGeoClient(admin), [admin]);
  const toast = useToast();

  const [formMode, setFormMode] = useState<"closed" | "create" | "edit">("closed");
  const [editingAddress, setEditingAddress] = useState<CustomerAddress | null>(null);
  const [deletingAddress, setDeletingAddress] = useState<CustomerAddress | null>(null);
  const [draft, setDraft] = useState<CustomerAddressDraft>(() =>
    emptyDraft(customerFullName, customerPhoneE164)
  );
  const [fieldErrors, setFieldErrors] = useState<AddressFormErrors>({});
  const [serverError, setServerError] = useState<unknown>();
  const [pending, setPending] = useState(false);
  const busy = useRef(false);

  const formOpen = canEdit && formMode !== "closed";

  // Only load public province/ward catalogs when an authorized editor opens the address modal.
  // Guarantees 0 geo requests for `customers.read`-only users and 0 unused calls on overview.
  const provincesQuery = useQuery({
    queryKey: adminGeoProvincesKey,
    queryFn: ({ signal }) => geo.listProvinces(signal),
    enabled: formOpen,
    staleTime: (query) =>
      (query.state.data?.items?.length ?? 0) > 0 ? 5 * 60_000 : 0,
    refetchOnWindowFocus: false
  });

  const geoNotReady = isAdministrativeDataNotReady(provincesQuery.error);
  const validSelectedProvince = PROVINCE_CODE_PATTERN.test(draft.provinceCode);
  const provinces = useMemo(() => provincesQuery.data?.items ?? [], [provincesQuery.data]);
  const provincesEmpty = provincesQuery.isSuccess && provinces.length === 0;
  // Only fetch active wards when the selected province is present in the loaded active province catalog;
  // prevents spurious 404 requests when editing an inactive historical province (`isLocationActive = false`).
  const selectedProvinceActive =
    provincesQuery.isSuccess && provinces.some((p) => p.code === draft.provinceCode);

  const wardsQuery = useQuery({
    queryKey: adminGeoWardsKey(draft.provinceCode),
    queryFn: ({ signal }) => geo.listWards(draft.provinceCode, signal),
    enabled: formOpen && !geoNotReady && validSelectedProvince && selectedProvinceActive,
    staleTime: (query) =>
      (query.state.data?.items?.length ?? 0) > 0 ? 5 * 60_000 : 0,
    refetchOnWindowFocus: false
  });

  const wardsNotReady = isAdministrativeDataNotReady(wardsQuery.error);
  const adminDataUnavailable = geoNotReady || wardsNotReady;
  const wardsLoading = wardsQuery.isLoading;

  // Defense-in-depth race condition guard: only accept ward items whose `provinceCode` strictly matches `draft.provinceCode`.
  const matchedWardsData =
    wardsQuery.data && wardsQuery.data.provinceCode === draft.provinceCode
      ? wardsQuery.data
      : undefined;
  const wards = useMemo(
    () => selectWardsForProvince(wardsQuery.data, draft.provinceCode),
    [wardsQuery.data, draft.provinceCode]
  );
  const wardsEmptyForProvince = Boolean(
    validSelectedProvince &&
      selectedProvinceActive &&
      matchedWardsData &&
      matchedWardsData.items.length === 0
  );

  // Preserve historical province/ward display cleanly when editing an inactive location.
  const historicalProvinceFallback = useMemo(
    () =>
      editingAddress &&
      draft.provinceCode === editingAddress.provinceCode &&
      !provinces.some((p) => p.code === editingAddress.provinceCode)
        ? {
            code: editingAddress.provinceCode,
            name: `${editingAddress.provinceName} (địa giới cũ)`
          }
        : null,
    [editingAddress, draft.provinceCode, provinces]
  );

  const historicalWardFallback = useMemo(
    () =>
      editingAddress &&
      editingAddress.wardCode &&
      draft.provinceCode === editingAddress.provinceCode &&
      draft.wardCode === editingAddress.wardCode &&
      !wards.some((w) => w.code === editingAddress.wardCode)
        ? {
            code: editingAddress.wardCode,
            name: `${editingAddress.wardName ?? editingAddress.wardCode} (địa giới cũ)`
          }
        : null,
    [editingAddress, draft.provinceCode, draft.wardCode, wards]
  );

  const provinceOptions = useMemo<SelectOption[]>(() => {
    const opts: SelectOption[] = [
      {
        value: "",
        label: provincesEmpty ? "Chưa có Tỉnh / Thành phố" : "Chọn Tỉnh / Thành phố"
      }
    ];
    if (historicalProvinceFallback) {
      opts.push({
        value: historicalProvinceFallback.code,
        label: historicalProvinceFallback.name,
        keywords: historicalProvinceFallback.code
      });
    }
    for (const p of provinces) {
      opts.push({
        value: p.code,
        label: p.name,
        keywords: p.code
      });
    }
    return opts;
  }, [provinces, provincesEmpty, historicalProvinceFallback]);

  const wardOptions = useMemo<SelectOption[]>(() => {
    const emptyLabel = !validSelectedProvince
      ? "Chọn Tỉnh/Thành phố trước"
      : wardsLoading
        ? "Đang tải Phường/Xã…"
        : wardsEmptyForProvince
          ? "Tỉnh chưa có danh mục Phường/Xã"
          : "Chọn Phường / Xã";
    const opts: SelectOption[] = [{ value: "", label: emptyLabel }];
    if (historicalWardFallback) {
      opts.push({
        value: historicalWardFallback.code,
        label: historicalWardFallback.name,
        keywords: historicalWardFallback.code
      });
    }
    for (const w of wards) {
      opts.push({
        value: w.code,
        label: w.name,
        keywords: w.code
      });
    }
    return opts;
  }, [
    validSelectedProvince,
    wardsLoading,
    wardsEmptyForProvince,
    historicalWardFallback,
    wards
  ]);

  const showWardTextFallback =
    wardsEmptyForProvince ||
    Boolean(
      editingAddress &&
        (!editingAddress.isLocationActive ||
          (!editingAddress.wardCode && editingAddress.wardNameText))
    );

  function openCreate() {
    setFormMode("create");
    setEditingAddress(null);
    setDraft(emptyDraft(customerFullName, customerPhoneE164));
    setFieldErrors({});
    setServerError(undefined);
  }

  function openEdit(addr: CustomerAddress) {
    setFormMode("edit");
    setEditingAddress(addr);
    setDraft(draftFromAddress(addr));
    setFieldErrors({});
    setServerError(undefined);
  }

  function closeForm() {
    if (pending) return;
    setFormMode("closed");
    setEditingAddress(null);
    setFieldErrors({});
    setServerError(undefined);
  }

  async function handleSave(event: React.FormEvent) {
    event.preventDefault();
    if (busy.current) return;
    setServerError(undefined);

    if (formMode === "create") {
      const { payload, errors } = buildCreateAddressPayload(draft, rowVersion);
      if (errors || !payload) {
        setFieldErrors(errors ?? {});
        return;
      }
      setFieldErrors({});
      busy.current = true;
      setPending(true);
      try {
        await api.createAddress(customerId, payload);
        setFormMode("closed");
        setEditingAddress(null);
        toast.success("Đã thêm địa chỉ giao hàng mới");
        await onMutated();
      } catch (error) {
        if (isConcurrencyConflict(error)) onConflict();
        setServerError(error);
      } finally {
        busy.current = false;
        setPending(false);
      }
      return;
    }

    if (formMode === "edit" && editingAddress) {
      const { payload, errors } = buildPatchAddressPayload(editingAddress, draft, rowVersion);
      if (errors || !payload) {
        setFieldErrors(errors ?? {});
        return;
      }
      const mutableKeys = Object.keys(payload).filter((k) => k !== "rowVersion");
      if (mutableKeys.length === 0) {
        toast.info("Chưa có thay đổi nào để lưu");
        setFormMode("closed");
        setEditingAddress(null);
        return;
      }
      setFieldErrors({});
      busy.current = true;
      setPending(true);
      try {
        await api.patchAddress(customerId, editingAddress.id, payload);
        setFormMode("closed");
        setEditingAddress(null);
        toast.success("Đã cập nhật địa chỉ giao hàng");
        await onMutated();
      } catch (error) {
        if (isConcurrencyConflict(error)) onConflict();
        setServerError(error);
      } finally {
        busy.current = false;
        setPending(false);
      }
    }
  }

  async function handleSetDefault(addr: CustomerAddress) {
    if (busy.current) return;
    setServerError(undefined);
    busy.current = true;
    setPending(true);
    try {
      await api.patchAddress(customerId, addr.id, { isDefault: true, rowVersion });
      toast.success(
        "Đã cập nhật địa chỉ mặc định",
        addr.label ?? addr.receiverName
      );
      await onMutated();
    } catch (error) {
      if (isConcurrencyConflict(error)) onConflict();
      setServerError(error);
    } finally {
      busy.current = false;
      setPending(false);
    }
  }

  async function confirmDelete() {
    if (busy.current || !deletingAddress) return;
    const target = deletingAddress;
    setServerError(undefined);
    busy.current = true;
    setPending(true);
    try {
      await api.deleteAddress(customerId, target.id, rowVersion);
      if (editingAddress?.id === target.id) {
        setFormMode("closed");
        setEditingAddress(null);
      }
      setDeletingAddress(null);
      toast.success("Đã xóa địa chỉ khỏi sổ địa chỉ khách hàng");
      await onMutated();
    } catch (error) {
      if (isConcurrencyConflict(error)) onConflict();
      setServerError(error);
      setDeletingAddress(null);
    } finally {
      busy.current = false;
      setPending(false);
    }
  }

  const deletingLocation = deletingAddress
    ? [
        deletingAddress.addressLine,
        deletingAddress.wardName ?? deletingAddress.wardNameText ?? "",
        deletingAddress.provinceName
      ]
        .filter(Boolean)
        .join(", ")
    : "";

  return (
    <div className="min-w-0 space-y-4">
      <SectionCard>
        <SectionCardHeader>
          <div className="min-w-0">
            <h2 className="text-[15px] font-semibold text-[var(--fg)]">
              Sổ địa chỉ giao hàng ({addresses.length})
            </h2>
            <p className="text-xs text-[var(--muted)]">
              Dùng chuẩn địa giới hành chính Tỉnh/Thành phố và Phường/Xã của hệ thống.
            </p>
          </div>
          {canEdit && (
            <Button variant="primary" size="sm" onClick={openCreate}>
              <Plus size={14} aria-hidden="true" />
              <span>Thêm địa chỉ mới</span>
            </Button>
          )}
        </SectionCardHeader>

        <SectionCardBody className="space-y-3">
          {!formOpen && <FormErrorBanner error={serverError} />}

          {addresses.length === 0 ? (
            <EmptyState
              icon={<MapPin size={22} aria-hidden="true" />}
              title="Chưa có địa chỉ giao hàng"
              description="Khách hàng này chưa lưu địa chỉ giao hàng nào trong sổ địa chỉ."
              action={
                canEdit ? (
                  <Button variant="outline" size="sm" onClick={openCreate}>
                    <Plus size={14} aria-hidden="true" />
                    <span>Thêm địa chỉ đầu tiên</span>
                  </Button>
                ) : undefined
              }
            />
          ) : (
            <ul className="space-y-3" aria-label="Danh sách địa chỉ khách hàng">
              {addresses.map((addr) => {
                const wardDisplay = addr.wardName ?? addr.wardNameText ?? "";
                const fullLocation = [addr.addressLine, wardDisplay, addr.provinceName]
                  .filter(Boolean)
                  .join(", ");
                const localReceiverPhone = toLocalPhone(addr.receiverPhone);

                return (
                  <li
                    key={addr.id}
                    className="rounded-[var(--radius)] border border-[var(--border)] bg-[var(--bg)] p-3.5 transition-colors hover:border-[var(--primary-border)]"
                  >
                    <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                      <div className="min-w-0 flex-1 space-y-1.5">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <strong className="text-[14px] font-semibold text-[var(--fg)]">
                            {addr.label ?? "Địa chỉ giao hàng"}
                          </strong>
                          {addr.isDefault && <Badge tone="ok" showDot>Mặc định</Badge>}
                          {!addr.isLocationActive && (
                            <Badge tone="warn">Địa giới cũ (ngừng hoạt động)</Badge>
                          )}
                        </div>

                        <div className="flex flex-wrap items-center gap-2 text-[13px] text-[var(--fg-2)]">
                          <span className="font-medium text-[var(--fg)]">{addr.receiverName}</span>
                          {localReceiverPhone ? (
                            <CopyableText
                              variant="code-badge"
                              size="xs"
                              value={localReceiverPhone}
                              displayText={formatPhoneDisplay(addr.receiverPhone)}
                              label="SĐT người nhận"
                            />
                          ) : (
                            <span>{formatPhoneDisplay(addr.receiverPhone)}</span>
                          )}
                        </div>

                        <div className="text-[13px] text-[var(--fg-2)]">
                          <CopyableText
                            variant="inline-hover"
                            value={fullLocation}
                            label="địa chỉ giao hàng"
                            textClassName="whitespace-normal break-words"
                          />
                        </div>
                      </div>

                      {canEdit && (
                        <div className="flex shrink-0 flex-wrap items-center gap-1.5">
                          <Button
                            variant="outline"
                            size="sm"
                            disabled={pending}
                            onClick={() => openEdit(addr)}
                          >
                            <Pencil size={13} aria-hidden="true" />
                            <span>Sửa</span>
                          </Button>

                          {!addr.isDefault && (
                            <Button
                              variant="outline"
                              size="sm"
                              disabled={pending}
                              onClick={() => void handleSetDefault(addr)}
                            >
                              <Star size={13} aria-hidden="true" />
                              <span>Đặt mặc định</span>
                            </Button>
                          )}

                          <Button
                            variant="ghost"
                            size="sm"
                            disabled={pending}
                            aria-label={`Xóa địa chỉ ${addr.label ?? addr.receiverName}`}
                            onClick={() => setDeletingAddress(addr)}
                          >
                            <Trash2 size={13} aria-hidden="true" className="text-[var(--bad-fg)]" />
                            <span className="text-[var(--bad-fg)]">Xóa</span>
                          </Button>
                        </div>
                      )}
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </SectionCardBody>
      </SectionCard>

      <Modal
        open={formOpen}
        onOpenChange={(nextOpen) => {
          if (!nextOpen) closeForm();
        }}
        size="xl"
        title={formMode === "create" ? "Thêm địa chỉ giao hàng mới" : "Chỉnh sửa địa chỉ giao hàng"}
        subtitle="Chọn Tỉnh/Thành phố và Phường/Xã theo chuẩn địa giới hành chính hệ thống."
        footer={
          <>
            <Button variant="outline" size="md" disabled={pending} onClick={closeForm}>
              Hủy
            </Button>
            <Button
              type="submit"
              form="customer-address-form"
              variant="primary"
              size="md"
              disabled={
                pending || (formMode === "create" && (adminDataUnavailable || provincesEmpty))
              }
            >
              {pending && <Loader2 size={14} aria-hidden="true" className="animate-spin" />}
              <span>
                {pending
                  ? "Đang lưu…"
                  : formMode === "create"
                    ? "Lưu địa chỉ"
                    : "Cập nhật địa chỉ"}
              </span>
            </Button>
          </>
        }
      >
        <form
          id="customer-address-form"
          onSubmit={(event) => void handleSave(event)}
          noValidate
          className="min-w-0 space-y-4"
        >
          {adminDataUnavailable && (
            <Alert
              tone="warn"
              role="alert"
              title="Danh mục địa giới hành chính chưa sẵn sàng"
              description={
                formMode === "edit"
                  ? "Hệ thống chưa được nạp danh mục Tỉnh/Thành phố và Phường/Xã. Bạn vẫn có thể sửa tên, SĐT hoặc số nhà nếu giữ nguyên địa giới hiện tại."
                  : "Hệ thống chưa được nạp danh mục Tỉnh/Thành phố và Phường/Xã. Vui lòng nạp dữ liệu địa giới hành chính trong mục Cài đặt trước khi thêm địa chỉ mới."
              }
              action={
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => {
                    void provincesQuery.refetch();
                    if (validSelectedProvince && selectedProvinceActive) {
                      void wardsQuery.refetch();
                    }
                  }}
                >
                  Kiểm tra lại
                </Button>
              }
            />
          )}

          {!adminDataUnavailable && provincesQuery.isError && (
            <FormErrorBanner
              error={provincesQuery.error}
              onReload={() => void provincesQuery.refetch()}
              reloadLabel="Tải lại Tỉnh/TP"
            />
          )}

          {!adminDataUnavailable && wardsQuery.isError && (
            <FormErrorBanner
              error={wardsQuery.error}
              onReload={() => void wardsQuery.refetch()}
              reloadLabel="Tải lại Phường/Xã"
            />
          )}

          {!adminDataUnavailable && provincesEmpty && (
            <Alert
              tone="warn"
              role="status"
              title="Chưa có Tỉnh/Thành phố đang hoạt động"
              description="Danh mục địa giới hành chính hiện chưa có Tỉnh/Thành phố khả dụng."
              action={
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => void provincesQuery.refetch()}
                >
                  Tải lại Tỉnh/TP
                </Button>
              }
            />
          )}

          <FormErrorBanner error={serverError} />

          <div className="grid min-w-0 grid-cols-1 gap-4 sm:grid-cols-2">
            <FormField
              id="addr-label"
              label="Nhãn địa chỉ (tùy chọn)"
              error={fieldErrors.label}
            >
              <Input
                id="addr-label"
                type="text"
                maxLength={80}
                disabled={pending}
                invalid={Boolean(fieldErrors.label)}
                value={draft.label}
                onChange={(e) => setDraft((prev) => ({ ...prev, label: e.target.value }))}
                placeholder="Nhà riêng, Văn phòng, Quà biếu…"
              />
            </FormField>

            <FormField
              id="addr-receiver-name"
              label="Tên người nhận"
              required
              error={fieldErrors.receiverName}
            >
              <Input
                id="addr-receiver-name"
                type="text"
                maxLength={150}
                required
                disabled={pending}
                invalid={Boolean(fieldErrors.receiverName)}
                value={draft.receiverName}
                onChange={(e) => setDraft((prev) => ({ ...prev, receiverName: e.target.value }))}
              />
            </FormField>

            <FormField
              id="addr-receiver-phone"
              label="SĐT người nhận"
              required
              error={fieldErrors.receiverPhone}
            >
              <Input
                id="addr-receiver-phone"
                type="tel"
                maxLength={30}
                required
                disabled={pending}
                invalid={Boolean(fieldErrors.receiverPhone)}
                value={draft.receiverPhone}
                onChange={(e) => setDraft((prev) => ({ ...prev, receiverPhone: e.target.value }))}
                placeholder="0912 345 678"
              />
            </FormField>

            <FormField
              id="addr-province"
              label="Tỉnh / Thành phố"
              required
              error={fieldErrors.provinceCode}
            >
              {provincesQuery.isPending ? (
                <InlineLoading label="Đang tải Tỉnh/Thành phố…" className="justify-start py-1.5" />
              ) : (
                <Select
                  id="addr-province"
                  searchable="auto"
                  searchPlaceholder="Tìm Tỉnh / Thành phố…"
                  ariaLabel="Tỉnh / Thành phố"
                  disabled={
                    pending ||
                    adminDataUnavailable ||
                    (provincesEmpty && !historicalProvinceFallback)
                  }
                  invalid={Boolean(fieldErrors.provinceCode)}
                  value={draft.provinceCode}
                  options={provinceOptions}
                  onValueChange={(nextCode) => {
                    setDraft((prev) => ({
                      ...prev,
                      provinceCode: nextCode,
                      wardCode: "",
                      wardNameText: ""
                    }));
                  }}
                />
              )}
            </FormField>

            <FormField
              id="addr-ward"
              label="Phường / Xã"
              required
              hint={
                wardsEmptyForProvince
                  ? "Tỉnh/Thành phố này hiện chưa có phường/xã hoạt động trong danh mục — vui lòng nhập tên Phường/Xã dự phòng bên cạnh."
                  : undefined
              }
              error={fieldErrors.wardCode}
            >
              <Select
                id="addr-ward"
                searchable="auto"
                searchPlaceholder="Tìm Phường / Xã…"
                ariaLabel="Phường / Xã"
                disabled={
                  pending ||
                  adminDataUnavailable ||
                  !validSelectedProvince ||
                  wardsLoading
                }
                invalid={Boolean(fieldErrors.wardCode)}
                value={draft.wardCode}
                options={wardOptions}
                onValueChange={(nextWard) => {
                  setDraft((prev) => ({
                    ...prev,
                    wardCode: nextWard,
                    wardNameText: nextWard ? "" : prev.wardNameText
                  }));
                }}
              />
            </FormField>

            {showWardTextFallback && (
              <FormField
                id="addr-ward-text"
                label="Tên Phường / Xã nhập tay (dự phòng)"
                error={fieldErrors.wardNameText}
              >
                <Input
                  id="addr-ward-text"
                  type="text"
                  maxLength={150}
                  disabled={pending || Boolean(draft.wardCode)}
                  invalid={Boolean(fieldErrors.wardNameText)}
                  value={draft.wardNameText}
                  onChange={(e) =>
                    setDraft((prev) => ({ ...prev, wardNameText: e.target.value }))
                  }
                  placeholder="Chỉ dùng khi tỉnh chưa có danh mục phường/xã"
                />
              </FormField>
            )}
          </div>

          <FormField
            id="addr-line"
            label="Số nhà, tên đường / thôn xóm"
            required
            error={fieldErrors.addressLine}
          >
            <Input
              id="addr-line"
              type="text"
              maxLength={255}
              required
              disabled={pending}
              invalid={Boolean(fieldErrors.addressLine)}
              value={draft.addressLine}
              onChange={(e) => setDraft((prev) => ({ ...prev, addressLine: e.target.value }))}
              placeholder="Số 12 ngõ 45 phố Tràng Tiền…"
            />
          </FormField>

          <CheckboxField
            id="addr-is-default"
            label="Đặt làm địa chỉ giao hàng mặc định"
            checked={draft.isDefault}
            disabled={pending}
            onChange={(checked) => setDraft((prev) => ({ ...prev, isDefault: checked }))}
          />
        </form>
      </Modal>

      <ConfirmDialog
        open={Boolean(deletingAddress)}
        onOpenChange={(nextOpen) => {
          if (!nextOpen && !pending) setDeletingAddress(null);
        }}
        title="Xóa địa chỉ giao hàng này?"
        description={
          <>
            Địa chỉ <strong className="text-[var(--fg)]">{deletingLocation}</strong> sẽ bị xóa
            khỏi sổ địa chỉ của khách hàng này. Các đơn hàng cũ đã đặt không bị ảnh hưởng.
          </>
        }
        confirmLabel="Xóa địa chỉ"
        tone="danger"
        busy={pending}
        onConfirm={() => void confirmDelete()}
      />
    </div>
  );
}
