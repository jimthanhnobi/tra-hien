"use client";

import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { JSONContent } from "@tiptap/react";
import type { components } from "@teapremium/api-client";
import { ApiError } from "../../lib/api";
import { CatalogApi } from "../../lib/catalog-api";
import { useAdmin } from "../providers";
import { FormError, Pending } from "../ui";
import { ProductRichText } from "../products/product-rich-text";
import { AssetField, RichTools } from "./editor-tools";
import { field, required, states } from "./content-utils";
import { EditorialSession, EditorialWarning, useEditorialReload, versionConflict } from "./editorial-session";
import { SeoPageCheckPanel } from "../seo/seo-page-check-panel";

type Schema = components["schemas"];
type Landing = Schema["AdminLandingPage"];
type Filter = Schema["LandingPageFilter"];
type AttributeFilter = Schema["LandingPageAttributeFilter"];
type CatalogOption = { id: string; name: string };

const emptyDocument: JSONContent = { type: "doc", content: [{ type: "paragraph" }] };
const emptyFilter: Filter = { inStockOnly: false };

function countWords(doc: JSONContent | undefined): number {
  if (!doc) return 0;
  const parts: string[] = [];
  const walk = (node: JSONContent) => {
    if (node.type === "text" && typeof node.text === "string") parts.push(node.text);
    if (node.type === "hardBreak") parts.push(" ");
    if (Array.isArray(node.content)) {
      const block = node.type !== "text" && node.type !== "doc";
      if (block) parts.push(" ");
      for (const child of node.content) walk(child);
      if (block) parts.push(" ");
    }
  };
  walk(doc);
  const text = parts.join("").trim();
  return text ? text.split(/\s+/).length : 0;
}

function isUuid(value: string) {
  return /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(value.trim());
}

export function LandingPagePanel({ id, select, canPublish, canReadCatalog }: {
  id: string;
  select: (id: string) => void;
  canPublish: boolean;
  canReadCatalog: boolean;
}) {
  const { api } = useAdmin();
  const query = useQuery({
    queryKey: ["content", "landing-pages", id],
    enabled: id !== "new",
    queryFn: async ({ signal }) => required((await api.client.GET("/api/v1/admin/landing-pages/{id}", { params: { path: { id } }, signal })).data)
  });
  const catalogOptions = useQuery({
    queryKey: ["content", "landing-filter-options"],
    enabled: canReadCatalog,
    queryFn: async ({ signal }) => {
      const catalog = new CatalogApi(api);
      const q = { page: 1, pageSize: 100 };
      const [categories, productTypes, materials, artisans] = await Promise.all([
        catalog.list("categories", q, signal),
        required((await api.client.GET("/api/v1/admin/product-types", { params: { query: q }, signal })).data),
        catalog.list("materials", q, signal),
        catalog.list("artisans", q, signal)
      ]);
      return {
        categories: categories.items.map(x => ({ id: x.id, name: x.name })),
        productTypes: productTypes.items.map(x => ({ id: x.id, name: x.name })),
        materials: materials.items.map(x => ({ id: x.id, name: x.name })),
        artisans: artisans.items.map(x => ({ id: x.id, name: x.name }))
      };
    }
  });
  if ((query.isError && !query.data) || (canReadCatalog && catalogOptions.isError && !catalogOptions.data))
    return <FormError error={query.error ?? catalogOptions.error} />;
  if ((id !== "new" && !query.data) || (canReadCatalog && !catalogOptions.data)) return <Pending />;
  return <EditorialSession latest={query.data} version={row => row.landingPage.rowVersion}>
    {(opened, newer, acknowledge) => <LandingPageForm
      item={opened}
      options={catalogOptions.data}
      select={select}
      canPublish={canPublish}
      canReadCatalog={canReadCatalog}
      newer={newer}
      acknowledge={acknowledge}
      loadLatest={async () => {
        const result = await query.refetch({ throwOnError: true });
        if (result.data) acknowledge(result.data);
      }} />}
  </EditorialSession>;
}

