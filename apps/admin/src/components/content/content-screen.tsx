"use client";

import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { components } from "@teapremium/api-client";
import { type AdminApi } from "../../lib/api";
import { useAdmin } from "../providers";
import { FormError, Pending } from "../ui";
import { AuthorPanel } from "./author-form";
import { DocumentForm } from "./document-form";
import { LandingPagePanel } from "./landing-page-form";
import { ReviewsPanel } from "./reviews-panel";
import { field, required, states } from "./content-utils";
import { EditorialSession, EditorialWarning, useEditorialReload, versionConflict } from "./editorial-session";

type Schema = components["schemas"];
type CrudSection = "articles" | "pages" | "landing-pages" | "authors" | "article-categories" | "redirects";
type Section = CrudSection | "reviews";
type Named = Schema["NamedContent"];
const sections: Record<Section, string> = {
  articles: "Bài viết",
  pages: "Trang tĩnh",
  "landing-pages": "Trang chủ đề",
  authors: "Tác giả",
  "article-categories": "Chuyên mục",
  redirects: "Chuyển hướng",
  reviews: "Đánh giá"
};
const size = 20;

export function ContentScreen({ permissions }: { permissions: readonly string[] }) {
  const [section, setSection] = useState<Section>("articles");
  return <div className="catalog-page">
    <header className="page-heading"><h1>Nội dung</h1></header>
    <nav className="catalog-actions" aria-label="Quản lý nội dung">{Object.entries(sections).map(([key, label]) =>
      <button type="button" key={key} className={"button " + (section === key ? "" : "secondary")} aria-pressed={section === key}
        onClick={() => setSection(key as Section)}>{label}</button>)}</nav>
    {section === "reviews" ? (
      <ReviewsPanel />
    ) : (
      <ContentSection
        key={section}
        section={section}
        canPublish={permissions.includes("content.publish")}
        canReadCatalog={permissions.includes("catalog.read")}
        canManageStaff={permissions.includes("staff.manage")} />
    )}
  </div>;
}

function ContentSection({ section, canPublish, canReadCatalog, canManageStaff }: {
  section: CrudSection; canPublish: boolean; canReadCatalog: boolean; canManageStaff: boolean;
}) {
  const { api } = useAdmin();
  const cache = useQueryClient();
  const [page, setPage] = useState(1);
  const [selection, setSelection] = useState<{ id: string }>();
  const id = selection?.id;
  const select = (next: string) => setSelection(current => current?.id === next ? current : { id: next });
  const onCurrentSelection = (next?: string) =>
    setSelection(current => current === selection ? (next ? { id: next } : undefined) : current);
  const query = useQuery({ queryKey: ["content", section, page], queryFn: async ({ signal }) =>
    required((await api.client.GET(`/api/v1/admin/${section}`, { params: { query: { page, pageSize: size } }, signal })).data) });
  const refresh = () => cache.invalidateQueries({ queryKey: ["content"] });
  return <section aria-label={sections[section]} className="catalog-card">
    <header className="section-heading"><h2>{sections[section]}</h2>{section !== "redirects" &&
      <button type="button" className="button" onClick={() => select("new")}>Tạo mới</button>}</header>
    {section === "redirects" && <RedirectForm refresh={refresh} />}
    {query.isPending ? <Pending>Đang tải…</Pending> : query.isError ? <FormError error={query.error} /> : <>
      {!query.data.items.length && <p>Chưa có dữ liệu.</p>}
      <ul className="catalog-image-list">{query.data.items.map(row => {
        if ("sourcePath" in row) return <li key={row.sourcePath}><RedirectRow row={row} refresh={refresh} /></li>;
        return <li key={row.id}><button type="button" className="button secondary" onClick={() => select(row.id)}>{"title" in row ? row.title : row.name}</button>
          {row.status && <span> {states[row.status]}</span>}</li>;
      })}</ul>
      <div className="catalog-actions"><button type="button" className="button secondary" disabled={page === 1} onClick={() => setPage(page - 1)}>Trang trước</button>
        <span>Trang {page}</span><button type="button" className="button secondary" disabled={page * size >= Number(query.data.totalItems)}
          onClick={() => setPage(page + 1)}>Trang sau</button></div></>}
    {id && <section key={id} className="catalog-card" aria-label="Biên tập nội dung">
      <button type="button" className="button secondary" onClick={() => onCurrentSelection()}>Đóng</button>
      {section === "articles" || section === "pages"
        ? <DocumentPanel section={section} id={id} select={onCurrentSelection} canPublish={canPublish} canReadCatalog={canReadCatalog} />
        : section === "landing-pages"
          ? <LandingPagePanel id={id} select={onCurrentSelection} canPublish={canPublish} canReadCatalog={canReadCatalog} />
          : section === "authors"
            ? <AuthorPanel id={id} select={onCurrentSelection} canPublish={canPublish} canManageStaff={canManageStaff} canReadCatalog={canReadCatalog} />
            : section === "article-categories"
              ? <CategoryPanel id={id} refresh={async () => { onCurrentSelection(); await refresh(); }} />
              : null}
    </section>}
  </section>;
}

