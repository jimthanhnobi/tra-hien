import type { components, paths } from "@teapremium/api-client";
import { AdminApi, ApiError } from "./api";
import { xlsxFileName } from "./download";

type Schemas = components["schemas"];
export type Product = Schemas["ProductData"];
export type Variant = Schemas["VariantData"];
export type ProductImage = Schemas["ProductImage"];
export type ProductPatch = Schemas["ProductPatch"];
export type ProductCreateBody = Schemas["ProductCreate"];
export type VariantPatch = Schemas["VariantPatch"];
export type ProductValue = Schemas["ProductValue"];
export type ProductImportResult = Schemas["ProductImportResult"];
export type ProductImportSummary = Schemas["ProductImportSummary"];
export type ProductImportGroupResult = Schemas["ProductImportGroupResult"];
export type ProductImportRow = Schemas["ProductImportRow"];
export type ProductImportError = Schemas["ProductImportError"];
export type ProductLabel = Schemas["ProductLabel"];
export type ProductLabelSheet = Schemas["ProductLabelSheet"];
export type ProductQuery = NonNullable<paths["/api/v1/admin/products"]["get"]["parameters"]["query"]>;

function required<T>(data: T | undefined): T {
  if (data === undefined) throw new ApiError(502, {});
  return data;
}

function variantPriceRange(variants?: readonly Variant[]) {
  if (!variants || variants.length === 0) {
    return { priceMinVnd: null as number | null, priceMaxVnd: null as number | null };
  }
  const activeVariants = variants.filter((variant) => variant.status === "active");
  const source = activeVariants.length > 0 ? activeVariants : variants;
  const prices = source
    .map((variant) => (variant.priceVnd == null ? null : Number(variant.priceVnd)))
    .filter((value): value is number => value !== null && Number.isFinite(value));
  if (prices.length === 0) {
    return { priceMinVnd: null as number | null, priceMaxVnd: null as number | null };
  }
  return {
    priceMinVnd: Math.min(...prices),
    priceMaxVnd: Math.max(...prices)
  };
}

/** The codes to copy for a product: what is for sale, or every variant when nothing is. */
function productCodes(variants: readonly Variant[] | undefined, skuBase: string | null | undefined): { sku: string; name?: string | null }[] {
  const active = (variants ?? []).filter((variant) => variant.status === "active");
  const codes = (active.length > 0 ? active : variants ?? []).flatMap((variant) => (variant.sku ? [{ sku: variant.sku, name: variant.name }] : []));
  return codes.length > 0 ? codes : skuBase ? [{ sku: skuBase }] : [];
}

export const productsKey = ["products-admin"] as const;
export const editorKey = (id: string) => [...productsKey, "detail", id] as const;
/** The most ids one label request takes. */
export const MAX_LABEL_IDS = 500;
export const labelsKey = (productIds: readonly string[], variantIds: readonly string[]) => [...productsKey, "labels", productIds, variantIds] as const;
export const productRoute = "/catalog/products";
export const productIdPattern = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
export class ProductUploadError extends Error {}

// Product writes are bound from RouteValues, so the current OpenAPI omits their
// path parameters. Keep the generated path/body/response types and bind only IDs.
function productWritePath(id: string, childId?: string) {
  if (!productIdPattern.test(id) || (childId !== undefined && !productIdPattern.test(childId))) {
    throw new ApiError(400, { code: "validation_failed" });
  }
  return {
    params: { path: {} as never },
    pathSerializer: (path: string) => path.replace("{id}", id).replace("{childId}", childId ?? "")
  };
}

/** Nơi cất ảnh trên kho (BR-SEO-82): ảnh sản phẩm theo mã, ảnh nội dung theo mục và đường dẫn. */
export type UploadTarget = Pick<Schemas["UploadIntentRequest"], "productId" | "folder" | "slugHint">;

export class ProductsApi {
  constructor(private readonly admin: AdminApi) {}

  /** What to print on the QR labels: every active variant of `productIds`, and exactly the variants of `variantIds`. Up to 500 ids together. */
  async labels(ids: { productIds?: readonly string[]; variantIds?: readonly string[] }, signal?: AbortSignal): Promise<ProductLabelSheet> {
    return required((await this.admin.client.POST("/api/v1/admin/products/labels", {
      body: { productIds: [...ids.productIds ?? []], variantIds: [...ids.variantIds ?? []] },
      signal
    })).data);
  }