function LandingPageForm({ item, options, select, canPublish, canReadCatalog, newer, loadLatest, acknowledge }: {
  item?: Landing;
  options?: { categories: CatalogOption[]; productTypes: CatalogOption[]; materials: CatalogOption[]; artisans: CatalogOption[] };
  select: (id: string) => void;
  canPublish: boolean;
  canReadCatalog: boolean;
  newer: boolean;
  loadLatest: () => Promise<void>;
  acknowledge: (updated: Landing) => void;
}) {
  const { api } = useAdmin();
  const cache = useQueryClient();
  const summary = item?.landingPage;
  const locked = summary?.status === "archived" || (summary?.status === "published" && !canPublish);

  const [introDoc, setIntroDoc] = useState<JSONContent | undefined>(undefined);
  const [hasBody, setHasBody] = useState(!!item?.bodyJson);
  const [bodyDoc, setBodyDoc] = useState<JSONContent | undefined>(undefined);
  const [cover, setCover] = useState(item?.coverMediaId ?? "");
  const [filter, setFilter] = useState<Filter>(item?.filter ?? emptyFilter);
  const [redirectTo, setRedirectTo] = useState("");
  const [changed, markChanged] = useState(false);
  const [preview, showPreview] = useState(false);

  const introWordCount = introDoc !== undefined
    ? countWords(introDoc)
    : Number(item?.introWordCount ?? 0);

  const onSaved = async (updated: Landing) => {
    const queryKey = ["content", "landing-pages", updated.landingPage.id];
    await cache.cancelQueries({ queryKey, exact: true });
    cache.setQueryData<Landing>(queryKey, latest => !latest || latest.landingPage.rowVersion === summary?.rowVersion ? updated : latest);
    if (summary) acknowledge(updated);
    else select(updated.landingPage.id);
    await cache.invalidateQueries({ queryKey: ["content", "landing-pages"] });
  };

  const buildFilter = (): Filter => ({
    categoryIds: filter.categoryIds?.length ? filter.categoryIds : null,
    productTypeIds: filter.productTypeIds?.length ? filter.productTypeIds : null,
    materialIds: filter.materialIds?.length ? filter.materialIds : null,
    artisanIds: filter.artisanIds?.length ? filter.artisanIds : null,
    attributes: filter.attributes?.length ? filter.attributes : null,
    priceMin: filter.priceMin !== undefined && filter.priceMin !== null && filter.priceMin !== "" ? Number(filter.priceMin) : null,
    priceMax: filter.priceMax !== undefined && filter.priceMax !== null && filter.priceMax !== "" ? Number(filter.priceMax) : null,
    inStockOnly: !!filter.inStockOnly
  });

  const save = useMutation({
    mutationFn: async (form: FormData) => {
      const request: Schema["LandingPageRequest"] = {
        slug: field(form, "slug"),
        title: field(form, "title"),
        h1: field(form, "h1"),
        introJson: (introDoc ?? item?.introJson ?? emptyDocument) as Schema["JsonElement"],
        bodyJson: hasBody ? ((bodyDoc ?? item?.bodyJson ?? emptyDocument) as Schema["JsonElement"]) : null,
        filter: buildFilter(),
        coverMediaId: cover || null,
        focusKeyword: field(form, "focusKeyword") || null,
        seoTitle: field(form, "seoTitle") || null,
        seoDescription: field(form, "seoDescription") || null,
        robotsNoindex: form.has("robotsNoindex")
      };
      if (!summary) return required((await api.client.POST("/api/v1/admin/landing-pages", { body: request })).data);
      const patch: Schema["LandingPagePatch"] = { ...request, rowVersion: summary.rowVersion };
      return required((await api.client.PATCH("/api/v1/admin/landing-pages/{id}", { params: { path: { id: summary.id } }, body: patch })).data);
    },
    onSuccess: onSaved
  });

  const publish = useMutation({
    mutationFn: async () => {
      if (!summary) throw new ApiError(400, {});
      return required((await api.client.POST("/api/v1/admin/landing-pages/{id}/publish", {
        params: { path: { id: summary.id } },
        body: { rowVersion: summary.rowVersion }
      })).data);
    },
    onSuccess: onSaved
  });

  const archive = useMutation({
    mutationFn: async () => {
      if (!summary) throw new ApiError(400, {});
      return required((await api.client.POST("/api/v1/admin/landing-pages/{id}/archive", {
        params: { path: { id: summary.id } },
        body: { rowVersion: summary.rowVersion, redirectTo: redirectTo.trim() || null }
      })).data);
    },
    onSuccess: onSaved
  });

  const previewQuery = useQuery({
    queryKey: ["content", "landing-preview", summary?.id, summary?.rowVersion],
    enabled: preview && !!summary,
    queryFn: async ({ signal }) => required((await api.client.GET("/api/v1/admin/landing-pages/{id}/preview-products", {
      params: { path: { id: summary!.id }, query: { page: 1, pageSize: 20 } },
      signal
    })).data)
  });

  const reload = useEditorialReload(loadLatest, changed);
  const busy = save.isPending || publish.isPending || archive.isPending || reload.pending;
  const stale = newer || versionConflict(save.error) || versionConflict(publish.error) || versionConflict(archive.error);

  const updateFilter = (next: Partial<Filter>) => {
    setFilter(current => ({ ...current, ...next }));
    markChanged(true);
  };

  return <>
    <h3>{summary?.title ?? "Tạo trang chủ đề mới"}</h3>
    {stale && <EditorialWarning reload={reload} busy={busy} />}
    {item && item.warnings.length > 0 && <div role="alert" className="catalog-card">
      {item.warnings.map(w => <p key={w.code}>{w.message} ({w.actualCount}/{w.minimumCount} sản phẩm)</p>)}
    </div>}
    <form className="catalog-form" onChange={event => {
      if (event.target instanceof HTMLElement && event.target.getAttribute("name")) markChanged(true);
    }} onSubmit={event => {
      event.preventDefault();
      if (!locked && !busy && !stale) save.mutate(new FormData(event.currentTarget));
    }}>
      <fieldset disabled={locked || busy}>
        <label>Tiêu đề<input name="title" defaultValue={summary?.title} required maxLength={300} /></label>
        <label>Tiêu đề H1<input name="h1" defaultValue={summary?.h1} required maxLength={300} /></label>
        <label>Đường dẫn (slug)<input name="slug" defaultValue={summary?.slug} required maxLength={80} pattern="[a-z0-9]+(-[a-z0-9]+)*" /></label>
        <AssetField title="Ảnh bìa" value={cover} onChange={next => { setCover(next); markChanged(true); }} canReadCatalog={canReadCatalog} />

        <p role="status" aria-label="Đếm từ giới thiệu">
          Số từ đoạn giới thiệu: {introWordCount} / 150 từ tối thiểu{introWordCount < 150 ? " (chưa đủ để xuất bản)" : " (đạt)"}
        </p>
        <ProductRichText
          id="landing-intro"
          label="Đoạn giới thiệu (≥ 150 từ)"
          initialJson={JSON.stringify(item?.introJson ?? emptyDocument)}
          productCards={false}
          disabled={locked || busy}
          onChange={locked ? undefined : change => {
            setIntroDoc(change && "json" in change ? change.json : undefined);
            markChanged(true);
          }}
          contentTools={editor => <RichTools editor={editor} cards={false} canReadCatalog={canReadCatalog} />} />

        <div className="catalog-actions">
          <button type="button" className="button secondary" onClick={() => { setHasBody(!hasBody); if (hasBody) setBodyDoc(undefined); markChanged(true); }}>
            {hasBody ? "Bỏ nội dung mở rộng" : "Thêm nội dung mở rộng"}
          </button>
        </div>
        {hasBody && <ProductRichText
          id="landing-body"
          label="Nội dung mở rộng"
          initialJson={JSON.stringify(item?.bodyJson ?? emptyDocument)}
          productCards={false}
          disabled={locked || busy}
          onChange={locked ? undefined : change => {
            setBodyDoc(change && "json" in change ? change.json : undefined);
            markChanged(true);
          }}
          contentTools={editor => <RichTools editor={editor} cards={false} canReadCatalog={canReadCatalog} />} />}

        <FilterBuilder
          filter={filter}
          options={options}
          canReadCatalog={canReadCatalog}
          onChange={updateFilter} />

        <label>Từ khóa chính<input name="focusKeyword" defaultValue={item?.focusKeyword ?? ""} maxLength={200} /></label>
        <label>Tiêu đề SEO<input name="seoTitle" defaultValue={item?.seoTitle ?? ""} maxLength={300} /></label>
        <label>Mô tả SEO<textarea name="seoDescription" defaultValue={item?.seoDescription ?? ""} maxLength={1000} /></label>
        <label><input type="checkbox" name="robotsNoindex" defaultChecked={summary?.robotsNoindex ?? false} /> Ẩn khỏi chỉ mục (thủ công)</label>

        {!locked && <button type="submit" className="button" disabled={busy || stale}>Lưu trang chủ đề</button>}
      </fieldset>
    </form>
    {(save.error || publish.error || archive.error) && <FormError error={save.error ?? publish.error ?? archive.error} />}
    {summary && <>
      <p role="status">
        {states[summary.status]} · {item?.matchingProductCount ?? 0} sản phẩm khớp · {item?.indexable ? "Đủ điều kiện index" : "Đang noindex"}
        {changed ? " · Có thay đổi chưa lưu" : ""}
      </p>
      <div className="catalog-actions">
        <button type="button" className="button secondary" onClick={() => showPreview(!preview)}>
          {preview ? "Đóng xem trước sản phẩm" : "Xem trước sản phẩm khớp"}
        </button>
        {canPublish && (summary.status === "draft" || summary.status === "archived") &&
          <button type="button" className="button" disabled={busy || stale || changed} onClick={() => publish.mutate()}>Xuất bản</button>}
        {canPublish && summary.status === "published" && <>
          <label>Đích chuyển hướng 301 (tùy chọn)<input value={redirectTo} onChange={e => setRedirectTo(e.target.value)} placeholder="/danh-muc/am-tra" /></label>
          <button type="button" className="button secondary" disabled={busy || stale || changed} onClick={() => archive.mutate()}>Lưu trữ</button>
        </>}
      </div>
    </>}
    {preview && <section aria-label="Xem trước sản phẩm khớp" className="catalog-card">
      <h4>Sản phẩm khớp bộ lọc</h4>
      {previewQuery.isPending ? <Pending /> : previewQuery.isError ? <FormError error={previewQuery.error} /> : <>
        <p>Tổng cộng: {previewQuery.data.totalItems} sản phẩm</p>
        {Number(previewQuery.data.totalItems) < 4 && <p role="alert">Cảnh báo: Dưới 4 sản phẩm khớp — trang sẽ tự đặt noindex và không vào sitemap.</p>}
        <ul>{previewQuery.data.items.map(card => <li key={card.slug}>{card.name} ({card.slug})</li>)}</ul>
      </>}
    </section>}
    <SeoPageCheckPanel
      entityType="landing"
      entityId={summary?.id}
      rowVersion={summary?.rowVersion}
      livePreview={{
        title: item?.seoTitle || summary?.title,
        description: item?.seoDescription,
        path: summary?.slug ? `/chu-de/${summary.slug}` : undefined,
        ogType: "website"
      }}
    />
  </>;
}

