import { expect, test, type Page } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";
import { clickSectionAnchor, confirmDialog, getModal, selectCustomOption } from "./ui-helpers";

const staffId = "00000000-0000-7000-8000-000000000317";
const prodId = "00000000-0000-7000-8000-000000000318";
const catId = "00000000-0000-7000-8000-000000000319";
const typeId = "00000000-0000-7000-8000-000000000320";

interface MockOptions {
  permissions: string[];
  roles: string[];
}

async function mockSeoBackend(page: Page, options: MockOptions) {
  let runCount = 0;
  let notFoundItems = [
    {
      path: "/san-pham/am-cu-khong-con",
      hits: 14,
      botHits: 3,
      lastReferrerHost: "google.com",
      firstSeenAt: "2026-12-01T08:00:00Z",
      lastSeenAt: "2026-12-06T04:00:00Z",
      resolved: false
    },
    {
      path: "/kien-thuc/bai-bo-qua",
      hits: 5,
      botHits: 1,
      lastReferrerHost: "facebook.com",
      firstSeenAt: "2026-12-02T08:00:00Z",
      lastSeenAt: "2026-12-05T04:00:00Z",
      resolved: false
    }
  ];

  // One product may resemble several others: same code and path, only the detail differs.
  const auditItems = [
    ...["b", "c"].map(other => ({
      level: "warning",
      code: "duplicate_description",
      entityType: "product",
      entityId: prodId,
      path: "/san-pham/am-van-lo-a",
      title: "Ấm Văn Lộ A",
      message: `Mô tả sản phẩm giống 90.0% (> 80%) so với /san-pham/am-van-lo-${other}.`,
      detail: `Tương đồng 90.0% với /san-pham/am-van-lo-${other}`
    })),
    {
      level: "error",
      code: "duplicate_title",
      entityType: "product",
      entityId: prodId,
      path: "/san-pham/am-van-lo-a",
      title: "Ấm Văn Lộ A",
      message: "Trùng tiêu đề với 1 trang khác.",
      detail: "Trùng với: /san-pham/am-van-lo-b"
    },
    {
      level: "warning",
      code: "orphan_page",
      entityType: "product",
      entityId: prodId,
      path: "/san-pham/am-mo-coi",
      title: "Ấm Mồ Côi",
      message: "Sản phẩm không thuộc danh mục hoặc bộ sưu tập đang hiển thị nào.",
      detail: null
    }
  ];

  const resolves: Array<{ path: string; targetPath: string | null }> = [];
  let notFoundCalls = 0;

  await page.route("**/api/v1/admin/**", async route => {
    const req = route.request();
    const url = new URL(req.url());
    const path = url.pathname.slice("/api/v1/admin/".length);
    const method = req.method();

    if (path === "auth/me") {
      return route.fulfill({
        json: {
          passwordChangeRequired: false,
          totpRequired: false,
          user: {
            id: staffId,
            email: "seo-test@example.invalid",
            displayName: "Nhân viên SEO",
            isActive: true,
            mustChangePassword: false,
            totpEnabled: true,
            roles: options.roles,
            permissions: options.permissions,
            rowVersion: "1"
          }
        }
      });
    }
    if (path === "auth/csrf") return route.fulfill({ json: { token: "csrf-seo-17" } });
    if (method !== "GET") {
      expect(req.headers()["x-csrf-token"]).toBe("csrf-seo-17");
    }

    if (path === "seo/audit" && method === "GET") {
      const level = url.searchParams.get("level");
      const type = url.searchParams.get("type");
      const filtered = auditItems.filter(
        item => (!level || item.level === level) && (!type || item.entityType === type)
      );
      return route.fulfill({
        json: {
          ranAt: "2026-12-06T05:00:00Z",
          siteIndexable: true,
          summary: {
            totalErrors: 1,
            totalWarnings: 1,
            auditedPages: 12,
            errorsByCode: { duplicate_title: 1 },
            warningsByCode: { orphan_page: 1 }
          },
          items: filtered
        }
      });
    }

    if (path === "seo/audit/run" && method === "POST") {
      runCount++;
      return route.fulfill({
        json: {
          ranAt: "2026-12-06T05:10:00Z",
          siteIndexable: true,
          summary: {
            totalErrors: 1,
            totalWarnings: 1,
            auditedPages: 12,
            errorsByCode: { duplicate_title: 1 },
            warningsByCode: { orphan_page: 1 }
          },
          items: auditItems
        }
      });
    }

    if (path === "seo/not-found" && method === "GET") {
      notFoundCalls++;
      if (!options.permissions.includes("content.write")) {
        return route.fulfill({ status: 403, json: { code: "forbidden" } });
      }
      const resolvedParam = url.searchParams.get("resolved") === "true";
      const items = notFoundItems.filter(item => item.resolved === resolvedParam);
      return route.fulfill({ json: { items, page: 1, pageSize: 20, totalItems: items.length } });
    }

    if (path === "seo/not-found/resolve" && method === "POST") {
      if (!options.permissions.includes("content.write")) {
        return route.fulfill({ status: 403, json: { code: "forbidden" } });
      }
      const body = req.postDataJSON() as { path: string; targetPath: string | null };
      resolves.push(body);
      notFoundItems = notFoundItems.map(item => (item.path === body.path ? { ...item, resolved: true } : item));
      return route.fulfill({
        json: { path: body.path, resolved: true, redirectTargetPath: body.targetPath }
      });
    }

    if (path === "seo/page-check" && method === "GET") {
      return route.fulfill({
        json: {
          entityType: url.searchParams.get("type") ?? "product",
          entityId: url.searchParams.get("id") ?? prodId,
          path: "/san-pham/am-van-lo-a",
          status: "active",
          indexable: true,
          score: 72,
          grade: "needs_improvement",
          serpPreview: {
            title: "Ấm Văn Lộ Chu Nê Thủ Công",
            description: "Ấm tử sa chu nê nguyên khoáng chế tác thủ công tại Nghi Hưng, giữ trọn hương trà.",
            urlPath: "/san-pham/am-van-lo-a",
            titleLength: 25,
            descriptionLength: 82
          },
          ogPreview: {
            title: "Ấm Văn Lộ Chu Nê Thủ Công",
            description: "Ấm tử sa chu nê nguyên khoáng chế tác thủ công tại Nghi Hưng, giữ trọn hương trà.",
            urlPath: "/san-pham/am-van-lo-a",
            imageUrl: null,
            imageAlt: "Ấm Văn Lộ Chu Nê",
            ogType: "product"
          },
          issues: [
            {
              level: "error",
              code: "missing_cover_alt",
              entityType: "product",
              entityId: prodId,
              path: "/san-pham/am-van-lo-a",
              title: "Ấm Văn Lộ A",
              message: "Ảnh bìa thiếu văn bản thay thế (ALT).",
              detail: null
            },
            {
              level: "warning",
              code: "few_product_images",
              entityType: "product",
              entityId: prodId,
              path: "/san-pham/am-van-lo-a",
              title: "Ấm Văn Lộ A",
              message: "Sản phẩm hiện có 1 ảnh (khuyến nghị ít nhất 3 ảnh).",
              detail: "1/3 ảnh"
            }
          ]
        }
      });
    }

    if (path === "categories") return route.fulfill({ json: { items: [{ id: catId, name: "Ấm tử sa", status: "visible" }], page: 1, pageSize: 100, totalItems: 1 } });
    if (path === "materials" || path === "artisans" || path === "media") return route.fulfill({ json: { items: [], page: 1, pageSize: 100, totalItems: 0 } });
    if (path === "product-types") return route.fulfill({ json: { items: [{ id: typeId, name: "Ấm trà", code: "am", isActive: true, rowVersion: "1", sortOrder: 1 }], page: 1, pageSize: 100, totalItems: 1 } });
    if (path === `product-types/${typeId}/attributes`) return route.fulfill({ json: { items: [], page: 1, pageSize: 100, totalItems: 0 } });
    if (path === `products/${prodId}`) {
      return route.fulfill({
        json: {
          id: prodId,
          name: "Ấm Văn Lộ A",
          slug: "am-van-lo-a",
          skuBase: "AM-VL-001",
          productTypeId: typeId,
          status: "active",
          rowVersion: "v1",
          shortDescription: "Ấm tử sa chu nê nguyên khoáng chế tác thủ công tại Nghi Hưng, giữ trọn hương trà.",
          descriptionHtml: "<p>Mô tả đầy đủ</p>",
          descriptionWordCount: 160,
          thinDescription: false,
          categoryIds: [catId],
          primaryCategoryId: catId,
          robotsNoindex: false,
          seoTitle: "Ấm Văn Lộ Chu Nê Thủ Công",
          seoDescription: "Ấm tử sa chu nê nguyên khoáng chế tác thủ công tại Nghi Hưng, giữ trọn hương trà.",
          variants: [{ id: staffId, sku: "AM-VL-001", status: "active", priceVnd: 3500000, rowVersion: "vv1" }],
          media: [],
          attributes: []
        }
      });
    }

    throw new Error(`Unexpected SEO mock route: ${method} ${path}`);
  });

  return {
    getRunCount: () => runCount,
    getResolves: () => resolves,
    getNotFoundCalls: () => notFoundCalls
  };
}

