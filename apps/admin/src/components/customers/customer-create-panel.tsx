"use client";

import { useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useQuery } from "@tanstack/react-query";
import { Loader2, UserPlus } from "lucide-react";
import { CustomersApi, customerTagsKey, customersRootKey } from "../../lib/customers-api";
import {
  acquisitionSourceLabels,
  acquisitionSources,
  buildCreateCustomerPayload,
  contactStatusLabels,
  customerGroupLabels,
  customerGroups,
  writableContactStatuses,
  type CreateCustomerDraft,
  type CustomerAcquisitionSource,
  type CustomerFormErrors,
  type CustomerGroup,
  type WritableContactStatus
} from "../../lib/customers-forms";
import { useProductNavigationGuard } from "../products/product-navigation";
import { useAdmin } from "../providers";
import {
  Alert,
  Button,
  CheckboxField,
  FormErrorBanner,
  FormField,
  Input,
  PageHeader,
  SectionCard,
  SectionCardBody,
  SectionCardFooter,
  SectionCardHeader,
  Select,
  Textarea,
  buttonClassName,
  useToast,
  type SelectOption
} from "../ui/index";
import { DuplicatePhoneLink, TagChip } from "./customer-badges";

const initialDraft: CreateCustomerDraft = {
  fullName: "",
  phone: "",
  zaloName: "",
  email: "",
  customerGroup: "retail",
  isVip: false,
  acquisitionSource: "zalo_personal",
  contactStatus: "active",
  hadLegacyPurchase: false,
  noteSummary: "",
  tagIds: []
};

const GROUP_OPTIONS: readonly SelectOption[] = customerGroups.map((g) => ({
  value: g,
  label: customerGroupLabels[g]
}));

const SOURCE_OPTIONS: readonly SelectOption[] = acquisitionSources.map((s) => ({
  value: s,
  label: acquisitionSourceLabels[s]
}));

const STATUS_OPTIONS: readonly SelectOption[] = writableContactStatuses.map((s) => ({
  value: s,
  label: contactStatusLabels[s]
}));