function FilterBuilder({ filter, options, canReadCatalog, onChange }: {
  filter: Filter;
  options?: { categories: CatalogOption[]; productTypes: CatalogOption[]; materials: CatalogOption[]; artisans: CatalogOption[] };
  canReadCatalog: boolean;
  onChange: (next: Partial<Filter>) => void;
}) {
  const [attrCode, setAttrCode] = useState("");
  const [attrOptions, setAttrOptions] = useState("");
  const [attrMin, setAttrMin] = useState("");
  const [attrMax, setAttrMax] = useState("");

  const addAttribute = () => {
    const code = attrCode.trim();
    if (!code) return;
    const optionCodes = attrOptions.split(",").map(s => s.trim()).filter(Boolean);
    const entry: AttributeFilter = optionCodes.length > 0
      ? { code, optionCodes }
      : { code, min: attrMin.trim() ? Number(attrMin) : null, max: attrMax.trim() ? Number(attrMax) : null };
    onChange({ attributes: [...(filter.attributes ?? []).filter(a => a.code !== code), entry] });
    setAttrCode("");
    setAttrOptions("");
    setAttrMin("");
    setAttrMax("");
  };

  return <section aria-label="Bộ lọc trang chủ đề" className="catalog-card">
    <h4>Bộ lọc sản phẩm (AND)</h4>
    <IdGroup label="Danh mục" ids={filter.categoryIds ?? []} options={options?.categories} canReadCatalog={canReadCatalog}
      onChange={categoryIds => onChange({ categoryIds })} />
    <IdGroup label="Loại sản phẩm" ids={filter.productTypeIds ?? []} options={options?.productTypes} canReadCatalog={canReadCatalog}
      onChange={productTypeIds => onChange({ productTypeIds })} />
    <IdGroup label="Chất liệu" ids={filter.materialIds ?? []} options={options?.materials} canReadCatalog={canReadCatalog}
      onChange={materialIds => onChange({ materialIds })} />
    <IdGroup label="Nghệ nhân" ids={filter.artisanIds ?? []} options={options?.artisans} canReadCatalog={canReadCatalog}
      onChange={artisanIds => onChange({ artisanIds })} />
    <label>Giá tối thiểu (VND)<input type="number" min={0} value={filter.priceMin ?? ""}
      onChange={e => onChange({ priceMin: e.target.value ? Number(e.target.value) : null })} /></label>
    <label>Giá tối đa (VND)<input type="number" min={0} value={filter.priceMax ?? ""}
      onChange={e => onChange({ priceMax: e.target.value ? Number(e.target.value) : null })} /></label>
    <label><input type="checkbox" checked={!!filter.inStockOnly}
      onChange={e => onChange({ inStockOnly: e.target.checked })} /> Chỉ sản phẩm còn hàng</label>
    <div>
      <h5>Thuộc tính lọc</h5>
      <ul>{(filter.attributes ?? []).map(a => <li key={a.code}>
        {a.code}: {a.optionCodes?.length ? a.optionCodes.join(", ") : `${a.min ?? ""}–${a.max ?? ""}`}
        <button type="button" className="button secondary"
          onClick={() => onChange({ attributes: (filter.attributes ?? []).filter(x => x.code !== a.code) })}>Bỏ</button>
      </li>)}</ul>
      <div className="catalog-actions">
        <label>Mã thuộc tính<input value={attrCode} onChange={e => setAttrCode(e.target.value)} placeholder="capacity" /></label>
        <label>Mã lựa chọn (cách nhau dấu phẩy)<input value={attrOptions} onChange={e => setAttrOptions(e.target.value)} placeholder="chu_ne,tu_ne" /></label>
        <label>Min<input type="number" value={attrMin} onChange={e => setAttrMin(e.target.value)} /></label>
        <label>Max<input type="number" value={attrMax} onChange={e => setAttrMax(e.target.value)} /></label>
        <button type="button" className="button secondary" onClick={addAttribute}>Thêm thuộc tính</button>
      </div>
    </div>
  </section>;
}

