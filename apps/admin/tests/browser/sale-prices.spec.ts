import { expect, test, type Page, type Route } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";
import type { Auth } from "../../src/lib/api";
import type { SalePrice } from "../../src/lib/sale-prices-api";
import { clickSectionAnchor, getModal } from "./ui-helpers";

const uid = (n: number) => `00000000-0000-7000-8000-${String(n).padStart(12, "0")}`;
const productId = uid(1), variantId = uid(2), typeId = uid(3);
const stamp = "2026-11-20T08:00:00Z";
const root = "/api/v1/admin/";
const listPath = `variants/${variantId}/sale-prices`;

const product = {
  id: productId, name: "Ấm tử sa", slug: "am-tu-sa", skuBase: "AM-XX-0001", productTypeId: typeId, status: "draft", rowVersion: "p1",
  updatedAt: stamp, shortDescription: "Ấm trà dùng hằng ngày.", descriptionHtml: "", descriptionJson: null, descriptionWordCount: 0,
  thinDescription: false, materialId: null, artisanId: null, categoryIds: [], primaryCategoryId: null, robotsNoindex: false,
  variants: [{ id: variantId, sku: "AM-XX-0001", status: "active", priceVnd: 3_000_000, rowVersion: "v1" }], media: [], attributes: []
};
const past: SalePrice = {
  id: uid(50), salePriceVnd: 2_800_000, startsAt: "2026-01-01T00:00:00Z", endsAt: "2026-01-10T00:00:00Z", note: "Đầu năm", createdAt: stamp, rowVersion: "s1"
};

async function fixture(page: Page, permissions = ["catalog.read", "catalog.write", "pricing.write"], rows: SalePrice[] = [past]) {
  const auth: Auth = {
    passwordChangeRequired: false,
    totpRequired: false,
    user: {
      id: uid(900), email: "owner@example.invalid", displayName: "Chủ shop thử", isActive: true, mustChangePassword: false,
      totpEnabled: true, rowVersion: "1", roles: ["owner"], permissions
    }
  };
  const state = { rows, rowVersion: "v1" };
  const calls: { method: string; path: string; body: unknown }[] = [];
  let answer: ((route: Route) => Promise<void>) | undefined;
  const store = (body: { salePriceVnd: number; startsAt: string; endsAt: string; note: string | null }) => {
    state.rows = [...state.rows, { ...body, id: uid(60 + state.rows.length), createdAt: stamp, rowVersion: "s2" }];
  };
  await page.route("**/api/v1/admin/**", async route => {
    const request = route.request();
    const path = new URL(request.url()).pathname.slice(root.length);
    if (path === "auth/me") return route.fulfill({ json: auth });
    if (path === "auth/csrf") return route.fulfill({ json: { token: "fixture-csrf" } });
    if (path.startsWith(listPath)) {
      const body = request.postDataJSON();
      calls.push({ method: request.method(), path, body });
      if (request.method() === "GET") return route.fulfill({ json: { rowVersion: state.rowVersion, items: state.rows } });
      if (answer) {
        const once = answer;
        answer = undefined;
        return once(route);
      }
      if (request.method() === "POST") {
        store(body);
        return route.fulfill({ status: 201, json: state.rows.at(-1) });
      }
      state.rows = state.rows.filter(row => !path.endsWith(row.id));
      return route.fulfill({ status: 204 });
    }
    if (path === "seo/page-check") {
      return route.fulfill({
        json: {
          entityType: "product", entityId: productId, path: `/san-pham/${product.slug}`, status: "draft", indexable: false, score: 76, grade: "needs_improvement",
          serpPreview: { title: product.name, description: product.shortDescription, urlPath: `/san-pham/${product.slug}`, titleLength: 9, descriptionLength: 22 },
          ogPreview: { title: product.name, description: product.shortDescription, urlPath: `/san-pham/${product.slug}`, imageUrl: null, imageAlt: null, ogType: "product" },
          issues: []
        }
      });
    }
    if (path === `products/${productId}`) return route.fulfill({ json: product });
    if (path === "product-types") {
      return route.fulfill({ json: { items: [{ id: typeId, name: "Ấm trà", isActive: true, rowVersion: "t", createdAt: stamp, updatedAt: stamp, code: "type", skuPrefix: "AM", description: null, googleProductCategory: null, sortOrder: 0 }], page: 1, pageSize: 100, totalItems: 1 } });
    }
    return route.fulfill({ json: { items: [], page: 1, pageSize: 100, totalItems: 0 } });
  });
  return { state, calls, store, writes: () => calls.filter(call => call.method !== "GET"), answerOnce: (value: typeof answer) => { answer = value; } };
}

