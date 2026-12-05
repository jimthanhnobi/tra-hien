import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";

const VIEWPORTS = [
  { name: "desktop-1440", width: 1440, height: 900 },
  { name: "tablet-768", width: 768, height: 1024 },
  { name: "mobile-390", width: 390, height: 844 }
] as const;

const AUDIT_ROUTES = [
  "/",
  "/danh-muc/am-tu-sa",
  "/san-pham/am-van-lo-chu-ne",
  "/gio-hang",
  "/tra-cuu-don",
  "/tai-khoan/dang-nhap",
  "/kien-thuc/cach-khai-am-tu-sa"
] as const;

for (const vp of VIEWPORTS) {
  test(`WCAG 2.1 AA axe audit & responsive layout at ${vp.name}`, async ({ page }) => {
    await page.setViewportSize({ width: vp.width, height: vp.height });

    for (const route of AUDIT_ROUTES) {
      await page.goto(route, { waitUntil: "networkidle" });
      await expect(page.locator("h1")).toHaveCount(1);

      const hasHorizontalOverflow = await page.evaluate(
        () => document.documentElement.scrollWidth > window.innerWidth + 1
      );
      expect(
        hasHorizontalOverflow,
        `Unexpected horizontal overflow on ${route} at ${vp.name}`
      ).toBe(false);

      const results = await new AxeBuilder({ page })
        .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"])
        .analyze();

      expect(
        results.violations,
        `Accessibility violations on ${route} at ${vp.name}: ${JSON.stringify(
          results.violations.map((v) => ({
            id: v.id,
            impact: v.impact,
            nodes: v.nodes.map((n) => n.html)
          }))
        )}`
      ).toEqual([]);
    }
  });
}