function IdGroup({ label, ids, options, canReadCatalog, onChange }: {
  label: string;
  ids: string[];
  options?: CatalogOption[];
  canReadCatalog: boolean;
  onChange: (next: string[]) => void;
}) {
  const [selected, setSelected] = useState("");
  const [manual, setManual] = useState("");
  const labelFor = (id: string) => options?.find(x => x.id === id)?.name ?? id;
  const add = (id: string) => {
    const trimmed = id.trim();
    if (!isUuid(trimmed) || ids.includes(trimmed)) return;
    onChange([...ids, trimmed]);
  };
  return <div>
    <strong>{label}</strong>
    <ul>{ids.map(id => <li key={id}>{labelFor(id)}
      <button type="button" className="button secondary" onClick={() => onChange(ids.filter(x => x !== id))}>Bỏ</button>
    </li>)}</ul>
    {canReadCatalog && options ? <div className="catalog-actions">
      <select aria-label={`Chọn ${label}`} value={selected} onChange={e => setSelected(e.target.value)}>
        <option value="">Chọn {label.toLowerCase()}</option>
        {options.map(opt => <option key={opt.id} value={opt.id}>{opt.name}</option>)}
      </select>
      <button type="button" className="button secondary" disabled={!selected}
        onClick={() => { add(selected); setSelected(""); }}>Thêm {label.toLowerCase()}</button>
    </div> : <div className="catalog-actions">
      <input aria-label={`ID ${label}`} value={manual} onChange={e => setManual(e.target.value)} placeholder="UUID" />
      <button type="button" className="button secondary" disabled={!isUuid(manual)}
        onClick={() => { add(manual); setManual(""); }}>Thêm {label.toLowerCase()}</button>
    </div>}
  </div>;
}
