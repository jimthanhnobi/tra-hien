import assert from "node:assert/strict";
import test from "node:test";
import { renderToStaticMarkup } from "react-dom/server";
import { hasNavigationPermission, visibleNavigation } from "../src/lib/navigation";
import { AdminProvider } from "../src/components/providers";
import { SeoScreen, seoIssueKey } from "../src/components/seo/seo-screen";
import { SeoPageCheckPanel } from "../src/components/seo/seo-page-check-panel";

test("GAP-P317-05: /seo menu requires catalog.read OR content.write", () => {
  assert.equal(hasNavigationPermission(["catalog.read", "content.write"], ["catalog.read"]), true);
  assert.equal(hasNavigationPermission(["catalog.read", "content.write"], ["content.write"]), true);
  assert.equal(hasNavigationPermission(["catalog.read", "content.write"], ["orders.read", "finance.read"]), false);

  assert.ok(visibleNavigation(["catalog.read"]).some(item => item.path === "/seo"));
  assert.ok(visibleNavigation(["content.write"]).some(item => item.path === "/seo"));
  assert.ok(!visibleNavigation(["finance.read"]).some(item => item.path === "/seo"));
});

test("two rows with the same problem on the same page but another detail get different keys", () => {
  const row = { code: "near_duplicate_content", entityType: "product", path: "/san-pham/am-van-lo-a" };
  const keys = ["b", "c"].map(other => seoIssueKey({ ...row, detail: `Tương đồng 90.0% với /san-pham/am-van-lo-${other}` }));
  assert.equal(new Set(keys).size, 2);
});

test("GAP-P317-05: SeoScreen hides Lỗi 404 tab for sales (catalog.read only) and shows it for content.write", () => {
  const salesHtml = renderToStaticMarkup(
    <AdminProvider>
      <SeoScreen permissions={["catalog.read"]} />
    </AdminProvider>
  );
  assert.match(salesHtml, /SEO Audit/);
  assert.doesNotMatch(salesHtml, /role="tab"[^>]*>Lỗi 404</);

  const contentHtml = renderToStaticMarkup(
    <AdminProvider>
      <SeoScreen permissions={["content.write"]} />
    </AdminProvider>
  );
  assert.match(contentHtml, /SEO Audit/);
  assert.match(contentHtml, /Lỗi 404/);
});

test("BR-SEO-61: SeoPageCheckPanel renders live SERP and OG preview for unsaved pages", () => {
  const html = renderToStaticMarkup(
    <AdminProvider>
      <SeoPageCheckPanel
        entityType="product"
        livePreview={{
          title: "Ấm Tử Sa Chu Nê Thủ Công",
          description: "Ấm tử sa nguyên khoáng chế tác thủ công tại Nghi Hưng, giữ trọn hương trà.",
          path: "/san-pham/am-tu-sa-chu-ne",
          ogType: "product"
        }}
      />
    </AdminProvider>
  );
  assert.match(html, /Điểm SEO/);
  assert.match(html, /Xem trước Google \(SERP\)/);
  assert.match(html, /Xem trước chia sẻ \(Open Graph/);
  assert.match(html, /Ấm Tử Sa Chu Nê Thủ Công/);
  assert.match(html, /\/san-pham\/am-tu-sa-chu-ne/);
});
