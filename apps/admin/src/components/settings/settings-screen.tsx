"use client";

import { useEffect, useId, useMemo, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Loader2, Save } from "lucide-react";
import { isConcurrencyConflict, type Auth } from "../../lib/api";
import { SettingsApi, settingsKey, type SettingsGroup, type SettingsValue } from "../../lib/settings-api";
import {
  changedFields,
  fieldId,
  parseSettings,
  rebaseDraft,
  savedText,
  savedValue,
  settingSections,
  type Edits,
  type FieldValue,
  type SettingField,
  type SettingSection,
  type SettingsDraft
} from "../../lib/settings-forms";
import { AssetField } from "../content/editor-tools";
import { useProductNavigationGuard } from "../products/product-navigation";
import { useAdmin } from "../providers";
import { StatusPage } from "../shell/status-page";
import {
  Alert,
  Button,
  ConfirmDialog,
  FormErrorBanner,
  FormField,
  InlineLoading,
  Input,
  PageHeader,
  SectionCard,
  SectionCardBody,
  SectionCardHeader,
  SegmentedTabs,
  Select,
  SwitchField,
  Textarea,
  useToast
} from "../ui/index";

const NO_EDITS: Edits = {};
const VOUCHER_TYPES = [
  { value: "fixed", label: "Giảm số tiền cố định" },
  { value: "percent", label: "Giảm theo phần trăm" }
];

export function SettingsScreen({ user }: { user: Auth["user"] }) {
  // Permission guard before any query: no settings request without the permission.
  if (!user.permissions.includes("settings.write")) return <StatusPage status={403} embedded />;
  return <SettingsWorkspace canReadCatalog={user.permissions.includes("catalog.read")} />;
}

function SettingsWorkspace({ canReadCatalog }: { canReadCatalog: boolean }) {
  const [active, setActive] = useState(settingSections[0]!.group);
  // Drafts live here, so moving between tabs never drops what was typed.
  const [drafts, setDrafts] = useState<Readonly<Record<string, SettingsDraft | undefined>>>({});
  const [saving, setSaving] = useState(false);
  const isDirty = (item: SettingSection) => {
    const draft = drafts[item.group];
    return draft !== undefined && changedFields(item, draft.base.values, draft.edits).length > 0;
  };
  useProductNavigationGuard(settingSections.some(isDirty), saving);
  const section = settingSections.find(item => item.group === active)!;

  return (
    <div className="min-w-0 space-y-4">
      <PageHeader
        title="Cài đặt"
        description="Thông tin cửa hàng và quy tắc bán hàng. Thay đổi có hiệu lực ngay và được ghi vào nhật ký."
      />
      <SegmentedTabs
        ariaLabel="Nhóm cài đặt"
        items={settingSections.map(item => ({
          value: item.group,
          label: item.label,
          alertDot: isDirty(item) ? "warn" : undefined,
          disabled: saving && item.group !== active
        }))}
        value={active}
        onChange={setActive}
      />
      <SettingsPanel
        key={active}
        section={section}
        canReadCatalog={canReadCatalog}
        draft={drafts[active]}
        onDraft={change => setDrafts(current => ({ ...current, [active]: change(current[active]) }))}
        onSaving={setSaving}
      />
    </div>
  );
}

