import { expect, test, type Page } from "@playwright/test";

const PRODUCT = "/san-pham/am-cache-revalidate-test";
const ADVANCE_MS = 4_500;

const counter = (page: Page) => page.locator(".th-pdp-counter");
const thumb = (page: Page, n: number) => page.getByRole("button", { name: `Xem ảnh ${n}` });

async function openGallery(page: Page) {
  await page.clock.install();
  await page.goto(PRODUCT, { waitUntil: "networkidle" });
  await expect(counter(page)).toHaveText("1 / 3");
}

async function expectStays(page: Page, text: string) {
  // Checked after every step: three steps would bring a running gallery back to the same photo.
  for (let step = 0; step < 3; step += 1) {
    await page.clock.runFor(ADVANCE_MS);
    await expect(counter(page)).toHaveText(text);
  }
}

test.describe("WCAG 2.2.2 product photo gallery", () => {
  test("advances by itself and wraps from the last photo to the first", async ({ page }) => {
    await openGallery(page);
    for (const text of ["2 / 3", "3 / 3", "1 / 3"]) {
      await page.clock.runFor(ADVANCE_MS);
      await expect(counter(page)).toHaveText(text);
    }
  });

  test("arrows wrap at both ends and stop the gallery for good", async ({ page }) => {
    await openGallery(page);
    await page.getByTestId("pdp-gallery-prev").click();
    await expect(counter(page)).toHaveText("3 / 3");
    await page.getByTestId("pdp-gallery-next").click();
    await expect(counter(page)).toHaveText("1 / 3");

    await page.mouse.move(0, 0);
    await page.getByTestId("pdp-add-to-cart").focus();
    await expectStays(page, "1 / 3");
  });

  test("a thumbnail stops the gallery, also when its photo is already shown", async ({ page }) => {
    await openGallery(page);
    await thumb(page, 1).focus();
    await page.keyboard.press("Enter");
    await page.getByTestId("pdp-add-to-cart").focus();
    await expectStays(page, "1 / 3");

    await thumb(page, 2).click();
    await page.mouse.move(0, 0);
    await page.getByTestId("pdp-add-to-cart").focus();
    await expectStays(page, "2 / 3");
  });

  test("keyboard focus and the mouse only pause it", async ({ page }) => {
    await openGallery(page);
    await page.getByTestId("pdp-gallery-next").focus();
    await expectStays(page, "1 / 3");
    await thumb(page, 1).focus();
    await expectStays(page, "1 / 3");
    await page.getByTestId("pdp-add-to-cart").focus();
    await page.clock.runFor(ADVANCE_MS);
    await expect(counter(page)).toHaveText("2 / 3");

    await page.getByTestId("pdp-main-image").hover();
    await expectStays(page, "2 / 3");
    await page.mouse.move(0, 0);
    await page.clock.runFor(ADVANCE_MS);
    await expect(counter(page)).toHaveText("3 / 3");
  });

  test("does not start under prefers-reduced-motion, and the arrows still work", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await openGallery(page);
    await expectStays(page, "1 / 3");
    await page.getByTestId("pdp-gallery-next").click();
    await expect(counter(page)).toHaveText("2 / 3");
  });

  test("stops when reduced motion is switched on while the page is open", async ({ page }) => {
    await openGallery(page);
    await page.clock.runFor(ADVANCE_MS);
    await expect(counter(page)).toHaveText("2 / 3");
    const switched = page.evaluate(
      () =>
        new Promise<void>((resolve) => {
          window
            .matchMedia("(prefers-reduced-motion: reduce)")
            .addEventListener("change", () => resolve(), { once: true });
        })
    );
    await page.emulateMedia({ reducedMotion: "reduce" });
    await switched;
    await expectStays(page, "2 / 3");
  });
});

test.describe("WCAG 2.2.2 product photo gallery on a touch screen", () => {
  test.use({ hasTouch: true, isMobile: true, viewport: { width: 390, height: 844 } });

  test("a touch on the photo stops the gallery for good", async ({ page }) => {
    await openGallery(page);
    await page.getByTestId("pdp-main-image").tap();
    await expectStays(page, "1 / 3");
  });
});

test("the added-to-cart message closes by itself, but not while the pointer rests on it", async ({ page }) => {
  await page.clock.install();
  await page.goto("/san-pham/am-van-lo-chu-ne", { waitUntil: "networkidle" });
  const message = page.getByTestId("cart-added-toast");

  await page.getByTestId("pdp-add-to-cart").click();
  await expect(message).toContainText("Đã thêm vào giỏ hàng");
  await message.hover();
  await page.clock.runFor(20_000);
  await expect(message).toBeVisible();

  await page.mouse.move(0, 0);
  await page.clock.runFor(5_000);
  await expect(message).toHaveCount(0);
});
