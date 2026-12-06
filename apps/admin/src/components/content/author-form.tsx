"use client";

import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { components } from "@teapremium/api-client";
import { ApiError } from "../../lib/api";
import { useAdmin } from "../providers";
import { FormError, Pending } from "../ui";
import { ProductRichText } from "../products/product-rich-text";
import { AssetField, RichTools } from "./editor-tools";
import { field, required, states } from "./content-utils";
import { EditorialSession, EditorialWarning, useEditorialReload, versionConflict } from "./editorial-session";
import { SeoPageCheckPanel } from "../seo/seo-page-check-panel";

type Schema = components["schemas"];
type Author = Schema["AdminAuthor"];

export function AuthorPanel({ id, select, canPublish, canManageStaff, canReadCatalog }: {
  id: string;
  select: (id: string) => void;
  canPublish: boolean;
  canManageStaff: boolean;
  canReadCatalog: boolean;
}) {
  const { api } = useAdmin();
  const query = useQuery({
    queryKey: ["content", "authors", id],
    enabled: id !== "new",
    queryFn: async ({ signal }) => required((await api.client.GET("/api/v1/admin/authors/{id}", { params: { path: { id } }, signal })).data)
  });
  const staff = useQuery({
    queryKey: ["content", "author-staff-options"],
    enabled: canManageStaff,
    queryFn: async ({ signal }) => required((await api.client.GET("/api/v1/admin/staff", { params: { query: { page: 1, pageSize: 100 } }, signal })).data)
  });
  if ((query.isError && !query.data) || (canManageStaff && staff.isError && !staff.data))
    return <FormError error={query.error ?? staff.error} />;
  if ((id !== "new" && !query.data) || (canManageStaff && !staff.data)) return <Pending />;
  return <EditorialSession latest={query.data} version={row => row.rowVersion}>
    {(opened, newer, acknowledge) => <AuthorForm
      row={opened}
      staffOptions={staff.data?.items ?? []}
      select={select}
      canPublish={canPublish}
      canManageStaff={canManageStaff}
      canReadCatalog={canReadCatalog}
      newer={newer}
      acknowledge={acknowledge}
      loadLatest={async () => {
        const result = await query.refetch({ throwOnError: true });
        if (result.data) acknowledge(result.data);
      }} />}
  </EditorialSession>;
}

function AuthorForm({ row, staffOptions, select, canPublish, canManageStaff, canReadCatalog, newer, loadLatest, acknowledge }: {
  row?: Author;
  staffOptions: Schema["StaffView"][];
  select: (id: string) => void;
  canPublish: boolean;
  canManageStaff: boolean;
  canReadCatalog: boolean;
  newer: boolean;
  loadLatest: () => Promise<void>;
  acknowledge: (updated: Author) => void;
}) {
  const { api } = useAdmin();
  const cache = useQueryClient();
  const locked = row?.status === "published" && !canPublish;
  const [avatar, setAvatar] = useState(row?.avatarMediaId ?? "");
  const [bioHtml, setBioHtml] = useState<string | null | undefined>(undefined);
  const [dirty, markDirty] = useState(false);

  const onSaved = async (updated: Author) => {
    const queryKey = ["content", "authors", updated.id];
    await cache.cancelQueries({ queryKey, exact: true });
    cache.setQueryData<Author>(queryKey, latest => !latest || latest.rowVersion === row?.rowVersion ? updated : latest);
    if (row) acknowledge(updated);
    else select(updated.id);
    await cache.invalidateQueries({ queryKey: ["content", "authors"] });
  };

  const save = useMutation({
    mutationFn: async (form: FormData) => {
      const nextBio = bioHtml === undefined ? (row?.bioHtml ?? null) : bioHtml;
      const base: Schema["AuthorRequest"] = {
        name: field(form, "name"),
        slug: field(form, "slug"),
        jobTitle: field(form, "jobTitle") || null,
        bioHtml: nextBio,
        avatarMediaId: avatar || null
      };
      if (canManageStaff) base.staffId = field(form, "staffId") || null;
      if (!row) return required((await api.client.POST("/api/v1/admin/authors", { body: base })).data);
      const patch: Schema["AuthorPatch"] = { ...base, rowVersion: row.rowVersion };
      return required((await api.client.PATCH("/api/v1/admin/authors/{id}", { params: { path: { id: row.id } }, body: patch })).data);
    },
    onSuccess: onSaved
  });

  const publish = useMutation({
    mutationFn: async () => {
      if (!row) throw new ApiError(400, {});
      return required((await api.client.POST("/api/v1/admin/authors/{id}/publish", {
        params: { path: { id: row.id } },
        body: { rowVersion: row.rowVersion }
      })).data);
    },
    onSuccess: onSaved
  });

  const reload = useEditorialReload(loadLatest, dirty);
  const busy = save.isPending || publish.isPending || reload.pending;
  const stale = newer || versionConflict(save.error) || versionConflict(publish.error);

  return <>
    <h3>{row?.name ?? "Tạo mới"}</h3>
    {stale && <EditorialWarning reload={reload} busy={busy} />}
    <form className="catalog-form" onChange={event => {
      if (event.target instanceof HTMLElement && event.target.getAttribute("name")) markDirty(true);
    }} onSubmit={event => {
      event.preventDefault();
      if (!locked && !busy && !stale) save.mutate(new FormData(event.currentTarget));
    }}>
      <fieldset disabled={locked || busy}>
        <label>Tên<input name="name" defaultValue={row?.name} required maxLength={200} /></label>
        <label>Đường dẫn (slug)<input name="slug" defaultValue={row?.slug} required maxLength={80} pattern="[a-z0-9]+(-[a-z0-9]+)*" /></label>
        <label>Chức danh<input name="jobTitle" defaultValue={row?.jobTitle ?? ""} maxLength={200} /></label>
        {canManageStaff && <label>Tài khoản nhân viên liên kết<select name="staffId" defaultValue={row?.staffId ?? ""}>
          <option value="">Không liên kết</option>
          {staffOptions.map(member => <option key={member.id} value={member.id}>{member.displayName} ({member.email})</option>)}
        </select></label>}
        <AssetField title="Ảnh đại diện" value={avatar} onChange={next => { setAvatar(next); markDirty(true); }} canReadCatalog={canReadCatalog} />
        <ProductRichText
          id="author-bio"
          label="Tiểu sử tác giả"
          initialHtml={row?.bioHtml ?? ""}
          disabled={locked || busy}
          onChange={locked ? undefined : change => {
            setBioHtml(change && "html" in change ? (change.html ?? null) : undefined);
            markDirty(true);
          }}
          contentTools={editor => <RichTools editor={editor} cards={false} canReadCatalog={canReadCatalog} />} />
        {!locked && <button type="submit" className="button" disabled={busy || stale}>Lưu</button>}
      </fieldset>
    </form>
    {(save.error || publish.error) && <FormError error={save.error ?? publish.error} />}
    {row && <>
      <p role="status">{states[row.status]}{dirty ? " · Có thay đổi chưa lưu" : ""}</p>
      {row.status === "draft" && canPublish && <div className="catalog-actions">
        <button type="button" className="button" disabled={busy || stale || dirty} onClick={() => publish.mutate()}>Xuất bản tác giả</button>
      </div>}
    </>}
    <SeoPageCheckPanel
      entityType="author"
      entityId={row?.id}
      rowVersion={row?.rowVersion}
      livePreview={{
        title: row?.name,
        description: row?.jobTitle,
        path: row?.slug ? `/tac-gia/${row.slug}` : undefined,
        ogType: "website"
      }}
    />
  </>;
}