function SettingsPanel({
  section,
  canReadCatalog,
  draft,
  onDraft,
  onSaving
}: {
  section: SettingSection;
  canReadCatalog: boolean;
  draft: SettingsDraft | undefined;
  onDraft: (change: (current: SettingsDraft | undefined) => SettingsDraft | undefined) => void;
  onSaving: (saving: boolean) => void;
}) {
  const { api: admin } = useAdmin();
  const api = useMemo(() => new SettingsApi(admin), [admin]);
  const queries = useQueryClient();
  const toast = useToast();
  const prefix = useId();
  const formRef = useRef<HTMLFormElement | null>(null);
  const [errors, setErrors] = useState<Readonly<Record<string, string>>>({});
  const [confirming, setConfirming] = useState<Record<string, SettingsValue>>();
  const [reloading, setReloading] = useState(false);
  // An image upload can still finish while a newer copy loads, so that step reads the draft as it is by then.
  const latestDraft = useRef(draft);
  useEffect(() => {
    latestDraft.current = draft;
  }, [draft]);

  const query = useQuery({
    queryKey: settingsKey(section.group),
    queryFn: ({ signal }) => api.get(section.group, signal),
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
    networkMode: "always"
  });

  const save = useMutation({
    mutationFn: ({ version, values }: { version: string; values: Record<string, SettingsValue> }) =>
      api.put(section.group, version, values),
    // Offline, a save fails at once instead of waiting and sending itself later.
    networkMode: "always",
    onMutate: () => onSaving(true),
    onSettled: () => onSaving(false),
    onSuccess: (updated: SettingsGroup) => {
      queries.setQueryData(settingsKey(section.group), updated);
      onDraft(() => undefined);
      toast.success("Đã lưu cài đặt " + section.label.toLowerCase() + ".");
    }
  });

  if (query.isPending) return <InlineLoading label="Đang tải cài đặt…" />;
  if (!query.data) {
    return <FormErrorBanner error={query.error} onReload={() => void query.refetch()} reloadLabel="Thử tải lại" />;
  }

  const saved = draft?.base ?? query.data;
  const edits = draft?.edits ?? NO_EDITS;
  const { values, version } = saved;
  const changed = changedFields(section, values, edits);
  const conflict = isConcurrencyConflict(save.error);
  const locked = save.isPending || reloading;
  const bankMissing =
    section.group === "payment" &&
    !values["payment.bank"] &&
    Array.isArray(values["payment.methods_enabled"]) &&
    values["payment.methods_enabled"].includes("bank_transfer");

  function edit(field: SettingField, value: FieldValue) {
    setErrors(current => ({ ...current, [fieldId(field)]: "" }));
    // From the current draft, because an image upload can finish after other fields were edited.
    onDraft(current => ({
      base: current?.base ?? saved,
      edits: { ...current?.edits, [fieldId(field)]: value },
      changedElsewhere: current?.changedElsewhere ?? []
    }));
  }

  async function loadLatest() {
    // The form and the tabs stay locked meanwhile, so nothing typed now can be lost.
    setReloading(true);
    onSaving(true);
    const latest = await query.refetch();
    setReloading(false);
    onSaving(false);
    if (!latest.isSuccess) {
      toast.error("Chưa tải được bản mới. Phần đang sửa vẫn còn, hãy thử lại.");
      return;
    }
    save.reset();
    if (!latestDraft.current) return;
    const next = rebaseDraft(section, latestDraft.current, latest.data);
    onDraft(() => next);
    if (!next) toast.info("Cài đặt đã lưu giống hệt phần bạn vừa nhập, không cần lưu lại.");
    else if (next.changedElsewhere.length) toast.info("Đã tải bản mới. Mục nào vừa đổi có ghi chú ngay bên dưới.");
  }

  function noteFor(field: SettingField) {
    if (!draft?.changedElsewhere.includes(fieldId(field))) return undefined;
    return changed.includes(field)
      ? `Giá trị đang lưu vừa đổi thành: ${savedText(field, values)}. Nếu bạn lưu, giá trị của bạn sẽ thay thế.`
      : "Mục này vừa được đổi ở nơi khác.";
  }

  function submit() {
    if (locked || conflict || !changed.length) return;
    const parsed = parseSettings(section, values, edits);
    if (!parsed.ok) {
      setErrors(parsed.errors);
      const first = section.cards.flatMap(card => card.fields).find(field => parsed.errors[fieldId(field)]);
      if (first) formRef.current?.querySelector<HTMLElement>(`[id="${prefix}-${fieldId(first)}"]`)?.focus();
      return;
    }
    setErrors({});
    if (parsed.values["payment.bank"]) setConfirming(parsed.values);
    else save.mutate({ version, values: parsed.values });
  }

  const bank = confirming?.["payment.bank"] as Record<string, string> | undefined;
  const oldBank = values["payment.bank"] as Record<string, string> | null | undefined;
  const describe = (account: Record<string, string>) =>
    `${account.account_number} – ${account.account_name}, ${account.bank_name} (mã BIN ${account.bin})`;

  return (
    <form
      ref={formRef}
      noValidate
      aria-label={"Cài đặt " + section.label.toLowerCase()}
      className="min-w-0 max-w-[860px] space-y-4"
      onSubmit={event => {
        event.preventDefault();
        submit();
      }}
    >
      <p className="text-[13px] text-[var(--muted)]">{section.description}</p>

      {bankMissing ? (
        <Alert tone="warn" title="Chưa có tài khoản nhận tiền">
          Khách chọn chuyển khoản sẽ không đặt được đơn. Nhập tài khoản bên dưới, hoặc tắt chuyển khoản.
        </Alert>
      ) : null}
      {save.error ? (
        <FormErrorBanner
          error={save.error}
          onReload={conflict && !reloading ? () => void loadLatest() : undefined}
          reloadLabel="Tải bản mới, giữ phần đang sửa"
        />
      ) : null}

      {section.cards.map(card => (
        <SectionCard key={card.title}>
          <SectionCardHeader>
            <h2 className="text-[15px] font-semibold text-[var(--fg)]">{card.title}</h2>
          </SectionCardHeader>
          <SectionCardBody>
            <div className="grid min-w-0 grid-cols-1 gap-4 sm:grid-cols-2">
              {card.fields.map(field => (
                <SettingInput
                  key={fieldId(field)}
                  id={prefix + "-" + fieldId(field)}
                  field={field}
                  value={edits[fieldId(field)] ?? savedValue(field, values)}
                  error={errors[fieldId(field)]}
                  note={noteFor(field)}
                  // The API has no "no image" for these keys, so only an unsaved pick can be taken back.
                  removable={!savedValue(field, values)}
                  disabled={locked}
                  canReadCatalog={canReadCatalog}
                  onChange={value => edit(field, value)}
                />
              ))}
            </div>
          </SectionCardBody>
        </SectionCard>
      ))}

      <div className="flex flex-wrap items-center justify-end gap-2">
        {changed.length > 0 ? (
          <>
            <span role="status" className="mr-auto text-[12.5px] text-[var(--warn-fg)]">
              Có {changed.length} mục chưa lưu
            </span>
            <Button
              type="button"
              variant="outline"
              size="md"
              disabled={locked}
              onClick={() => {
                setErrors({});
                save.reset();
                onDraft(() => undefined);
              }}
            >
              Bỏ thay đổi
            </Button>
          </>
        ) : null}
        <Button type="submit" variant="primary" size="md" disabled={!changed.length || locked || conflict}>
          {locked ? (
            <Loader2 size={14} aria-hidden="true" className="animate-spin" />
          ) : (
            <Save size={14} aria-hidden="true" />
          )}
          <span>Lưu cài đặt</span>
        </Button>
      </div>

      <ConfirmDialog
        open={Boolean(bank)}
        onOpenChange={open => {
          if (!open) setConfirming(undefined);
        }}
        title="Đổi tài khoản nhận tiền?"
        description={
          bank
            ? `Từ bây giờ, khách chuyển khoản vào tài khoản ${describe(bank)}.${oldBank ? ` Tài khoản đang dùng: ${describe(oldBank)}.` : ""} Sau khi lưu, hãy đặt thử một đơn và quét mã QR để kiểm tra tên chủ tài khoản.`
            : ""
        }
        confirmLabel="Đúng, lưu tài khoản"
        cancelLabel="Xem lại"
        onConfirm={() => {
          if (confirming) save.mutate({ version, values: confirming });
          setConfirming(undefined);
        }}
      />
    </form>
  );
}