  /** The first 500 products of the list with these filters, only their names and codes, to tick them all at once. */
  async selection(query: NonNullable<paths["/api/v1/admin/products/selection"]["get"]["parameters"]["query"]>, signal?: AbortSignal) {
    return required((await this.admin.client.GET("/api/v1/admin/products/selection", { params: { query }, signal })).data);
  }

  /** The chosen products as an Excel list; stock columns only for those who may see them. */
  async exportList(productIds: readonly string[]): Promise<{ blob: Blob; fileName: string; missing: number }> {
    const { data, response } = await this.admin.client.POST("/api/v1/admin/products/export", { body: { productIds: [...productIds] }, parseAs: "blob" });
    if (!(data instanceof Blob)) throw new ApiError(502, {});
    return { blob: data, fileName: xlsxFileName(response.headers.get("content-disposition"), "danh-sach-san-pham.xlsx"), missing: Number(response.headers.get("x-missing-products") ?? 0) };
  }

  async list(query: ProductQuery, signal?: AbortSignal) {
    const result = required((await this.admin.client.GET("/api/v1/admin/products", { params: { query }, signal })).data);
    return {
      ...result,
      items: result.items.map((item) => {
        const {
          id,
          name,
          slug,
          skuBase,
          status,
          productTypeId,
          primaryCategoryId,
          categoryIds,
          materialId,
          artisanId,
          soldOutAt,
          seoKeepAfterSold,
          archivedRedirectPath,
          seoTitle,
          seoDescription,
          focusKeyword,
          descriptionWordCount,
          thinDescription,
          indexable,
          robotsNoindex,
          warnings,
          media,
          variants,
          updatedAt
        } = item;
        const { priceMinVnd, priceMaxVnd } = variantPriceRange(variants);
        return {
          id,
          name,
          slug,
          skuBase,
          status,
          productTypeId,
          primaryCategoryId: primaryCategoryId ?? null,
          categoryIds: categoryIds ?? [],
          materialId: materialId ?? null,
          artisanId: artisanId ?? null,
          soldOutAt: soldOutAt ?? null,
          seoKeepAfterSold: Boolean(seoKeepAfterSold),
          archivedRedirectPath: archivedRedirectPath ?? null,
          seoTitle: seoTitle ?? null,
          seoDescription: seoDescription ?? null,
          focusKeyword: focusKeyword ?? null,
          descriptionWordCount: descriptionWordCount == null ? null : Number(descriptionWordCount),
          thinDescription: Boolean(thinDescription),
          indexable: Boolean(indexable),
          robotsNoindex: Boolean(robotsNoindex),
          warningsCount: warnings?.length ?? 0,
          isUniquePiece: Boolean(variants?.some((variant) => variant.isUniquePiece)),
          priceMinVnd,
          priceMaxVnd,
          updatedAt,
          cover: media?.find((image) => image.isCover) ?? media?.[0],
          variantsCount: variants?.length ?? 0,
          activeCount: variants?.filter((variant) => variant.status === "active").length ?? 0,
          codes: productCodes(variants, skuBase)
        };
      })
    };
  }

  async get(id: string, signal?: AbortSignal) {
    return required((await this.admin.client.GET("/api/v1/admin/products/{id}", { params: { path: { id } }, signal })).data);
  }

  async create(body: ProductCreateBody) {
    return required((await this.admin.client.POST("/api/v1/admin/products", { body })).data);
  }

  async patch(id: string, body: ProductPatch) {
    return required((await this.admin.client.PATCH("/api/v1/admin/products/{id}", { ...productWritePath(id), body })).data);
  }

  async variant(id: string, childId: string, signal?: AbortSignal) {
    return required((await this.admin.client.GET("/api/v1/admin/products/{id}/variants/{childId}", { params: { path: { id, childId } }, signal })).data);
  }

