import { expect, test, type Page } from "@playwright/test";
import { watchContentSecurityPolicy } from "./csp-helpers";
import AxeBuilder from "@axe-core/playwright";
import { encodeVariantCode } from "../../src/lib/product-qr";
import type { Auth } from "../../src/lib/api";
import type { AttributeRow, TypeRow } from "../../src/lib/catalog-api";
import type {
  Product,
  ProductImage,
  ProductImportResult,
  Variant
} from "../../src/lib/products-api";
import {
  clickSectionAnchor,
  closeModal,
  confirmDialog,
  expectCustomSelectValue,
  getModal,
  readQr,
  selectCustomOption
} from "./ui-helpers";

const route = "/catalog/products";
const uid = (n: number) => `00000000-0000-7000-8000-${String(n).padStart(12, "0")}`;
const qrAddress = (variantId: string) => `https://tratamgiao.vn/q/${encodeVariantCode(variantId)}`;
const productId = uid(1), defaultId = uid(2), typeId = uid(3), secondType = uid(4), categoryId = uid(5), materialId = uid(6), artisanId = uid(7);
const volume = uid(8), certified = uid(9), size = uid(10), color = uid(11), choice = uid(12), axis = uid(13);
const photo = uid(14), otherPhoto = uid(15), mediaId = uid(16), altMediaId = uid(17);
const stamp = "2026-11-20T08:00:00Z";
const version = "product-token+/==";
const childVersion = "variant-token+/==";
const apiRoot = "/api/v1/admin/";
const perms = ["catalog.read", "catalog.write", "catalog.publish", "pricing.write"];
const ready: Auth = { passwordChangeRequired: false, totpRequired: false, user: {
  id: uid(18), email: "product-owner@example.invalid", displayName: "Quản trị thử", isActive: true,
  mustChangePassword: false, totpEnabled: true, roles: ["owner"], rowVersion: "identity-version", permissions: perms
} };
const base: Product = {
  id: productId, name: "Ấm tử sa", slug: "am-tu-sa", skuBase: "AM-XX-0001", productTypeId: typeId, status: "draft", rowVersion: version,
  updatedAt: stamp, shortDescription: "Ấm trà dùng hằng ngày, làm từ đất tử sa với dáng tròn và nắp chắc chắn.",
  descriptionHtml: "<p>Mô tả <strong>in đậm</strong></p>", descriptionJson: null, descriptionWordCount: 4, thinDescription: true,
  materialId, artisanId, categoryIds: [categoryId], primaryCategoryId: categoryId, robotsNoindex: false,
  variants: [{ id: defaultId, sku: "AM-XX-0001", status: "active", priceVnd: null, rowVersion: childVersion }], media: [], attributes: []
};
const type = (id: string, name: string, isActive = true): TypeRow => ({ id, name, isActive, rowVersion: "type-v", createdAt: stamp,
  updatedAt: stamp, code: "type", skuPrefix: "AM", description: null, googleProductCategory: null, sortOrder: 0 });
const attr = (id: string, name: string, dataType: string, extra: Partial<AttributeRow> = {}): AttributeRow => ({
  id, name, dataType, code: "attr", productTypeId: typeId, rowVersion: "attr-v", unit: null, scope: "product", isActive: true,
  isVisible: true, isVariantAxis: false, isRequiredForPublish: false, sortOrder: 0, isFilterable: false, ...extra
});
const attributes = [attr(volume, "Dung tích", "number", { isRequiredForPublish: true, unit: "ml" }), attr(certified, "Có chứng nhận", "boolean"),
  attr(size, "Kích thước", "dimensions", { unit: "cm" }), attr(color, "Màu men", "option"), attr(axis, "Dung tích biến thể", "number", { scope: "variant", isVariantAxis: true })];
const asset = { id: photo, url: "/mock-product-image.svg", mimeType: "image/png", purpose: "catalog", defaultAlt: "Ảnh ấm tử sa", urlExpiresAt: null };

type Call = { method: string; path: string; query: URLSearchParams; body: Record<string, unknown> | null };
type Failure = { status: number; code: string; errors?: Record<string, string[]> };

async function fixture(page: Page, options: { product?: Partial<Product>; user?: Partial<Auth["user"]>; auth?: Partial<Auth>; signedFailure?: boolean; labels?: { onHand: number[]; testAddress?: boolean }; ownCodes?: boolean; selectionTotal?: number } = {}) {
  let product = { ...structuredClone(base), ...options.product };
  const more = Array.from({ length: 21 }, (_, index) => ({ ...base, id: uid(100 + index), name: `Sản phẩm ${index + 2}`, skuBase: `AM-XX-${index + 2}`, status: "active", productTypeId: secondType,
    ...(options.ownCodes ? { variants: [{ ...base.variants![0], id: uid(300 + index), sku: `AM-XX-${index + 2}` }] } : {}) }));
  const calls: Call[] = [];
  const sales: Record<string, unknown>[] = [];
  let nonce = 0, nextVersion = 0, signedFailure = options.signedFailure;
  let nextError: Failure | undefined;
  let writeGate: Promise<void> | undefined;
  let delayedSearch: Promise<void> | undefined;
  const signed: { method: string; headers: Record<string, string> }[] = [];
  const writes = () => calls.filter(call => call.method !== "GET");
  const waitForWrite = (path: string) => page.waitForResponse(response => response.request().method() !== "GET" && new URL(response.url()).pathname === apiRoot + path);
  await page.route("**/mock-product-image.svg", request => request.fulfill({ contentType: "image/svg+xml", body: '<svg xmlns="http://www.w3.org/2000/svg" width="36" height="36"><rect width="36" height="36" fill="#6f553c"/></svg>' }));
  await page.route("https://fixture.r2.cloudflarestorage.com/**", async request => {
    signed.push({ method: request.request().method(), headers: await request.request().allHeaders() });
    await request.fulfill({ status: signedFailure ? 403 : 200, headers: { "access-control-allow-origin": "*" } });
    signedFailure = false;
  });
  await page.route("**/api/v1/admin/**", async request => {
    const req = request.request();
    const url = new URL(req.url());
    const path = url.pathname.slice(apiRoot.length);
    const [resource, id, relation, childId, command] = path.split("/");
    const method = req.method();
    const body = req.postDataJSON() as Record<string, unknown> | null;
    const query = url.searchParams;
    const result = (value: unknown, status = 200) => request.fulfill({ json: value, status });
    const list = (items: unknown[]) => result({ items, totalItems: items.length, page: 1, pageSize: 100 });
    calls.push({ path, method, body, query });
    if (path === "auth/me") return result({ ...ready, ...options.auth, user: { ...ready.user, ...options.user } });
    if (path === "auth/csrf") return result({ token: `mock-csrf-${++nonce}` });
    if (method !== "GET") expect(req.headers()["x-csrf-token"]).toBe(`mock-csrf-${nonce}`);
    if (resource === "seo" && id === "page-check") {
      return result({
        entityType: "product", entityId: product.id, path: `/san-pham/${product.slug}`, status: product.status, indexable: false, score: 76, grade: "needs_improvement",
        serpPreview: { title: product.seoTitle || product.name, description: product.seoDescription || product.shortDescription || "", urlPath: `/san-pham/${product.slug}`, titleLength: 10, descriptionLength: 60 },
        ogPreview: { title: product.seoTitle || product.name, description: product.seoDescription || product.shortDescription || "", urlPath: `/san-pham/${product.slug}`, imageUrl: null, imageAlt: null, ogType: "product" },
        issues: []
      });
    }
    if (resource === "variants" && relation === "sale-prices") {
      if (method === "POST") {
        if (sales.length) return result({ code: "sale_price_overlap", title: "Khoảng thời gian khuyến mãi bị chồng lấn." }, 409);
        sales.push({ id: uid(88), note: null, createdAt: stamp, ...body, rowVersion: "sale-1" });
        return result(sales[0], 201);
      }
      if (method === "DELETE") {
        sales.length = 0;
        return request.fulfill({ status: 204 });
      }
      return result({ rowVersion: "variant-sale", items: sales });
    }
    if (path === "products/insights") {
      return result({
        items: query.getAll("ids").map((productId, index) => ({
          productId,
          price: { listPriceVnd: 1000000, salePriceVnd: 800000, discountPercent: 20, saleEndsAt: null, nextSaleStartsAt: null },
          stock: { onHand: 50, reserved: 2, available: index === 0 ? 3 : 40 + index, level: index === 0 ? "low" : "in", lowStockThreshold: 4 },
          seo: { score: 72, grade: "needs_improvement", stale: false, issues: [] }
        })),
        seo: { average: 72, good: 0, needsImprovement: 1, poor: 0, scored: 1, ranAt: stamp }
      });
    }
    if (path === "settings/admin") {
      if (method === "PUT") return result({ group: "admin", version: "layout-2", values: body?.values });
      return result({ group: "admin", version: "layout-1", values: {} });
    }
    if (resource === "categories") return list([
      { id: categoryId, name: "Trà cụ", status: "visible", parentId: null },
      { id: uid(61), name: "Chén", status: "visible", parentId: null },
      { id: uid(62), name: "Ly Bạch Định", status: "visible", parentId: uid(61) },
      { id: uid(63), name: "Ly Bạch Định", status: "hidden", parentId: categoryId }
    ]);
    if (resource === "materials") return list([{ id: materialId, name: "Tử nê", status: "archived" }]);
    if (resource === "artisans") return list([{ id: artisanId, name: "Chu Bân", status: "archived" }]);
    if (resource === "product-types") {
      if (path.endsWith("/options")) return list([{ id: choice, label: "Men trắng", isActive: true }]);
      if (path.endsWith("/attributes")) return list(id === typeId ? attributes : []);
      return list([type(typeId, "Ấm trà"), type(secondType, "Chén trà")]);
    }
    if (resource === "media") {
      if (method === "GET") return list([asset, { ...asset, id: otherPhoto, defaultAlt: "Ảnh thứ hai" }, { ...asset, id: uid(77), purpose: "evidence", defaultAlt: "Ảnh riêng tư" }]);
      if (path.endsWith("/complete")) return result(asset);
      expect(body?.purpose).toBe("catalog");
      return result({ uploadId: photo, putUrl: "https://fixture.r2.cloudflarestorage.com/pending?X-Mock-Signature=fixture-only",
        headers: { "content-type": "image/png" }, expiresAt: new Date(Date.now() + 60000).toISOString() });
    }
    if (path === "products/labels") {
      const { productIds, variantIds } = body as { productIds: string[]; variantIds: string[] };
      const rows = [product, ...more].flatMap(row => (row.variants ?? [])
        .filter(variant => variantIds.includes(variant.id!) || productIds.includes(row.id!) && variant.status === "active")
        .map(variant => ({ row, variant })));
      return result({
        storeBaseUrl: "https://tratamgiao.vn", testAddress: options.labels?.testAddress ?? false, missingIds: [],
        labels: rows.map(({ row, variant }, index) => ({
          variantId: variant.id, productId: row.id, sku: variant.sku, productName: row.name, variantName: variant.name ?? null, qrUrl: qrAddress(variant.id!),
          priceVnd: variant.priceVnd ?? null, variantStatus: variant.status, productStatus: row.status, onHand: options.labels?.onHand[index]
        }))
      });
    }
    if (path === "products/export") {
      return request.fulfill({ body: "xlsx", contentType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        headers: { "content-disposition": 'attachment; filename="danh-sach-san-pham_20261225-1030.xlsx"' } });
    }
    if (method === "GET" && (!id || id === "selection")) {
      const q = query.get("q") ?? "";
      if (q === "cũ" && delayedSearch) await delayedSearch;
      const normalized = (value: string) => value.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
      const items = [product, ...more].filter(row => normalized(`${row.name} ${row.skuBase}`).includes(normalized(q)) &&
        [["status", row.status], ["type", row.productTypeId], ["material", row.materialId], ["artisan", row.artisanId]].every(([param, value]) =>
          !query.has(param!) || query.get(param!) === value) && (!query.has("category") || row.categoryIds?.includes(query.get("category")!)));
      if (id) return result({ totalItems: options.selectionTotal ?? items.length, items: items.map(row => ({ id: row.id, name: row.name, codes: (row.variants ?? []).map(({ sku, name }) => ({ sku, name: name ?? null })) })) });
      const index = Number(query.get("page") ?? 1), pageSize = Number(query.get("pageSize") ?? 20);
      expect(pageSize).toBeLessThanOrEqual(100);
      return result({ items: items.slice((index - 1) * pageSize, index * pageSize), page: index, pageSize, totalItems: items.length }).catch(() => {});
    }
    if (method === "GET") {
      const found = id === productId ? product : more.find(row => row.id === id);
      if (!found) return result({ code: "not_found" }, 404);
      if (relation !== "variants") return result(found);
      return result(found.variants?.find(row => row.id === childId));
    }
    if (writeGate) await writeGate;
    if (nextError) { const reply = nextError; nextError = undefined; return result(reply, reply.status); }
    if (!id && method === "POST") {
      product = { ...product, ...body, rowVersion: `product-${++nextVersion}` };
      return result(product, 201);
    }
    if (relation === "variants" && childId) expect(body?.rowVersion).toBe(product.variants?.find(row => row.id === childId)?.rowVersion);
    else if (body?.rowVersion !== product.rowVersion) return result({ code: "concurrency_conflict" }, 409);
    switch (relation) {
      case undefined: product = { ...product, ...body }; break;
      case "variants": {
        const rows = [...(product.variants ?? [])];
        const index = rows.findIndex(row => row.id === childId);
        const updates = { ...body, rowVersion: `variant-${nextVersion + 1}` } as Variant;
        if (childId) rows[index] = { ...rows[index], ...updates };
        else rows.push({ id: uid(70), sku: "AM-XX-0001-V2", status: "active", priceVnd: null, ...updates });
        product.variants = rows;
        break;
      }
      case "media": {
        let rows = [...(product.media ?? [])];
        if (!childId) rows.push({ id: body?.assetId === photo ? mediaId : altMediaId, url: asset.url, sortOrder: rows.length, ...body } as ProductImage);
        else if (childId === "order") rows = (body?.mediaIds as string[]).map((media, index) => ({ ...rows.find(row => row.id === media), sortOrder: index }));
        else if (command === "cover") rows = rows.map(row => ({ ...row, isCover: row.id === childId }));
        else if (method === "DELETE") rows = rows.filter(row => row.id !== childId);
        else rows = rows.map(row => row.id === childId ? { ...row, ...body } : row);
        product.media = rows;
        break;
      }
      case "publish": product = { ...product, status: "active", firstPublishedAt: stamp, descriptionWordCount: 149, thinDescription: true,
        warnings: [{ code: "thin_description_noindex", field: "descriptionHtml", actualWords: 149, recommendedWords: 150 }] }; break;
      case "archive": product = { ...product, status: "archived", archivedRedirectPath: product.firstPublishedAt ? "/danh-muc/tra-cu" : null }; break;
      case "restore-draft": product = { ...product, status: "draft", archivedRedirectPath: null }; break;
      default: return result({ code: "not_found" }, 404);
    }
    product.rowVersion = `product-${++nextVersion}`;
    return result(product);
  });
  return { calls, writes, waitForWrite, signed, reject: (value: Failure) => { nextError = value; },
    modify: (value: Partial<Product>) => { product = { ...product, ...value }; },
    hold: () => { let release!: () => void; writeGate = new Promise(resolve => { release = resolve; }); return () => { release(); writeGate = undefined; }; },
    holdSearch: () => { let release!: () => void; delayedSearch = new Promise(resolve => { release = resolve; }); return () => { release(); delayedSearch = undefined; }; }
  };
}

