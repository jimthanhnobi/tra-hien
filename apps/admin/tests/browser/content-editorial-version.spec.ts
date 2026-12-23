import { expect, test, type Page } from "@playwright/test";
import { clickSegmentedTab, confirmDialog, getModal } from "./ui-helpers";

const first = "00000000-0000-7000-8000-000000000001";
const second = "00000000-0000-7000-8000-000000000002";
const authorId = "00000000-0000-7000-8000-000000000003";
const author = { id: authorId, name: "Synthetic author", slug: "synthetic-author", status: "published", rowVersion: "1" };
const pageOf = (items: unknown[]) => ({ items, page: 1, pageSize: 20, totalItems: items.length });
const paragraph = (text: string) => ({ type: "doc", content: [{ type: "paragraph", content: [{ type: "text", text }] }] });
const tabs = { articles: "Bài viết", pages: "Trang tĩnh", authors: "Tác giả", "article-categories": "Chuyên mục" } as const;
type Resource = keyof typeof tabs;

async function mockEditorial(page: Page, resource: Resource = "articles") {
  const row = { id: first, authorId, title: "Version 1", name: "Version 1", slug: "fixture",
    status: resource === "articles" ? "in_review" : "draft", kind: "custom", rowVersion: "1" };
  let bodyText = "Saved version 1";
  let reads = 0;
  let defer: Promise<void> | undefined;
  let release = () => {};
  const writes: { id: string; version: string }[] = [];
  await page.route("**/api/v1/admin/**", async route => {
    const path = new URL(route.request().url()).pathname.slice("/api/v1/admin/".length);
    const method = route.request().method();
    if (path === "auth/me") return route.fulfill({ json: { passwordChangeRequired: false, totpRequired: false, user: {
      id: first, email: "synthetic@example.invalid", displayName: "Synthetic editor", isActive: true,
      mustChangePassword: false, totpEnabled: true, roles: ["content"],
      permissions: ["content.write", "content.publish"], rowVersion: "1"
    } } });
    if (path === "auth/csrf") return route.fulfill({ json: { token: "fixture" } });
    if (path === resource) return route.fulfill({ json: pageOf([row, { ...row, id: second, title: "Second entity", name: "Second entity" }]) });
    if (path === "articles" || path === "article-categories") return route.fulfill({ json: pageOf([]) });
    if (path === "authors") return route.fulfill({ json: pageOf([author]) });
    if (path === "seo/page-check") {
      return route.fulfill({ json: {
        entityType: "article", entityId: first, path: "/kien-thuc/fixture", status: row.status, indexable: false, score: 85, grade: "good",
        serpPreview: { title: row.title, description: "Saved content", urlPath: "/kien-thuc/fixture", titleLength: 9, descriptionLength: 13 },
        ogPreview: { title: row.title, description: "Saved content", urlPath: "/kien-thuc/fixture", imageUrl: null, imageAlt: null, ogType: "article" },
        issues: []
      } });
    }

    const [kind, id, action] = path.split("/");
    if (kind !== resource || ![first, second].includes(id)) throw new Error("Unexpected fixture route " + path);
    const view = () => {
      const summary = id === first ? row : { ...row, id, title: "Second entity", name: "Second entity" };
      const details = { contentJson: paragraph(id === first ? bodyText : "Second document"), seoTitle: "Saved SEO" };
      if (kind === "articles") return { article: summary, ...details, parts: [{ html: "<p>Saved content</p>" }], links: [], robotsNoindex: false };
      if (kind === "pages") return { page: summary, ...details, contentHtml: "<p>Saved content</p>" };
      return summary;
    };
    if (method === "GET") {
      if (id === first && !action) reads++;
      return route.fulfill({ json: view() });
    }
    const input = route.request().postDataJSON();
    writes.push({ id, version: input.rowVersion });
    if (input.rowVersion !== row.rowVersion) return route.fulfill({ status: 409, json: { code: "concurrency_conflict" } });
    if (defer) await defer;
    row.rowVersion = String(Number(row.rowVersion) + 1);
    if (action === "publish") row.status = "published";
    if (input.title) row.title = input.title;
    return route.fulfill({ json: view() });
  });
  return {
    writes, reads: () => reads,
    newer: () => { row.title = row.name = "Version 2 from reviewer"; row.rowVersion = "2"; bodyText = "Saved version 2"; },
    hold: () => { defer = new Promise(resolve => { release = resolve; }); return () => release(); }
  };
}