interface SettingInputProps {
  id: string;
  field: SettingField;
  value: FieldValue;
  error?: string;
  removable: boolean;
  disabled: boolean;
  canReadCatalog: boolean;
  noteId?: string;
  onChange: (value: FieldValue) => void;
}

function SettingInput({ note, ...props }: SettingInputProps & { note?: string }) {
  if (!note) return <SettingControl {...props} />;
  return (
    <div className={props.field.kind === "switch" || props.field.kind === "emails" ? "min-w-0 sm:col-span-2" : "min-w-0"}>
      <SettingControl {...props} noteId={props.id + "-note"} />
      <p id={props.id + "-note"} className="mt-1 text-[12px] font-medium leading-relaxed text-[var(--warn-fg)] [overflow-wrap:anywhere]">{note}</p>
    </div>
  );
}

function SettingControl({ id, field, value, error, removable, disabled, canReadCatalog, noteId, onChange }: SettingInputProps) {
  if (field.kind === "switch") {
    return (
      <div className="min-w-0 sm:col-span-2">
        <SwitchField id={id} label={field.label} description={field.hint} checked={value === true} disabled={disabled} onChange={onChange} />
        {error ? (
          <p role="alert" className="mt-1 text-[12px] font-medium text-[var(--bad-fg)]">
            {error}
          </p>
        ) : null}
      </div>
    );
  }

  const text = String(value);
  if (field.kind === "asset") {
    return (
      <div className="min-w-0 space-y-1.5">
        <AssetField title={field.label} value={text} canReadCatalog={canReadCatalog} disabled={disabled} removable={removable} onChange={next => onChange(next)} />
        {field.hint ? <p className="text-[12px] leading-relaxed text-[var(--muted)]">{field.hint}</p> : null}
        {error ? (
          <p role="alert" className="text-[12px] font-medium text-[var(--bad-fg)]">
            {error}
          </p>
        ) : null}
      </div>
    );
  }

  const described = [field.hint ? id + "-hint" : "", error ? id + "-error" : "", noteId ?? ""].filter(Boolean).join(" ") || undefined;
  const common = { id, disabled, invalid: Boolean(error), "aria-describedby": described } as const;
  const numeric = field.kind === "integer" || field.kind === "vnd" || field.kind === "digits";
  const unit = field.kind === "vnd" ? "" : field.unit ? ` (${field.unit})` : "";
  const label = field.label + (field.kind === "vnd" && field.prop !== "value" ? " (₫)" : unit);

  return (
    <FormField id={id} label={label} hint={field.hint} error={error} className={field.kind === "emails" ? "sm:col-span-2" : undefined}>
      {field.kind === "voucher-type" ? (
        <Select id={id} options={VOUCHER_TYPES} value={text} disabled={disabled} onValueChange={next => onChange(next)} ariaLabel={field.label} />
      ) : field.kind === "emails" ? (
        <Textarea {...common} rows={3} value={text} onChange={event => onChange(event.target.value)} />
      ) : (
        <Input
          {...common}
          type={field.kind === "url" ? "url" : "text"}
          inputMode={numeric ? "numeric" : field.kind === "phone" ? "tel" : undefined}
          autoComplete="off"
          value={text}
          onChange={event => onChange(event.target.value)}
        />
      )}
    </FormField>
  );
}
