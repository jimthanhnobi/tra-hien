import { expect, test } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";
import { clickSegmentedTab, confirmDialog, getModal, selectCustomOption } from "./ui-helpers";

const landingId = "00000000-0000-7000-8000-000000000141";
const authorId = "00000000-0000-7000-8000-000000000142";
const staffId = "00000000-0000-7000-8000-000000000143";
const categoryId = "00000000-0000-7000-8000-000000000144";
const pageOf = (items: unknown[]) => ({ items, page: 1, pageSize: 20, totalItems: items.length });

test("Landing page form previews <4 warning, publishes without toggling robotsNoindex, archives and handles 409", async ({ page }) => {
  const summary = {
    id: landingId, slug: "am-chu-ne", title: "Ấm chu nê", h1: "Ấm tử sa chu nê",
    status: "draft", publishedAt: null as string | null, robotsNoindex: false, rowVersion: "1"
  };
  let introJson: unknown = { type: "doc", content: [{ type: "paragraph", content: [{ type: "text", text: Array(150).fill("trà").join(" ") }] }] };
  let filter: Record<string, unknown> = { categoryIds: [categoryId], inStockOnly: true };
  let forceConflict = false;
  const artisanPages: number[] = [];
  const writes: { method: string; path: string; body: Record<string, unknown> }[] = [];

  await page.route("**/api/v1/admin/**", async route => {
    const path = new URL(route.request().url()).pathname.slice("/api/v1/admin/".length);
    const method = route.request().method();
    if (path === "auth/me") return route.fulfill({ json: { passwordChangeRequired: false, totpRequired: false, user: {
      id: staffId, email: "owner@example.invalid", displayName: "Chủ shop", isActive: true,
      mustChangePassword: false, totpEnabled: true, roles: ["owner"],
      permissions: ["content.write", "content.publish", "catalog.read"], rowVersion: "1"
    } } });
    if (path === "auth/csrf") return route.fulfill({ json: { token: "csrf-14" } });
    if (path === "seo/page-check") {
      return route.fulfill({ json: {
        entityType: "landing", entityId: landingId, path: "/chu-de/am-chu-ne", status: summary.status, indexable: false, score: 92, grade: "good",
        serpPreview: { title: summary.title, description: "Ấm chu nê", urlPath: "/chu-de/am-chu-ne", titleLength: 9, descriptionLength: 9 },
        ogPreview: { title: summary.title, description: "Ấm chu nê", urlPath: "/chu-de/am-chu-ne", imageUrl: null, imageAlt: null, ogType: "website" },
        issues: []
      } });
    }
    if (path === "articles") return route.fulfill({ json: pageOf([]) });
    if (path === "categories") return route.fulfill({ json: pageOf([{ id: categoryId, name: "Ấm trà", slug: "am-tra" }]) });
    if (path === "artisans") {
      // The server answers at most 100 a page; the picker needs the rest too.
      const asked = Number(new URL(route.request().url()).searchParams.get("page"));
      artisanPages.push(asked);
      return route.fulfill({ json: { items: Array.from({ length: asked === 1 ? 100 : 1 }, (_, i) => ({ id: `artisan-${asked}-${i}`, name: `Nghệ nhân ${asked}-${i}` })), page: asked, pageSize: 100, totalItems: 101 } });
    }
    if (path === "product-types" || path === "materials") return route.fulfill({ json: pageOf([]) });
    if (path === "landing-pages") return route.fulfill({ json: pageOf([summary]) });
    if (path === `landing-pages/${landingId}/preview-products`) {
      return route.fulfill({ json: {
        items: [{ slug: "sp-1", name: "Ấm 1", representativeVariantId: staffId, price: { effectivePriceVnd: 1000000 }, availability: "in_stock", lowStock: false }],
        page: 1, pageSize: 20, totalItems: 3, facets: []
      } });
    }
    const detail = () => ({
      landingPage: summary, introJson, introHtml: "<p>trà</p>", introWordCount: 150,
      bodyJson: null, bodyHtml: null, filter, coverMediaId: null, focusKeyword: null,
      seoTitle: null, seoDescription: null, matchingProductCount: 3, indexable: false, belowMinimumProducts: true,
      warnings: [{ code: "landing_below_minimum_products", field: "filter", message: "Trang chủ đề có ít hơn 4 sản phẩm khớp", actualCount: 3, minimumCount: 4 }]
    });
    if (path === `landing-pages/${landingId}` && method === "GET") return route.fulfill({ json: detail() });
    if (method !== "GET") {
      expect(route.request().headers()["x-csrf-token"]).toBe("csrf-14");
      const body = route.request().postDataJSON() as Record<string, unknown>;
      writes.push({ method, path, body });
      if (forceConflict) return route.fulfill({ status: 409, json: { code: "concurrency_conflict", detail: "Dữ liệu đã thay đổi." } });
      summary.rowVersion = String(Number(summary.rowVersion) + 1);
      if (method === "PATCH") {
        introJson = body.introJson;
        filter = body.filter as Record<string, unknown>;
        summary.robotsNoindex = Boolean(body.robotsNoindex);
      }
      if (path.endsWith("/publish")) {
        summary.status = "published";
        summary.publishedAt = "2026-12-05T00:00:00Z";
      }
      if (path.endsWith("/archive")) summary.status = "archived";
      return route.fulfill({ json: detail() });
    }
    throw new Error("Unexpected route " + path);
  });

  await page.goto("/content");
  await clickSegmentedTab(page, "Trang chủ đề", { exact: true });
  await page.getByRole("button", { name: "Ấm chu nê", exact: true }).click();
  await expect(page.getByLabel("Đếm từ giới thiệu")).toContainText("150 / 150 từ tối thiểu");
  expect(artisanPages).toEqual([1, 2]);
  await page.getByRole("button", { name: "Xem trước sản phẩm khớp" }).click();
  await expect(page.getByRole("region", { name: "Xem trước sản phẩm khớp" })).toContainText("Dưới 4 sản phẩm khớp");

  const statusRegion = page.getByRole("region", { name: "Trạng thái trang chủ đề" });
  await page.getByRole("button", { name: "Xuất bản", exact: true }).click();
  await expect(statusRegion.getByRole("status")).toContainText("Đã xuất bản");
  await expect(page.getByRole("switch", { name: "Ẩn khỏi chỉ mục (thủ công)" })).not.toBeChecked();

  // Trigger 409 conflict on save -> EditorialWarning appears and disables save.
  forceConflict = true;
  const landingTitle = page.getByRole("textbox", { name: /^Tiêu đề\s*\*?$/ });
  const saveLanding = page.getByRole("button", { name: "Lưu trang chủ đề" }).first();
  await landingTitle.fill("Ấm chu nê xung đột");
  await saveLanding.click();
  await expect(page.getByText(/Nội dung đã thay đổi trên máy chủ/)).toBeVisible();
  await expect(saveLanding).toBeDisabled();
  forceConflict = false;
  await page.getByRole("button", { name: "Nạp và xem bản mới" }).click();
  await confirmDialog(page, "Nạp và xem bản mới", "Nạp bản mới và bỏ thay đổi chưa lưu?");
  await expect(landingTitle).toHaveValue("Ấm chu nê");

  // Prices accept the Vietnamese thousands separator and never save a misread amount.
  for (const width of [390, 1280]) {
    await page.setViewportSize({ width, height: 900 });
    const min = page.getByLabel("Giá tối thiểu (VND)");
    const max = page.getByLabel("Giá tối đa (VND)");
    const saved = writes.length;
    await min.fill("500.00");
    await saveLanding.click();
    await expect(page.getByText("Nhập số tiền nguyên, ví dụ 500000 hoặc 500.000.")).toBeVisible();
    await expect(min).toBeFocused();
    expect(writes).toHaveLength(saved);
    const priceA11y = await new AxeBuilder({ page }).include("#main-content").withTags(["wcag2a", "wcag2aa", "wcag21aa"]).analyze();
    expect(priceA11y.violations).toEqual([]);
    await min.fill("500.000");
    await max.fill(width === 390 ? "2000000" : "3.000.000");
    await max.press("Enter");
    await expect.poll(() => writes.length).toBe(saved + 1);
    expect(writes.at(-1)?.body.filter).toMatchObject({ priceMin: 500000, priceMax: width === 390 ? 2000000 : 3000000 });
    await expect(max).toHaveValue(width === 390 ? "2.000.000" : "3.000.000");
  }

  await page.getByRole("button", { name: "Lưu trữ", exact: true }).click();
  const archiveModal = getModal(page, "Lưu trữ trang chủ đề");
  await expect(archiveModal).toBeVisible();
  await archiveModal.getByLabel("Đích chuyển hướng 301 (tùy chọn)").fill("/danh-muc/am-tra");
  await archiveModal.getByRole("button", { name: "Xác nhận lưu trữ", exact: true }).click();
  await expect(archiveModal).toBeHidden();
  await expect(statusRegion.getByRole("status")).toContainText("Đã lưu trữ");
  expect(writes.at(-1)?.body.redirectTo).toBe("/danh-muc/am-tra");
});

