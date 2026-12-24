"use client";

import { useId, useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { components } from "@teapremium/api-client";
import { Loader2, Save, UploadCloud } from "lucide-react";
import { ApiError } from "../../lib/api";
import { useAdmin } from "../providers";
import {
  Badge,
  Button,
  FormErrorBanner,
  FormField,
  PanelLoading,
  Input,
  Modal,
  Select,
  StatusBadge,
  useToast,
  type SelectOption
} from "../ui/index";
import { ProductRichText } from "../products/product-rich-text";
import { SeoPageCheckPanel } from "../seo/seo-page-check-panel";
import { AssetField, RichTools } from "./editor-tools";
import { required, resolveContentStatusBadge, states } from "./content-utils";
import {
  EditorialSession,
  EditorialWarning,
  useEditorialReload,
  useUnsavedChanges,
  versionConflict
} from "./editorial-session";

type Schema = components["schemas"];
type Author = Schema["AdminAuthor"];

export function AuthorPanel({
  id,
  select,
  onClose,
  canPublish,
  canManageStaff,
  canReadCatalog
}: {
  id: string;
  select: (id: string) => void;
  onClose: () => void;
  canPublish: boolean;
  canManageStaff: boolean;
  canReadCatalog: boolean;
}) {
  const { api } = useAdmin();

  const query = useQuery({
    queryKey: ["content", "authors", id],
    enabled: id !== "new",
    queryFn: async ({ signal }) =>
      required(
        (
          await api.client.GET("/api/v1/admin/authors/{id}", {
            params: { path: { id } },
            signal
          })
        ).data
      )
  });

  const staff = useQuery({
    queryKey: ["content", "author-staff-options"],
    enabled: canManageStaff,
    staleTime: 5 * 60_000,
    refetchOnWindowFocus: false,
    queryFn: async ({ signal }) =>
      required(
        (
          await api.client.GET("/api/v1/admin/staff", {
            params: { query: { page: 1, pageSize: 100 } },
            signal
          })
        ).data
      )
  });

  if (
    (query.isError && !query.data) ||
    (canManageStaff && staff.isError && !staff.data)
  ) {
    return (
      <Modal
        open
        onOpenChange={(open) => {
          if (!open) onClose();
        }}
        size="xl"
        title="Hồ sơ tác giả"
        footer={
          <Button variant="outline" size="md" onClick={onClose}>
            Đóng
          </Button>
        }
      >
        <FormErrorBanner error={query.error ?? staff.error} />
      </Modal>
    );
  }

  if ((id !== "new" && !query.data) || (canManageStaff && !staff.data)) {
    return (
      <Modal
        open
        onOpenChange={(open) => {
          if (!open) onClose();
        }}
        size="xl"
        title={id === "new" ? "Tạo tác giả mới" : "Đang tải hồ sơ tác giả"}
      >
        <PanelLoading label="Đang tải thông tin tác giả…" rows={6} />
      </Modal>
    );
  }

  return (
    <EditorialSession latest={query.data} version={(row) => row.rowVersion}>
      {(opened, newer, acknowledge) => (
        <AuthorForm
          row={opened}
          staffOptions={staff.data?.items ?? []}
          select={select}
          onClose={onClose}
          canPublish={canPublish}
          canManageStaff={canManageStaff}
          canReadCatalog={canReadCatalog}
          newer={newer}
          acknowledge={acknowledge}
          loadLatest={async () => {
            const result = await query.refetch({ throwOnError: true });
            if (result.data) acknowledge(result.data);
          }}
        />
      )}
    </EditorialSession>
  );
}

function AuthorForm({
  row,
  staffOptions,
  select,
  onClose,
  canPublish,
  canManageStaff,
  canReadCatalog,
  newer,
  loadLatest,
  acknowledge
}: {
  row?: Author;
  staffOptions: Schema["StaffView"][];
  select: (id: string) => void;
  onClose: () => void;
  canPublish: boolean;
  canManageStaff: boolean;
  canReadCatalog: boolean;
  newer: boolean;
  loadLatest: () => Promise<void>;
  acknowledge: (updated: Author) => void;
}) {
  const { api } = useAdmin();
  const cache = useQueryClient();
  const toast = useToast();
  const fieldPrefix = useId();
  const formId = `${fieldPrefix}-author-form`;

  const locked = row?.status === "published" && !canPublish;
  const [name, setName] = useState(row?.name ?? "");
  const [slug, setSlug] = useState(row?.slug ?? "");
  const [jobTitle, setJobTitle] = useState(row?.jobTitle ?? "");
  const [staffId, setStaffId] = useState(row?.staffId ?? "");
  const [avatar, setAvatar] = useState(row?.avatarMediaId ?? "");
  const [bioHtml, setBioHtml] = useState<string | null | undefined>(undefined);
  const [dirty, markDirty] = useState(false);

  const staffSelectOptions = useMemo<SelectOption[]>(
    () => [
      { value: "", label: "Không liên kết tài khoản nhân viên" },
      ...staffOptions.map((member) => ({
        value: member.id,
        label: member.displayName,
        description: member.email
      }))
    ],
    [staffOptions]
  );

  const onSaved = async (updated: Author) => {
    const queryKey = ["content", "authors", updated.id];
    await cache.cancelQueries({ queryKey, exact: true });
    cache.setQueryData<Author>(queryKey, (latest) =>
      !latest || latest.rowVersion === row?.rowVersion ? updated : latest
    );
    if (row) acknowledge(updated);
    else select(updated.id);
    await cache.invalidateQueries({ queryKey: ["content", "authors"] });
  };

  const save = useMutation({
    mutationFn: async () => {
      const nextBio = bioHtml === undefined ? (row?.bioHtml ?? null) : bioHtml;
      const base: Schema["AuthorRequest"] = {
        name: name.trim(),
        slug: slug.trim(),
        jobTitle: jobTitle.trim() || null,
        bioHtml: nextBio,
        avatarMediaId: avatar || null
      };
      if (canManageStaff) base.staffId = staffId.trim() || null;
      if (!row) {
        return required((await api.client.POST("/api/v1/admin/authors", { body: base })).data);
      }
      const patch: Schema["AuthorPatch"] = { ...base, rowVersion: row.rowVersion };
      return required(
        (
          await api.client.PATCH("/api/v1/admin/authors/{id}", {
            params: { path: { id: row.id } },
            body: patch
          })
        ).data
      );
    },
    onSuccess: async (updated) => {
      toast.success(row ? "Đã lưu hồ sơ tác giả." : "Đã tạo tác giả mới.");
      await onSaved(updated);
    }
  });

  const publish = useMutation({
    mutationFn: async () => {
      if (!row) throw new ApiError(400, {});
      return required(
        (
          await api.client.POST("/api/v1/admin/authors/{id}/publish", {
            params: { path: { id: row.id } },
            body: { rowVersion: row.rowVersion }
          })
        ).data
      );
    },
    onSuccess: async (updated) => {
      toast.success("Đã xuất bản hồ sơ tác giả.");
      await onSaved(updated);
    }
  });

  const reload = useEditorialReload(loadLatest, dirty);
  const busy = save.isPending || publish.isPending || reload.pending;
  const unsaved = useUnsavedChanges(dirty, busy, onClose);
  const stale = newer || versionConflict(save.error) || versionConflict(publish.error);
  const statusMeta = resolveContentStatusBadge(row?.status ?? "draft");

  return (
    <Modal
      open
      onOpenChange={(open) => {
        if (!open && !busy) unsaved.close();
      }}
      size="xl"
      title={row?.name ?? "Tạo tác giả mới"}
      subtitle="Quản lý thông tin tác giả bài viết kiến thức, ảnh đại diện, tiểu sử và liên kết nhân viên."
      badge={
        <div className="flex flex-wrap items-center gap-1.5">
          <StatusBadge label={statusMeta.label} tone={statusMeta.tone} />
          {dirty && <Badge tone="warn">Chưa lưu</Badge>}
        </div>
      }
      footer={
        <div className="flex w-full flex-wrap items-center justify-between gap-2">
          <div className="text-xs text-[var(--muted)]">
            {row ? (
              <span role="status">
                {states[row.status]}
                {dirty ? " · Có thay đổi chưa lưu" : ""}
              </span>
            ) : (
              <span>Bản nháp mới</span>
            )}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Button variant="outline" size="md" disabled={busy} onClick={unsaved.close}>
              Đóng
            </Button>
            {row && row.status === "draft" && canPublish && (
              <Button
                variant="outline"
                size="md"
                disabled={busy || stale || dirty}
                onClick={() => publish.mutate()}
              >
                {publish.isPending ? (
                  <Loader2 size={14} aria-hidden="true" className="animate-spin" />
                ) : (
                  <UploadCloud size={14} aria-hidden="true" />
                )}
                <span>Xuất bản tác giả</span>
              </Button>
            )}
            {!locked && (
              <Button
                type="submit"
                form={formId}
                variant="primary"
                size="md"
                disabled={busy || stale}
              >
                {save.isPending ? (
                  <Loader2 size={14} aria-hidden="true" className="animate-spin" />
                ) : (
                  <Save size={14} aria-hidden="true" />
                )}
                <span>Lưu</span>
              </Button>
            )}
          </div>
        </div>
      }
    >
      <div className="min-w-0 space-y-5">
        {unsaved.dialog}
        {stale && <EditorialWarning reload={reload} busy={busy} />}
        {(save.error || publish.error) && (
          <FormErrorBanner error={save.error ?? publish.error} />
        )}

        <form
          id={formId}
          className="min-w-0 space-y-4"
          onSubmit={(event) => {
            event.preventDefault();
            if (!locked && !busy && !stale) save.mutate();
          }}
        >
          <div className="grid min-w-0 grid-cols-1 gap-4 sm:grid-cols-2">
            <FormField id={`${fieldPrefix}-name`} label="Tên" required>
              <Input
                id={`${fieldPrefix}-name`}
                name="name"
                value={name}
                disabled={locked || busy}
                required
                maxLength={200}
                onChange={(event) => {
                  setName(event.target.value);
                  markDirty(true);
                }}
              />
            </FormField>

            <FormField id={`${fieldPrefix}-slug`} label="Đường dẫn (slug)" required>
              <Input
                id={`${fieldPrefix}-slug`}
                name="slug"
                value={slug}
                disabled={locked || busy}
                required
                maxLength={80}
                pattern="[a-z0-9]+(-[a-z0-9]+)*"
                className="font-mono"
                onChange={(event) => {
                  setSlug(event.target.value);
                  markDirty(true);
                }}
              />
            </FormField>
          </div>

          <div className="grid min-w-0 grid-cols-1 gap-4 sm:grid-cols-2">
            <FormField id={`${fieldPrefix}-jobTitle`} label="Chức danh">
              <Input
                id={`${fieldPrefix}-jobTitle`}
                name="jobTitle"
                value={jobTitle}
                disabled={locked || busy}
                maxLength={200}
                onChange={(event) => {
                  setJobTitle(event.target.value);
                  markDirty(true);
                }}
              />
            </FormField>

            {canManageStaff && (
              <FormField id={`${fieldPrefix}-staffId`} label="Tài khoản nhân viên liên kết">
                <Select
                  id={`${fieldPrefix}-staffId`}
                  ariaLabel="Tài khoản nhân viên liên kết"
                  disabled={locked || busy}
                  value={staffId}
                  options={staffSelectOptions}
                  placeholder="Không liên kết"
                  onValueChange={(next) => {
                    setStaffId(next);
                    markDirty(true);
                  }}
                />
              </FormField>
            )}
          </div>

          <AssetField
            title="Ảnh đại diện"
            value={avatar}
            disabled={locked || busy}
            onChange={(next) => {
              setAvatar(next);
              markDirty(true);
            }}
            canReadCatalog={canReadCatalog}
            uploadTo={{ folder: "tac-gia", slug }}
          />

          <ProductRichText
            id="author-bio"
            label="Tiểu sử tác giả"
            initialHtml={row?.bioHtml ?? ""}
            disabled={locked || busy}
            onChange={
              locked
                ? undefined
                : (change) => {
                    setBioHtml(change && "html" in change ? (change.html ?? null) : undefined);
                    markDirty(true);
                  }
            }
            contentTools={(editor) => (
              <RichTools editor={editor} cards={false} canReadCatalog={canReadCatalog} uploadTo={{ folder: "tac-gia", slug }} />
            )}
          />
        </form>

        <SeoPageCheckPanel
          variant="rail"
          entityType="author"
          entityId={row?.id}
          rowVersion={row?.rowVersion}
          livePreview={{
            title: name || row?.name,
            description: jobTitle || row?.jobTitle,
            path: (slug || row?.slug) ? `/tac-gia/${slug || row?.slug}` : undefined,
            ogType: "website"
          }}
        />
      </div>
    </Modal>
  );
}
