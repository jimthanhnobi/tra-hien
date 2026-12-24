import { expect, test, type Page } from "@playwright/test";
import { watchContentSecurityPolicy } from "./csp-helpers";
import { clickSegmentedTab, confirmDialog, getModal } from "./ui-helpers";

const id = "00000000-0000-7000-8000-000000000001";
const authorId = "00000000-0000-7000-8000-000000000002";
const productId = "00000000-0000-7000-8000-000000000003";
const article = { id, authorId, slug: "bai-viet-thu", title: "Bài viết thử", status: "draft", rowVersion: "1" };
const author = { id: authorId, name: "Tác giả thử", slug: "tac-gia-thu", status: "published", rowVersion: "1" };
const pageOf = (items: unknown[]) => ({ items, page: 1, pageSize: 20, totalItems: items.length });

async function mockContent(page: Page, publish: boolean) {
  const row = { ...article };
  let document: unknown = { type: "doc", content: [{ type: "paragraph", content: [{ type: "text", text: "Nội dung thử" }] }] };
  let previewReads = 0;
  const writes: { url: string; body: Record<string, unknown> }[] = [];
  await page.route("**/api/v1/admin/**", async route => {
    const url = new URL(route.request().url()).pathname;
    const method = route.request().method();
    const resource = url.slice("/api/v1/admin/".length);
    if (resource === "auth/me") return route.fulfill({ json: { passwordChangeRequired: false, totpRequired: false, user: {
      id, email: "synthetic@example.invalid", displayName: "Nhân viên thử", isActive: true, mustChangePassword: false, totpEnabled: true,
      roles: ["content"], permissions: publish ? ["content.write", "content.publish"] : ["content.write"], rowVersion: "1"
    } } });
    if (resource === "auth/csrf") return route.fulfill({ json: { token: "fixture-csrf" } });
    if (method !== "GET") {
      expect(route.request().headers()["x-csrf-token"]).toBe("fixture-csrf");
      const body = route.request().postDataJSON() as Record<string, unknown>;
      writes.push({ url, body });
      expect(body.rowVersion).toBe(row.rowVersion);
      row.rowVersion = String(Number(row.rowVersion) + 1);
      if (method === "PATCH") document = body.contentJson;
      if (url.endsWith("/submit-review")) row.status = "in_review";
      if (url.endsWith("/publish")) row.status = "published";
    }
    if (resource === "articles") return route.fulfill({ json: pageOf([row]) });
    if (resource === "authors") return route.fulfill({ json: pageOf([author]) });
    if (resource === "article-categories") return route.fulfill({ json: pageOf([]) });
    if (resource === "seo/page-check") {
      return route.fulfill({ json: {
        entityType: "article", entityId: id, path: "/kien-thuc/" + row.slug, status: row.status, indexable: false, score: 80, grade: "needs_improvement",
        serpPreview: { title: row.title, description: "Nội dung thử", urlPath: "/kien-thuc/" + row.slug, titleLength: 12, descriptionLength: 12 },
        ogPreview: { title: row.title, description: "Nội dung thử", urlPath: "/kien-thuc/" + row.slug, imageUrl: null, imageAlt: null, ogType: "article" },
        issues: []
      } });
    }
    if (resource.startsWith("articles/" + id)) {
      if (resource.endsWith("/preview")) previewReads++;
      return route.fulfill({ json: { article: row, contentJson: document, parts: [{ html: "<p>Nội dung thử</p>" }], links: [], robotsNoindex: false } });
    }
    throw new Error("Unexpected Admin route " + resource);
  });
  return { writes, previewReads: () => previewReads };
}