test("GAP-P317-05: sales (catalog.read only) sees /seo Audit tab, runs & filters audit, and NEVER sees Lỗi 404 tab", async ({ page }) => {
  const mock = await mockSeoBackend(page, { roles: ["sales"], permissions: ["catalog.read"] });
  const errors: string[] = [];
  page.on("console", message => { if (message.type() === "error") errors.push(message.text()); });
  await page.goto("/seo");

  await expect(page.getByRole("heading", { name: "Kiểm tra SEO & Lỗi 404" })).toBeVisible();
  await expect(page.getByRole("tab", { name: "SEO Audit" })).toBeVisible();
  await expect(page.getByRole("tab", { name: "Lỗi 404" })).toHaveCount(0);
  await expect(page.getByText(/so với \/san-pham\/am-van-lo-[bc]\./)).toHaveCount(2);
  await expect(page.getByText(/Google được phép tìm thấy web/)).toBeVisible();
  // React reports two rows with one key in the console (development build only; seo.test.tsx checks the keys themselves).
  expect(errors.filter(text => text.includes("same key"))).toEqual([]);
  expect(mock.getNotFoundCalls()).toBe(0);

  await expect(page.getByText("Trùng tiêu đề với 1 trang khác.")).toBeVisible();
  await selectCustomOption(page, "Mức độ", { value: "error" });
  await expect(page.getByText("Trùng tiêu đề với 1 trang khác.")).toBeVisible();
  await expect(page.getByText("Sản phẩm không thuộc danh mục")).toHaveCount(0);

  await page.getByRole("button", { name: "Chạy kiểm tra ngay" }).click();
  await expect.poll(() => mock.getRunCount()).toBe(1);
  await expect(page.getByText("Đã chạy kiểm tra SEO Audit mới nhất.")).toBeVisible();

  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
});