async function openEditor(page: Page, resource: Resource = "articles") {
  await page.goto("/content");
  if (resource !== "articles") await clickSegmentedTab(page, tabs[resource], { exact: true });
  await page.getByRole("button", { name: "Version 1", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Version 1", exact: true })).toBeVisible();
}

async function refreshOnFocus(page: Page, mock: Awaited<ReturnType<typeof mockEditorial>>) {
  const before = mock.reads();
  await page.evaluate(() => window.dispatchEvent(new Event("visibilitychange")));
  await expect.poll(mock.reads).toBeGreaterThan(before);
  await expect(page.getByText(/Nội dung đã thay đổi trên máy chủ/)).toBeVisible();
}

const title = (page: Page) => page.getByRole("textbox", { name: /^Tiêu đề\s*\*?$/ });
const reload = (page: Page) => page.getByRole("button", { name: "Nạp và xem bản mới" });
const publish = (page: Page) => page.getByRole("button", { name: "Xuất bản", exact: true });

test("article refetch preserves title, Tiptap and metadata until deliberate reload", async ({ page }) => {
  const mock = await mockEditorial(page);
  await openEditor(page);
  await title(page).fill("Unsaved title");
  const editor = page.locator("#content-document");
  await editor.fill("Unsaved rich text");
  await page.getByLabel("Tiêu đề SEO", { exact: true }).fill("Unsaved SEO");
  mock.newer();
  await refreshOnFocus(page, mock);
  await expect(title(page)).toHaveValue("Unsaved title");
  await expect(editor).toHaveText("Unsaved rich text");
  await expect(page.getByLabel("Tiêu đề SEO", { exact: true })).toHaveValue("Unsaved SEO");
  await expect(publish(page)).toBeDisabled();
  await reload(page).click();
  const reloadDialog = getModal(page, "Nạp bản mới và bỏ thay đổi chưa lưu?");
  await expect(reloadDialog).toBeVisible();
  await reloadDialog.getByRole("button", { name: "Hủy", exact: true }).click();
  await expect(reloadDialog).toBeHidden();
  await expect(title(page)).toHaveValue("Unsaved title");
  await reload(page).click();
  await confirmDialog(page, "Nạp và xem bản mới", "Nạp bản mới và bỏ thay đổi chưa lưu?");
  await expect(title(page)).toHaveValue("Version 2 from reviewer");
  await expect(editor).toHaveText("Saved version 2");
  await expect(page.getByLabel("Tiêu đề SEO", { exact: true })).toHaveValue("Saved SEO");
  expect(mock.writes).toHaveLength(0);
});

for (const resource of ["articles", "pages", "authors"] as const) {
  test(resource + " requires explicit review of the newer version before publishing", async ({ page }) => {
    const mock = await mockEditorial(page, resource);
    await openEditor(page, resource);
    mock.newer();
    await refreshOnFocus(page, mock);
    const action = resource === "authors" ? page.getByRole("button", { name: "Xuất bản tác giả" }) : publish(page);
    await expect(action).toBeDisabled();
    await expect(page.getByRole("heading", { name: "Version 1", exact: true })).toBeVisible();
    expect(mock.writes).toHaveLength(0);
    await reload(page).click();
    await expect(page.getByRole("heading", { name: "Version 2 from reviewer" })).toBeVisible();
    await expect(action).toBeEnabled();
    await action.click();
    await expect.poll(() => mock.writes).toEqual([{ id: first, version: "2" }]);
  });
}

test("a stale article save sends the opened version and preserves the draft on 409", async ({ page }) => {
  const mock = await mockEditorial(page);
  await openEditor(page);
  await title(page).fill("Unsaved conflict");
  await page.locator("#content-document").fill("Unsaved body");
  mock.newer();
  const save = page.getByRole("button", { name: "Lưu nội dung" }).first();
  await save.click();
  await expect(page.getByText(/Dữ liệu có xung đột phiên bản/)).toBeVisible();
  await expect(title(page)).toHaveValue("Unsaved conflict");
  await expect(page.locator("#content-document")).toHaveText("Unsaved body");
  await expect(save).toBeDisabled();
  expect(mock.writes).toEqual([{ id: first, version: "1" }]);
});

test("category background changes preserve local fields", async ({ page }) => {
  const mock = await mockEditorial(page, "article-categories");
  await openEditor(page, "article-categories");
  const categoryName = page.getByRole("textbox", { name: /^Tên\s*\*?$/ });
  await categoryName.fill("Unsaved category");
  mock.newer();
  await refreshOnFocus(page, mock);
  await expect(categoryName).toHaveValue("Unsaved category");
  await expect(page.getByRole("button", { name: "Lưu", exact: true })).toBeDisabled();
  expect(mock.writes).toHaveLength(0);
});

for (const resource of ["articles", "article-categories"] as const) {
  test(resource + " asks before closing or leaving with unsaved text", async ({ page }) => {
    const mock = await mockEditorial(page, resource);
    await openEditor(page, resource);
    const field = resource === "articles" ? title(page) : page.getByRole("textbox", { name: /^Tên\s*\*?$/ });
    const close = page.getByRole("button", { name: "Đóng", exact: true });

    await close.click(); // Nothing typed: no question.
    await expect(field).toHaveCount(0);
    await page.getByRole("button", { name: "Version 1", exact: true }).click();

    await field.fill("Unsaved text");
    await close.click();
    const dialog = page.getByRole("dialog", { name: "Đóng và bỏ thay đổi chưa lưu?" });
    await expect(dialog).toBeVisible();
    await dialog.getByRole("button", { name: "Soạn tiếp" }).click();
    await expect(dialog).toBeHidden();
    await expect(field).toHaveValue("Unsaved text");

    if (resource === "articles") {
      await page.getByRole("navigation").getByRole("link").first().click();
      const leave = page.getByRole("dialog", { name: "Rời trang và bỏ thay đổi chưa lưu?" });
      await leave.getByRole("button", { name: "Ở lại", exact: true }).click();
      await expect(field).toHaveValue("Unsaved text");

      // The tabs are buttons, not links, and unmount the editor too.
      await clickSegmentedTab(page, "Trang tĩnh", { exact: true });
      await expect(dialog).toBeVisible();
      await dialog.getByRole("button", { name: "Soạn tiếp" }).click();
      await expect(field).toHaveValue("Unsaved text");
    }

    await close.click();
    await dialog.getByRole("button", { name: "Bỏ thay đổi" }).click();
    await expect(field).toHaveCount(0);
    expect(mock.writes).toHaveLength(0);
  });
}

test("a pending save response cannot replace the editor for another entity", async ({ page }) => {
  const mock = await mockEditorial(page);
  await openEditor(page);
  const release = mock.hold();
  await title(page).fill("First entity saved");
  await page.getByRole("button", { name: "Lưu nội dung" }).first().click();
  await expect.poll(() => mock.writes).toEqual([{ id: first, version: "1" }]);
  await page.getByRole("button", { name: "Đóng", exact: true }).click();
  // The save can still fail, so closing now has to be a deliberate choice.
  const closing = page.getByRole("dialog", { name: "Đóng và bỏ thay đổi chưa lưu?" });
  await expect(closing).toContainText("đang lưu");
  await closing.getByRole("button", { name: "Bỏ thay đổi" }).click();
  await page.getByRole("button", { name: "Second entity", exact: true }).click();
  await expect(title(page)).toHaveValue("Second entity");
  await title(page).fill("Unsaved second entity");
  const completed = page.waitForResponse(response => response.request().method() === "PATCH");
  release();
  expect((await completed).ok()).toBe(true);
  await expect(title(page)).toHaveValue("Unsaved second entity");
  await expect(page.getByRole("heading", { name: "Second entity" })).toBeVisible();
});