test("Content editor without staff.manage never calls /admin/staff and omits staffId on author PATCH", async ({ page }) => {
  const author = { id: authorId, name: "Biên tập viên", slug: "bien-tap-vien", jobTitle: "Tác giả", bioHtml: "<p>Bio</p>", avatarMediaId: null, staffId: null, status: "draft", rowVersion: "1" };
  let patchBody: Record<string, unknown> | undefined;

  await page.route("**/api/v1/admin/**", async route => {
    const path = new URL(route.request().url()).pathname.slice("/api/v1/admin/".length);
    const method = route.request().method();
    if (path === "staff") throw new Error("Must not call /admin/staff without staff.manage");
    if (path === "auth/me") return route.fulfill({ json: { passwordChangeRequired: false, totpRequired: false, user: {
      id: staffId, email: "editor@example.invalid", displayName: "Biên tập", isActive: true,
      mustChangePassword: false, totpEnabled: true, roles: ["content"],
      permissions: ["content.write"], rowVersion: "1"
    } } });
    if (path === "auth/csrf") return route.fulfill({ json: { token: "csrf-ed" } });
    if (path === "seo/page-check") {
      return route.fulfill({ json: {
        entityType: "author", entityId: authorId, path: "/tac-gia/bien-tap-vien", status: "draft", indexable: false, score: 84, grade: "needs_improvement",
        serpPreview: { title: "Biên tập viên", description: "Tác giả", urlPath: "/tac-gia/bien-tap-vien", titleLength: 13, descriptionLength: 7 },
        ogPreview: { title: "Biên tập viên", description: "Tác giả", urlPath: "/tac-gia/bien-tap-vien", imageUrl: null, imageAlt: null, ogType: "website" },
        issues: []
      } });
    }
    if (path === "articles") return route.fulfill({ json: pageOf([]) });
    if (path === "authors") return route.fulfill({ json: pageOf([author]) });
    if (path === `authors/${authorId}` && method === "GET") return route.fulfill({ json: author });
    if (path === `authors/${authorId}` && method === "PATCH") {
      patchBody = route.request().postDataJSON() as Record<string, unknown>;
      author.name = String(patchBody.name);
      author.rowVersion = "2";
      return route.fulfill({ json: author });
    }
    throw new Error("Unexpected route " + path);
  });

  await page.goto("/content");
  await clickSegmentedTab(page, "Tác giả", { exact: true });
  await page.getByRole("button", { name: "Biên tập viên", exact: true }).click();
  const authorModal = getModal(page, "Biên tập viên");
  await expect(authorModal).toBeVisible();
  await expect(authorModal.getByRole("combobox", { name: "Tài khoản nhân viên liên kết" })).toHaveCount(0);
  await expect(authorModal.getByLabel("Tài khoản nhân viên liên kết")).toHaveCount(0);
  await authorModal.getByRole("textbox", { name: /^Tên\s*\*?$/ }).fill("Biên tập viên mới");
  await authorModal.getByRole("button", { name: "Lưu", exact: true }).click();
  await expect.poll(() => patchBody).toBeDefined();
  expect(Object.prototype.hasOwnProperty.call(patchBody, "staffId")).toBe(false);
});