const button = (page: Page, name: string) => page.getByRole("button", { name, exact: true });
const editPage = `${route}/${productId}`;
const productPath = `products/${productId}`;

test("tem QR ở danh sách và chi tiết tải PNG cho đúng biến thể", async ({ page }) => {
  const checkPolicy = watchContentSecurityPolicy(page);
  const secondVariant = { id: uid(71), sku: "AM-XX-0001-V2", name: "245 ml", status: "active" };
  const fx = await fixture(page, { product: { variants: [...base.variants!, secondVariant] } });
  await page.goto(route);
  await page.getByRole("button", { name: "Tem QR Ấm tử sa" }).click();
  const modal = page.getByRole("dialog", { name: "Tem QR cho biến thể" });
  await expect(modal.getByText("Sẽ in 2 tem trên 2 trang tem")).toBeVisible();
  await expect(modal.getByRole("link", { name: "Tải PNG" })).toHaveCount(0);
  await modal.getByRole("combobox", { name: "Biến thể in tem" }).click();
  await page.getByRole("option", { name: /245 ml.*AM-XX-0001-V2/ }).click();
  await expect(modal.getByRole("img", { name: "Mã QR cho AM-XX-0001-V2" })).toBeVisible();
  await expect(modal.getByRole("link", { name: "Tải PNG" })).toHaveAttribute("download", "tem-qr-AM-XX-0001-V2.png");
  await expect(modal.getByRole("link", { name: "Tải PNG" })).toHaveAttribute("href", /^data:image\/png;base64,/);
  const label = page.waitForEvent("popup");
  await modal.getByRole("button", { name: "In tem" }).click();
  const printed = (await label).getByRole("img", { name: "Tem QR AM-XX-0001-V2" });
  await expect(printed).toHaveCount(1);
  await expect(printed).toContainText("Quét để xem sản phẩm");
  // Read the label off the screen the way a phone does: it holds the shop's address, not the Admin's.
  await (await label).evaluate(() => { document.documentElement.style.zoom = "3"; });
  expect(await readQr(page, await printed.screenshot())).toBe(qrAddress(uid(71)));
  await (await label).close();
  await modal.getByRole("button", { name: "Đóng hộp thoại" }).click();

  await page.goto(editPage);
  await page.getByRole("button", { name: /^Biến thể & giá/ }).click();
  await page.getByRole("button", { name: "Tem QR AM-XX-0001-V2" }).click();
  await expect(modal.getByRole("link", { name: "Tải PNG" })).toHaveAttribute("download", "tem-qr-AM-XX-0001-V2.png");
  expect(fx.writes().map(call => [call.path, call.body])).toEqual([
    ["products/labels", { productIds: [productId], variantIds: [] }],
    ["products/labels", { productIds: [], variantIds: [uid(71)] }]
  ]);
  checkPolicy();
});

/** Size in millimetres of every page the browser would print. */
async function printedPages(page: Page): Promise<string[]> {
  const pdf = (await page.pdf({ preferCSSPageSize: true })).toString("latin1");
  return [...pdf.matchAll(/\/MediaBox \[0 0 ([\d.]+) ([\d.]+)\]/g)].map(([, width, height]) => [width, height].map(points => Math.round(Number(points) / 72 * 25.4)).join("x"));
}

test("tem QR: 500 tem theo tồn kho trên giấy A4, hủy được, và báo khi đang là địa chỉ thử", async ({ page }) => {
  const variants = Array.from({ length: 5 }, (_, index) => ({ id: uid(200 + index), sku: `AM-NHIEU-${index}`, name: `${index} ml`, status: "active", priceVnd: 1_000_000 }) as Variant);
  await fixture(page, { product: { status: "draft", variants }, labels: { onHand: [100, 0, 150, 200, 50], testAddress: true } });
  await page.goto(route);
  await page.getByRole("button", { name: "Tem QR Ấm tử sa" }).click();
  const modal = page.getByRole("dialog", { name: "Tem QR cho biến thể" });
  await expect(modal.getByRole("alert")).toContainText("Đừng dán tem in từ đây lên hàng");
  await expect(modal.getByText("Sản phẩm này chưa hiện trên web")).toBeVisible();
  await modal.getByRole("combobox", { name: "Giấy in" }).click();
  await page.getByRole("option", { name: "Giấy A4, mỗi tờ 36 tem" }).click();
  await modal.getByRole("button", { name: "Thêm một ô trống" }).click();
  await modal.getByRole("switch", { name: "Số tem theo tồn kho" }).click();
  await expect(modal.getByText("Sẽ in 500 tem trên 14 tờ A4")).toBeVisible();

  const opened = page.waitForEvent("popup");
  await modal.getByRole("button", { name: "In tem" }).click();
  const popup = await opened;
  await expect(popup.getByRole("status")).toContainText("Đã vẽ xong 500 tem");
  await expect(popup.locator(".sheet")).toHaveCount(14);
  await expect(popup.locator(".sheet svg")).toHaveCount(500);
  await expect(popup.locator(".sheet").first().locator("> div").first()).toHaveClass("empty");
  await expect(popup.getByRole("img", { name: "Tem QR AM-NHIEU-1" })).toHaveCount(0);
  expect(await printedPages(popup)).toEqual(Array(14).fill("210x297"));
  // Every sheet is a little less than one A4 page and its labels stay inside it.
  const fits = await popup.locator(".sheet").evaluateAll(sheets => sheets.every(sheet => sheet.getBoundingClientRect().height < 297 / 25.4 * 96 && sheet.scrollHeight <= sheet.clientHeight + 1 && sheet.scrollWidth <= sheet.clientWidth + 1));
  expect(fits).toBe(true);
  await popup.close();

  // A label printer gets one page per label, exactly the size of the label.
  await modal.getByRole("combobox", { name: "Biến thể in tem" }).click();
  await page.getByRole("option", { name: /4 ml/ }).click();
  await modal.getByRole("combobox", { name: "Giấy in" }).click();
  await page.getByRole("option", { name: "Cuộn tem, mỗi trang 1 tem" }).click();
  await modal.getByRole("combobox", { name: "Cỡ tem" }).click();
  await page.getByRole("option", { name: "Vừa 70 × 40 mm" }).click();
  const rollOpened = page.waitForEvent("popup");
  await modal.getByRole("button", { name: "In tem" }).click();
  const roll = await rollOpened;
  await expect(roll.getByRole("status")).toContainText("Đã vẽ xong 50 tem");
  expect(await printedPages(roll)).toEqual(Array(50).fill("70x40"));
  await roll.close();

  // Closing the window while it is being filled cancels the job and leaves the dialog ready.
  await page.evaluate(() => {
    const open = window.open.bind(window);
    window.open = (...args) => { const next = open(...args); if (next) next.setTimeout(() => next.close(), 0); return next; };
  });
  await modal.getByRole("button", { name: "In tem" }).click();
  await expect(modal.getByRole("button", { name: "In tem" })).toBeEnabled();
  await page.evaluate(() => { window.open = () => null; });
  await modal.getByRole("button", { name: "In tem" }).click();
  await expect(modal.getByText("Trình duyệt đã chặn cửa sổ in")).toBeVisible();
  const report = await new AxeBuilder({ page }).include('[role="dialog"]').analyze();
  expect(report.violations).toEqual([]);
});
const save = (page: Page) => page.getByRole("button", { name: "Lưu thay đổi", exact: true }).first();
const discard = (page: Page) => page.getByRole("button", { name: "Hủy thay đổi", exact: true }).first();

test("P1-12 G4 F2 initial failure, repeated 503, recovery and cancel preserve attribute ownership", async ({ page }) => {
  const api = await fixture(page);
  const definitionsPath = `**/product-types/${typeId}/attributes?*`;
  let unavailable = true;
  await page.route(definitionsPath, request => unavailable ? request.fulfill({ status: 503, json: {} }) : request.fallback());
  await page.goto(editPage);
  await clickSectionAnchor(page, /^Thuộc tính/);
  await expect(page.getByText("Chưa tải được định nghĩa thuộc tính.", { exact: true })).toBeVisible();
  await expect(page.getByRole("textbox", { name: /Dung tích/ })).toHaveCount(0);
  unavailable = false;
  await page.locator("#section-attributes").getByRole("button", { name: "Tải lại thuộc tính", exact: true }).click();
  const input = page.getByRole("textbox", { name: /Dung tích \(ml\)/ });
  await input.fill("17");
  unavailable = true;
  const failed = page.waitForResponse(response => response.url().includes("/attributes?") && response.status() === 503);
  await page.evaluate(() => window.dispatchEvent(new Event("visibilitychange")));
  await failed;
  await expect(page.getByText(/Thay đổi đang nhập được giữ lại/)).toBeVisible();
  await expect(input).toHaveValue("17");
  await expect(discard(page)).toBeEnabled();
  await expect(save(page)).toBeDisabled();
  const second = page.waitForResponse(response => response.url().includes("/attributes?") && response.status() === 503);
  await page.locator("#section-attributes").getByRole("button", { name: "Tải lại thuộc tính", exact: true }).click();
  await second;
  await expect(input).toHaveValue("17");
  unavailable = false;
  await page.locator("#section-attributes").getByRole("button", { name: "Tải lại thuộc tính", exact: true }).click();
  await expect(save(page)).toBeEnabled();
  await save(page).click();
  await expect(save(page)).toBeDisabled();
  expect(api.writes().at(-1)?.body?.attributes).toEqual([{ attributeId: volume, valueNumber: 17 }]);
  await input.fill("18");
  unavailable = true;
  const third = page.waitForResponse(response => response.url().includes("/attributes?") && response.status() === 503);
  await page.evaluate(() => window.dispatchEvent(new Event("visibilitychange")));
  await third;
  await expect(page.getByText(/Thay đổi đang nhập được giữ lại/)).toBeVisible();
  await discard(page).click();
  await confirmDialog(page, "Hủy thay đổi", "Hủy các thay đổi chưa lưu?", { exact: true });
  await expect(input).toHaveValue("17");
  await clickSectionAnchor(page, /^SEO/);
  await expect(page.getByLabel("Tiêu đề SEO", { exact: true })).toBeEnabled();
});

test("P1-12 G4 F2 changed definitions and options require explicit reconciliation and stay scoped to product", async ({ page }) => {
  const api = await fixture(page);
  let change = false;
  await page.route(`**/product-types/${typeId}/attributes?*`, request => change
    ? request.fulfill({ json: { items: attributes.map(def => def.id === volume ? { ...def, unit: "l" } : def), totalItems: attributes.length } })
    : request.fallback());
  await page.route("**/attributes/*/options?*", request => change
    ? request.fulfill({ json: { items: [{ id: choice, label: "Men trắng", isActive: false }], totalItems: 1 } })
    : request.fallback());
  await page.goto(editPage);
  await clickSectionAnchor(page, /^Thuộc tính/);
  await page.getByRole("textbox", { name: /Dung tích \(ml\)/ }).fill("17");
  await selectCustomOption(page, "Màu men", choice, { exact: true });
  await selectCustomOption(page, "Có chứng nhận", "false", { exact: true });
  change = true;
  const refreshed = page.waitForResponse(response => response.url().includes("/options?"));
  await page.evaluate(() => window.dispatchEvent(new Event("visibilitychange")));
  await refreshed;
  await expect(page.getByRole("main").getByRole("alert")).toContainText("Dung tích · 17");
  await expect(page.getByRole("main").getByRole("alert")).toContainText("Màu men");
  await expect(save(page)).toBeDisabled();
  await expectCustomSelectValue(page, "Có chứng nhận", "false", { exact: true });
  await button(page, "Bỏ thay đổi không tương thích").click();
  await confirmDialog(page, "Bỏ thay đổi không tương thích", "Bỏ các thay đổi thuộc tính không tương thích?", { exact: true });
  await expect(page.getByRole("textbox", { name: /Dung tích \(l\)/ })).toHaveValue("");
  await expectCustomSelectValue(page, "Có chứng nhận", "false", { exact: true });
  await expect(button(page, "Mở bán")).toBeDisabled();
  await expect(save(page)).toBeEnabled();
  await expect(discard(page)).toBeEnabled();
  await save(page).click();
  await expect(save(page)).toBeDisabled();
  expect(api.writes().at(-1)?.body?.attributes).toEqual([{ attributeId: certified, valueBool: false }]);
  await page.goto(`${route}/${uid(100)}`);
  await clickSectionAnchor(page, /^Thuộc tính/);
  await expect(page.getByText("Loại sản phẩm chưa có thuộc tính nào cho mục này.")).toBeVisible();
  await expect(page.getByRole("textbox", { name: /Dung tích/ })).toHaveCount(0);
});