test("Content opens Tiptap, saves a card with the current version, previews and publishes", async ({ page }) => {
  const checkPolicy = watchContentSecurityPolicy(page);
  await page.setViewportSize({ width: 390, height: 844 });
  const mock = await mockContent(page, true);
  await page.goto("/content");
  await page.getByRole("button", { name: article.title, exact: true }).click();
  await expect(page.locator("#content-document")).toHaveAttribute("contenteditable", "true");
  await page.getByLabel("Mã sản phẩm").fill(productId);
  await page.getByRole("button", { name: "Chèn thẻ sản phẩm" }).click();
  await expect(page.locator("#content-document").getByLabel("Thẻ sản phẩm")).toContainText(productId);
  await page.getByRole("button", { name: "Lưu nội dung" }).first().click();
  await expect.poll(() => mock.writes.length).toBe(1);
  expect(mock.writes[0].body.contentJson).toEqual(expect.objectContaining({
    content: expect.arrayContaining([{ type: "productCard", attrs: { productId } }])
  }));
  await page.getByRole("button", { name: "Xem bản đã lưu" }).click();
  await expect(page.getByRole("region", { name: "Xem trước", exact: true })).toContainText("Nội dung thử");
  expect(mock.previewReads()).toBe(1);
  await page.getByRole("button", { name: "Gửi duyệt" }).click();
  await page.getByRole("button", { name: "Xuất bản", exact: true }).click();
  await expect(
    page.getByRole("region", { name: "Trạng thái xuất bản" }).getByRole("status")
  ).toContainText("Đã xuất bản");
  expect(mock.writes.map(write => write.body.rowVersion)).toEqual(["1", "2", "3"]);
  checkPolicy();
});

test("An editor can send to review and has no publish control", async ({ page }) => {
  const mock = await mockContent(page, false);
  await page.goto("/content");
  await page.getByRole("button", { name: article.title, exact: true }).click();
  await page.getByRole("button", { name: "Gửi duyệt" }).click();
  await expect(
    page.getByRole("region", { name: "Trạng thái xuất bản" }).getByRole("status")
  ).toContainText("Chờ duyệt");
  await expect(page.getByRole("button", { name: "Xuất bản", exact: true })).toHaveCount(0);
  expect(mock.writes).toHaveLength(1);
});

test("Redirect editor preserves the nested source path when deleting an alias", async ({ page }) => {
  const sourcePath = "/kien-thuc/bai-cu";
  const targetPath = "/kien-thuc";
  let present = false;
  await page.route("**/api/v1/admin/**", async route => {
    const path = new URL(route.request().url()).pathname;
    const request = route.request();
    if (path.endsWith("/auth/me")) return route.fulfill({ json: { passwordChangeRequired: false, totpRequired: false, user: {
      id, email: "synthetic@example.invalid", displayName: "Nhân viên thử", isActive: true, mustChangePassword: false, totpEnabled: true,
      roles: ["content"], permissions: ["content.write"], rowVersion: "1"
    } } });
    if (path.endsWith("/auth/csrf")) return route.fulfill({ json: { token: "fixture-csrf" } });
    if (path.endsWith("/articles")) return route.fulfill({ json: pageOf([]) });
    if (request.method() === "POST") {
      expect(request.postDataJSON()).toEqual({ sourcePath, targetPath });
      expect(request.headers()["x-csrf-token"]).toBe("fixture-csrf");
      present = true;
      return route.fulfill({ json: { targetPath } });
    }
    if (request.method() === "DELETE") {
      expect(path).toBe("/api/v1/admin/redirects" + sourcePath);
      expect(request.headers()["x-csrf-token"]).toBe("fixture-csrf");
      present = false;
      return route.fulfill({ status: 204 });
    }
    return route.fulfill({ json: pageOf(present ? [{ sourcePath, targetPath, createdAt: "2026-12-01T00:00:00Z", hitCount: 0 }] : []) });
  });
  await page.goto("/content");
  await clickSegmentedTab(page, "Chuyển hướng", { exact: true });
  await page.getByRole("button", { name: "Tạo chuyển hướng" }).click();
  const redirectModal = getModal(page, "Tạo chuyển hướng 301");
  await expect(redirectModal).toBeVisible();
  await redirectModal.getByRole("textbox", { name: /^Đường dẫn nguồn\s*\*?$/ }).fill(sourcePath);
  await redirectModal.getByRole("textbox", { name: /^Đường dẫn đích\s*\*?$/ }).fill(targetPath);
  await redirectModal.getByRole("button", { name: "Tạo chuyển hướng" }).click();
  await expect(redirectModal).toBeHidden();
  const redirectRow = page.getByRole("row").filter({ hasText: sourcePath });
  await expect(redirectRow).toBeVisible();
  await expect(redirectRow.getByText(targetPath, { exact: true })).toBeVisible();
  await redirectRow.getByRole("button", { name: "Xóa", exact: true }).click();
  await confirmDialog(page, "Xác nhận xóa", "Xóa chuyển hướng 301 này?");
  await expect(redirectRow).toHaveCount(0);
});
