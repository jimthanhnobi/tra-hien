"use client";

import { useEffect, useMemo, useState, type FormEvent } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Clock, Loader2, MapPin, MessageCircle, Phone, Save, Store } from "lucide-react";
import { isConcurrencyConflict, type Auth } from "../../lib/api";
import {
  SITE_FIELDS,
  SettingsApi,
  buildSiteValues,
  normalizeSiteDraft,
  siteDraftFrom,
  siteSettingsKey,
  validateSiteDraft,
  type SettingsGroup,
  type SiteDraft,
  type SiteField
} from "../../lib/settings-api";
import { useAdmin } from "../providers";
import { StatusPage } from "../shell/status-page";
import {
  Badge,
  Button,
  FormErrorBanner,
  FormField,
  PanelLoading,
  Input,
  PageHeader,
  SectionCard,
  SectionCardBody,
  SectionCardHeader,
  useToast
} from "../ui/index";

export function SettingsScreen({ user }: { user: Auth["user"] }) {
  if (!user.permissions.includes("settings.write")) return <StatusPage status={403} embedded />;
  return <SiteSettings />;
}

function SiteSettings() {
  const { api } = useAdmin();
  const settings = useMemo(() => new SettingsApi(api), [api]);
  const query = useQuery({
    queryKey: siteSettingsKey,
    queryFn: ({ signal }) => settings.getSite(signal),
    staleTime: 60_000,
    refetchOnWindowFocus: false
  });
  // The form stays on the version it was opened with; a background refetch never replaces typed text.
  const [opened, setOpened] = useState<SettingsGroup | null>(null);
  const current = opened ?? query.data ?? null;

  if (!current) {
    return (
      <div className="min-w-0 space-y-5">
        <SettingsHeader dirty={false} />
        {query.isError ? (
          <FormErrorBanner
            error={query.error}
            onReload={() => void query.refetch()}
            reloadLabel="Thử lại"
          />
        ) : (
          <PanelLoading label="Đang tải thông tin cửa hàng…" rows={6} />
        )}
      </div>
    );
  }

  return (
    <SiteForm
      key={current.version}
      group={current}
      settings={settings}
      onOpen={setOpened}
      reload={async () => {
        const result = await query.refetch({ throwOnError: true });
        if (result.data) setOpened(result.data);
      }}
    />
  );
}

function SettingsHeader({ dirty }: { dirty: boolean }) {
  return (
    <PageHeader
      title="Cài đặt chung"
      description="Thông tin cửa hàng dùng chung cho chân trang, trang liên hệ, nút gọi và Zalo, phiếu in đơn hàng."
      badge={dirty ? <Badge tone="warn">Chưa lưu</Badge> : undefined}
    />
  );
}