test("Owner with staff.manage sees staff selector, gets 409 author_staff_already_linked and can publish author", async ({ page }) => {
  const author = { id: authorId, name: "Nghệ nhân X", slug: "nghe-nhan-x", jobTitle: null, bioHtml: null, avatarMediaId: null, staffId: null, status: "draft", rowVersion: "1" };

  await page.route("**/api/v1/admin/**", async route => {
    const path = new URL(route.request().url()).pathname.slice("/api/v1/admin/".length);
    const method = route.request().method();
    if (path === "auth/me") return route.fulfill({ json: { passwordChangeRequired: false, totpRequired: false, user: {
      id: staffId, email: "owner@example.invalid", displayName: "Chủ shop", isActive: true,
      mustChangePassword: false, totpEnabled: true, roles: ["owner"],
      permissions: ["content.write", "content.publish", "staff.manage"], rowVersion: "1"
    } } });
    if (path === "auth/csrf") return route.fulfill({ json: { token: "csrf-own" } });
    if (path === "seo/page-check") {
      return route.fulfill({ json: {
        entityType: "author", entityId: authorId, path: "/tac-gia/nghe-nhan-x", status: author.status, indexable: false, score: 80, grade: "needs_improvement",
        serpPreview: { title: "Nghệ nhân X", description: "", urlPath: "/tac-gia/nghe-nhan-x", titleLength: 11, descriptionLength: 0 },
        ogPreview: { title: "Nghệ nhân X", description: "", urlPath: "/tac-gia/nghe-nhan-x", imageUrl: null, imageAlt: null, ogType: "website" },
        issues: []
      } });
    }
    if (path === "articles") return route.fulfill({ json: pageOf([]) });
    if (path === "authors") return route.fulfill({ json: pageOf([author]) });
    if (path === "staff") return route.fulfill({ json: pageOf([{ id: staffId, email: "owner@example.invalid", displayName: "Chủ shop", isActive: true, mustChangePassword: false, totpEnabled: true, roles: ["owner"], permissions: [], rowVersion: "1" }]) });
    if (path === `authors/${authorId}` && method === "GET") return route.fulfill({ json: author });
    if (path === `authors/${authorId}` && method === "PATCH") {
      return route.fulfill({ status: 409, json: { code: "author_staff_already_linked", detail: "Nhân viên đã được liên kết với tác giả khác." } });
    }
    if (path === `authors/${authorId}/publish` && method === "POST") {
      author.status = "published";
      author.rowVersion = "2";
      return route.fulfill({ json: author });
    }
    throw new Error("Unexpected route " + path);
  });

  await page.goto("/content");
  await clickSegmentedTab(page, "Tác giả", { exact: true });
  await page.getByRole("button", { name: "Nghệ nhân X", exact: true }).click();
  const authorModal = getModal(page, "Nghệ nhân X");
  await expect(authorModal).toBeVisible();
  await selectCustomOption(authorModal, "Tài khoản nhân viên liên kết", { value: staffId });
  await authorModal.getByRole("button", { name: "Lưu", exact: true }).click();
  await expect(authorModal.getByText(/Nhân viên đã được liên kết với tác giả khác/)).toBeVisible();
  await selectCustomOption(authorModal, "Tài khoản nhân viên liên kết", { value: "" });
  await expect(authorModal.getByText("Chưa lưu", { exact: true })).toBeVisible();
  await authorModal.getByRole("button", { name: "Đóng", exact: true }).click();
  await page.getByRole("dialog", { name: "Đóng và bỏ thay đổi chưa lưu?" }).getByRole("button", { name: "Bỏ thay đổi" }).click();
  await expect(authorModal).toBeHidden();
  await page.getByRole("button", { name: "Nghệ nhân X", exact: true }).click();
  await expect(authorModal).toBeVisible();
  await authorModal.getByRole("button", { name: "Xuất bản tác giả" }).click();
  await expect(authorModal.getByRole("status").filter({ hasText: "Đã xuất bản" })).toBeVisible();
});