async function listAuthors(api: AdminApi, signal: AbortSignal) {
  const result: Schema["AdminAuthor"][] = [];
  for (let page = 1; page <= 100; page++) {
    const batch = required((await api.client.GET("/api/v1/admin/authors", { params: { query: { page, pageSize: 100 } }, signal })).data);
    result.push(...batch.items);
    if (result.length >= Number(batch.totalItems) || !batch.items.length) break;
  }
  return result;
}

async function listCategories(api: AdminApi, signal: AbortSignal) {
  const result: Named[] = [];
  for (let page = 1; page <= 100; page++) {
    const batch = required((await api.client.GET("/api/v1/admin/article-categories", { params: { query: { page, pageSize: 100 } }, signal })).data);
    result.push(...batch.items);
    if (result.length >= Number(batch.totalItems) || !batch.items.length) break;
  }
  return result;
}

function DocumentPanel({ section, id, select, canPublish, canReadCatalog }: {
  section: "articles" | "pages"; id: string; select: (id: string) => void; canPublish: boolean; canReadCatalog: boolean;
}) {
  const { api } = useAdmin();
  const article = section === "articles";
  const options = useQuery({ queryKey: ["content", "options"], enabled: article, queryFn: async ({ signal }) => {
    const [authors, categories] = await Promise.all([listAuthors(api, signal), listCategories(api, signal)]);
    return { authors, categories };
  } });
  const query = useQuery({ queryKey: ["content", section, id], enabled: id !== "new", queryFn: async ({ signal }) =>
    article ? required((await api.client.GET("/api/v1/admin/articles/{id}", { params: { path: { id } }, signal })).data)
      : required((await api.client.GET("/api/v1/admin/pages/{id}", { params: { path: { id } }, signal })).data) });
  const item = query.data;
  if ((query.isError && !item) || (options.isError && !options.data)) return <FormError error={query.error ?? options.error} />;
  if ((id !== "new" && !item) || (article && !options.data)) return <Pending />;
  return <EditorialSession latest={item} version={row => ("article" in row ? row.article : row.page).rowVersion}>
    {(opened, newer, acknowledge) => <DocumentForm item={opened} article={article} authors={options.data?.authors ?? []}
      categories={options.data?.categories ?? []} select={select} canPublish={canPublish} canReadCatalog={canReadCatalog}
      newer={newer} acknowledge={acknowledge} loadLatest={async () => {
        const result = await query.refetch({ throwOnError: true });
        if (result.data) acknowledge(result.data);
      }} />}
  </EditorialSession>;
}

function CategoryPanel({ id, refresh }: { id: string; refresh: () => Promise<void> }) {
  const { api } = useAdmin();
  const query = useQuery({ queryKey: ["content", "article-categories", id], enabled: id !== "new",
    queryFn: async ({ signal }) => required((await api.client.GET("/api/v1/admin/article-categories/{id}", { params: { path: { id } }, signal })).data) });
  if (query.isError && !query.data) return <FormError error={query.error} />;
  if (id !== "new" && !query.data) return <Pending />;
  return <EditorialSession latest={query.data} version={row => row.rowVersion}>
    {(opened, newer, acknowledge) => <CategoryForm row={opened} id={id}
      refresh={refresh} newer={newer} loadLatest={async () => {
        const result = await query.refetch({ throwOnError: true });
        if (result.data) acknowledge(result.data);
      }} />}
  </EditorialSession>;
}