async function openPrices(page: Page) {
  await page.goto(`/catalog/products/${productId}`);
  await clickSectionAnchor(page, /^Giá và mã/);
  await page.getByRole("button", { name: "Giá khuyến mãi của AM-XX-0001" }).click();
  const modal = getModal(page, /^Giá khuyến mãi:/);
  await expect(modal).toBeVisible();
  return modal;
}

/** The 15th of next month, whatever day the test runs. */
async function pickEnd(page: Page, modal: ReturnType<typeof getModal>) {
  await modal.getByRole("combobox", { name: "Kết thúc" }).click();
  const picker = page.getByRole("dialog", { name: "Chọn Kết thúc" });
  await picker.getByRole("button", { name: "Tháng sau" }).click();
  await picker.getByRole("button", { name: /^15\/\d{2}\/\d{4}$/ }).click();
  await picker.getByRole("button", { name: "Xong", exact: true }).click();
}

for (const width of [1280, 390]) {
  test(`sale prices are listed, added once and removed (${width}px)`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    const api = await fixture(page);
    const modal = await openPrices(page);
    await expect(modal.getByText("Đã hết")).toBeVisible();
    await expect(modal.getByText(/2\.800\.000/)).toBeVisible();
    expect((await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"]).analyze()).violations).toEqual([]);
    expect(await modal.evaluate(node => node.scrollWidth <= node.clientWidth)).toBe(true);

    // A new sale price is suggested for 7 days; what staff pick replaces the suggestion.
    await expect(modal.getByRole("combobox", { name: "Bắt đầu" })).toHaveText(/^\d{2}\/\d{2}\/\d{4} \d{2}:\d{2}$/);
    await expect(modal.getByRole("combobox", { name: "Kết thúc" })).toHaveText(/^\d{2}\/\d{2}\/\d{4} \d{2}:\d{2}$/);

    const amount = modal.getByLabel(/Giá khuyến mãi \(đồng\)/);
    await amount.fill("3.000.000");
    await amount.press("Enter");
    await expect(modal.getByText("Giá khuyến mãi phải thấp hơn giá niêm yết.")).toBeVisible();
    expect(api.writes()).toHaveLength(0);

    await amount.fill("2.500.000");
    await pickEnd(page, modal);
    await modal.getByRole("button", { name: "Thêm khuyến mãi" }).dblclick();
    await expect(modal.getByText("Đang áp dụng")).toBeVisible();
    await expect(amount).toHaveValue("");
    expect(api.writes()).toHaveLength(1);
    expect(api.writes()[0]!.body).toMatchObject({ rowVersion: "v1", salePriceVnd: 2_500_000, note: null });

    await modal.getByRole("button", { name: /^Xóa khuyến mãi 2\.500\.000/ }).click();
    const confirm = getModal(page, "Xóa giá khuyến mãi này?");
    await expect(confirm.getByText(/giá bán trở về giá niêm yết ngay/)).toBeVisible();
    await confirm.getByRole("button", { name: "Xóa khuyến mãi" }).click();
    await expect(confirm).toBeHidden();
    await expect(modal.getByText("Đã hết")).toBeVisible();
    await expect(modal.getByText("Đang áp dụng")).toHaveCount(0);
    expect(api.writes().at(-1)).toMatchObject({ method: "DELETE", body: { rowVersion: "s2" } });
  });
}

test("a sale price saved without an answer is not reported as an overlap", async ({ page }) => {
  const api = await fixture(page, undefined, []);
  const modal = await openPrices(page);
  await expect(modal.getByText("Chưa có khuyến mãi nào")).toBeVisible();
  await modal.getByLabel(/Giá khuyến mãi \(đồng\)/).fill("2500000");
  await pickEnd(page, modal);
  api.answerOnce(async route => {
    api.store(route.request().postDataJSON());
    await route.abort();
  });
  await modal.getByRole("button", { name: "Thêm khuyến mãi" }).click();
  await expect(page.getByText("Đã thêm giá khuyến mãi")).toBeVisible();
  await expect(modal.getByText("Đang áp dụng")).toBeVisible();
  expect(api.writes()).toHaveLength(1);
});

test("a lost answer that saved nothing says the result is not known", async ({ page }) => {
  const api = await fixture(page);
  const modal = await openPrices(page);
  await modal.getByLabel(/Giá khuyến mãi \(đồng\)/).fill("2500000");
  await pickEnd(page, modal);
  api.answerOnce(route => route.abort());
  await modal.getByRole("button", { name: "Thêm khuyến mãi" }).click();
  await expect(modal.getByText(/chưa rõ đã thêm hay chưa/)).toBeInViewport();
  api.answerOnce(route => route.abort());
  await modal.getByRole("button", { name: /^Xóa khuyến mãi 2\.800\.000/ }).click();
  await getModal(page, "Xóa giá khuyến mãi này?").getByRole("button", { name: "Xóa khuyến mãi" }).click();
  await expect(modal.getByText(/chưa rõ đã xóa hay chưa/)).toBeInViewport();
  await expect(page.getByText(/Failed to fetch/i)).toHaveCount(0);
});

test("an overlap and a changed variant are explained and keep the form", async ({ page }) => {
  const api = await fixture(page);
  const modal = await openPrices(page);
  const amount = modal.getByLabel(/Giá khuyến mãi \(đồng\)/);
  await amount.fill("2500000");
  await pickEnd(page, modal);
  api.answerOnce(route => route.fulfill({ status: 409, json: { code: "sale_price_overlap" } }));
  await modal.getByRole("button", { name: "Thêm khuyến mãi" }).click();
  await expect(modal.getByText(/trùng với một khuyến mãi khác/)).toBeInViewport();
  api.answerOnce(async route => {
    api.state.rowVersion = "v2";
    await route.fulfill({ status: 409, json: { code: "concurrency_conflict" } });
  });
  await modal.getByRole("button", { name: "Thêm khuyến mãi" }).click();
  await expect(modal.getByText(/Biến thể vừa được sửa/)).toBeVisible();
  await expect(amount).toHaveValue("2500000");
  await modal.getByRole("button", { name: "Thêm khuyến mãi" }).click();
  await expect(modal.getByText("Đang áp dụng")).toBeVisible();
  expect(api.writes().at(-1)!.body).toMatchObject({ rowVersion: "v2" });
});

test("a failed load can be retried", async ({ page }) => {
  await fixture(page);
  let broken = true;
  await page.route(`**/api/v1/admin/${listPath}`, route => (broken ? route.fulfill({ status: 500, json: { code: "server_error" } }) : route.fallback()));
  const modal = await openPrices(page);
  await expect(modal.getByRole("button", { name: "Thử tải lại" })).toBeVisible();
  await expect(modal.getByRole("button", { name: "Thêm khuyến mãi" })).toHaveCount(0);
  broken = false;
  await modal.getByRole("button", { name: "Thử tải lại" }).click();
  await expect(modal.getByText("Đã hết")).toBeVisible();
});

test("staff who cannot set prices see no sale prices and ask for none", async ({ page }) => {
  const api = await fixture(page, ["catalog.read", "catalog.write"]);
  await page.goto(`/catalog/products/${productId}`);
  await clickSectionAnchor(page, /^Giá và mã/);
  await expect(page.getByText("AM-XX-0001").first()).toBeVisible();
  await expect(page.getByRole("button", { name: /Giá khuyến mãi của/ })).toHaveCount(0);
  expect(api.calls).toHaveLength(0);
});
