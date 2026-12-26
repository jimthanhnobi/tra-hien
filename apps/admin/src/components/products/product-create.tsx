"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Loader2, Save } from "lucide-react";
import { ApiError } from "../../lib/api";
import {
  buildAttributes,
  nullable,
  parseVnd,
  type DimensionDraft
} from "../../lib/product-forms";
import { RECOMMENDED_ALT_MAX, toPositiveDim } from "../../lib/product-image-seo";
import {
  ProductsApi,
  editorKey,
  productIdPattern,
  productRoute,
  productsKey,
  type Product,
  type ProductCreateBody,
  type ProductImage
} from "../../lib/products-api";
import { useAdmin } from "../providers";
import { SeoPageCheckPanel } from "../seo/seo-page-check-panel";
import {
  Button,
  FormErrorBanner,
  FormField,
  Modal,
  PageHeader,
  SectionAnchorBar,
  SectionCard,
  SectionCardBody,
  SectionCardHeader,
  Textarea,
  buttonClassName,
  useToast,
  type SectionAnchorItem
} from "../ui/index";
import {
  ProductAttributesSection,
  useAttributeReconciliation,
  type AttributeDraftMap
} from "./product-attributes";
import { inputError, slugProblem, toggleId } from "./product-fields";
import {
  ProductClassificationCard,
  ProductInformation,
  type ProductInfoTextKey,
  type RichTextChange
} from "./product-information";
import { ProductImages } from "./product-media";
import { useProductNavigationGuard } from "./product-navigation";
import { PublicationChecklist } from "./product-publication";
import { useAttributes, useProductTypes, useTaxonomy } from "./product-references";
import { useProductSections } from "./product-sections";
import { ProductSeoSection, type ProductSeoTextKey } from "./product-seo";
import type { ProductUser } from "./products-screen";
import { VariantFormFields, useVariantForm } from "./product-variants";

type Draft = Partial<Omit<ProductCreateBody, "defaultVariant" | "attributes">>;

interface LocalImage {
  readonly id: string;
  readonly file: File;
  readonly url: string;
  /** Empty until the owner writes one; the product name is used meanwhile. */
  readonly alt: string;
  readonly width?: number;
  readonly height?: number;
}

const IMAGE_TYPES = "image/jpeg,image/png,image/webp,image/avif";
const MAX_IMAGE_BYTES = 15 * 1024 * 1024;
const NO_ISSUES: [] = [];
const noop = () => {};

function imageAlt(image: LocalImage, index: number, name: string) {
  return image.alt.trim() || (name ? (index === 0 ? name : `${name} – ảnh ${index + 1}`) : "");
}

function wordCount(html?: string | null) {
  const text = (html ?? "").replace(/<[^>]*>/g, " ").replace(/&nbsp;/g, " ").trim();
  return text ? text.split(/\s+/).length : 0;
}

/** Field errors of the first variant come back as `defaultVariant.price…`. */
function variantFailure(error: unknown) {
  if (!(error instanceof ApiError)) return undefined;
  const entries = Object.entries(error.fields).flatMap(([field, messages]) => {
    const own = /^defaultVariant\.(.+)$/i.exec(field)?.[1];
    return own ? [[own.charAt(0).toLowerCase() + own.slice(1), messages] as const] : [];
  });
  return entries.length || error.code.startsWith("sku_")
    ? new ApiError(error.status, { code: error.code, errors: Object.fromEntries(entries) })
    : undefined;
}

