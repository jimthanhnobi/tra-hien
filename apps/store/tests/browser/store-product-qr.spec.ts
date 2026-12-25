import { expect, test } from "@playwright/test";

// The API answers for these codes are in mock-store-api.ts.
const known = "/q/AZjzonwdfkuaVQEjRWeJqw";
const apiDown = "/q/AZjzonwdfkuaVQEjRWeJqA";

test("BR-CAT-16: scanning a label opens the product page", async ({ page, request }) => {
  const raw = await request.get(known, { maxRedirects: 0 });
  expect(raw.status()).toBe(302);
  expect(raw.headers()["cache-control"]).toContain("no-store");
  expect(raw.headers()["x-robots-tag"]).toBe("noindex, nofollow");

  const answer = await page.goto(known);
  expect(answer?.status()).toBe(200);
  await expect(page).toHaveURL(/\/san-pham\/am-van-lo-chu-ne$/);
});

test("BR-CAT-16: an unknown label gets a friendly 404 that says nothing about hidden goods", async ({ page }) => {
  for (const path of ["/q/AZjzonwdfkuaVQEjRWeJqg", "/q/sai-ma"]) {
    const answer = await page.goto(path);
    expect(answer?.status()).toBe(404);
    expect(answer?.headers()["x-robots-tag"]).toBe("noindex, nofollow");
    await expect(page.getByRole("heading", { name: "Chưa tìm thấy sản phẩm của tem này" })).toBeVisible();
    await expect(page.locator('meta[name="robots"]').first()).toHaveAttribute("content", /noindex/);
    await expect(page.getByRole("main").getByText(/nháp|ẩn/)).toHaveCount(0);
  }
  await page.getByRole("main").getByRole("link", { name: "Xem cửa hàng" }).click();
  await expect(page).toHaveURL(/\/cua-hang$/);
});

test("BR-CAT-16: a label answers 503 while the API is down", async ({ request }) => {
  const answer = await request.get(apiDown, { maxRedirects: 0 });
  expect(answer.status()).toBe(503);
  expect(answer.headers()["retry-after"]).toBeTruthy();
});