test("AC-P3-16 / GAP-P317-02: content editor resolves 404 via 301 redirect and dismisses another 404", async ({ page }) => {
  const mock = await mockSeoBackend(page, { roles: ["content"], permissions: ["catalog.read", "content.write"] });
  await page.goto("/seo");

  await page.getByRole("tab", { name: "Lỗi 404" }).click();
  await expect(page.getByText("/san-pham/am-cu-khong-con")).toBeVisible();
  await expect(page.getByText("/kien-thuc/bai-bo-qua")).toBeVisible();

  // Create redirect for first row
  const firstRow = page.getByRole("row", { name: /\/san-pham\/am-cu-khong-con/ });
  await firstRow.getByRole("button", { name: "Tạo redirect" }).click();
  const redirectModal = getModal(page, "Tạo chuyển hướng 301 từ lỗi 404");
  await expect(redirectModal).toBeVisible();
  await redirectModal.getByLabel(/Đích chuyển hướng/).fill("/danh-muc/am-tu-sa");
  await redirectModal.getByRole("button", { name: "Xác nhận tạo redirect" }).click();
  await expect(redirectModal).toBeHidden();
  await expect(page.getByText(/Đã tạo chuyển hướng 301 từ \/san-pham\/am-cu-khong-con sang \/danh-muc\/am-tu-sa/)).toBeVisible();

  // Dismiss second row
  const secondRow = page.getByRole("row", { name: /\/kien-thuc\/bai-bo-qua/ });
  await secondRow.getByRole("button", { name: "Bỏ qua" }).click();
  await confirmDialog(page, "Xác nhận bỏ qua", "Bỏ qua đường dẫn 404 này?");
  await expect(page.getByText(/Đã đánh dấu bỏ qua đường dẫn \/kien-thuc\/bai-bo-qua/)).toBeVisible();

  expect(mock.getResolves()).toEqual([
    { path: "/san-pham/am-cu-khong-con", targetPath: "/danh-muc/am-tu-sa" },
    { path: "/kien-thuc/bai-bo-qua", targetPath: null }
  ]);

  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
});

test("BR-SEO-61: SeoPageCheckPanel displays SEO Score, checklist, SERP & OG preview in Product SEO form", async ({ page }) => {
  await mockSeoBackend(page, { roles: ["content"], permissions: ["catalog.read", "catalog.write", "content.write"] });
  await page.goto(`/catalog/products/${prodId}`);

  await clickSectionAnchor(page, "SEO", { exact: true });
  const seoPanel = page.getByRole("region", { name: "Xem trước trên Google và điểm SEO" });
  const scoreBadge = seoPanel.getByTestId("seo-score-badge");
  await expect(scoreBadge).toContainText("SEO 72");
  await expect(scoreBadge).toHaveAttribute("title", /Điểm SEO: 72\/100/);

  await seoPanel.getByRole("button", { name: /Kiểm tra SEO/ }).click();
  await expect(seoPanel.getByText("Ảnh bìa thiếu văn bản thay thế (ALT).")).toBeVisible();
  await expect(seoPanel.getByText("Sản phẩm hiện có 1 ảnh (khuyến nghị ít nhất 3 ảnh).")).toBeVisible();

  await expect(seoPanel.getByLabel("Xem trước kết quả Google")).toContainText("Ấm Văn Lộ Chu Nê Thủ Công");
  await seoPanel.getByRole("tab", { name: "MXH (OG)" }).click();
  await expect(seoPanel.getByLabel("Xem trước chia sẻ mạng xã hội (OG)")).toContainText("tratamgiao.vn · product");
  await expect(seoPanel.getByLabel("Xem trước chia sẻ mạng xã hội (OG)")).toContainText("Ấm Văn Lộ Chu Nê Thủ Công");
});