function CategoryForm({ row, id, refresh, newer, loadLatest }: {
  row?: Named; id: string; refresh: () => Promise<void>;
  newer: boolean; loadLatest: () => Promise<void>;
}) {
  const { api } = useAdmin();
  const [dirty, markDirty] = useState(false);
  const save = useMutation({ mutationFn: async (form: FormData) => {
    const body = { name: field(form, "name"), slug: field(form, "slug"), rowVersion: row?.rowVersion,
      description: field(form, "description"), sortOrder: Number(field(form, "sortOrder")) };
    if (id === "new") return required((await api.client.POST("/api/v1/admin/article-categories", { body })).data);
    return required((await api.client.PATCH("/api/v1/admin/article-categories/{id}", { params: { path: { id } }, body })).data);
  }, onSuccess: refresh });
  const reload = useEditorialReload(loadLatest, dirty);
  const busy = save.isPending || reload.pending;
  const stale = newer || versionConflict(save.error);
  return <><h3>{row?.name ?? "Tạo mới"}</h3>
    {stale && <EditorialWarning reload={reload} busy={busy} />}
    <form className="catalog-form" onChange={() => markDirty(true)} onSubmit={e => {
      e.preventDefault();
      if (!busy && !stale) save.mutate(new FormData(e.currentTarget));
    }}>
      <label>Tên<input name="name" defaultValue={row?.name} required maxLength={200} /></label>
      <label>Đường dẫn (slug)<input name="slug" defaultValue={row?.slug} required maxLength={80} pattern="[a-z0-9]+(-[a-z0-9]+)*" /></label>
      <label>Mô tả<textarea name="description" defaultValue={row?.description ?? ""} /></label>
      <label>Thứ tự<input name="sortOrder" type="number" defaultValue={row?.sortOrder ?? 0} /></label>
      <button type="submit" className="button" disabled={busy || stale}>Lưu</button></form>
    {save.error && <FormError error={save.error} />}</>;
}

function RedirectForm({ refresh }: { refresh: () => Promise<unknown> }) {
  const { api } = useAdmin();
  const mutation = useMutation({ mutationFn: async (form: HTMLFormElement) => {
    const values = new FormData(form);
    const result = required((await api.client.POST("/api/v1/admin/redirects",
      { body: { sourcePath: field(values, "sourcePath"), targetPath: field(values, "targetPath") } })).data);
    form.reset();
    return result;
  }, onSuccess: refresh });
  return <form className="catalog-form" onSubmit={event => { event.preventDefault(); mutation.mutate(event.currentTarget); }}>
    <label>Đường dẫn nguồn<input name="sourcePath" required maxLength={240} /></label>
    <label>Đường dẫn đích<input name="targetPath" required maxLength={240} placeholder="/kien-thuc" /></label>
    <button type="submit" className="button" disabled={mutation.isPending}>Tạo chuyển hướng</button>
    {mutation.error && <FormError error={mutation.error} />}</form>;
}

function RedirectRow({ row, refresh }: { row: Schema["RedirectEntry"]; refresh: () => Promise<unknown> }) {
  const { api } = useAdmin();
  const mutation = useMutation({ mutationFn: async () => {
    const path = row.sourcePath.slice(1);
    await api.client.DELETE("/api/v1/admin/redirects/{sourcePath}", { params: { path: { sourcePath: path } }, pathSerializer: template => template.replace("{sourcePath}", path) });
  }, onSuccess: refresh });
  return <><span>{row.sourcePath} → {row.targetPath} · {row.hitCount} lượt</span>
    <button type="button" className="button secondary" disabled={mutation.isPending} onClick={() => {
      if (window.confirm("Xóa chuyển hướng này?")) mutation.mutate();
    }}>Xóa</button>{mutation.error && <FormError error={mutation.error} />}</>;
}
