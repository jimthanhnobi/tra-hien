"use client";

import { useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import type { Editor } from "@tiptap/react";
import type { components } from "@teapremium/api-client";
import { CatalogApi } from "../../lib/catalog-api";
import { ProductsApi } from "../../lib/products-api";
import { MediaPicker } from "../catalog/media-picker";
import { useAdmin } from "../providers";
import { FormError, Pending } from "../ui";
import { required } from "./content-utils";

type Asset = components["schemas"]["AssetView"];
type Reference = components["schemas"]["ArticleReference"];
const referenceTypes = { material: "Chất liệu", artisan: "Nghệ nhân", category: "Danh mục sản phẩm", product_type: "Loại sản phẩm" };

function useUpload(onSuccess: (asset: Asset) => void) {
  const { api } = useAdmin();
  return useMutation({ mutationFn: (file: File) => new ProductsApi(api).upload(file, undefined, fetch, "content"), onSuccess });
}

export function AssetField({ title, value, onChange, canReadCatalog }: {
  title: string; value: string; onChange: (id: string, alt?: string) => void; canReadCatalog: boolean;
}) {
  const upload = useUpload(asset => onChange(asset.id, asset.defaultAlt ?? undefined));
  return <section aria-label={title}>
    {canReadCatalog ? <MediaPicker label={title} value={value} onChange={id => { if (!id) onChange(""); }}
      onPick={asset => onChange(asset.id, asset.defaultAlt ?? undefined)} />
      : <><p>{title}{value ? " đã chọn" : " chưa chọn"}</p>{value && <button type="button" className="button secondary" onClick={() => onChange("")}>Bỏ ảnh</button>}</>}
    <label>Tải {title.toLowerCase()}<input type="file" accept="image/jpeg,image/png,image/webp,image/avif" disabled={upload.isPending}
      onChange={event => { const file = event.target.files?.[0]; if (file) upload.mutate(file); }} /></label>
    {upload.isPending && <Pending>Đang tải ảnh…</Pending>}{upload.error && <FormError error={upload.error} />}
  </section>;
}

export function RichTools({ editor, cards, canReadCatalog }: { editor: Editor; cards: boolean; canReadCatalog: boolean }) {
  const { api } = useAdmin();
  const [product, setProduct] = useState("");
  const [search, setSearch] = useState("");
  const [href, setHref] = useState("");
  const [alt, setAlt] = useState("");
  const [media, setMedia] = useState<Asset>();
  const upload = useUpload(setMedia);
  const products = useQuery({ queryKey: ["content", "product-options", search], enabled: cards && canReadCatalog && search.length >= 2,
    queryFn: ({ signal }) => new CatalogApi(api).searchProducts({ page: 1, pageSize: 10, q: search, status: "active" }, signal) });
  function insertCard() {
    const position = editor.state.selection.$to;
    const end = position.depth > 0 ? position.after(1) : position.pos;
    editor.chain().insertContentAt(end, { type: "productCard", attrs: { productId: product } }).focus().run();
    setProduct("");
  }
  return <div className="catalog-actions">
    <label>Địa chỉ liên kết<input value={href} onChange={e => setHref(e.target.value)} /></label>
    <button type="button" className="button secondary" disabled={!href || !/^(https?:\/\/|\/(?!\/)|#)/i.test(href)}
      onMouseDown={e => e.preventDefault()} onClick={() => editor.chain().focus().setLink({ href }).run()}>Gắn liên kết</button>
    <button type="button" className="button secondary" onMouseDown={e => e.preventDefault()} onClick={() => editor.chain().focus().unsetLink().run()}>Bỏ liên kết</button>
    <label>Tải ảnh nội dung<input type="file" accept="image/jpeg,image/png,image/webp,image/avif" disabled={upload.isPending}
      onChange={e => { const file = e.target.files?.[0]; if (file) upload.mutate(file); }} /></label>
    {upload.error && <FormError error={upload.error} />}
    {canReadCatalog && <MediaPicker label="Chọn ảnh nội dung" value={media?.id ?? ""} onChange={id => { if (!id) setMedia(undefined); }} onPick={setMedia} />}
    {media && <><label>Mô tả ảnh nội dung<input value={alt} maxLength={125} onChange={e => setAlt(e.target.value)} /></label>
      <button type="button" className="button secondary" onClick={() => {
        editor.chain().focus().setImage({ src: media.url, alt }).run();
        setMedia(undefined); setAlt("");
      }}>Chèn ảnh</button></>}
    {cards && <>{canReadCatalog && <><label>Tìm sản phẩm<input type="search" value={search} onChange={e => setSearch(e.target.value)} /></label>
      {products.error && <FormError error={products.error} />}
      {products.data?.items.map(x => x.id && <button type="button" className="button secondary" key={x.id} onClick={() => setProduct(x.id!)}>{x.name}</button>)}</>}
      <label>ID sản phẩm<input value={product} onChange={e => setProduct(e.target.value)} /></label>
      <button type="button" className="button secondary" disabled={!isId(product)} onClick={insertCard}>Chèn thẻ sản phẩm</button></>}
  </div>;
}

function isId(value: string) { return /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(value); }

export function ReferenceFields({ value, onChange, canReadCatalog }: {
  value: Reference[]; onChange: (items: Reference[]) => void; canReadCatalog: boolean;
}) {
  const { api } = useAdmin();
  const [type, setType] = useState<keyof typeof referenceTypes>("material");
  const [id, setId] = useState("");
  const [open, setOpen] = useState(false);
  const [page, setPage] = useState(1);
  const options = useQuery({ queryKey: ["content", "reference", type, page], enabled: canReadCatalog && open,
    queryFn: async ({ signal }) => {
      const catalog = new CatalogApi(api);
      const query = { page, pageSize: 20 };
      return type === "product_type" ? required((await api.client.GET("/api/v1/admin/product-types", { params: { query }, signal })).data)
        : catalog.list(type === "material" ? "materials" : type === "artisan" ? "artisans" : "categories", query, signal);
    } });
  return <section aria-label="Liên kết nội dung"><h4>Liên kết nội dung</h4>
    <ul>{value.map(x => <li key={x.targetType + x.targetId}>{referenceTypes[x.targetType as keyof typeof referenceTypes]} · {x.targetId}
      <button className="button secondary" type="button" onClick={() => onChange(value.filter(item => item !== x))}>Bỏ liên kết</button></li>)}</ul>
    <label>Loại liên kết<select value={type} onChange={e => { setType(e.target.value as keyof typeof referenceTypes); setId(""); setPage(1); }}>
      {Object.entries(referenceTypes).map(([key, label]) => <option key={key} value={key}>{label}</option>)}</select></label>
    {canReadCatalog && <button className="button secondary" type="button" onClick={() => setOpen(!open)}>{open ? "Đóng danh sách" : "Chọn từ Catalog"}</button>}
    {open && <>{options.error && <FormError error={options.error} />}
      {options.data?.items.map(row => <button className="button secondary" type="button" onClick={() => setId(row.id)} key={row.id}>{row.name}</button>)}
      <button type="button" className="button secondary" disabled={page <= 1} onClick={() => setPage(page - 1)}>Trang liên kết trước</button>
      <button type="button" className="button secondary" disabled={page * 20 >= Number(options.data?.totalItems ?? 0)} onClick={() => setPage(page + 1)}>Trang liên kết sau</button></>}
    <label>ID mục liên kết<input value={id} onChange={e => setId(e.target.value)} /></label>
    <button className="button secondary" type="button" disabled={!isId(id) || value.some(x => x.targetType === type && x.targetId === id)}
      onClick={() => { onChange([...value, { targetType: type, targetId: id }]); setId(""); }}>Thêm liên kết</button>
  </section>;
}