test("P1-12 G4 F2 discarding the last incompatible edit releases ownership", async ({ page }) => {
  const api = await fixture(page);
  let changed = false;
  await page.route(`**/product-types/${typeId}/attributes?*`, request => changed
    ? request.fulfill({ json: { items: attributes.map(def => def.id === volume ? { ...def, unit: "l" } : def), totalItems: attributes.length } })
    : request.fallback());
  await page.goto(editPage);
  await clickSectionAnchor(page, /^Thuộc tính/);
  await page.getByRole("textbox", { name: /Dung tích \(ml\)/ }).fill("17");
  changed = true;
  const refreshed = page.waitForResponse(response => response.url().includes("/attributes?"));
  await page.evaluate(() => window.dispatchEvent(new Event("visibilitychange")));
  await refreshed;
  await expect(page.getByRole("main").getByRole("alert")).toContainText("Dung tích · 17");
  await expect(button(page, "Mở bán")).toBeDisabled();
  await button(page, "Bỏ thay đổi không tương thích").click();
  await confirmDialog(page, "Bỏ thay đổi không tương thích", "Bỏ các thay đổi thuộc tính không tương thích?", { exact: true });
  await expect(save(page)).toBeDisabled();
  await expect(page.getByRole("button", { name: "Hủy thay đổi", exact: true })).toHaveCount(0);
  await expect(button(page, "Mở bán")).toBeEnabled();
  await expect(page.getByRole("textbox", { name: /Dung tích \(l\)/ })).toHaveValue("");
  expect(api.writes()).toHaveLength(0);
});

test("P1-12 G4 F1 paste, undo/redo and failed save keep the rich draft and editor instance", async ({ page }) => {
  const api = await fixture(page);
  await page.goto(editPage);
  const editor = page.getByRole("textbox", { name: "Mô tả chi tiết", exact: true });
  await expect(editor).toHaveText("Mô tả in đậm");
  await expect(editor).toHaveAttribute("contenteditable", "true");
  const originalEditor = await editor.elementHandle();
  await editor.click();
  await page.keyboard.press("End");
  await editor.evaluate(element => {
    const clipboardData = new DataTransfer();
    clipboardData.setData("text/html", '<p><strong>Dán đậm</strong><a href="javascript:void(0)">Liên kết</a><script>unsafe</script></p>');
    element.dispatchEvent(new ClipboardEvent("paste", { clipboardData, bubbles: true, cancelable: true }));
  });
  await expect(editor).toContainText("Dán đậm");
  await expect(editor.locator('script,a[href^="javascript:"]')).toHaveCount(0);
  await page.keyboard.press("Control+z");
  await expect(editor).toHaveText("Mô tả in đậm");
  await expect(save(page)).toBeDisabled();
  await page.keyboard.press("Control+y");
  await expect(editor).toContainText("Dán đậm");
  api.reject({ status: 409, code: "slug_exists" });
  const release = api.hold();
  const response = api.waitForWrite(productPath);
  try {
    await save(page).click();
    await expect(editor).toHaveAttribute("contenteditable", "false");
  } finally {
    release();
  }
  expect((await response).status()).toBe(409);
  await expect(editor).toHaveAttribute("contenteditable", "true");
  await expect(editor).toContainText("Dán đậm");
  await save(page).click();
  await expect(save(page)).toBeDisabled();
  expect(await editor.evaluate((element, original) => element === original, originalEditor)).toBe(true);
  expect(api.writes()).toHaveLength(2);
});

test("P1-12 server list, reference filters, pagination and stale search response", async ({ page }) => {
  const api = await fixture(page);
  await page.goto(route);
  const table = page.getByRole("table", { name: "Danh sách sản phẩm" });
  await expect(table).toBeVisible();
  await expect(table.getByText("AM-XX-0001", { exact: true })).toBeVisible();
  await button(page, "Trang sau").click();
  await expect(page.getByText("Trang 2 / 3 · 22 sản phẩm")).toBeVisible();
  await selectCustomOption(page, "Trạng thái", "Chưa bán", { exact: true });
  await page.getByRole("combobox", { name: "Danh mục", exact: true }).click();
  await page.getByPlaceholder("Tìm danh mục…").fill("ly bach dinh");
  await expect(page.getByRole("option")).toHaveText(["Chén / Ly Bạch Định", "Trà cụ / Ly Bạch ĐịnhĐang ẩn"]);
  await page.getByPlaceholder("Tìm danh mục…").fill("tra cu");
  await page.getByRole("option", { name: "Trà cụ", exact: true }).click();
  await page.getByRole("button", { name: /Lọc thêm/ }).click();
  const extraPopover = getModal(page, "Bộ lọc nâng cao");
  await selectCustomOption(extraPopover, "Loại sản phẩm", typeId, { exact: true });
  await selectCustomOption(extraPopover, "Chất liệu", materialId, { exact: true });
  await selectCustomOption(extraPopover, "Nghệ nhân", artisanId, { exact: true });
  await page.keyboard.press("Escape");
  await expect(extraPopover).toBeHidden();
  await expect(page.getByText("Trang 1 / 1 · 1 sản phẩm")).toBeVisible();
  const release = api.holdSearch();
  const search = page.getByRole("searchbox", { name: "Tìm tên sản phẩm, SKU hoặc slug" });
  await search.fill("cũ");
  await expect.poll(() => api.calls.some(call => call.query.get("q") === "cũ")).toBe(true);
  await search.fill("am tu sa");
  await expect.poll(() => api.calls.some(call => call.path === "products" && call.query.get("q") === "am tu sa")).toBe(true);
  await expect(table.getByText("AM-XX-0001", { exact: true })).toBeVisible();
  release();
  await expect(table.getByText("AM-XX-0001", { exact: true })).toBeVisible();
  const query = api.calls.filter(call => call.path === "products" && call.query.get("pageSize") !== "1").at(-1)!.query;
  expect(Object.fromEntries(query)).toMatchObject({ q: "am tu sa", page: "1", pageSize: "10", type: typeId, category: categoryId, material: materialId, artisan: artisanId, status: "draft" });
});

test("P1-12 draft create handles duplicate slug without GET new or duplicate write", async ({ page }) => {
  const api = await fixture(page);
  await page.goto(`${route}/new`);
  await selectCustomOption(page, "Loại sản phẩm", typeId, { exact: true });
  const nameInput = page.getByRole("textbox", { name: "Tên sản phẩm", exact: true });
  const slugInput = page.getByRole("textbox", { name: "Slug", exact: true });
  await nameInput.fill("Ấm mới");
  await slugInput.fill("am-moi");
  api.reject({ status: 409, code: "slug_exists" });
  await button(page, "Tạo sản phẩm").first().click();
  await expect(page.getByRole("main").getByRole("alert").filter({ hasText: "Đường dẫn đã tồn tại" }).first()).toBeVisible();
  await expect(nameInput).toHaveValue("Ấm mới");
  await slugInput.fill("am-moi-2");
  await button(page, "Tạo sản phẩm").first().click();
  await expect(page).toHaveURL(new RegExp(`${productId}$`));
  await expect(page.getByRole("heading", { name: "Ấm mới" })).toBeVisible();
  expect(api.writes().at(-1)?.body).toEqual({ name: "Ấm mới", slug: "am-moi-2", productTypeId: typeId });
  expect(api.calls.some(call => call.path === "products/new")).toBe(false);
});

test("create sends the photos in the chosen order with the chosen cover, and says when one is missing", async ({ page }) => {
  const api = await fixture(page);
  const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64");
  const assets: Record<string, string> = { "a.png": uid(80), "b.png": otherPhoto, "c.png": photo };
  const uploads: { fileName: string; productId: string }[] = [];
  let secondReady!: () => void;
  const second = new Promise<void>(resolve => { secondReady = resolve; });
  await page.route("**/api/v1/admin/media/upload-intents", request => {
    const body = request.request().postDataJSON() as { fileName: string; productId: string };
    uploads.push({ fileName: body.fileName, productId: body.productId });
    return request.fulfill({ json: { uploadId: assets[body.fileName], putUrl: `https://fixture.r2.cloudflarestorage.com/${body.fileName}`,
      headers: { "content-type": "image/png" }, expiresAt: new Date(Date.now() + 60000).toISOString() } });
  });
  await page.route("https://fixture.r2.cloudflarestorage.com/a.png", request =>
    request.fulfill({ status: 403, headers: { "access-control-allow-origin": "*" } }));
  await page.route("**/api/v1/admin/media/upload-intents/*/complete", async request => {
    const id = new URL(request.request().url()).pathname.split("/").at(-2);
    // The photo that comes first finishes last: the order must follow the page, not the network.
    if (id === photo) await second;
    await request.fulfill({ json: { ...asset, id } });
    if (id === otherPhoto) secondReady();
  });

  await page.goto(`${route}/new`);
  await selectCustomOption(page, "Loại sản phẩm", typeId, { exact: true });
  await page.getByRole("textbox", { name: "Tên sản phẩm", exact: true }).fill("Ấm mới");
  await page.getByLabel("Chọn ảnh sản phẩm từ máy").setInputFiles(
    ["a.png", "b.png", "c.png"].map(name => ({ name, mimeType: "image/png", buffer: png })));
  const rows = page.locator("#section-media ol > li");
  await expect(rows).toHaveCount(3);
  await button(page, "Đưa ảnh 3 lên").click();
  await rows.nth(2).getByRole("button", { name: "Đặt bìa", exact: true }).click();
  await expect(rows.nth(2).getByText("Ảnh bìa", { exact: true })).toBeVisible();
  await button(page, "Tạo sản phẩm").first().click();

  await expect(page.getByText("Đã tạo sản phẩm, còn thiếu ảnh")).toBeVisible();
  await expect(page.getByText(/^1 ảnh chưa lưu được/)).toBeVisible();
  await expect(page).toHaveURL(new RegExp(`${productId}$`));
  expect(uploads.map(upload => upload.fileName)).toEqual(["a.png", "c.png", "b.png"]);
  expect(new Set(uploads.map(upload => upload.productId))).toEqual(new Set([productId]));
  expect(api.writes().map(({ method, path, body }) => ({ method, path, body }))).toEqual([
    { method: "POST", path: "products", body: { name: "Ấm mới", productTypeId: typeId } },
    { method: "POST", path: `${productPath}/media`, body: { rowVersion: "product-1", assetId: photo, altText: "Ấm mới – ảnh 2", variantId: null } },
    { method: "POST", path: `${productPath}/media`, body: { rowVersion: "product-2", assetId: otherPhoto, altText: "Ấm mới – ảnh 3", variantId: null } },
    { method: "POST", path: `${productPath}/media/${altMediaId}/cover`, body: { rowVersion: "product-3" } }
  ]);
});

test("leaving the create page asks first when only the one-of-a-kind switch or the parcel size was filled in", async ({ page }) => {
  await fixture(page);
  await page.goto(`${route}/new`);
  const leave = page.getByRole("dialog", { name: "Rời trang và bỏ thay đổi chưa lưu?" });
  const back = page.getByRole("link", { name: "Danh sách sản phẩm" }).first();
  const unique = page.getByRole("switch", { name: "Hàng độc bản" });
  await unique.click();
  await back.click();
  await leave.getByRole("button", { name: "Ở lại" }).click();
  await expect(leave).toHaveCount(0);
  await unique.click();
  await button(page, "Nhập kích thước gói").click();
  await page.getByRole("group", { name: "Kích thước gói (cm)" }).getByRole("textbox").first().fill("12");
  await back.click();
  await expect(leave).toBeVisible();
  await leave.getByRole("button", { name: "Rời trang" }).click();
  await expect(page).toHaveURL(new RegExp(`${route}$`));
});

test("a link to the SEO section opens the product at that section", async ({ page }) => {
  await fixture(page);
  await page.goto(`${editPage}#section-seo`);
  await expect(page.locator("#section-seo")).toBeInViewport();
  await page.goto(route);
  await page.goto(editPage);
  await expect(page.locator("#section-seo")).toBeVisible();
  await expect(page.locator("#section-seo")).not.toBeInViewport();
});

test("a badly written slug is explained before anything is sent, on create and on edit", async ({ page }) => {
  const api = await fixture(page);
  const slugInput = page.getByRole("textbox", { name: "Slug", exact: true });
  const reason = page.getByText(/Đường dẫn chỉ gồm chữ thường không dấu/);
  await page.goto(`${route}/new`);
  await selectCustomOption(page, "Loại sản phẩm", typeId, { exact: true });
  await page.getByRole("textbox", { name: "Tên sản phẩm", exact: true }).fill("Ấm mới");
  await slugInput.fill("Am Tra Ngon");
  await button(page, "Tạo sản phẩm").first().click();
  await expect(reason.first()).toBeVisible();
  await expect(slugInput).toHaveAttribute("aria-invalid", "true");

  await slugInput.fill("");
  await page.goto(editPage);
  await slugInput.fill("Am Tra Ngon");
  await button(page, "Lưu thay đổi").first().click();
  await expect(reason.first()).toBeVisible();
  await expect(slugInput).toHaveAttribute("aria-invalid", "true");
  expect(api.writes()).toHaveLength(0);
  await expect(page.getByText("validation_failed")).toHaveCount(0);
});