export function CustomerCreatePanel() {
  const { api: admin, queries } = useAdmin();
  const api = useMemo(() => new CustomersApi(admin), [admin]);
  const router = useRouter();
  const toast = useToast();

  const [draft, setDraft] = useState<CreateCustomerDraft>(initialDraft);
  const [fieldErrors, setFieldErrors] = useState<CustomerFormErrors>({});
  const [serverError, setServerError] = useState<unknown>();
  const [pending, setPending] = useState(false);
  const busy = useRef(false);

  const dirty = useMemo(() => JSON.stringify(draft) !== JSON.stringify(initialDraft), [draft]);
  useProductNavigationGuard(dirty, pending);

  // Page is strictly gated by `customers.write` in CustomersModuleLayout / CustomersScreen.
  const tagsQuery = useQuery({
    queryKey: customerTagsKey,
    queryFn: ({ signal }) => api.listTags(signal),
    staleTime: 5 * 60_000,
    refetchOnWindowFocus: false
  });

  function toggleTag(id: string) {
    setDraft((prev) => ({
      ...prev,
      tagIds: prev.tagIds.includes(id)
        ? prev.tagIds.filter((x) => x !== id)
        : [...prev.tagIds, id]
    }));
  }

  async function handleSubmit(event: React.FormEvent) {
    event.preventDefault();
    if (busy.current) return;
    setServerError(undefined);
    const { payload, errors } = buildCreateCustomerPayload(draft);
    if (errors || !payload) {
      setFieldErrors(errors ?? {});
      return;
    }
    setFieldErrors({});
    busy.current = true;
    setPending(true);
    try {
      const created = await api.createCustomer(payload);
      await queries.invalidateQueries({ queryKey: customersRootKey });
      toast.success("Đã tạo hồ sơ khách hàng mới", `${created.fullName} (${created.code})`);
      router.push(`/customers/${created.id}`);
    } catch (error) {
      setServerError(error);
    } finally {
      busy.current = false;
      setPending(false);
    }
  }

  return (
    <div className="min-w-0 space-y-5">
      <PageHeader
        backHref="/customers"
        backLabel="Quay lại danh sách khách hàng"
        title="Tạo hồ sơ khách hàng mới"
        description="Bắt buộc có họ tên và ít nhất một thông tin liên hệ (số điện thoại di động VN hoặc tên Zalo)."
      />

      <form onSubmit={(event) => void handleSubmit(event)} noValidate className="min-w-0 space-y-4">
        <FormErrorBanner error={serverError} />
        <DuplicatePhoneLink error={serverError} />
        {fieldErrors.contact && (
          <Alert tone="bad" role="alert">
            {fieldErrors.contact}
          </Alert>
        )}

        <SectionCard>
          <SectionCardHeader>
            <div>
              <h2 className="text-[15px] font-semibold text-[var(--fg)]">
                Thông tin định danh &amp; liên hệ
              </h2>
              <p className="text-xs text-[var(--muted)]">
                Số điện thoại tự chuẩn hóa về định dạng +84xxxxxxxxx; để trống nếu khách chỉ liên hệ qua Zalo.
              </p>
            </div>
          </SectionCardHeader>

          <SectionCardBody className="space-y-4">
            <div className="grid min-w-0 grid-cols-1 gap-4 md:grid-cols-2">
              <FormField
                id="create-full-name"
                label="Họ tên khách hàng"
                required
                error={fieldErrors.fullName}
              >
                <Input
                  id="create-full-name"
                  type="text"
                  maxLength={150}
                  required
                  disabled={pending}
                  invalid={Boolean(fieldErrors.fullName)}
                  value={draft.fullName}
                  onChange={(e) => setDraft((prev) => ({ ...prev, fullName: e.target.value }))}
                  placeholder="Ví dụ: Nguyễn Minh Quân"
                />
              </FormField>

              <FormField
                id="create-phone"
                label="Số điện thoại di động VN"
                hint="Đầu số 03/05/07/08/09 (10 số) hoặc +84."
                error={fieldErrors.phone}
              >
                <Input
                  id="create-phone"
                  type="tel"
                  maxLength={30}
                  disabled={pending}
                  invalid={Boolean(fieldErrors.phone)}
                  value={draft.phone}
                  onChange={(e) => setDraft((prev) => ({ ...prev, phone: e.target.value }))}
                  placeholder="0912 345 678 hoặc +84912345678"
                />
              </FormField>

              <FormField
                id="create-zalo-name"
                label="Tên Zalo"
                error={fieldErrors.zaloName}
              >
                <Input
                  id="create-zalo-name"
                  type="text"
                  maxLength={150}
                  disabled={pending}
                  invalid={Boolean(fieldErrors.zaloName)}
                  value={draft.zaloName}
                  onChange={(e) => setDraft((prev) => ({ ...prev, zaloName: e.target.value }))}
                  placeholder="Tên hiển thị trên Zalo"
                />
              </FormField>

              <FormField
                id="create-email"
                label="Email"
                error={fieldErrors.email}
              >
                <Input
                  id="create-email"
                  type="email"
                  maxLength={254}
                  disabled={pending}
                  invalid={Boolean(fieldErrors.email)}
                  value={draft.email}
                  onChange={(e) => setDraft((prev) => ({ ...prev, email: e.target.value }))}
                  placeholder="khachhang@example.com"
                />
              </FormField>
            </div>
          </SectionCardBody>
        </SectionCard>

        <SectionCard>
          <SectionCardHeader>
            <div>
              <h2 className="text-[15px] font-semibold text-[var(--fg)]">
                Phân nhóm, nguồn tiếp cận &amp; ghi chú
              </h2>
            </div>
          </SectionCardHeader>

          <SectionCardBody className="space-y-4">
            <div className="grid min-w-0 grid-cols-1 gap-4 md:grid-cols-3">
              <FormField id="create-group" label="Nhóm khách hàng">
                <Select
                  id="create-group"
                  searchable={false}
                  disabled={pending}
                  ariaLabel="Nhóm khách hàng"
                  value={draft.customerGroup}
                  options={GROUP_OPTIONS}
                  onValueChange={(next) =>
                    setDraft((prev) => ({ ...prev, customerGroup: next as CustomerGroup }))
                  }
                />
              </FormField>

              <FormField id="create-source" label="Nguồn tiếp cận">
                <Select
                  id="create-source"
                  searchable="auto"
                  disabled={pending}
                  ariaLabel="Nguồn tiếp cận"
                  value={draft.acquisitionSource}
                  options={SOURCE_OPTIONS}
                  onValueChange={(next) =>
                    setDraft((prev) => ({
                      ...prev,
                      acquisitionSource: next as CustomerAcquisitionSource
                    }))
                  }
                />
              </FormField>

              <FormField id="create-contact-status" label="Trạng thái liên hệ">
                <Select
                  id="create-contact-status"
                  searchable={false}
                  disabled={pending}
                  ariaLabel="Trạng thái liên hệ"
                  value={draft.contactStatus}
                  options={STATUS_OPTIONS}
                  onValueChange={(next) =>
                    setDraft((prev) => ({
                      ...prev,
                      contactStatus: next as WritableContactStatus
                    }))
                  }
                />
              </FormField>
            </div>

            <div className="grid min-w-0 grid-cols-1 gap-3 rounded-[var(--radius)] border border-[var(--border-soft)] bg-[var(--canvas)] p-3.5 sm:grid-cols-2">
              <CheckboxField
                id="create-is-vip"
                label="Khách hàng VIP"
                description="Đánh dấu ưu tiên chăm sóc và nhận diện nhanh trong CRM."
                checked={draft.isVip}
                disabled={pending}
                onChange={(checked) => setDraft((prev) => ({ ...prev, isVip: checked }))}
              />
              <CheckboxField
                id="create-legacy-purchase"
                label="Đã từng mua hàng trước hệ thống"
                description="Ghi nhận khách cũ đã phát sinh giao dịch ngoài hệ thống."
                checked={draft.hadLegacyPurchase}
                disabled={pending}
                onChange={(checked) =>
                  setDraft((prev) => ({ ...prev, hadLegacyPurchase: checked }))
                }
              />
            </div>

            <FormField
              id="create-note-summary"
              label="Ghi chú tóm tắt"
              error={fieldErrors.noteSummary}
            >
              <Textarea
                id="create-note-summary"
                rows={3}
                maxLength={2000}
                disabled={pending}
                invalid={Boolean(fieldErrors.noteSummary)}
                value={draft.noteSummary}
                onChange={(e) => setDraft((prev) => ({ ...prev, noteSummary: e.target.value }))}
                placeholder="Gu trà, dòng ấm yêu thích, lưu ý giao hàng…"
              />
            </FormField>

            {(tagsQuery.data?.length ?? 0) > 0 && (
              <fieldset className="min-w-0 space-y-2">
                <legend className="text-[13px] font-medium text-[var(--fg)]">
                  Gắn nhãn ban đầu
                </legend>
                <div className="flex flex-wrap gap-2">
                  {(tagsQuery.data ?? []).map((tag) => {
                    const selected = draft.tagIds.includes(tag.id);
                    return (
                      <label
                        key={tag.id}
                        className={`inline-flex cursor-pointer items-center gap-2 rounded-[var(--radius)] border px-2.5 py-1.5 transition-colors ${
                          selected
                            ? "border-[var(--primary)] bg-[var(--primary-soft)]/50"
                            : "border-[var(--border)] bg-[var(--bg)] hover:bg-[var(--canvas)]"
                        }`}
                      >
                        <input
                          type="checkbox"
                          disabled={pending}
                          checked={selected}
                          onChange={() => toggleTag(tag.id)}
                          className="h-3.5 w-3.5 rounded border-[var(--border)] accent-[#208368]"
                        />
                        <TagChip tag={tag} />
                      </label>
                    );
                  })}
                </div>
              </fieldset>
            )}
          </SectionCardBody>

          <SectionCardFooter>
            <Link
              className={buttonClassName({ variant: "outline", size: "md" })}
              href="/customers"
            >
              Hủy
            </Link>
            <Button type="submit" variant="primary" size="md" disabled={pending}>
              {pending ? (
                <Loader2 size={15} aria-hidden="true" className="animate-spin" />
              ) : (
                <UserPlus size={15} aria-hidden="true" />
              )}
              <span>{pending ? "Đang tạo hồ sơ…" : "Tạo khách hàng"}</span>
            </Button>
          </SectionCardFooter>
        </SectionCard>
      </form>
    </div>
  );
}