  async saveVariant(id: string, childId: string | undefined, body: VariantPatch) {
    return required(childId
      ? (await this.admin.client.PATCH("/api/v1/admin/products/{id}/variants/{childId}", { ...productWritePath(id, childId), body })).data
      : (await this.admin.client.POST("/api/v1/admin/products/{id}/variants", { ...productWritePath(id), body })).data);
  }

  async attach(id: string, body: Schemas["ProductMediaCreate"]) {
    return required((await this.admin.client.POST("/api/v1/admin/products/{id}/media", { ...productWritePath(id), body })).data);
  }

  async patchImage(id: string, childId: string, body: Schemas["ProductMediaRequest"]) {
    return required((await this.admin.client.PATCH("/api/v1/admin/products/{id}/media/{childId}", { ...productWritePath(id, childId), body })).data);
  }

  async removeImage(id: string, childId: string, rowVersion: string) {
    return required((await this.admin.client.DELETE("/api/v1/admin/products/{id}/media/{childId}", { ...productWritePath(id, childId), body: { rowVersion } })).data);
  }

  async setCover(id: string, childId: string, rowVersion: string) {
    return required((await this.admin.client.POST("/api/v1/admin/products/{id}/media/{childId}/cover", { ...productWritePath(id, childId), body: { rowVersion } })).data);
  }

  async orderImages(id: string, mediaIds: string[], rowVersion: string) {
    return required((await this.admin.client.PUT("/api/v1/admin/products/{id}/media/order", { ...productWritePath(id), body: { mediaIds, rowVersion } })).data);
  }

  async transition(id: string, action: "publish" | "archive" | "restore-draft", body: Schemas["ProductArchiveRequest"]) {
    return required((await this.admin.client.POST(`/api/v1/admin/products/{id}/${action}`, { ...productWritePath(id), body })).data);
  }

  async upload(file: File, target: UploadTarget = {}, send = fetch, purpose: "catalog" | "content" = "catalog") {
    if (!/^image\/(jpeg|png|webp|avif)$/.test(file.type) || file.size === 0 || file.size > 15 * 1024 * 1024) {
      throw new ProductUploadError("Chọn ảnh JPEG, PNG, WebP hoặc AVIF có dung lượng từ 1 byte đến 15 MiB.");
    }
    const intent = required((await this.admin.client.POST("/api/v1/admin/media/upload-intents", {
      body: { fileName: file.name, mimeType: file.type, byteSize: file.size, purpose, ...target }
    })).data);
    const url = URL.canParse(intent.putUrl) ? new URL(intent.putUrl) : null;
    const remaining = Date.parse(intent.expiresAt) - Date.now();
    if (!url || url.protocol !== "https:" || url.username || url.password || !(remaining > 0)) {
      throw new ProductUploadError("Liên kết tải ảnh không hợp lệ hoặc đã hết hạn. Hãy thử tải ảnh lại.");
    }
    const headers = new Headers(intent.headers);
    headers.delete("Authorization");
    headers.delete("X-CSRF-TOKEN");
    headers.delete("Cookie");
    try {
      const response = await send(url, {
        method: "PUT", headers, body: file, credentials: "omit", redirect: "error", referrerPolicy: "no-referrer",
        signal: AbortSignal.timeout(Math.min(remaining, 90000))
      });
      if (!response.ok) throw new Error();
    } catch {
      throw new ProductUploadError("Không tải được ảnh. Liên kết có thể đã hết hạn. Hãy thử tải ảnh lại.");
    }
    const asset = required((await this.admin.client.POST("/api/v1/admin/media/upload-intents/{id}/complete", {
      params: { path: { id: intent.uploadId } }
    })).data);
    if (asset.purpose !== purpose || !asset.mimeType.startsWith("image/") || asset.urlExpiresAt) {
      throw new ProductUploadError("Ảnh chưa sẵn sàng để sử dụng công khai.");
    }
    return asset;
  }

  async importProducts(file: File, dryRun: boolean): Promise<ProductImportResult> {
    return required((await this.admin.client.POST("/api/v1/admin/products/import", {
      params: { query: { dryRun } },
      body: { file: file.name },
      bodySerializer: () => {
        const form = new FormData();
        form.append("file", file, file.name);
        return form;
      }
    })).data);
  }
}

export type ProductListRow = Awaited<ReturnType<ProductsApi["list"]>>["items"][number];
