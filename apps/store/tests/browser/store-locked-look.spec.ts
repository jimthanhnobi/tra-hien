import { expect, test, type Page } from "@playwright/test";

const OLD_PREFERENCES: Record<string, string> = {
  tra_tam_giao_studio_visible_v1: "1",
  trahien_hdr_layout_preset: "single-row",
  trahien_brand_stack_mode: "stacked",
  trahien_hdr_bounds_preset: "nav-tight",
  trahien_cat_btn_icon_preset: "seal-square",
  trahien_hero_bg_preset: "hero-dark-pavilion",
  trahien_ui_theme_preset: "zisha-deep",
  trahien_pdp_autoplay: "off",
  trahien_pdp_thumb_trigger: "click"
};

// Setup 1 of DEC-STORE-PREVIEW-01 (shan-forest / two-tier-editorial / artisan-book) at 1280px wide.
const LOCKED_LOOK = {
  htmlAttributes: [],
  primary: "#1d3329",
  bodyBackground: "rgb(255, 255, 255)",
  topBandBackground: "rgb(255, 255, 255)",
  navBackground: "rgba(29, 51, 41, 0.97)",
  headerHeight: 120,
  topBandHeight: 70,
  navBarHeight: 50,
  heroFrame: { width: 1122, height: 540 },
  heroTitleSize: "40px"
};

async function readLook(page: Page) {
  await expect(page.getByTestId("home-hero-frame").locator("img")).toHaveCount(1);
  return page.evaluate(async () => {
    await document.fonts.ready;
    const find = (selector: string) => document.querySelector<HTMLElement>(selector)!;
    const css = (selector: string, prop: string) =>
      getComputedStyle(find(selector)).getPropertyValue(prop);
    const box = (selector: string) => find(selector).getBoundingClientRect();
    const loaded = [...document.fonts].filter((f) => f.status === "loaded").map((f) => f.family);
    const frame = box('[data-testid="home-hero-frame"]');
    return {
      look: {
        htmlAttributes: document.documentElement
          .getAttributeNames()
          .filter((name) => name.startsWith("data-")),
        primary: css("html", "--primary").trim().toLowerCase(),
        bodyBackground: css("body", "background-color"),
        topBandBackground: css('[data-testid="site-header-top-band"]', "background-color"),
        navBackground: css('[data-testid="site-header-nav-bar"]', "background-color"),
        headerHeight: box("header").height,
        topBandHeight: box('[data-testid="site-header-top-band"]').height,
        navBarHeight: box('[data-testid="site-header-nav-bar"]').height,
        heroFrame: { width: frame.width, height: frame.height },
        heroTitleSize: css(".store-hero-title", "font-size")
      },
      hero: find('[data-testid="home-hero-frame"] img').getAttribute("src"),
      bodyFont: css("body", "font-family"),
      headingFont: css("h1", "font-family"),
      loadedFonts: loaded.map((family) => family.replace(/["']/g, ""))
    };
  });
}

async function expectLockedLook(page: Page) {
  const { look, hero, bodyFont, headingFont, loadedFonts } = await readLook(page);
  expect(look).toEqual(LOCKED_LOOK);
  expect(hero).toContain("hero-gaiwan-ash");
  expect(bodyFont).toMatch(/^["']?merriweather/i);
  expect(headingFont).toMatch(/^["']?noto[ _-]?serif/i);
  expect(loadedFonts.some((family) => /^merriweather/i.test(family))).toBe(true);
  expect(loadedFonts.some((family) => /^noto[ _-]?serif/i.test(family))).toBe(true);
  expect(loadedFonts.filter((family) => !/^(merriweather|noto[ _-]?serif)/i.test(family))).toEqual([]);
}

test.describe("DEC-STORE-PREVIEW-01 locked storefront look", () => {
  test.use({ viewport: { width: 1280, height: 900 } });

  test("home page has the approved colours, fonts, header and hero size", async ({ page }) => {
    await page.goto("/", { waitUntil: "networkidle" });
    await expectLockedLook(page);
  });

  test("an old stored preview preference changes nothing", async ({ browser }) => {
    const context = await browser.newContext({
      baseURL: "http://127.0.0.1:3102",
      viewport: { width: 1280, height: 900 }
    });
    await context.addInitScript((prefs) => {
      for (const [key, value] of Object.entries(prefs)) {
        window.localStorage.setItem(key, value);
        window.sessionStorage.setItem(key, value);
      }
    }, OLD_PREFERENCES);
    const oldVisitor = await context.newPage();
    await oldVisitor.goto("/?studio=1", { waitUntil: "networkidle" });
    await expectLockedLook(oldVisitor);
    await expect(oldVisitor.getByText("Tùy chỉnh giao diện")).toHaveCount(0);
    await context.close();
  });

  test("account menu, account page and mobile menu have no preview tool", async ({ page }) => {
    await page.goto("/", { waitUntil: "networkidle" });
    await page.getByTestId("header-account-trigger").click();
    const menu = page.getByTestId("header-account-menu");
    await expect(menu.getByRole("menuitem", { name: "Quản lý tài khoản" })).toBeVisible();
    await expect(menu.getByRole("menuitemcheckbox")).toHaveCount(0);
    await expect(page.getByText("Tùy chỉnh giao diện")).toHaveCount(0);

    await page.goto("/tai-khoan");
    await expect(page.getByTestId("account-goto-login")).toBeVisible();
    await expect(page.getByText("Tùy chỉnh giao diện")).toHaveCount(0);

    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto("/", { waitUntil: "networkidle" });
    await page.getByRole("button", { name: "Mở menu điều hướng" }).click();
    const drawer = page.getByRole("dialog", { name: "Menu điều hướng" });
    await expect(drawer.getByRole("link", { name: "Tài khoản" })).toBeVisible();
    await expect(drawer.getByRole("switch")).toHaveCount(0);
    await expect(drawer.getByText("Tùy chỉnh giao diện")).toHaveCount(0);
  });

  test("home shows no sample article and PDP shows no sample video", async ({ page }) => {
    await page.goto("/");
    const journal = page.getByRole("region", { name: "Bài viết & Kiến thức trà" });
    await expect(journal.getByRole("article")).toHaveCount(1);
    await expect(journal).toContainText("Cách khai ấm tử sa đúng chuẩn cho người mới");
    await expect(page.getByText("Cách khai ấm Tử Sa mới mua giữ trọn hương trà")).toHaveCount(0);

    await page.goto("/san-pham/am-van-lo-chu-ne");
    await expect(page.getByTestId("pdp-main-image")).toBeVisible();
    await expect(page.locator("video")).toHaveCount(0);
    await expect(page.getByText("Video review")).toHaveCount(0);
  });
});