function SiteForm({
  group,
  settings,
  onOpen,
  reload
}: {
  group: SettingsGroup;
  settings: SettingsApi;
  onOpen: (group: SettingsGroup) => void;
  reload: () => Promise<void>;
}) {
  const cache = useQueryClient();
  const toast = useToast();
  const saved = useMemo(() => siteDraftFrom(group), [group]);
  const [draft, setDraft] = useState<SiteDraft>(saved);
  const [errors, setErrors] = useState<Partial<Record<SiteField, string>>>({});
  const normalized = normalizeSiteDraft(draft);
  const dirty = SITE_FIELDS.some((field) => normalized[field] !== saved[field]);

  useEffect(() => {
    if (!dirty) return;
    const warn = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);

  const save = useMutation({
    mutationFn: (next: SiteDraft) => settings.putSite(group.version, buildSiteValues(next, saved)),
    onSuccess: async (updated) => {
      await cache.cancelQueries({ queryKey: siteSettingsKey, exact: true });
      cache.setQueryData(siteSettingsKey, updated);
      onOpen(updated);
      toast.success("Đã lưu thông tin cửa hàng. Website cập nhật sau ít phút.");
    }
  });
  const refresh = useMutation({ mutationFn: reload });
  const busy = save.isPending || refresh.isPending;
  const conflict = isConcurrencyConflict(save.error);

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (busy || conflict || !dirty) return;
    const found = validateSiteDraft(normalized, saved);
    setErrors(found);
    setDraft(normalized);
    const firstInvalid = SITE_FIELDS.find((field) => found[field]);
    if (firstInvalid) {
      document.getElementById(`site-${firstInvalid}`)?.focus();
      return;
    }
    save.mutate(normalized);
  };

  const input = (field: SiteField, props: { placeholder: string; maxLength: number; inputMode?: "tel" | "url" }) => (
    <Input
      id={`site-${field}`}
      name={field}
      value={draft[field]}
      disabled={busy}
      invalid={Boolean(errors[field])}
      aria-describedby={`site-${field}-${errors[field] ? "error" : "hint"}`}
      onChange={(event) => {
        const value = event.target.value;
        setDraft((previous) => ({ ...previous, [field]: value }));
        setErrors((previous) => ({ ...previous, [field]: undefined }));
      }}
      {...props}
    />
  );

  return (
    <div className="min-w-0 space-y-5">
      <SettingsHeader dirty={dirty} />
      {(save.error || refresh.error) && (
        <FormErrorBanner
          error={refresh.error ?? save.error}
          onReload={conflict ? () => refresh.mutate() : undefined}
        />
      )}

      <div className="grid items-start gap-5 xl:grid-cols-[minmax(0,1fr)_340px]">
        <form noValidate onSubmit={submit} className="min-w-0 space-y-5">
          <SectionCard>
            <SectionCardHeader>
              <h2 className="text-[15px] font-semibold text-[var(--fg)]">Thông tin cửa hàng</h2>
            </SectionCardHeader>
            <SectionCardBody className="grid gap-4 md:grid-cols-2">
              <FormField
                id="site-name"
                label="Tên cửa hàng"
                hint="Hiện ở đầu trang, chân trang và phiếu in đơn hàng."
                error={errors.name}
              >
                {input("name", { placeholder: "Trà Tâm Giao", maxLength: 100 })}
              </FormField>
              <FormField
                id="site-hotline"
                label="Số điện thoại"
                hint="Khách bấm vào là gọi được ngay."
                error={errors.hotline}
              >
                {input("hotline", { placeholder: "VD: 0912 345 678", maxLength: 30, inputMode: "tel" })}
              </FormField>
              <FormField
                id="site-address"
                label="Địa chỉ"
                hint="Ghi đủ số nhà, đường, phường xã, tỉnh thành."
                error={errors.address}
                className="md:col-span-2"
              >
                {input("address", { placeholder: "Số nhà, đường, phường xã, tỉnh thành", maxLength: 300 })}
              </FormField>
              <FormField
                id="site-openingHours"
                label="Giờ làm việc"
                hint="Viết theo cách khách dễ đọc."
                error={errors.openingHours}
                className="md:col-span-2"
              >
                {input("openingHours", { placeholder: "VD: 8h–22h hằng ngày", maxLength: 100 })}
              </FormField>
            </SectionCardBody>
          </SectionCard>

          <SectionCard>
            <SectionCardHeader>
              <h2 className="text-[15px] font-semibold text-[var(--fg)]">Kênh liên hệ</h2>
            </SectionCardHeader>
            <SectionCardBody className="grid gap-4 md:grid-cols-2">
              <FormField
                id="site-zaloUrl"
                label="Zalo"
                hint="Nhập số Zalo hoặc đường dẫn. Số sẽ tự đổi thành đường dẫn khi lưu."
                error={errors.zaloUrl}
              >
                {input("zaloUrl", { placeholder: "VD: 0912345678", maxLength: 300 })}
              </FormField>
              <FormField
                id="site-facebookUrl"
                label="Facebook"
                hint="Đường dẫn trang Facebook của cửa hàng."
                error={errors.facebookUrl}
              >
                {input("facebookUrl", { placeholder: "VD: facebook.com/ten-trang", maxLength: 300, inputMode: "url" })}
              </FormField>
            </SectionCardBody>
          </SectionCard>

          <div className="sticky bottom-3 z-20 flex flex-wrap items-center justify-between gap-3 rounded-[var(--radius-card)] border border-[var(--border)] bg-[var(--bg)] px-4 py-2.5 shadow-[var(--shadow-xs)]">
            <p role="status" className="text-xs text-[var(--muted)]">
              {dirty ? "Có thay đổi chưa lưu" : "Ô để trống sẽ không hiện trên website"}
            </p>
            <div className="flex items-center gap-2">
              <Button
                variant="outline"
                size="md"
                disabled={busy || !dirty}
                onClick={() => {
                  setDraft(saved);
                  setErrors({});
                }}
              >
                Hoàn tác
              </Button>
              <Button type="submit" variant="primary" size="md" disabled={busy || conflict || !dirty}>
                {save.isPending ? (
                  <Loader2 size={14} aria-hidden="true" className="animate-spin" />
                ) : (
                  <Save size={14} aria-hidden="true" />
                )}
                <span>Lưu thay đổi</span>
              </Button>
            </div>
          </div>
        </form>

        <SitePreview draft={normalized} />
      </div>
    </div>
  );
}

function SitePreview({ draft }: { draft: SiteDraft }) {
  const channels = [draft.zaloUrl && "Zalo", draft.facebookUrl && "Facebook"].filter(Boolean).join(", ");
  const rows = [
    { icon: Phone, label: "Số điện thoại", value: draft.hotline },
    { icon: MapPin, label: "Địa chỉ", value: draft.address },
    { icon: Clock, label: "Giờ làm việc", value: draft.openingHours },
    { icon: MessageCircle, label: "Kênh liên hệ", value: channels }
  ];
  return (
    <aside aria-label="Khách sẽ thấy" className="xl:sticky xl:top-20">
      <SectionCard>
        <SectionCardHeader>
          <h2 className="text-[15px] font-semibold text-[var(--fg)]">Khách sẽ thấy</h2>
        </SectionCardHeader>
        <SectionCardBody className="space-y-3">
          <p className="flex items-center gap-2 text-sm font-semibold text-[var(--fg)]">
            <Store size={15} aria-hidden="true" className="text-[var(--primary)]" />
            {draft.name || "Trà Tâm Giao"}
          </p>
          <dl className="space-y-2.5">
            {rows.map(({ icon: Icon, label, value }) => (
              <div key={label} className="flex items-start gap-2 text-[13px]">
                <Icon size={15} aria-hidden="true" className="mt-0.5 shrink-0 text-[var(--muted)]" />
                <dt className="sr-only">{label}</dt>
                <dd className="min-w-0 break-words text-[var(--fg-2)]">
                  {value || <span className="text-[var(--muted)]">Chưa có {label.toLowerCase()}</span>}
                </dd>
              </div>
            ))}
          </dl>
        </SectionCardBody>
      </SectionCard>
    </aside>
  );
}
