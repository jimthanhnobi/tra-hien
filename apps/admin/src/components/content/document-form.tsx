"use client";

import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { JSONContent } from "@tiptap/react";
import type { components } from "@teapremium/api-client";
import { ApiError } from "../../lib/api";
import { useAdmin } from "../providers";
import { FormError, Pending } from "../ui";
import { ProductRichText } from "../products/product-rich-text";
import { AssetField, ReferenceFields, RichTools } from "./editor-tools";
import { field, required, states } from "./content-utils";
import { EditorialWarning, useEditorialReload, versionConflict } from "./editorial-session";
import { SeoPageCheckPanel } from "../seo/seo-page-check-panel";

type Schema = components["schemas"];
type Article = Schema["AdminArticle"];
type Page = Schema["AdminContentPage"];
type Transition = "submit-review" | "publish" | "archive";
const emptyDocument: JSONContent = { type: "doc", content: [{ type: "paragraph" }] };
const kinds = { about: "Giới thiệu", policy_return: "Đổi trả", policy_shipping: "Vận chuyển", policy_payment: "Thanh toán",
  policy_privacy: "Bảo mật", terms: "Điều khoản", custom: "Trang khác" };

function isArticle(item: Article | Page): item is Article { return "article" in item; }

export function DocumentForm({ item, article, authors, categories, select, canPublish, canReadCatalog, newer, loadLatest, acknowledge }: {
  item?: Article | Page; article: boolean; authors: Schema["AdminAuthor"][]; categories: Schema["NamedContent"][];
  select: (id: string) => void; canPublish: boolean; canReadCatalog: boolean; newer: boolean;
  loadLatest: () => Promise<void>; acknowledge: (row: Article | Page) => void;
}) {
  const { api } = useAdmin();
  const cache = useQueryClient();
  const a = item && isArticle(item) ? item : undefined;
  const p = item && !isArticle(item) ? item : undefined;
  const summary = a?.article ?? p?.page;
  const locked = summary?.status === "archived" || summary?.status === "published" && !canPublish;
  const [document, setDocument] = useState<JSONContent>();
  const [cover, setCover] = useState(a?.coverMediaId ?? "");
  const [coverAlt, setCoverAlt] = useState(a?.coverAlt ?? "");
  const [og, setOg] = useState(a?.ogMediaId ?? "");
  const [links, setLinks] = useState((a?.links ?? []).filter(x => x.targetType !== "product"));
  const [changed, markChanged] = useState(false);
  const [preview, showPreview] = useState(false);
  const result = async (updated: Article | Page) => {
    const row = isArticle(updated) ? updated.article : updated.page;
    const type = isArticle(updated) ? "articles" : "pages";
    const queryKey = ["content", type, row.id];
    await cache.cancelQueries({ queryKey, exact: true });
    cache.setQueryData<Article | Page>(queryKey, latest => {
      const version = latest && (isArticle(latest) ? latest.article : latest.page).rowVersion;
      // Retain any external version already observed while this request was in flight.
      return !latest || version === summary?.rowVersion ? updated : latest;
    });
    if (summary) acknowledge(updated);
    else select(row.id);
    await cache.invalidateQueries({ queryKey: ["content", type] });
  };
  const save = useMutation({
    mutationFn: async (form: FormData) => {
      const body = { title: field(form, "title"), slug: field(form, "slug"), rowVersion: summary?.rowVersion,
        contentJson: document ?? item?.contentJson ?? emptyDocument, seoTitle: field(form, "seoTitle"), seoDescription: field(form, "seoDescription") };
      if (article) {
        const request: Schema["ArticleRequest"] = { ...body, authorId: field(form, "authorId"), categoryId: field(form, "categoryId") || null,
          excerpt: field(form, "excerpt"), coverMediaId: cover || null, coverAlt, ogMediaId: og || null, focusKeyword: field(form, "focusKeyword"),
          canonicalUrl: field(form, "canonicalUrl"), robotsNoindex: form.has("robotsNoindex"), links };
        return summary ? required((await api.client.PATCH("/api/v1/admin/articles/{id}", { params: { path: { id: summary.id } }, body: { ...request, rowVersion: summary.rowVersion } })).data)
          : required((await api.client.POST("/api/v1/admin/articles", { body: request })).data);
      }
      const request: Schema["PageRequest"] = { ...body, kind: p?.page.kind ?? field(form, "kind") };
      return summary ? required((await api.client.PATCH("/api/v1/admin/pages/{id}", { params: { path: { id: summary.id } }, body: { ...request, rowVersion: summary.rowVersion } })).data)
        : required((await api.client.POST("/api/v1/admin/pages", { body: request })).data);
    }, onSuccess: result
  });
  const action = useMutation({
    mutationFn: async (operation: Transition) => {
      if (!summary) throw new ApiError(400, {});
      const options = { params: { path: { id: summary.id } }, body: { rowVersion: summary.rowVersion } };
      return article ? required((await api.client.POST(`/api/v1/admin/articles/{id}/${operation}`, options)).data)
        : required((await api.client.POST("/api/v1/admin/pages/{id}/publish", options)).data);
    }, onSuccess: result
  });
  const previewQuery = useQuery({ queryKey: ["content", "preview", summary?.id, summary?.rowVersion], enabled: preview && !!summary && article,
    queryFn: async ({ signal }) => required((await api.client.GET("/api/v1/admin/articles/{id}/preview",
      { params: { path: { id: summary!.id } }, signal })).data) });
  const reload = useEditorialReload(loadLatest, changed);
  const busy = action.isPending || save.isPending || reload.pending;
  const previewChanged = article && !!previewQuery.data && previewQuery.data.article.rowVersion !== summary?.rowVersion;
  const stale = newer || previewChanged || versionConflict(save.error) || versionConflict(action.error);

  return <><h3>{summary?.title ?? "Soạn nội dung mới"}</h3>
    {stale && <EditorialWarning reload={reload} busy={busy} />}
    <form className="catalog-form" onSubmit={event => {
      event.preventDefault();
      if (!locked && !busy && !stale) save.mutate(new FormData(event.currentTarget));
    }} onChange={event => { if (event.target instanceof HTMLElement && event.target.getAttribute("name")) markChanged(true); }}>
      <fieldset disabled={locked || busy}>
        <label>Tiêu đề<input name="title" defaultValue={summary?.title} required maxLength={300} /></label>
        <label>Đường dẫn (slug)<input name="slug" defaultValue={summary?.slug} required maxLength={80} pattern="[a-z0-9]+(-[a-z0-9]+)*" /></label>
        {article ? <>
          <label>Tác giả<select name="authorId" required defaultValue={a?.article.authorId ?? ""}>
            <option value="">Chọn tác giả</option>{authors.map(x => <option key={x.id} value={x.id}>{x.name} · {states[x.status ?? "draft"]}</option>)}</select></label>
          <label>Chuyên mục<select name="categoryId" defaultValue={a?.article.categoryId ?? ""}>
            <option value="">Chưa chọn</option>{categories.map(x => <option key={x.id} value={x.id}>{x.name}</option>)}</select></label>
          <label>Tóm tắt<textarea name="excerpt" maxLength={300} defaultValue={a?.article.excerpt ?? ""} /></label>
          <AssetField title="Ảnh bìa" value={cover} onChange={(id, alt) => { setCover(id); if (alt && !coverAlt) setCoverAlt(alt); markChanged(true); }} canReadCatalog={canReadCatalog} />
          <label>Mô tả ALT ảnh bìa<input name="coverAlt" maxLength={125} value={coverAlt} onChange={e => setCoverAlt(e.target.value)} /></label>
          <AssetField title="Ảnh chia sẻ" value={og} onChange={id => { setOg(id); markChanged(true); }} canReadCatalog={canReadCatalog} />
          <ReferenceFields value={links} canReadCatalog={canReadCatalog} onChange={value => { setLinks(value); markChanged(true); }} />
          <label>Từ khóa chính<input name="focusKeyword" defaultValue={a?.focusKeyword ?? ""} /></label>
          <label>Canonical URL<input name="canonicalUrl" defaultValue={a?.canonicalUrl ?? ""} /></label>
          <label><input type="checkbox" name="robotsNoindex" defaultChecked={a?.robotsNoindex} /> Ẩn khỏi chỉ mục</label>
        </> : <label>Loại trang<select name="kind" disabled={!!summary} defaultValue={p?.page.kind ?? "custom"}>
          {Object.entries(kinds).map(([key, label]) => <option key={key} value={key}>{label}</option>)}</select></label>}
        <label>Tiêu đề SEO<input name="seoTitle" defaultValue={item?.seoTitle ?? ""} /></label>
        <label>Mô tả SEO<textarea name="seoDescription" defaultValue={item?.seoDescription ?? ""} /></label>
        <ProductRichText id="content-document" label="Nội dung" initialJson={JSON.stringify(item?.contentJson ?? emptyDocument)}
          productCards={article} disabled={locked || busy} onChange={locked ? undefined : change => {
            setDocument(change && "json" in change ? change.json : undefined);
            markChanged(true);
          }} contentTools={editor => <RichTools editor={editor} cards={article} canReadCatalog={canReadCatalog} />} />
        {!locked && <button type="submit" className="button" disabled={busy || stale}>Lưu nội dung</button>}
      </fieldset>
    </form>
    {(save.error || action.error) && <FormError error={save.error ?? action.error} />}
    {summary && <><p role="status">{states[summary.status]}{changed ? " · Có thay đổi chưa lưu" : ""}</p>
      <div className="catalog-actions">
        <button type="button" className="button secondary" onClick={() => showPreview(!preview)}>{preview ? "Đóng xem trước" : "Xem bản đã lưu"}</button>
        {article && summary.status === "draft" && <button type="button" className="button" disabled={busy || stale || changed} onClick={() => action.mutate("submit-review")}>Gửi duyệt</button>}
        {canPublish && summary.status === (article ? "in_review" : "draft") &&
          <button type="button" className="button" disabled={busy || stale || changed} onClick={() => action.mutate("publish")}>Xuất bản</button>}
        {canPublish && article && summary.status === "published" && <button type="button" className="button secondary" disabled={busy || stale || changed}
          onClick={() => { if (window.confirm("Lưu trữ bài và chuyển các đường dẫn cũ về trang Kiến thức?")) action.mutate("archive"); }}>Lưu trữ</button>}
      </div></>}
    {preview && <section aria-label="Xem trước"><h4>Xem trước bản đã lưu</h4>
      {article ? previewQuery.isError ? <FormError error={previewQuery.error} /> : previewQuery.isPending ? <Pending /> :
        !previewChanged && previewQuery.data?.parts.map((part, index) => part.productId ? <p key={index}>Thẻ sản phẩm · {part.productId}</p>
          : <div key={index} dangerouslySetInnerHTML={{ __html: part.html ?? "" }} />)
        : <div dangerouslySetInnerHTML={{ __html: p?.contentHtml ?? "" }} />}
    </section>}
    <SeoPageCheckPanel
      entityType={article ? "article" : "page"}
      entityId={summary?.id}
      rowVersion={summary?.rowVersion}
      livePreview={{
        title: item?.seoTitle || summary?.title,
        description: item?.seoDescription || a?.article.excerpt,
        path: summary?.slug ? `${article ? "/kien-thuc/" : "/trang/"}${summary.slug}` : undefined,
        ogType: article ? "article" : "website"
      }}
    />
  </>;
}