test("P1-12 edit type confirmation, rich content, references and typed attributes", async ({ page }) => {
  const api = await fixture(page);
  await page.goto(editPage);
  await expect(page.locator("#descriptionHtml strong")).toHaveText("in đậm");
  await selectCustomOption(page, "Loại sản phẩm", secondType, { exact: true });
  await expect(save(page)).toBeDisabled();
  await page.getByRole("checkbox", { name: /xác nhận đổi loại sản phẩm/i }).check();
  await save(page).click();
  await expect(save(page)).toBeDisabled();
  expect(api.writes().at(-1)?.body).toEqual({ productTypeId: secondType, confirmTypeChange: true, rowVersion: version });
  await selectCustomOption(page, "Loại sản phẩm", typeId, { exact: true });
  await page.getByRole("checkbox", { name: /xác nhận đổi loại sản phẩm/i }).check();
  await page.getByRole("textbox", { name: "Mô tả chi tiết", exact: true }).fill("Mô tả được chỉnh sửa");
  await page.getByRole("textbox", { name: "Mô tả chi tiết", exact: true }).press("Control+a");
  await page.getByRole("group", { name: "Định dạng mô tả chi tiết" }).getByRole("button", { name: "Đậm" }).click();
  await page.getByLabel("Tên phụ", { exact: true }).fill("Tên phụ đã sửa");
  await save(page).click();
  await expect(save(page)).toBeDisabled();
  await expect(page.locator("#descriptionHtml strong")).toHaveText("Mô tả được chỉnh sửa");
  expect(api.writes().at(-1)?.body).toMatchObject({ subtitle: "Tên phụ đã sửa", descriptionHtml: "<p><strong>Mô tả được chỉnh sửa</strong></p>" });
  expect(api.writes().at(-1)?.body).not.toHaveProperty("materialId");
  expect(api.writes().at(-1)?.body).not.toHaveProperty("artisanId");
  await clickSectionAnchor(page, /^Thuộc tính/);
  await page.getByRole("textbox", { name: /Dung tích \(ml\)/ }).fill("0");
  await selectCustomOption(page, "Có chứng nhận", "false", { exact: true });
  await selectCustomOption(page, "Màu men", choice, { exact: true });
  await button(page, "Nhập Kích thước").click();
  await page.getByLabel("Chiều rộng", { exact: true }).fill("2,5");
  await save(page).click();
  await expect(save(page)).toBeDisabled();
  expect(api.writes().at(-1)?.body?.attributes).toEqual(expect.arrayContaining([
    { attributeId: volume, valueNumber: 0 }, { attributeId: certified, valueBool: false }, { attributeId: color, optionId: choice }, { attributeId: size, valueJson: { w: 2.5 } }
  ]));
});

test("P1-12 variant create, price range, inactive NULL, stable SKU and child version", async ({ page }) => {
  const api = await fixture(page);
  await page.goto(editPage);
  await clickSectionAnchor(page, /^Giá và mã/);
  const variantsSection = page.locator("#section-variants");
  const defaultRow = variantsSection.locator(`#variant-${defaultId}`);
  await expect(defaultRow).toContainText("AM-XX-0001");
  await expect(defaultRow).toContainText("Hoạt động");
  await button(page, "Thêm biến thể").click();
  const addModal = getModal(page, "Thêm biến thể mới");
  await addModal.getByLabel("Tên biến thể").fill("Ấm lớn");
  await addModal.getByLabel("Giá niêm yết (VND)", { exact: true }).fill("10000000001");
  await addModal.getByRole("button", { name: "Tạo biến thể", exact: true }).click();
  await expect(addModal.getByRole("alert").filter({ hasText: "10.000.000.000" }).first()).toBeVisible();
  expect(api.writes()).toHaveLength(0);
  await addModal.getByLabel("Giá niêm yết (VND)", { exact: true }).fill("3.050.000");
  await addModal.getByRole("textbox", { name: /Dung tích biến thể/ }).fill("245");
  await addModal.getByRole("button", { name: "Tạo biến thể", exact: true }).click();
  await expect(addModal).toBeHidden();
  await expect(variantsSection.getByText("Ấm lớn", { exact: true })).toBeVisible();
  expect(api.writes().at(-1)?.body).toMatchObject({ rowVersion: version, priceVnd: 3050000 });
  expect(api.writes().at(-1)?.body).not.toHaveProperty("sku");
  await button(page, "Chỉnh sửa biến thể AM-XX-0001-V2").click();
  const editModal = getModal(page, "Chỉnh sửa biến thể");
  await editModal.getByLabel("Giá niêm yết (VND)", { exact: true }).fill("");
  await selectCustomOption(editModal, "Trạng thái biến thể", "inactive", { exact: true });
  await editModal.getByRole("button", { name: "Lưu biến thể", exact: true }).click();
  await expect(editModal).toBeHidden();
  const v2Row = variantsSection.locator("li").filter({ hasText: "AM-XX-0001-V2" });
  await expect(v2Row).toContainText("Ngừng bán");
  expect(api.writes().at(-1)?.body).toMatchObject({ rowVersion: "variant-1", priceVnd: null, status: "inactive" });
});

const priced: Partial<Product> = { variants: [{ ...base.variants![0], priceVnd: 2_000_000 }] };

test("FR-PRC-02 a sale price can be typed as a percent, and the product table shows it at once", async ({ page }) => {
  const api = await fixture(page, { product: priced });
  const insightReads = () => api.calls.filter(call => call.path === "products/insights").length;
  await page.goto(route);
  await page.getByRole("link", { name: base.name, exact: true }).first().click();
  await clickSectionAnchor(page, /^Giá và mã/);
  await button(page, "Giá khuyến mãi của AM-XX-0001").click();
  const modal = getModal(page, /^Giá khuyến mãi:/);
  const percent = modal.getByLabel("Giảm (%)");
  const price = modal.getByLabel(/Giá khuyến mãi \(đồng\)/);
  await percent.fill("10");
  await expect(price).toHaveValue("1.800.000");
  // Typing a price by hand wins over the percent.
  await price.fill("1.750.000");
  await expect(percent).toHaveValue("");
  await percent.fill("10");
  await modal.getByRole("combobox", { name: "Kết thúc" }).click();
  const picker = page.getByRole("dialog", { name: "Chọn Kết thúc" });
  await picker.getByRole("button", { name: "Tháng sau" }).click();
  await picker.getByRole("button", { name: /^15\/\d{2}\/\d{4}$/ }).click();
  await picker.getByRole("button", { name: "Xong", exact: true }).click();
  await modal.getByRole("button", { name: "Thêm khuyến mãi" }).click();
  await expect(modal.getByText("Đang áp dụng", { exact: true })).toBeVisible();
  await expect(modal.getByText("−10%")).toBeVisible();
  expect(api.writes().at(-1)?.body).toMatchObject({ rowVersion: "variant-sale", salePriceVnd: 1_800_000 });
  await modal.getByRole("button", { name: "Đóng", exact: true }).click();
  const before = insightReads();
  await page.goBack();
  await expect.poll(insightReads).toBeGreaterThan(before);
});

test("a variant row has one sale price button, only for staff who set prices", async ({ page }) => {
  await fixture(page, { product: priced });
  await page.goto(editPage);
  const row = page.locator(`#section-variants #variant-${defaultId}`);
  await expect(row.getByRole("button", { name: /khuyến mãi|giá giảm/i })).toHaveCount(1);
  await page.unrouteAll({ behavior: "ignoreErrors" });
  await fixture(page, { product: priced, user: { permissions: ["catalog.read", "catalog.write"], roles: ["staff"] } });
  await page.reload();
  await expect(row).toBeVisible();
  await expect(row.getByRole("button", { name: /khuyến mãi|giá giảm/i })).toHaveCount(0);
});

test("P1-12 catalog writer omits price and SKU from the write payload", async ({ page }) => {
  const api = await fixture(page, { user: { permissions: ["catalog.read", "catalog.write"], roles: ["content"] } });
  await page.goto(editPage);
  await clickSectionAnchor(page, /^Giá và mã/);
  await button(page, "Sửa giá và mã AM-XX-0001").click();
  const editModal = getModal(page, "Sửa giá và mã");
  await expect(editModal.getByLabel("Giá niêm yết (VND)", { exact: true })).toHaveCount(0);
  await expect(editModal.getByLabel("Mã hàng (SKU)", { exact: true })).toBeDisabled();
  await editModal.getByLabel("Tên phân loại (không bắt buộc)").fill("Tên không sửa giá");
  await editModal.getByRole("button", { name: "Lưu giá và mã", exact: true }).click();
  await expect(editModal).toBeHidden();
  await expect(page.locator("#section-variants").getByText("Tên không sửa giá", { exact: true })).toBeVisible();
  expect(api.writes().at(-1)?.body).toEqual({ name: "Tên không sửa giá", rowVersion: childVersion });
  await expect(button(page, "Mở bán")).toHaveCount(0);
});

test("G4-F1 restricted staff can edit other fields, reverse classification and create unique variants", async ({ page }) => {
  const permissions = ["catalog.read", "catalog.write", "inventory.read"];
  const api = await fixture(page, { user: { permissions, roles: ["content"] }, product: { variants: [
    { ...base.variants![0], isUniquePiece: false },
    { id: uid(170), sku: "AM-UNIQUE-01", rowVersion: "unique-v", status: "active", isUniquePiece: true }
  ] } });
  await page.goto(editPage);
  await clickSectionAnchor(page, /^Biến thể & giá/);
  await button(page, "Chỉnh sửa biến thể AM-XX-0001").click();
  let modal = getModal(page, "Chỉnh sửa biến thể");
  let unique = modal.getByRole("switch", { name: "Hàng độc bản", exact: true });
  await expect(unique).toBeDisabled();
  await expect(unique).not.toBeChecked();
  await expect(unique).toHaveAccessibleDescription("Cần quyền đọc và ghi kho để chuyển biến thể này thành hàng độc bản.");
  await modal.getByLabel("Tên biến thể").fill("Giữ phân loại");
  await modal.getByRole("button", { name: "Lưu biến thể", exact: true }).click();
  await expect(modal).toBeHidden();
  await expect(page.locator("#section-variants").getByText("Giữ phân loại", { exact: true })).toBeVisible();
  expect(api.writes().at(-1)?.body).toEqual({ name: "Giữ phân loại", rowVersion: childVersion });

  await button(page, "Chỉnh sửa biến thể AM-UNIQUE-01").click();
  modal = getModal(page, "Chỉnh sửa biến thể");
  unique = modal.getByRole("switch", { name: "Hàng độc bản", exact: true });
  await expect(unique).toBeEnabled();
  await expect(unique).toBeChecked();
  await unique.click();
  await expect(unique).not.toBeChecked();
  await modal.getByRole("button", { name: "Lưu biến thể", exact: true }).click();
  await expect(modal).toBeHidden();
  expect(api.writes().at(-1)?.body).toEqual({ isUniquePiece: false, rowVersion: "unique-v" });

  await button(page, "Thêm biến thể").click();
  modal = getModal(page, "Thêm biến thể mới");
  unique = modal.getByRole("switch", { name: "Hàng độc bản", exact: true });
  await expect(unique).toBeEnabled();
  await unique.click();
  await expect(unique).toBeChecked();
  await modal.getByRole("button", { name: "Tạo biến thể", exact: true }).click();
  await expect(modal).toBeHidden();
  expect(api.writes().at(-1)?.body).toMatchObject({ isUniquePiece: true });
});

test("G4-F1 staff with catalog and inventory permissions can classify an existing variant", async ({ page }) => {
  const permissions = ["catalog.read", "catalog.write", "inventory.read", "inventory.write"];
  const api = await fixture(page, { user: { permissions, roles: ["content", "sales"] } });
  await page.goto(editPage);
  await clickSectionAnchor(page, /^Giá và mã/);
  await button(page, "Sửa giá và mã AM-XX-0001").click();
  const modal = getModal(page, "Sửa giá và mã");
  const unique = modal.getByRole("switch", { name: "Hàng độc bản", exact: true });
  await expect(unique).toBeEnabled();
  await unique.click();
  await expect(unique).toBeChecked();
  await modal.getByRole("button", { name: "Lưu giá và mã", exact: true }).click();
  await expect(modal).toBeHidden();
  expect(api.writes().at(-1)?.body).toEqual({ isUniquePiece: true, rowVersion: childVersion });
});

test("a switch inside a dialog is easy to tap on a phone and stays level with its label", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await fixture(page, { user: { permissions: ["catalog.read", "catalog.write", "inventory.read", "inventory.write"], roles: ["content", "sales"] } });
  await page.goto(editPage);
  await clickSectionAnchor(page, /^Giá và mã/);
  await button(page, "Sửa giá và mã AM-XX-0001").click();
  const unique = getModal(page, "Sửa giá và mã").getByRole("switch", { name: "Hàng độc bản", exact: true });
  await unique.scrollIntoViewIfNeeded();
  const middle = (box: { y: number; height: number } | null) => box!.y + box!.height / 2;
  const track = unique.locator("[data-switch-track]");
  const label = getModal(page, "Sửa giá và mã").locator("label", { hasText: /^Hàng độc bản$/ });
  await expect.poll(async () => (await unique.boundingBox())?.height).toBe(44);
  expect(await track.boundingBox()).toMatchObject({ width: 36, height: 20 });
  expect(Math.abs(middle(await track.boundingBox()) - middle(await label.boundingBox()))).toBeLessThanOrEqual(2.5);
});