export function CreateProduct({ user }: { user: ProductUser }) {
  const { api: admin, queries } = useAdmin();
  const api = useMemo(() => new ProductsApi(admin), [admin]);
  const router = useRouter();
  const toast = useToast();

  const types = useProductTypes();
  const categories = useTaxonomy("categories");
  const materials = useTaxonomy("materials");
  const artisans = useTaxonomy("artisans");

  const [draft, setDraft] = useState<Draft>({});
  const [attrDraft, setAttrDraft] = useState<AttributeDraftMap>({});
  const [images, setImages] = useState<LocalImage[]>([]);
  const [coverId, setCoverId] = useState("");
  const [altTarget, setAltTarget] = useState<{ id: string; text: string } | null>(null);
  const [ogPreview, setOgPreview] = useState<{ url?: string | null; label?: string | null }>();
  const [error, setError] = useState<unknown>();
  const [progress, setProgress] = useState("");
  const busy = useRef(false);
  const fileInput = useRef<HTMLInputElement>(null);
  const pending = progress !== "";

  const typeId = draft.productTypeId ?? "";
  const definitions = useAttributes(typeId || undefined);
  const productDefinitions = useMemo(
    () => (definitions.data ?? []).filter((def) => def.scope === "product"),
    [definitions.data]
  );
  const variantDefinitions = useMemo(
    () => (definitions.data ?? []).filter((def) => def.scope === "variant"),
    [definitions.data]
  );
  const attributes = useAttributeReconciliation(
    productDefinitions,
    attrDraft,
    definitions.isError || definitions.isFetching
  );
  const variantError = useMemo(() => variantFailure(error), [error]);
  const variantForm = useVariantForm({
    rowVersion: "",
    canPrice: user.permissions.includes("pricing.write"),
    owner: user.roles.includes("owner"),
    canEnableUniquePiece: true,
    definitions: variantDefinitions,
    failure: variantError
  });

  const { activeSection, scrollToSection, inspectTab } = useProductSections(true);
  const dirty =
    Object.keys(draft).length > 0 ||
    attributes.hasChanges ||
    images.length > 0 ||
    [variantForm.price, variantForm.weight, variantForm.threshold, variantForm.current.sku, variantForm.current.barcode, variantForm.current.isUniquePiece].some(Boolean) ||
    Object.values(variantForm.currentDims ?? {}).some(Boolean) ||
    Object.keys(variantForm.attrs).length > 0;
  useProductNavigationGuard(dirty, pending);

  // Picked files are shown through object URLs, which must be released again.
  const urls = useRef(new Set<string>());
  useEffect(() => {
    const held = urls.current;
    return () => {
      for (const url of held) URL.revokeObjectURL(url);
      held.clear();
    };
  }, []);

  const change = useCallback((next: (old: Draft) => Draft) => {
    setError(undefined);
    setDraft((old) => {
      const draft = next(old);
      // An emptied field is left out, so the server keeps its own default.
      return Object.fromEntries(
        Object.entries(draft).filter(([, value]) => value != null && value !== "" && value !== false && !(Array.isArray(value) && value.length === 0))
      ) as Draft;
    });
  }, []);
  const setText = useCallback(
    (key: ProductInfoTextKey | ProductSeoTextKey, value: string) => change((old) => ({ ...old, [key]: value })),
    [change]
  );
  const setDescription = useCallback(
    (value: RichTextChange) => change((old) => ({ ...old, descriptionHtml: value && "html" in value ? value.html : null })),
    [change]
  );
  const setCare = useCallback(
    (value: RichTextChange) => change((old) => ({ ...old, careHtml: value && "html" in value ? value.html : null })),
    [change]
  );
  const resetVariantAttributes = variantForm.setAttrs;
  const setType = useCallback(
    (productTypeId: string) => {
      setAttrDraft({});
      resetVariantAttributes({});
      change((old) => ({ ...old, productTypeId }));
    },
    [change, resetVariantAttributes]
  );
  const setPrimaryCategory = useCallback(
    (id: string) =>
      change((old) => ({
        ...old,
        primaryCategoryId: id || null,
        categoryIds: id ? toggleId(old.categoryIds ?? [], id, true) : old.categoryIds
      })),
    [change]
  );
  const toggleCategory = useCallback(
    (id: string, checked: boolean) =>
      change((old) => ({
        ...old,
        categoryIds: toggleId(old.categoryIds ?? [], id, checked),
        primaryCategoryId: !checked && old.primaryCategoryId === id ? null : old.primaryCategoryId
      })),
    [change]
  );
  const setAttribute = useCallback(
    (id: string, value: string | DimensionDraft) => {
      const definition = productDefinitions.find((def) => def.id === id);
      if (!definition) return;
      setError(undefined);
      setAttrDraft((old) => ({ ...old, [id]: { definition, value } }));
    },
    [productDefinitions]
  );

  function addFiles(files: FileList | null) {
    const picked = [...(files ?? [])];
    const good = picked.filter((file) => IMAGE_TYPES.includes(file.type) && file.size > 0 && file.size <= MAX_IMAGE_BYTES);
    if (good.length < picked.length) {
      toast.warning(
        `Bỏ qua ${picked.length - good.length} tệp`,
        "Chỉ nhận ảnh JPEG, PNG, WebP hoặc AVIF, mỗi ảnh tối đa 15 MB."
      );
    }
    const added = good.map<LocalImage>((file) => {
      const url = URL.createObjectURL(file);
      urls.current.add(url);
      return { id: crypto.randomUUID(), file, url, alt: "" };
    });
    if (!added.length) return;
    setImages((old) => [...old, ...added]);
    for (const image of added) {
      const probe = new Image();
      probe.onload = () =>
        setImages((old) => old.map((item) => (item.id === image.id ? { ...item, width: probe.naturalWidth, height: probe.naturalHeight } : item)));
      probe.onerror = () => {
        dropImage(image.id, image.url);
        toast.warning("Không mở được một ảnh", `${image.file.name} bị hỏng hoặc không phải tệp ảnh nên đã được bỏ ra.`);
      };
      probe.src = image.url;
    }
  }

  function dropImage(id: string, url: string) {
    URL.revokeObjectURL(url);
    urls.current.delete(url);
    setImages((old) => old.filter((image) => image.id !== id));
    setCoverId((old) => (old === id ? "" : old));
  }

  const name = draft.name?.trim() ?? "";
  // The first photo is the cover until another one is chosen, or when the chosen one is removed.
  const activeCoverId = coverId || images[0]?.id;
  const media = useMemo<ProductImage[]>(
    () =>
      images.map((image, index) => ({
        id: image.id,
        assetId: image.id,
        url: image.url,
        altText: imageAlt(image, index, name),
        isCover: image.id === activeCoverId,
        sortOrder: index,
        ...(toPositiveDim(image.width) && toPositiveDim(image.height) ? { width: image.width, height: image.height } : {})
      })) as ProductImage[],
    [images, name, activeCoverId]
  );

  // What the product would look like if it were saved now: feeds the checklist and the previews.
  const words = useMemo(() => wordCount(draft.descriptionHtml), [draft.descriptionHtml]);
  const values = useMemo(() => {
    try { return buildAttributes([], productDefinitions, attributes.cleanChanges); } catch { return []; }
  }, [productDefinitions, attributes.cleanChanges]);
  const variantPreview = useMemo(() => {
    let priceVnd: number | null = null;
    let own: ReturnType<typeof buildAttributes> = [];
    try { priceVnd = parseVnd(variantForm.price ?? ""); } catch { /* shown when saving */ }
    try { own = buildAttributes([], variantDefinitions, variantForm.attrs); } catch { /* shown when saving */ }
    return { id: "default", status: "active", priceVnd, attributes: own };
  }, [variantForm.price, variantForm.attrs, variantDefinitions]);
  const product = useMemo<Product>(
    () => ({
      status: "draft",
      name,
      slug: draft.slug,
      shortDescription: draft.shortDescription,
      descriptionWordCount: words,
      thinDescription: words > 0 && words < 150,
      primaryCategoryId: draft.primaryCategoryId,
      categoryIds: draft.categoryIds ?? [],
      seoTitle: draft.seoTitle,
      seoDescription: draft.seoDescription,
      media,
      attributes: values,
      variants: [variantPreview]
    }),
    [name, draft, words, media, values, variantPreview]
  );
  const primaryVisible = categories.data?.some(
    (row) => row.id === draft.primaryCategoryId && row.status === "visible"
  );
  const cover = media.find((image) => image.isCover);

  const anchorItems = useMemo<SectionAnchorItem[]>(
    () => [
      { id: "section-info", label: "Thông tin", statusDot: name && draft.shortDescription && words >= 150 ? undefined : "warn" },
      { id: "section-attributes", label: "Thuộc tính", count: typeId && definitions.data ? productDefinitions.filter((def) => def.isActive).length : undefined },
      { id: "section-media", label: "Ảnh", count: images.length, statusDot: images.length ? undefined : "warn" },
      { id: "section-variants", label: "Giá & kho", statusDot: variantPreview.priceVnd ? undefined : "warn" },
      { id: "section-seo", label: "SEO", statusDot: draft.seoTitle && (draft.seoDescription?.length ?? 0) >= 50 ? undefined : "warn" }
    ],
    [name, draft, words, typeId, definitions.data, productDefinitions, images.length, variantPreview.priceVnd]
  );

  const refs = [types, categories, materials, artisans];

  function fail(failure: unknown, section: string, field?: string) {
    setError(failure);
    scrollToSection(section, field);
  }

  /** Uploads the picked photos in order. Returns the newest product and how many photos failed. */
  async function sendImages(created: Product): Promise<{ product: Product; failed: number }> {
    const uploads = new Array<string | null>(images.length).fill(null);
    let next = 0, done = 0;
    const worker = async () => {
      while (next < images.length) {
        const index = next++;
        try { uploads[index] = (await api.upload(images[index]!.file, { productId: created.id! })).id; } catch { /* counted below */ }
        setProgress(`Đang tải ảnh ${++done}/${images.length}…`);
      }
    };
    setProgress(`Đang tải ảnh 0/${images.length}…`);
    await Promise.all([worker(), worker()]);

    let latest = created;
    let failed = 0;
    let coverAsset: string | null = null;
    for (const [index, assetId] of uploads.entries()) {
      if (!assetId) { failed++; continue; }
      try {
        latest = await api.attach(created.id!, {
          rowVersion: latest.rowVersion!, assetId, altText: imageAlt(images[index]!, index, name), variantId: null
        });
        if (images[index]!.id === activeCoverId) coverAsset = assetId;
      } catch { failed++; }
    }
    const coverRow = latest.media?.find((image) => image.assetId === coverAsset);
    if (coverRow?.id && !coverRow.isCover) {
      try { latest = await api.setCover(created.id!, coverRow.id, latest.rowVersion!); } catch { failed++; }
    }
    return { product: latest, failed };
  }

  async function submit() {
    if (busy.current) return;
    setError(undefined);
    if (!typeId) return fail(inputError("productTypeId", "Vui lòng chọn loại sản phẩm."), "section-info", "productTypeId");
    if (name.length < 2) return fail(inputError("name", "Tên sản phẩm cần ít nhất 2 ký tự."), "section-info", "name");
    const slugIssue = draft.slug?.trim() ? slugProblem(draft.slug.trim()) : undefined;
    if (slugIssue) return fail(inputError("slug", slugIssue), "section-info", "slug");
    if (draft.robotsNoindex && !draft.noindexReason?.trim()) {
      return fail(inputError("noindexReason", "Nhập lý do bật noindex thủ công."), "section-seo", "noindexReason");
    }
    if (attributes.conflicts.length || attributes.unverified) return scrollToSection("section-attributes");

    let body: ProductCreateBody;
    try {
      const own = attributes.hasChanges ? buildAttributes([], productDefinitions, attributes.cleanChanges) : [];
      body = { ...draft, name, productTypeId: typeId, ...(own.length && { attributes: own }) };
      if (body.slug) body.slug = body.slug.trim();
      if (!body.robotsNoindex) delete body.noindexReason;
    } catch (failure) {
      return fail(inputError("attributes", (failure as Error).message), "section-attributes");
    }
    try {
      const variant: ProductCreateBody["defaultVariant"] = Object.fromEntries(
        Object.entries(variantForm.build()).filter(([key]) => key !== "rowVersion")
      );
      if (Object.keys(variant).length) body.defaultVariant = variant;
    } catch (failure) {
      variantForm.setLocalError(failure);
      return scrollToSection("section-variants");
    }

    busy.current = true;
    setProgress("Đang tạo…");
    let created: Product;
    try {
      created = await api.create(body);
      if (!created.id || !productIdPattern.test(created.id) || !created.rowVersion) throw new ApiError(502, {});
    } catch (failure) {
      setError(failure);
      toast.error("Không thể tạo sản phẩm", "Kiểm tra lại các trường báo lỗi bên dưới.");
      window.scrollTo({ top: 0, behavior: "smooth" });
      busy.current = false;
      setProgress("");
      return;
    }

    // The product exists from here on, so a photo problem must not send the owner back to an empty form.
    const { product: saved, failed } = images.length ? await sendImages(created) : { product: created, failed: 0 };
    queries.setQueryData(editorKey(created.id), saved);
    void queries.invalidateQueries({ queryKey: [...productsKey, "list"] });
    void queries.invalidateQueries({ queryKey: [...productsKey, "summary"] });
    if (failed) toast.warning("Đã tạo sản phẩm, còn thiếu ảnh", `${failed} ảnh chưa lưu được. Bấm Thêm ảnh ở mục Ảnh để thử lại.`);
    else toast.success("Đã tạo sản phẩm, đang ở Chưa bán", saved.name);
    router.replace(`${productRoute}/${created.id}`);
  }

  const submitButton = (
    <Button variant="primary" size="md" disabled={pending} onClick={() => void submit()}>
      {pending ? <Loader2 size={14} className="animate-spin" aria-hidden="true" /> : <Save size={14} aria-hidden="true" />}
      <span>{pending ? progress : "Tạo sản phẩm"}</span>
    </Button>
  );

  return (
    <div className="space-y-4 pb-10">
      <PageHeader
        backHref={productRoute}
        backLabel="Danh sách sản phẩm"
        title={name || "Thêm sản phẩm mới"}
        description="Điền đủ như trang chi tiết. Lưu xong sản phẩm ở trạng thái Chưa bán, khách chưa thấy cho tới khi bấm Mở bán."
        actions={
          <>
            <Link href={productRoute} className={buttonClassName({ variant: "outline", size: "md" })}>Hủy</Link>
            {submitButton}
          </>
        }
      />

      {Boolean(error) && <FormErrorBanner error={error} />}

      <SectionAnchorBar items={anchorItems} activeId={activeSection} onSelect={(id) => scrollToSection(id)} />

      <div className="grid items-start gap-5 xl:grid-cols-[minmax(0,1fr)_340px]">
        <div className="min-w-0 space-y-5">
          <ProductInformation
            creating
            productId=""
            name={draft.name ?? ""}
            slug={draft.slug ?? ""}
            subtitle={draft.subtitle ?? ""}
            originNote={draft.originNote ?? ""}
            shortDescription={draft.shortDescription ?? ""}
            relatedProductIds={draft.relatedProductIds ?? []}
            editorResetKey={0}
            readOnly={false}
            pending={pending}
            error={error}
            onTextChange={setText}
            onDescriptionChange={setDescription}
            onCareChange={setCare}
            onRelatedChange={(relatedProductIds) => change((old) => ({ ...old, relatedProductIds }))}
          />

          {typeId ? (
            <ProductAttributesSection
              definitions={productDefinitions}
              displayedDefinitions={attributes.displayedDefinitions}
              original={NO_ISSUES}
              changes={attributes.cleanChanges}
              conflicts={attributes.conflicts}
              unverified={attributes.unverified}
              typeChanged={false}
              definitionsReady={Boolean(definitions.data)}
              definitionsPending={definitions.isPending}
              definitionsError={definitions.isError ? definitions.error : undefined}
              onRetryDefinitions={() => void definitions.refetch()}
              readOnly={false}
              pending={pending}
              error={error}
              onChangeAttribute={setAttribute}
              onDiscardConflicts={() =>
                setAttrDraft((old) => Object.fromEntries(Object.entries(old).filter(([id]) => !attributes.conflictsById.has(id))))
              }
            />
          ) : (
            <SectionCard id="section-attributes" className="scroll-mt-28">
              <SectionCardHeader><h2 className="text-[15px] font-semibold text-[var(--fg)]">Thuộc tính sản phẩm</h2></SectionCardHeader>
              <SectionCardBody>
                <p className="text-[13px] text-[var(--muted)]">Chọn loại sản phẩm ở khung Phân loại để hiện các thuộc tính cần điền.</p>
              </SectionCardBody>
            </SectionCard>
          )}

          <input
            ref={fileInput}
            type="file"
            multiple
            accept={IMAGE_TYPES}
            aria-label="Chọn ảnh sản phẩm từ máy"
            className="sr-only"
            tabIndex={-1}
            onChange={(event) => {
              addFiles(event.target.files);
              event.target.value = "";
            }}
          />
          <ProductImages
            local
            product={{ ...product, media }}
            editable
            disabled={pending}
            onAttach={() => fileInput.current?.click()}
            onEdit={(image) => setAltTarget({ id: image.id!, text: image.altText ?? "" })}
            onCover={setCoverId}
            onRemove={(id) => dropImage(id, images.find((image) => image.id === id)?.url ?? "")}
            onOrder={(ids) => setImages((old) => ids.flatMap((id) => old.find((image) => image.id === id) ?? []))}
          />

          <SectionCard id="section-variants" className="scroll-mt-28">
            <SectionCardHeader>
              <div>
                <h2 id="variants" tabIndex={-1} className="text-[15px] font-semibold text-[var(--fg)]">Giá &amp; thông số bán</h2>
                <p className="mt-0.5 text-xs text-[var(--muted)]">Số lượng tồn nhập ở mục Kho sau khi tạo xong sản phẩm.</p>
              </div>
            </SectionCardHeader>
            <SectionCardBody className="space-y-6">
              {Boolean(variantForm.activeError) && <FormErrorBanner error={variantForm.activeError} />}
              <VariantFormFields form={variantForm} pending={pending} isDefault />
            </SectionCardBody>
          </SectionCard>

          <ProductSeoSection
            liveProduct={product}
            seoTitle={draft.seoTitle ?? ""}
            seoDescription={draft.seoDescription ?? ""}
            focusKeyword={draft.focusKeyword ?? ""}
            canonicalUrl={draft.canonicalUrl ?? ""}
            seoKeepAfterSold={Boolean(draft.seoKeepAfterSold)}
            robotsNoindex={Boolean(draft.robotsNoindex)}
            baselineRobotsNoindex={false}
            noindexReason={draft.noindexReason ?? ""}
            ogMediaId={draft.ogMediaId ?? ""}
            ogMediaLabel={ogPreview?.label ?? undefined}
            ogMediaUrl={ogPreview?.url}
            currentName={name}
            currentShortDescription={draft.shortDescription ?? ""}
            readOnly={false}
            pending={pending}
            error={error}
            onTextChange={setText}
            onKeepAfterSoldChange={(seoKeepAfterSold) => change((old) => ({ ...old, seoKeepAfterSold }))}
            onRobotsNoindexChange={(robotsNoindex) => change((old) => ({ ...old, robotsNoindex }))}
            onOgMediaChange={(ogMediaId, asset) => {
              if (asset || !ogMediaId) setOgPreview(asset && { url: asset.url, label: asset.defaultAlt });
              change((old) => ({ ...old, ogMediaId }));
            }}
          />

          <div className="flex justify-end">{submitButton}</div>
        </div>

        <aside className="min-w-0 space-y-4 xl:sticky xl:top-20">
          <ProductClassificationCard
            status="draft"
            productTypeId={typeId}
            typeChanged={false}
            confirmTypeChange={false}
            primaryCategoryId={draft.primaryCategoryId ?? ""}
            categoryIds={draft.categoryIds ?? []}
            materialId={draft.materialId ?? ""}
            artisanId={draft.artisanId ?? ""}
            isFeatured={Boolean(draft.isFeatured)}
            types={types.data ?? []}
            categories={categories.data ?? []}
            materials={materials.data ?? []}
            artisans={artisans.data ?? []}
            typesPending={types.isPending}
            categoriesPending={categories.isPending}
            materialsPending={materials.isPending}
            artisansPending={artisans.isPending}
            refsError={refs.find((query) => query.isError)?.error}
            onRetryRefs={() => { for (const query of refs) if (query.isError) void query.refetch(); }}
            readOnly={false}
            pending={pending}
            error={error}
            onTypeChange={setType}
            onConfirmTypeChange={noop}
            onPrimaryCategoryChange={setPrimaryCategory}
            onToggleCategory={toggleCategory}
            onMaterialChange={(materialId) => change((old) => ({ ...old, materialId: nullable(materialId) }))}
            onArtisanChange={(artisanId) => change((old) => ({ ...old, artisanId: nullable(artisanId) }))}
            onFeaturedChange={(isFeatured) => change((old) => ({ ...old, isFeatured }))}
          />

          <PublicationChecklist
            product={product}
            definitions={typeId ? definitions.data : undefined}
            primaryVisible={primaryVisible}
            issues={NO_ISSUES}
            inspect={inspectTab}
            note="Đủ các mục này thì sau khi tạo có thể bấm Mở bán ngay."
          />

          <SeoPageCheckPanel
            variant="rail"
            entityType="product"
            livePreview={{
              title: draft.seoTitle || name,
              description: draft.seoDescription || draft.shortDescription,
              path: `/san-pham/${draft.slug?.trim() || "…"}`,
              imageUrl: ogPreview?.url ?? cover?.url,
              imageAlt: cover?.altText || name,
              ogType: "product"
            }}
          />
        </aside>
      </div>

      <Modal
        open={altTarget !== null}
        onOpenChange={(open) => { if (!open) setAltTarget(null); }}
        title="Mô tả ảnh (ALT)"
        subtitle="Google và người khiếm thị đọc dòng này để hiểu ảnh."
        footer={
          <>
            <Button variant="outline" onClick={() => setAltTarget(null)}>Hủy</Button>
            <Button
              variant="primary"
              onClick={() => {
                setImages((old) => old.map((image) => (image.id === altTarget?.id ? { ...image, alt: altTarget.text } : image)));
                setAltTarget(null);
              }}
            >
              Xong
            </Button>
          </>
        }
      >
        <FormField id="create-image-alt" label="Ảnh này chụp gì?" hint={`Nên dưới ${RECOMMENDED_ALT_MAX} ký tự. Để trống thì dùng tên sản phẩm.`}>
          <Textarea
            id="create-image-alt"
            rows={3}
            maxLength={200}
            value={altTarget?.text ?? ""}
            onChange={(event) => setAltTarget((old) => old && { ...old, text: event.target.value })}
          />
        </FormField>
      </Modal>
    </div>
  );
}