test("P1-12 read-only list/editor and direct create or denied routes do not start mutations", async ({ page, context }) => {
  const api = await fixture(page, { user: { permissions: ["catalog.read"], roles: ["sales"] } });
  await page.goto(route);
  await expect(page.getByRole("link", { name: "Thêm sản phẩm" })).toHaveCount(0);
  await expect(page.getByRole("link", { name: "Tạo sản phẩm" })).toHaveCount(0);
  await page.getByRole("link", { name: "Ấm tử sa", exact: true }).click();
  await clickSectionAnchor(page, /^Giá và mã/);
  await expect(button(page, "Thêm biến thể")).toHaveCount(0);
  await expect(button(page, "Mở bán")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Lưu thay đổi", exact: true })).toHaveCount(0);
  await page.goto(`${route}/new`);
  await expect(page.getByRole("heading", { name: "Bạn chưa có quyền tạo sản phẩm" })).toBeVisible();
  expect(api.writes()).toHaveLength(0);
  expect(api.calls.some(call => call.path.includes("/variants"))).toBe(false);
  const denied = await context.newPage();
  const guard = await fixture(denied, { user: { permissions: [] } });
  await denied.goto(editPage);
  await expect(denied.getByRole("heading", { name: "Bạn chưa có quyền truy cập" })).toBeVisible();
  expect(guard.calls.some(call => call.path.startsWith("products"))).toBe(false);
  const gated = await context.newPage();
  const onboarding = await fixture(gated, { auth: { passwordChangeRequired: true } });
  await gated.goto(editPage);
  await expect(gated).toHaveURL(/change-password$/);
  expect(onboarding.calls.some(call => call.path.startsWith("products"))).toBe(false);
});

test("P1-12 upload retry, complete and attach before cover, ALT, variant, reorder and detach", async ({ page }) => {
  const checkPolicy = watchContentSecurityPolicy(page);
  const api = await fixture(page, { signedFailure: true, product: { media: [{ id: altMediaId, assetId: otherPhoto, altText: "Ảnh thứ hai", sortOrder: 0 }] } });
  await page.goto(editPage);
  await clickSectionAnchor(page, /^Ảnh/);
  const mediaSection = page.locator("#section-media");
  await button(page, "Thêm ảnh").click();
  const addModal = getModal(page, "Thêm ảnh sản phẩm");
  await addModal.getByRole("button", { name: "Chọn từ thư viện ảnh" }).click();
  const libraryModal = getModal(page, /Thư viện ảnh/);
  await expect(libraryModal.getByText(/Ảnh riêng tư/)).toHaveCount(0);
  await expect(libraryModal.getByRole("button", { name: /Ảnh ấm tử sa/ })).toBeVisible();
  await closeModal(libraryModal);
  await addModal.getByLabel("Tệp ảnh mới", { exact: true }).setInputFiles({ name: "anh.png", mimeType: "image/png", buffer: Buffer.from("synthetic image") });
  await addModal.getByRole("button", { name: "Tải ảnh lên" }).click();
  await expect(addModal.getByRole("alert")).toContainText("Không tải được ảnh");
  expect(api.calls.some(call => call.path.endsWith("/complete"))).toBe(false);
  await addModal.getByRole("button", { name: "Tải ảnh lên" }).click();
  await expect(addModal.getByText(/Ảnh đã sẵn sàng/)).toBeVisible();
  expect(api.signed).toHaveLength(2);
  expect(api.signed[1].headers["content-type"]).toBe("image/png");
  expect(api.signed[1].headers["x-csrf-token"]).toBeUndefined();
  expect(api.signed[1].headers.cookie).toBeUndefined();
  await addModal.getByRole("textbox", { name: "Văn bản thay thế (ALT)", exact: true }).fill("Ảnh bìa mặt trước");
  await selectCustomOption(addModal, "Ảnh cho biến thể", defaultId, { exact: true });
  await addModal.getByRole("button", { name: "Gắn ảnh", exact: true }).click();
  await expect(addModal).toBeHidden();
  const image = mediaSection.locator("ol > li").filter({ hasText: "Ảnh bìa mặt trước" });
  await expect(image).toContainText("AM-XX-0001");
  expect(api.writes().slice(-2).map(call => call.path)).toEqual([`media/upload-intents/${photo}/complete`, `${productPath}/media`]);
  await image.getByRole("button", { name: "Đặt bìa", exact: true }).click();
  await expect(image.getByText("Ảnh bìa", { exact: true })).toBeVisible();
  await mediaSection.getByRole("button", { name: "Đưa ảnh 2 lên", exact: true }).click();
  await expect.poll(() => api.writes().at(-1)?.body?.mediaIds).toEqual([mediaId, altMediaId]);
  await expect(mediaSection.getByRole("button", { name: "Đưa ảnh 1 xuống", exact: true })).toBeEnabled();
  await image.getByRole("button", { name: /^Sửa ảnh/ }).click();
  const editModal = getModal(page, "Sửa ảnh sản phẩm");
  await editModal.getByRole("textbox", { name: "Văn bản thay thế (ALT)", exact: true }).fill("ALT cập nhật");
  await selectCustomOption(editModal, "Ảnh cho biến thể", "", { exact: true });
  await editModal.getByRole("button", { name: "Lưu ảnh", exact: true }).click();
  await expect(editModal).toBeHidden();
  await expect(mediaSection.getByText("ALT cập nhật", { exact: true })).toBeVisible();
  expect(api.writes().at(-1)?.body).toMatchObject({ rowVersion: "product-3", variantId: null });
  await mediaSection.locator("ol > li").filter({ hasText: "ALT cập nhật" }).getByRole("button", { name: /^Gỡ ảnh/ }).click();
  await confirmDialog(page, "Gỡ ảnh", "Gỡ ảnh khỏi sản phẩm?", { exact: true });
  await expect(mediaSection.getByText("ALT cập nhật", { exact: true })).toHaveCount(0);
  expect(api.writes().at(-1)).toMatchObject({ method: "DELETE", path: `${productPath}/media/${mediaId}` });
  checkPolicy();
});

test("P3-16 BR-SEO-83 & BR-SEO-84 displays image dimensions, soft warnings (< 500px, > 125 ALT, duplicate ALT) and allows saving <= 200 chars", async ({ page }) => {
  const longAlt = "Ấm tử sa Chu Nê chế tác thủ công tại Nghi Hưng với dáng Văn Lộ cổ điển lọc hoa mai chín lỗ dung tích chuẩn một trăm tám mươi ml góc chụp chính diện";
  await fixture(page, {
    product: {
      media: [
        { id: mediaId, assetId: photo, altText: "Ảnh bìa nhỏ", sortOrder: 0, isCover: true, width: 800, height: 450 },
        { id: altMediaId, assetId: otherPhoto, altText: "Ảnh bìa nhỏ", sortOrder: 1, isCover: false, width: 1200, height: 1200 }
      ]
    }
  });
  await page.goto(editPage);
  await clickSectionAnchor(page, /^Ảnh/);

  const mediaSection = page.locator("#section-media");
  const coverRow = mediaSection.locator("ol > li").first();
  await expect(coverRow).toContainText("800×450");
  await expect(coverRow).toContainText("< 500 px");
  await expect(coverRow).toContainText("ALT trùng với ảnh khác");

  await coverRow.getByRole("button", { name: /^Sửa ảnh/ }).click();
  const editModal = getModal(page, "Sửa ảnh sản phẩm");
  await expect(editModal.getByText("Kích thước: 800 × 450 px")).toBeVisible();
  await editModal.getByRole("button", { name: "Điền mẫu ALT gợi ý", exact: true }).click();
  const altField = editModal.getByRole("textbox", { name: "Văn bản thay thế (ALT)", exact: true });
  await expect(altField).toHaveValue(/Ấm tử sa – .* – \{góc nhìn\}/);

  // Soft warning for ALT > 125 chars, yet saving up to 200 chars still succeeds (DB CHECK 200 preserved)
  await altField.fill(longAlt);
  await expect(editModal.getByText(/khuyến nghị ≤ 125 ký tự/)).toBeVisible();
  await editModal.getByRole("button", { name: "Lưu ảnh", exact: true }).click();
  await expect(editModal).toBeHidden();
  await expect(mediaSection.getByText(longAlt, { exact: true })).toBeVisible();
});

test("P1-12 all publish errors, explicit SEO fill, thin warning, archive and restore", async ({ page }) => {
  const api = await fixture(page);
  await page.goto(editPage);
  api.reject({ status: 422, code: "publish_requirements_not_met", errors: { "media.cover.altText": ["cover_alt_missing"],
    [`attributes[${volume}]`]: ["required_attribute_missing"], variants: ["variant_axis_duplicate"], new_rule: ["unsupported_code"] } });
  await button(page, "Mở bán").click();
  const error = page.getByRole("alert").filter({ hasText: "Chưa đủ điều kiện mở bán" });
  await expect(error).toContainText("Thiếu ảnh bìa có ALT hợp lệ");
  await expect(error).toContainText("Thiếu giá trị thuộc tính bắt buộc");
  await expect(error).toContainText("tổ hợp trục trùng nhau");
  await expect(error).toContainText("unsupported_code");
  await error.getByRole("button", { name: "Đi tới Ảnh" }).click();
  await expect(page.getByRole("heading", { name: "Ảnh sản phẩm" })).toBeFocused();
  await clickSectionAnchor(page, /^SEO/);
  await button(page, "Điền từ tên SP").click();
  await button(page, "Điền từ mô tả ngắn").click();
  await expect(page.getByLabel("Tiêu đề SEO", { exact: true })).toHaveValue("Ấm tử sa");
  await page.getByLabel("Từ khóa trọng tâm", { exact: true }).fill("ấm tử sa");
  await save(page).click();
  await expect(button(page, "Mở bán")).toBeEnabled();
  expect(api.writes().at(-1)?.body).not.toHaveProperty("robotsNoindex");
  await button(page, "Mở bán").click();
  await expect(page.getByText("Đang bán", { exact: true }).first()).toBeVisible();
  await expect(page.getByText(/Mô tả chi tiết có 149 từ/).first()).toBeVisible();
  await expect(page.getByRole("switch", { name: "Noindex thủ công" })).not.toBeChecked();
  await button(page, "Ngừng bán").click();
  const archiveModal = getModal(page, "Ngừng bán sản phẩm");
  const redirectInput = archiveModal.getByLabel("Đường dẫn chuyển hướng 301 (tùy chọn)", { exact: true });
  await redirectInput.fill("/khong-hop-le");
  api.reject({ status: 400, code: "validation_failed", errors: { redirectTo: ["Đích chưa công khai."] } });
  await archiveModal.getByRole("button", { name: "Xác nhận ngừng bán", exact: true }).click();
  await expect(archiveModal.getByRole("alert").filter({ hasText: "Đích chưa công khai." }).first()).toBeVisible();
  await redirectInput.fill("");
  await archiveModal.getByRole("button", { name: "Xác nhận ngừng bán", exact: true }).click();
  await expect(archiveModal).toBeHidden();
  await expect(page.getByText("301 → /danh-muc/tra-cu")).toBeVisible();
  expect(api.writes().at(-1)?.body).not.toHaveProperty("redirectTo");
  await button(page, "Đưa về Chưa bán").click();
  await confirmDialog(page, "Đưa về Chưa bán", "Đưa sản phẩm về Chưa bán?", { exact: true });
  await expect(page.getByText("Chưa bán", { exact: true }).first()).toBeVisible();
});

test("P1-12 slow and stale save preserves dirty form, blocks tab, link and repeat, then reloads explicitly", async ({ page }) => {
  const api = await fixture(page);
  await page.goto(editPage);
  const field = page.getByLabel("Tên phụ", { exact: true });
  await field.fill("Đang sửa");
  await expect(button(page, "Mở bán")).toBeDisabled();
  await page.getByRole("link", { name: /Danh sách sản phẩm/ }).click();
  const leaveDialog = getModal(page, "Rời trang và bỏ thay đổi chưa lưu?");
  await expect(leaveDialog).toBeVisible();
  await leaveDialog.getByRole("button", { name: "Ở lại", exact: true }).click();
  await expect(leaveDialog).toBeHidden();
  await expect(page).toHaveURL(new RegExp(`${productId}$`));
  api.modify({ subtitle: "Nội dung từ phiên khác", rowVersion: "remote-2" });
  const release = api.hold();
  const request = api.waitForWrite(productPath);
  await save(page).click();
  await expect(page.getByRole("button", { name: "Đang lưu…", exact: true }).first()).toBeDisabled();
  await expect(field).toHaveValue("Đang sửa");
  release();
  expect((await request).status()).toBe(409);
  await expect(field).toHaveValue("Đang sửa");
  await expect(save(page)).toBeDisabled();
  expect(api.writes()).toHaveLength(1);
  await page.getByRole("button", { name: "Bỏ thay đổi và tải phiên bản mới", exact: true }).first().click();
  await confirmDialog(page, "Tải phiên bản mới", "Bỏ thay đổi và tải phiên bản mới?", { exact: true });
  await expect(field).toHaveValue("Nội dung từ phiên khác");
  await field.fill("Sau đối chiếu");
  await save(page).click();
  await expect(save(page)).toBeDisabled();
  expect(api.writes().at(-1)?.body?.rowVersion).toBe("remote-2");
});

test("P1-12 SKU conflict and permission failure keep the edit usable and missing product is explicit", async ({ page }) => {
  const api = await fixture(page);
  await page.goto(editPage);
  await clickSectionAnchor(page, /^Giá và mã/);
  await button(page, "Sửa giá và mã AM-XX-0001").click();
  const modal = getModal(page, "Sửa giá và mã");
  await modal.getByLabel("Mã hàng (SKU)", { exact: true }).fill("MANUAL-01");
  api.reject({ status: 409, code: "sku_exists" });
  await modal.getByRole("button", { name: "Lưu giá và mã", exact: true }).click();
  await expect(modal.getByRole("alert").filter({ hasText: "SKU này đã tồn tại" }).first()).toBeVisible();
  await expect(modal.getByLabel("Mã hàng (SKU)", { exact: true })).toHaveValue("MANUAL-01");
  await expect(modal.getByRole("button", { name: "Lưu giá và mã", exact: true })).toBeEnabled();
  api.reject({ status: 403, code: "forbidden" });
  await modal.getByRole("button", { name: "Lưu giá và mã", exact: true }).click();
  await expect(modal.getByRole("alert")).toContainText("Bạn chưa được cấp quyền");
  expect(api.writes()).toHaveLength(2);
  await expect(modal.getByLabel("Mã hàng (SKU)", { exact: true })).toHaveValue("MANUAL-01");
  await modal.getByRole("button", { name: "Hủy", exact: true }).click();
  await expect(modal).toBeHidden();
  await page.goto(`${route}/${uid(999)}`);
  await expect(page.getByRole("heading", { name: "Không tìm thấy sản phẩm" })).toBeVisible();
});

test("P1-12 keyboard tab activation and 390 px layout", async ({ page }) => {
  await fixture(page);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(editPage);
  const anchorNav = page.getByRole("navigation", { name: "Điều hướng nhanh các mục" });
  const infoAnchor = anchorNav.getByRole("button", { name: /^Thông tin/ });
  const attrAnchor = anchorNav.getByRole("button", { name: /^Thuộc tính/ });
  await infoAnchor.focus();
  await expect(infoAnchor).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(attrAnchor).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(attrAnchor).toHaveAttribute("aria-current", "location");
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  const scan = await new AxeBuilder({ page }).include("main").analyze();
  expect(scan.violations).toEqual([]);
});

test("Product Import: navigates from product list via Import Excel link to /catalog/products/import", async ({ page }) => {
  await fixture(page);
  await page.goto(route);
  const importLink = page.getByRole("link", { name: "Import Excel" });
  await expect(importLink).toBeVisible();
  await expect(importLink).toHaveAttribute("href", `${route}/import`);
  await importLink.click();
  await expect(page).toHaveURL(new RegExp(`${route}/import$`));
  await expect(page.getByRole("heading", { name: "Import sản phẩm", level: 1 })).toBeVisible();
  await expect(page.getByRole("button", { name: "Tải tệp mẫu CSV" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Nhập chính thức" })).toBeDisabled();
});

test("Product Import: dry-run preview with warning and row errors then confirm apply sends multipart CSRF request", async ({ page }) => {
  await fixture(page);
  const importedProductId = uid(501);
  const importedVariantId = uid(502);
  const importRequests: Array<{
    dryRun: string | null;
    csrfToken: string | undefined;
    contentType: string | undefined;
    bodyText: string;
  }> = [];

  await page.route("**/api/v1/admin/products/import*", async (routeHandler) => {
    const req = routeHandler.request();
    const url = new URL(req.url());
    const dryRun = url.searchParams.get("dryRun");
    const headers = req.headers();
    const bodyText = req.postDataBuffer()?.toString("utf-8") ?? "";
    importRequests.push({
      dryRun,
      csrfToken: headers["x-csrf-token"],
      contentType: headers["content-type"],
      bodyText
    });

    if (dryRun === "true") {
      const preview: ProductImportResult = {
        summary: {
          groups: 2,
          rows: 2,
          ready: 1,
          committed: 0,
          failed: 1,
          unknown: 0,
          notProcessed: 0
        },
        groups: [
          {
            operation: "createDraft",
            status: "ready",
            slug: "am-tay-thi-nhap",
            productId: null,
            name: "Ấm Tây Thi Nhập",
            warnings: ["reimport_can_create_duplicate"],
            rows: [
              {
                row: 2,
                variantName: "180 ml",
                priceVnd: 1_850_000,
                sku: null,
                generateOnApply: true,
                variantId: null,
                weightG: 280,
                packageDimensions: null,
                attributes: [],
                errors: []
              }
            ]
          },
          {
            operation: "skipGroup",
            status: "failed",
            slug: "am-loi-sku",
            productId: null,
            name: "Ấm lỗi SKU",
            warnings: [],
            rows: [
              {
                row: 3,
                variantName: "200 ml",
                priceVnd: null,
                sku: "AM-DUP-01",
                generateOnApply: false,
                variantId: null,
                weightG: null,
                packageDimensions: null,
                attributes: [],
                errors: [
                  {
                    row: 3,
                    column: "sku",
                    code: "sku_exists",
                    message: "SKU đã tồn tại."
                  }
                ]
              }
            ]
          }
        ],
        rows: []
      };
      return routeHandler.fulfill({ status: 200, json: preview });
    }

    const applied: ProductImportResult = {
      summary: {
        groups: 2,
        rows: 2,
        ready: 0,
        committed: 1,
        failed: 1,
        unknown: 0,
        notProcessed: 0
      },
      groups: [
        {
          operation: "createDraft",
          status: "committed",
          slug: "am-tay-thi-nhap",
          productId: importedProductId,
          name: "Ấm Tây Thi Nhập",
          warnings: ["reimport_can_create_duplicate"],
          rows: [
            {
              row: 2,
              variantName: "180 ml",
              priceVnd: 1_850_000,
              sku: "AM-TS-0001",
              generateOnApply: false,
              variantId: importedVariantId,
              weightG: 280,
              packageDimensions: null,
              attributes: [],
              errors: []
            }
          ]
        },
        {
          operation: "skipGroup",
          status: "failed",
          slug: "am-loi-sku",
          productId: null,
          name: "Ấm lỗi SKU",
          warnings: [],
          rows: [
            {
              row: 3,
              variantName: "200 ml",
              priceVnd: null,
              sku: "AM-DUP-01",
              generateOnApply: false,
              variantId: null,
              weightG: null,
              packageDimensions: null,
              attributes: [],
              errors: [
                {
                  row: 3,
                  column: "sku",
                  code: "sku_exists",
                  message: "SKU đã tồn tại."
                }
              ]
            }
          ]
        }
      ],
      rows: []
    };
    return routeHandler.fulfill({ status: 200, json: applied });
  });

  await page.goto(`${route}/import`);
  await page.getByLabel("Chọn tệp sản phẩm (.csv, .xlsx)").setInputFiles({
    name: "san-pham-dot-1.csv",
    mimeType: "text/csv",
    buffer: Buffer.from("name,product_type_code\nẤm Tây Thi Nhập,teapot\n", "utf-8")
  });

  await page.getByRole("button", { name: "Chạy thử", exact: true }).click();

  await expect(page.getByText("Cảnh báo nguy cơ tạo trùng sản phẩm khi chạy lại tệp")).toBeVisible();
  await expect(page.getByText("reimport_can_create_duplicate").first()).toBeVisible();
  await expect(page.getByText("Tự sinh khi lưu").first()).toBeVisible();
  await expect(page.getByText("[sku]").first()).toBeVisible();
  await expect(page.getByText("SKU đã tồn tại trên hệ thống.").first()).toBeVisible();

  const applyButton = page.getByRole("button", { name: "Nhập chính thức" });
  await expect(applyButton).toBeEnabled();
  await applyButton.click();

  const dialog = getModal(page, "Xác nhận nhập sản phẩm chính thức?");
  await expect(dialog).toContainText("1 nhóm lỗi sẽ bị bỏ qua");
  await dialog.getByRole("button", { name: "Nhập chính thức", exact: true }).click();
  await expect(dialog).toBeHidden();

  expect(importRequests).toHaveLength(2);
  expect(importRequests[0].dryRun).toBe("true");
  expect(importRequests[1].dryRun).toBe("false");
  expect(importRequests[1].csrfToken).toMatch(/^mock-csrf-\d+$/);
  expect(importRequests[1].contentType).toMatch(/multipart\/form-data/i);
  expect(importRequests[1].bodyText).toContain('name="file"');
  expect(importRequests[1].bodyText).toContain('filename="san-pham-dot-1.csv"');

  const productLink = page.getByRole("link", { name: "Ấm Tây Thi Nhập" }).first();
  await expect(productLink).toBeVisible();
  await expect(productLink).toHaveAttribute("href", `${route}/${importedProductId}`);
  await expect(page.getByText("AM-TS-0001").first()).toBeVisible();
  await expect(applyButton).toBeDisabled();
});

test("Product Import: 0 ready groups disables Apply and unknown/notProcessed apply shows reconciliation alert", async ({ page }) => {
  await fixture(page);
  let mode: "all_failed" | "reconcile" = "all_failed";

  await page.route("**/api/v1/admin/products/import*", async (routeHandler) => {
    const url = new URL(routeHandler.request().url());
    const dryRun = url.searchParams.get("dryRun");

    if (mode === "all_failed") {
      const failedOnly: ProductImportResult = {
        summary: {
          groups: 1,
          rows: 1,
          ready: 0,
          committed: 0,
          failed: 1,
          unknown: 0,
          notProcessed: 0
        },
        groups: [
          {
            operation: "skipGroup",
            status: "failed",
            slug: "am-khong-hop-le",
            productId: null,
            name: "Ấm không hợp lệ",
            warnings: [],
            rows: [
              {
                row: 2,
                variantName: null,
                priceVnd: null,
                sku: null,
                generateOnApply: true,
                variantId: null,
                weightG: null,
                packageDimensions: null,
                attributes: [],
                errors: [
                  {
                    row: 2,
                    column: "product_type_code",
                    code: "unknown_product_type",
                    message: "Mã loại sản phẩm không tồn tại."
                  }
                ]
              }
            ]
          }
        ],
        rows: []
      };
      return routeHandler.fulfill({ status: 200, json: failedOnly });
    }

    if (dryRun === "true") {
      const readyTwo: ProductImportResult = {
        summary: {
          groups: 2,
          rows: 2,
          ready: 2,
          committed: 0,
          failed: 0,
          unknown: 0,
          notProcessed: 0
        },
        groups: [
          {
            operation: "createDraft",
            status: "ready",
            slug: "am-mot",
            productId: null,
            name: "Ấm Một",
            warnings: [],
            rows: [
              {
                row: 2,
                variantName: null,
                priceVnd: 500_000,
                sku: null,
                generateOnApply: true,
                variantId: null,
                weightG: null,
                packageDimensions: null,
                attributes: [],
                errors: []
              }
            ]
          },
          {
            operation: "createDraft",
            status: "ready",
            slug: "am-hai",
            productId: null,
            name: "Ấm Hai",
            warnings: [],
            rows: [
              {
                row: 3,
                variantName: null,
                priceVnd: 600_000,
                sku: null,
                generateOnApply: true,
                variantId: null,
                weightG: null,
                packageDimensions: null,
                attributes: [],
                errors: []
              }
            ]
          }
        ],
        rows: []
      };
      return routeHandler.fulfill({ status: 200, json: readyTwo });
    }

    const stopped: ProductImportResult = {
      summary: {
        groups: 2,
        rows: 2,
        ready: 0,
        committed: 0,
        failed: 0,
        unknown: 1,
        notProcessed: 1
      },
      groups: [
        {
          operation: "skipGroup",
          status: "unknown",
          slug: "am-mot",
          productId: null,
          name: "Ấm Một",
          warnings: [],
          rows: [
            {
              row: 2,
              variantName: null,
              priceVnd: null,
              sku: null,
              generateOnApply: false,
              variantId: null,
              weightG: null,
              packageDimensions: null,
              attributes: [],
              errors: [
                {
                  row: 2,
                  column: "product_slug",
                  code: "commit_outcome_unknown",
                  message: "Cần đối chiếu sản phẩm đã lưu trước khi chạy lại."
                }
              ]
            }
          ]
        },
        {
          operation: "skipGroup",
          status: "notProcessed",
          slug: "am-hai",
          productId: null,
          name: "Ấm Hai",
          warnings: [],
          rows: [
            {
              row: 3,
              variantName: null,
              priceVnd: null,
              sku: null,
              generateOnApply: false,
              variantId: null,
              weightG: null,
              packageDimensions: null,
              attributes: [],
              errors: [
                {
                  row: 3,
                  column: "product_slug",
                  code: "import_stopped",
                  message: "Chưa xử lý vì cần xác minh nhóm trước."
                }
              ]
            }
          ]
        }
      ],
      rows: []
    };
    return routeHandler.fulfill({ status: 200, json: stopped });
  });

  await page.goto(`${route}/import`);
  const fileInput = page.getByLabel("Chọn tệp sản phẩm (.csv, .xlsx)");
  await fileInput.setInputFiles({
    name: "loi.csv",
    mimeType: "text/csv",
    buffer: Buffer.from("name,product_type_code\nẤm lỗi,bad_type\n", "utf-8")
  });
  await page.getByRole("button", { name: "Chạy thử", exact: true }).click();

  await expect(page.getByText("Không có nhóm sản phẩm hợp lệ để nhập")).toBeVisible();
  await expect(page.getByRole("button", { name: "Nhập chính thức" })).toBeDisabled();

  mode = "reconcile";
  await fileInput.setInputFiles({
    name: "hai-nhom.csv",
    mimeType: "text/csv",
    buffer: Buffer.from("name,product_type_code\nẤm Một,teapot\nẤm Hai,teapot\n", "utf-8")
  });
  await page.getByRole("button", { name: "Chạy thử", exact: true }).click();
  await page.getByRole("button", { name: "Nhập chính thức" }).click();
  await confirmDialog(page, "Nhập chính thức", "Xác nhận nhập sản phẩm chính thức?", { exact: true });

  const alert = page.getByRole("alert").filter({ hasText: "Cần đối chiếu sản phẩm trước khi chạy lại import" });
  await expect(alert).toBeVisible();
  await expect(alert.getByRole("link", { name: "Mở danh sách sản phẩm" })).toHaveAttribute("href", route);
});

test("Product Import: a real import without an answer warns about partly created products through the next dry run", async ({ page }) => {
  await fixture(page);
  const preview: ProductImportResult = {
    summary: { groups: 1, rows: 1, ready: 1, committed: 0, failed: 0, unknown: 0, notProcessed: 0 },
    groups: [{ operation: "createDraft", status: "ready", slug: null, productId: null, name: "Ấm Một", warnings: ["reimport_can_create_duplicate"], rows: [] }],
    rows: []
  };
  let applies = 0;
  await page.route("**/api/v1/admin/products/import*", async (request) => {
    if (new URL(request.request().url()).searchParams.get("dryRun") === "true") return request.fulfill({ json: preview });
    applies++;
    return request.abort("connectionreset");
  });
  await page.goto(`${route}/import`);
  await page.getByLabel("Chọn tệp sản phẩm (.csv, .xlsx)").setInputFiles({
    name: "dut-mang.csv", mimeType: "text/csv", buffer: Buffer.from("name,product_type_code\nẤm Một,teapot\n", "utf-8")
  });
  const dryRun = page.getByRole("button", { name: "Chạy thử", exact: true });
  const apply = page.getByRole("button", { name: "Nhập chính thức" });
  await dryRun.click();
  await apply.click();
  await confirmDialog(page, "Nhập chính thức", "Xác nhận nhập sản phẩm chính thức?", { exact: true });

  const warning = page.getByRole("alert").filter({ hasText: "có thể đã tạo một phần sản phẩm" });
  await expect(warning).toContainText("dut-mang.csv");
  await expect(warning.getByRole("link", { name: "Mở danh sách sản phẩm" })).toHaveAttribute("href", route);
  await expect(page.getByText(/Failed to fetch/i)).toHaveCount(0);
  await expect(apply).toBeDisabled();
  await dryRun.click();
  await expect(apply).toBeEnabled();
  await expect(warning).toBeVisible();
  expect(applies).toBe(1);
});

test("Product Import: read-only catalog user hides Import Excel and sees 403 on /catalog/products/import", async ({ page }) => {
  const api = await fixture(page, { user: { permissions: ["catalog.read"], roles: ["sales"] } });
  await page.goto(route);
  await expect(page.getByRole("link", { name: "Import Excel" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Import Excel" })).toHaveCount(0);

  await page.goto(`${route}/import`);
  await expect(page.getByRole("heading", { name: "Bạn chưa có quyền truy cập" })).toBeVisible();
  await expect(page.getByText("403", { exact: true })).toBeVisible();
  expect(api.writes()).toHaveLength(0);
});

test("Product Import: passes WCAG 2.1 AA axe-core scan and has zero horizontal overflow on 390px mobile", async ({ page }) => {
  await fixture(page);
  await page.route("**/api/v1/admin/products/import*", async (routeHandler) => {
    const preview: ProductImportResult = {
      summary: {
        groups: 1,
        rows: 1,
        ready: 1,
        committed: 0,
        failed: 0,
        unknown: 0,
        notProcessed: 0
      },
      groups: [
        {
          operation: "createDraft",
          status: "ready",
          slug: "am-mobile",
          productId: null,
          name: "Ấm tử sa kiểm thử di động",
          warnings: ["reimport_can_create_duplicate"],
          rows: [
            {
              row: 2,
              variantName: "180 ml",
              priceVnd: 1_250_000,
              sku: null,
              generateOnApply: true,
              variantId: null,
              weightG: 260,
              packageDimensions: null,
              attributes: [],
              errors: []
            }
          ]
        }
      ],
      rows: []
    };
    return routeHandler.fulfill({ status: 200, json: preview });
  });

  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`${route}/import`);
  await page.getByLabel("Chọn tệp sản phẩm (.csv, .xlsx)").setInputFiles({
    name: "mobile.csv",
    mimeType: "text/csv",
    buffer: Buffer.from("name,product_type_code\nẤm tử sa,teapot\n", "utf-8")
  });
  await page.getByRole("button", { name: "Chạy thử", exact: true }).click();
  await expect(page.getByText("Ấm tử sa kiểm thử di động").first()).toBeVisible();

  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  const scan = await new AxeBuilder({ page }).include("main").analyze();
  expect(scan.violations).toEqual([]);
});

test("the list asks the stock of the products on screen only and shows it on every page", async ({ page }) => {
  const api = await fixture(page, { user: { permissions: [...perms, "inventory.read", "inventory.write"] } });
  await page.goto(route);
  const first = page.getByRole("row").filter({ hasText: "AM-XX-0001" });
  await expect(first.getByTitle("Sắp hết · bán được 3 · đang giữ cho đơn 2 · báo sắp hết khi còn 4")).toHaveText("3, Sắp hết");
  await page.getByRole("button", { name: "Trang sau" }).click();
  await expect(page.getByRole("row").filter({ hasText: "AM-XX-12" }).getByTitle(/^Còn hàng · bán được 4\d/)).toBeVisible();
  const asked = api.calls.filter(call => call.path === "products/insights").map(call => call.query.getAll("ids").length);
  expect(asked).toEqual([10, 10]);
  expect(api.calls.some(call => call.path === "inventory")).toBe(false);
});

test("opening the product list never scores SEO by itself, only the button does", async ({ page }) => {
  const runs: string[] = [];
  await fixture(page, { product: { status: "active" } });
  await page.route("**/api/v1/admin/seo/audit/run", request => {
    runs.push(request.request().method());
    return request.fulfill({ json: {} });
  });
  let scored = false;
  await page.route("**/api/v1/admin/products/insights?*", request => {
    const ids = new URL(request.request().url()).searchParams.getAll("ids");
    // Right after a server restart nothing has a score; later the scores are out of date.
    return request.fulfill({ json: {
      items: ids.map(id => ({ productId: id, price: null, stock: null, seo: scored ? { score: 72, grade: "needs_improvement", stale: true, issues: [] } : null })),
      seo: scored ? { average: 72, good: 0, needsImprovement: 1, poor: 0, scored: 1, ranAt: stamp } : null
    } });
  });
  await page.goto(route);
  const row = page.getByRole("row").filter({ hasText: "AM-XX-0001" });
  await expect(row.getByText("Chưa chấm", { exact: true })).toBeVisible();
  scored = true;
  await page.reload();
  await expect(button(page, "Chấm lại (có sửa mới)")).toBeVisible();
  await page.waitForLoadState("networkidle");
  expect(runs).toEqual([]);
  await button(page, "Chấm lại (có sửa mới)").click();
  await expect.poll(() => runs).toEqual(["POST"]);
});

test("the editor finds the stock by product, also when the variant code was typed by hand", async ({ page }) => {
  await fixture(page, {
    user: { permissions: [...perms, "inventory.read", "inventory.write"] },
    product: { variants: [{ ...base.variants![0]!, sku: "MANUAL-01" }] }
  });
  // Same rule as the server: a text search compares variant codes, so the product code finds nothing here.
  await page.route("**/api/v1/admin/inventory?*", request => {
    const found = new URL(request.request().url()).searchParams.get("productId") === productId;
    return request.fulfill({ json: { page: 1, pageSize: 100, totalItems: found ? 1 : 0, items: found ? [{
      variantId: defaultId, productId, productTypeId: typeId, productName: "Ấm tử sa", variantName: null, sku: "MANUAL-01",
      availability: "in_stock", onHand: 5, reserved: 0, available: 5, lowStock: false
    }] : [] } });
  });
  await page.goto(editPage);
  await expect(page.locator(`#variant-${defaultId}`).getByTitle("Tồn khả dụng: 5 · Thực tế: 5")).toHaveText("5");
});

test("a product with one variant speaks of price and code, and of variants only once there are two", async ({ page }) => {
  await fixture(page);
  await page.goto(editPage);
  const section = page.locator("#section-variants");
  await expect(section.getByRole("heading", { name: "Giá và mã", exact: true })).toBeVisible();
  await expect(section.getByText("Biến thể mặc định")).toHaveCount(0);
  await expect(section.locator(`#variant-${defaultId}`)).toContainText("Ấm tử sa");
  await expect(section.getByText("Biến thể / SKU")).toHaveCount(0);
  await expect(section.getByRole("button", { name: /biến thể/i })).toHaveText(["Thêm biến thể"]);
  await button(page, "Thêm biến thể").click();
  await getModal(page, "Thêm biến thể mới").getByRole("button", { name: "Tạo biến thể", exact: true }).click();
  await expect(section.getByRole("heading", { name: "Biến thể & giá niêm yết", exact: true })).toBeVisible();
  await expect(page.getByRole("navigation", { name: "Điều hướng nhanh các mục" }).getByRole("button", { name: /^Biến thể & giá/ })).toBeVisible();
});

test("the product list keeps its search, filters and page in the address through F5, Back and the menu link", async ({ page }) => {
  const api = await fixture(page, { product: priced });
  const listed = () => api.calls.filter(call => call.path === "products" && call.query.get("pageSize") !== "1").at(-1)!.query;
  await page.goto(route);
  await button(page, "Trang sau").click();
  await expect(page).toHaveURL(/\/catalog\/products\?page=2$/);
  await selectCustomOption(page, "Trạng thái", "Chưa bán", { exact: true });
  // A new filter starts again at page 1.
  await expect(page).toHaveURL(/\/catalog\/products\?status=draft$/);
  const search = page.getByRole("searchbox", { name: "Tìm tên sản phẩm, SKU hoặc slug" });
  await search.fill("ấm tử sa");
  await expect.poll(() => new URL(page.url()).searchParams.get("q")).toBe("ấm tử sa");
  await expect(search).toHaveValue("ấm tử sa");

  await page.reload();
  await expect(search).toHaveValue("ấm tử sa");
  await expect.poll(() => Object.fromEntries(listed())).toMatchObject({ q: "ấm tử sa", status: "draft", page: "1", pageSize: "10" });

  await page.getByRole("link", { name: base.name, exact: true }).first().click();
  await expect(page).toHaveURL(new RegExp(`${productId}$`));
  await page.goBack();
  await expect(search).toHaveValue("ấm tử sa");
  expect(new URL(page.url()).searchParams.get("status")).toBe("draft");

  await button(page, "Xóa lọc").click();
  await expect(page).toHaveURL(/\/catalog\/products$/);
  await expect(search).toHaveValue("");
});

test("leaving the list while a search is still being typed opens the page that was clicked", async ({ page }) => {
  await fixture(page, { product: priced });
  await page.goto(route);
  const link = page.getByRole("link", { name: base.name, exact: true }).first();
  await expect(link).toBeVisible();
  await page.getByRole("searchbox", { name: "Tìm tên sản phẩm, SKU hoặc slug" }).fill("ấm");
  await link.click();
  await expect(page).toHaveURL(new RegExp(`${productId}$`));
  await expect(page.locator("#section-variants")).toBeVisible();
});

test("opening a product in a new tab while typing still applies the search", async ({ page }) => {
  await fixture(page, { product: priced });
  await page.goto(route);
  const link = page.getByRole("link", { name: base.name, exact: true }).first();
  await expect(link).toBeVisible();
  await page.getByRole("searchbox", { name: "Tìm tên sản phẩm, SKU hoặc slug" }).fill("ấm");
  const opened = page.context().waitForEvent("page");
  await link.click({ modifiers: ["ControlOrMeta"] });
  await (await opened).close();
  await expect.poll(() => new URL(page.url()).searchParams.get("q")).toBe("ấm");
});

test("a page number past the end of the product list shows the last page", async ({ page }) => {
  await fixture(page, { product: priced });
  await page.goto(`${route}?page=2`);
  await expect(page.getByRole("button", { name: "Trang trước" })).toBeEnabled();
  await expect(page).toHaveURL(/\/catalog\/products\?page=2$/);
  await page.goto(`${route}?page=9`);
  await expect(page).toHaveURL(/\/catalog\/products\?page=3$/);
  await expect(page.getByText("Trang 3 / 3", { exact: true })).toBeVisible();
});

test("the product list offers low stock only to stock keepers", async ({ page }) => {
  const api = await fixture(page);
  await page.goto(`${route}?stock=low`);
  const table = page.getByRole("table", { name: "Danh sách sản phẩm" });
  await expect(table.getByText("AM-XX-0001", { exact: true })).toBeVisible();
  // The server refuses this filter without inventory.write, so it is never asked, not even from a shared link.
  expect(api.calls.filter(call => call.query.get("stock") === "low")).toEqual([]);
  await page.getByRole("button", { name: /Lọc thêm/ }).click();
  await getModal(page, "Bộ lọc nâng cao").getByRole("combobox", { name: "Tồn kho" }).click();
  await expect(page.getByRole("option")).toHaveText(["Tất cả tồn kho", "Còn hàng", "Hết hàng"]);
});

test("a stock keeper filters low stock and opens the stock of the chosen product", async ({ page }) => {
  const api = await fixture(page, { user: { permissions: [...perms, "inventory.read", "inventory.write"] } });
  await page.goto(`${route}?stock=low`);
  await expect.poll(() => api.calls.some(call => call.path === "products" && call.query.get("stock") === "low" && call.query.get("pageSize") === "10")).toBe(true);
  await page.getByRole("button", { name: `Thao tác cho ${base.name}` }).first().click();
  await expect(page.getByRole("menuitem", { name: "Xem tồn kho" })).toHaveAttribute("href", `/inventory?productId=${productId}`);
});

test("saving on the edit page refreshes the price and stock columns of the list", async ({ page }) => {
  const api = await fixture(page, { product: priced });
  const insightReads = () => api.calls.filter(call => call.path === "products/insights").length;
  await page.goto(route);
  await expect.poll(insightReads).toBe(1);
  await page.getByRole("link", { name: base.name, exact: true }).first().click();
  await page.getByLabel(/^Tên sản phẩm/).first().fill("Ấm tử sa đổi tên");
  const saved = api.waitForWrite(`products/${productId}`);
  await page.getByRole("button", { name: /^Lưu/ }).first().click();
  await saved;
  await expect(page.getByText(/Đã lưu/).first()).toBeVisible();
  const before = insightReads();
  await page.goBack();
  await expect.poll(insightReads).toBeGreaterThan(before);
});

const picked = (page: Page) => page.getByRole("region", { name: "Sản phẩm đã chọn" });
const tick = (page: Page, name: string) => page.getByRole("checkbox", { name: `Chọn ${name}`, exact: true });

test("ticked products stay ticked through pages, filters and search, and are copied for Excel and the stock screens", async ({ page, context }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  const variants = [{ ...base.variants![0]!, name: "200 ml" }, { id: uid(71), sku: "AM-XX-0001-V2", name: "300 ml", status: "active" }, { id: uid(72), sku: "AM-CU", status: "inactive" }] as Variant[];
  const api = await fixture(page, { product: { variants }, ownCodes: true });
  await page.goto(route);
  await expect(tick(page, base.name!)).toBeVisible();
  await expect(picked(page)).toHaveCount(0);
  // The keyboard is enough.
  await tick(page, base.name!).focus();
  await page.keyboard.press("Space");
  await expect(picked(page).getByRole("status")).toHaveText("Đang chọn 1 sản phẩm");

  await button(page, "Trang sau").click();
  await expect(page.getByText("Trang 2 / 3 · 22 sản phẩm · đã chọn 1")).toBeVisible();
  const wholePage = page.getByRole("checkbox", { name: "Chọn tất cả dòng trên trang này" });
  await expect(wholePage).not.toBeChecked();
  await expect(wholePage).toHaveJSProperty("indeterminate", false);
  await tick(page, "Sản phẩm 12").check();
  await expect(wholePage).toHaveJSProperty("indeterminate", true);
  await wholePage.check();
  await expect(picked(page).getByRole("status")).toHaveText("Đang chọn 11 sản phẩm");
  await wholePage.uncheck();
  await expect(picked(page).getByRole("status")).toHaveText("Đang chọn 1 sản phẩm");
  await tick(page, "Sản phẩm 12").check();

  await page.getByRole("searchbox").fill("Sản phẩm 3");
  await expect(page.getByText("Trang 1 / 1 · 1 sản phẩm · đã chọn 2")).toBeVisible();
  await tick(page, "Sản phẩm 3").check();
  await page.getByRole("button", { name: "Bỏ lọc Tìm" }).click();
  await expect(tick(page, base.name!)).toBeChecked();
  await expect(tick(page, "Sản phẩm 4")).not.toBeChecked();

  const copy = async (name: string) => {
    await picked(page).getByRole("button", { name: "Sao chép" }).click();
    await page.getByRole("menuitem", { name }).click();
  };
  await copy("Sao chép mã Mỗi dòng một mã.");
  await expect(page.getByText("Đã sao chép 4 mã", { exact: true })).toBeVisible();
  const clipboard = async () => (await page.evaluate(() => navigator.clipboard.readText())).replaceAll("\r\n", "\n");
  expect(await clipboard()).toBe("AM-XX-0001\nAM-XX-0001-V2\nAM-XX-12\nAM-XX-3");
  await copy("Sao chép mã + tên");
  await expect(page.getByText("Đã sao chép 4 mã và tên")).toBeVisible();
  expect(await clipboard()).toBe("AM-XX-0001\tẤm tử sa - 200 ml\nAM-XX-0001-V2\tẤm tử sa - 300 ml\nAM-XX-12\tSản phẩm 12\nAM-XX-3\tSản phẩm 3");
  expect(api.writes()).toEqual([]);

  await picked(page).getByRole("button", { name: "Bỏ chọn" }).click();
  await expect(picked(page)).toHaveCount(0);
  await expect(tick(page, base.name!)).not.toBeChecked();
});

test("every product that fits the filters is ticked at once, then labels, the Excel list and the A4 list of codes take exactly those", async ({ page }) => {
  const checkPolicy = watchContentSecurityPolicy(page);
  const api = await fixture(page, { ownCodes: true });
  await page.goto(`${route}?status=active`);
  await tick(page, "Sản phẩm 2").check();
  await picked(page).getByRole("button", { name: "Chọn tất cả 21 sản phẩm đang lọc" }).click();
  await expect(picked(page).getByRole("status")).toHaveText("Đang chọn 21 sản phẩm");
  await expect(picked(page).getByRole("button", { name: /Chọn tất cả/ })).toHaveCount(0);
  expect(Object.fromEntries(api.calls.find(call => call.path === "products/selection")!.query)).toEqual({ status: "active" });
  const ids = Array.from({ length: 21 }, (_, index) => uid(100 + index));

  await picked(page).getByRole("button", { name: "In tem QR" }).click();
  const labels = getModal(page, "In tem QR các sản phẩm đã chọn");
  await expect(labels.getByText("Sẽ in 21 tem trên 21 trang tem")).toBeVisible();
  await closeModal(labels);

  await picked(page).getByRole("button", { name: "Xuất file" }).click();
  const download = page.waitForEvent("download");
  await page.getByRole("menuitem", { name: /Excel danh sách/ }).click();
  expect((await download).suggestedFilename()).toBe("danh-sach-san-pham_20261225-1030.xlsx");

  await picked(page).getByRole("button", { name: "Xuất file" }).click();
  await page.getByRole("menuitem", { name: /Danh sách mã QR để in/ }).click();
  const list = getModal(page, "In danh sách mã QR");
  await expect(list.getByText("Sẽ in 21 mã trên 2 tờ A4")).toBeVisible();
  expect((await new AxeBuilder({ page }).include('[role="dialog"]').analyze()).violations).toEqual([]);
  const opened = page.waitForEvent("popup");
  await list.getByRole("button", { name: "In danh sách" }).click();
  const popup = await opened;
  await expect(popup.getByRole("status")).toContainText("Đã vẽ xong 21 mã");
  await expect(popup.locator(".code")).toHaveCount(21);
  await expect(popup.locator(".code").nth(4)).toContainText("AM-XX-6");
  await expect(popup.locator(".code").nth(4)).toContainText("Sản phẩm 6");
  expect(await printedPages(popup)).toEqual(["210x297", "210x297"]);
  expect(await popup.locator(".sheet").evaluateAll(sheets => sheets.every(sheet => sheet.scrollHeight <= sheet.clientHeight + 1 && sheet.scrollWidth <= sheet.clientWidth + 1))).toBe(true);
  await popup.evaluate(() => { document.documentElement.style.zoom = "2"; });
  expect(await readQr(page, await popup.getByRole("img", { name: "Mã QR AM-XX-6", exact: true }).screenshot())).toBe(qrAddress(uid(304)));
  await popup.close();
  await closeModal(list);

  expect(api.writes().map(call => [call.path, call.body])).toEqual([
    ["products/labels", { productIds: ids, variantIds: [] }],
    ["products/export", { productIds: ids }],
    ["products/labels", { productIds: ids, variantIds: [] }]
  ]);
  checkPolicy();
});

test("the Excel list says how many ticked products have been deleted meanwhile", async ({ page }) => {
  await fixture(page);
  await page.route("**/api/v1/admin/products/export", request => request.fulfill({ body: "xlsx", contentType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    headers: { "content-disposition": 'attachment; filename="a.xlsx"', "x-missing-products": "2" } }));
  await page.goto(route);
  await tick(page, base.name!).check();
  await picked(page).getByRole("button", { name: "Xuất file" }).click();
  await page.getByRole("menuitem", { name: /Excel danh sách/ }).click();
  await expect(page.getByText("Excel thiếu 2 sản phẩm đã chọn")).toBeVisible();
});

test("one selection holds 500 products at most and says so", async ({ page }) => {
  await fixture(page);
  const many = Array.from({ length: 500 }, (_, index) => ({ id: uid(5000 + index), name: `Món ${index}`, codes: [{ sku: `M-${index}`, name: null }] }));
  await page.route("**/api/v1/admin/products/selection*", request => request.fulfill({ json: { totalItems: 3000, items: many } }));
  await page.route(/\/api\/v1\/admin\/products\?/, request => request.fulfill({ json: { items: [base], page: 1, pageSize: 10, totalItems: 3000 } }));
  await page.goto(route);
  await tick(page, base.name!).check();
  await picked(page).getByRole("button", { name: "Chọn 500 sản phẩm đầu (tối đa 500 mỗi lần)" }).click();
  await expect(page.getByText("Mỗi lần chọn được tối đa 500 sản phẩm")).toBeVisible();
  await expect(picked(page).getByRole("status")).toHaveText("Đang chọn 500 sản phẩm");
});

test("the product filters share one height and line up at every width, and the filter panel is never cut off", async ({ page }) => {
  await fixture(page, { user: { permissions: [...perms, "inventory.read", "inventory.write", "settings.write"] } });
  for (const width of [1366, 1024, 768, 390]) {
    await page.setViewportSize({ width, height: 900 });
    await page.goto(`${route}?status=draft&category=${uid(62)}&stock=out&material=${materialId}`);
    await expect(page.getByRole("button", { name: "Bỏ lọc Danh mục" })).toBeVisible();
    await expect(page.getByText("Danh mục: Chén / Ly Bạch Định")).toBeVisible();
    const controls = [page.getByRole("searchbox"), page.getByRole("combobox", { name: "Trạng thái", exact: true }), page.getByRole("combobox", { name: "Danh mục", exact: true }),
      page.getByRole("button", { name: /Lọc thêm/ }), page.getByRole("button", { name: "Làm mới danh sách" }),
      ...(width >= 768 ? [page.getByRole("button", { name: "Thiết kế bảng" })] : [])];
    const boxes = await Promise.all(controls.map(async control => (await control.boundingBox())!));
    expect(new Set(boxes.map(box => Math.round(box.height))), `height at ${width}`).toEqual(new Set([width < 768 ? 44 : 32]));
    const [search, status, category, extra, refresh] = boxes.map(box => Math.round(box.y));
    expect(refresh, `first line at ${width}`).toBe(search);
    expect(category, `filters at ${width}`).toBe(status);
    if (width >= 768) expect(extra).toBe(status);
    if (width === 1366) expect(status).toBe(search);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth), `overflow at ${width}`).toBe(true);

    await page.getByRole("button", { name: /Lọc thêm/ }).click();
    const last = getModal(page, "Bộ lọc nâng cao").getByRole("combobox", { name: "Nghệ nhân" });
    // Playwright only clicks what is really on top at that point.
    await last.click({ trial: true });
    const panel = (await getModal(page, "Bộ lọc nâng cao").boundingBox())!;
    expect(panel.x).toBeGreaterThanOrEqual(0);
    expect(panel.x + panel.width).toBeLessThanOrEqual(width);
    expect(await last.evaluate(element => { const box = element.getBoundingClientRect(); return element.contains(document.elementFromPoint(box.x + box.width / 2, box.bottom - 2)); })).toBe(true);
  }
});

test("the QR and menu buttons of every product row are in sight and can be pressed from 1024 to 1920 pixels", async ({ page }) => {
  await fixture(page, { user: { permissions: [...perms, "inventory.read", "inventory.write", "settings.write"] },
    product: { name: "Ấm tử sa Nhật Tiến Đấu Kim Hán Ngõa – Hồng Nê 240ml", skuBase: "ATS-NHATTIEN-DKHN-HN-240", status: "active" } });
  // Names and prices as wide as in the shop.
  for (const [path, id, name, status] of [["categories", categoryId, "Ấm Độc Bản Sưu Tầm", "visible"], ["materials", materialId, "Đoạn Nê", "active"], ["artisans", artisanId, "Đỗ Thành Bình", "active"]]) {
    await page.route(`**/api/v1/admin/${path}?*`, request => request.fulfill({ json: { items: [{ id, name, status, parentId: null }], totalItems: 1, page: 1, pageSize: 100 } }));
  }
  await page.route("**/api/v1/admin/products/insights*", request => request.fulfill({ json: {
    items: new URL(request.request().url()).searchParams.getAll("ids").map(id => ({
      productId: id, price: { listPriceVnd: 90_720_000, salePriceVnd: 83_462_000, discountPercent: 8, saleEndsAt: null, nextSaleStartsAt: null },
      stock: { onHand: 24, reserved: 0, available: 24, level: "in", lowStockThreshold: 4 }, seo: { score: 84, grade: "needs_improvement", stale: false, issues: [] }
    })), seo: null
  } }));
  const table = page.getByRole("region", { name: "Danh sách sản phẩm" });
  for (const width of [1920, 1600, 1440, 1366, 1280, 1024, 768]) {
    await page.setViewportSize({ width, height: 900 });
    await page.goto(route);
    await expect(page.getByText("83.462.000").first()).toBeVisible();
    await expect(table.getByText("Đỗ Thành Bình").first()).toBeVisible();
    await tick(page, "Ấm tử sa Nhật Tiến Đấu Kim Hán Ngõa – Hồng Nê 240ml").check();
    for (const scrolled of [false, true]) {
      await table.evaluate((box, end) => { box.scrollLeft = end ? box.scrollWidth : 0; }, scrolled);
      const frame = (await table.boundingBox())!;
      const rows = table.getByRole("row").filter({ has: page.getByRole("button", { name: /^Tem QR/ }) });
      await expect(rows).toHaveCount(10);
      for (const name of [/^Tem QR/, /^Thao tác cho/]) {
        const button = rows.first().getByRole("button", { name });
        // A trial click fails when anything covers the button.
        await button.click({ trial: true });
        const box = (await button.boundingBox())!;
        expect(box.x, `${name} at ${width}`).toBeGreaterThanOrEqual(frame.x);
        expect(box.x + box.width, `${name} at ${width}`).toBeLessThanOrEqual(frame.x + frame.width);
      }
    }
    // A long name stays on one line with its full text on hover, and the spare width goes to it, not to a gap before the buttons.
    const name = table.getByRole("link", { name: "Ấm tử sa Nhật Tiến Đấu Kim Hán Ngõa – Hồng Nê 240ml" }).first();
    await expect(name).toHaveAttribute("title", "Ấm tử sa Nhật Tiến Đấu Kim Hán Ngõa – Hồng Nê 240ml");
    expect((await name.boundingBox())!.height, `name at ${width}`).toBeLessThanOrEqual(22);
    const artisan = table.getByRole("columnheader", { name: /Chất liệu/ });
    expect((await artisan.boundingBox())!.width, `clay and artisan column at ${width}`).toBeLessThanOrEqual(width >= 1600 ? 244 : 130);
    // An ordinary laptop shows the whole table without scrolling it.
    if (width >= 1366) expect(await table.evaluate(box => box.scrollWidth - box.clientWidth), `table at ${width}`).toBeLessThanOrEqual(0);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth), `page at ${width}`).toBe(true);
    if (process.env.QR_SHOTS) await page.screenshot({ path: `${process.env.QR_SHOTS}/qr-xong-san-pham-${width}.png` });
  }
});

test("on a phone each product and the whole page can be ticked, and the action bar stays in sight", async ({ page }) => {
  await fixture(page, { ownCodes: true });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(route);
  await tick(page, "Sản phẩm 3").check();
  await page.getByText("Chọn cả trang này").click();
  await expect(picked(page).getByRole("status")).toHaveText("Đang chọn 10 sản phẩm");
  await expect(picked(page)).toBeInViewport({ ratio: 1 });
  if (process.env.QR_SHOTS) await page.screenshot({ path: `${process.env.QR_SHOTS}/qr-xong-san-pham-390.png` });
  const target = (await page.locator("label").filter({ has: tick(page, "Sản phẩm 3") }).boundingBox())!;
  expect(target.height).toBeGreaterThanOrEqual(44);
  await page.getByRole("button", { name: "Xuất file" }).click();
  const menu = (await page.getByRole("menu").boundingBox())!;
  expect(menu.x).toBeGreaterThanOrEqual(0);
  expect(menu.x + menu.width).toBeLessThanOrEqual(390);
  await page.keyboard.press("Escape");
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true);
  // Turning the phone keeps what was ticked.
  await page.setViewportSize({ width: 844, height: 390 });
  await expect(tick(page, "Sản phẩm 3")).toBeChecked();
});
