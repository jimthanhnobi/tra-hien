import assert from "node:assert/strict";
import test from "node:test";
import { renderToStaticMarkup } from "react-dom/server";
import type { ReactElement, ReactNode } from "react";
import HomePage from "../src/app/page";
import { CatalogBrowser } from "../src/components/catalog-browser";
import { MobileCatalogFilterDrawer } from "../src/components/mobile-catalog-filter-drawer";
import { DropdownFrameOverlay } from "../src/components/ui/dropdown-frame-overlay";
import { ImperialFrameOverlay } from "../src/components/ui/imperial-frame-overlay";
import { PdpAvailabilityBadges } from "../src/components/product-detail-client";
import { SiteFooter } from "../src/components/site-footer";
import {
  availabilityLabel,
  formatAttributeValue,
  formatVnd,
  normalizeVnPhone,
  orderStatusLabel
} from "../src/lib/format";

test("store home page renders safely without API_INTERNAL_URL and keeps same-origin API prefix", async () => {
  const prevUrl = process.env.API_INTERNAL_URL;
  delete process.env.API_INTERNAL_URL;
  try {
    const element = await HomePage();
    const html = renderToStaticMarkup(element);
    assert.match(html, /<h1[^>]*>Trà Tâm Giao/);
    assert.match(html, /data-api-base-path="\/api"/);
    assert.doesNotMatch(html, /Trà Phú/);
  } finally {
    if (prevUrl !== undefined) process.env.API_INTERNAL_URL = prevUrl;
  }
});

test("format helpers format VND, VN phone numbers, availability, and order status labels", () => {
  assert.equal(formatVnd(3500000), "3.500.000 ₫");
  assert.equal(normalizeVnPhone("0912.345-678"), "+84912345678");
  assert.equal(normalizeVnPhone("+84912345678"), "+84912345678");
  assert.equal(normalizeVnPhone("0123456789"), null);
  assert.equal(availabilityLabel("in_stock"), "Còn hàng");
  assert.equal(availabilityLabel("out_of_stock"), "Hết hàng");
  assert.equal(availabilityLabel("sold"), "Đã bán");
  assert.equal(orderStatusLabel("pending", "bank_transfer", "unpaid"), "Chờ thanh toán");
  assert.equal(orderStatusLabel("pending", "cod", "unpaid"), "Chờ xác nhận");
  assert.equal(formatAttributeValue({ number: 180, unit: "ml" }), "180 ml");
  assert.equal(formatAttributeValue({ optionLabel: "Chu nê" }), "Chu nê");
});

test("BR-SEO-97 & BR-SEO-54 SiteFooter renders zero fabricated NAP when settings=null and includes navigation categories and policy links", () => {
  const html = renderToStaticMarkup(
    <SiteFooter
      settings={null}
      navigation={{
        categories: [
          { slug: "am-tu-sa", name: "Ấm tử sa", children: [] },
          { slug: "chen-tra", name: "Chén trà", children: [] }
        ],
        collections: []
      }}
    />
  );

  assert.doesNotMatch(html, /0912\s*345\s*678|Quán Thánh|chao@trahien\.vn|08:30/);
  assert.match(html, /href="\/danh-muc\/am-tu-sa"/);
  assert.match(html, /href="\/danh-muc\/chen-tra"/);
  assert.match(html, /href="\/kien-thuc"/);
  assert.match(html, /href="\/nghe-nhan"/);
  assert.match(html, /href="\/chat-lieu"/);
  assert.match(html, /href="\/trang\/chinh-sach-doi-tra"/);
  assert.match(html, /href="\/trang\/chinh-sach-van-chuyen"/);
  assert.match(html, /href="\/trang\/chinh-sach-bao-mat"/);
  assert.match(html, /href="\/trang\/dieu-khoan-su-dung"/);
  assert.match(html, /data-cookie-settings-slot="p3-18"/);
});

test("AC-P3-02 PdpAvailabilityBadges keeps 'Còn hàng' inside pdp-availability and renders sibling 'Sắp hết hàng' without numeric stock", () => {
  const lowHtml = renderToStaticMarkup(
    <PdpAvailabilityBadges availability="in_stock" lowStock fallbackText="Còn hàng" />
  );

  assert.match(lowHtml, /data-testid="pdp-availability"[^>]*>(?:<[^>]+>)*Còn hàng<\/span>/);
  assert.match(lowHtml, /th-pdp-badge-low[^>]*>(?:<[^>]+>)*Sắp hết hàng<\/span>/);
  assert.doesNotMatch(lowHtml, /\b\d+\s*(sản phẩm|cái|chiếc|ấm|tồn|kho)\b/i);

  const oosHtml = renderToStaticMarkup(
    <PdpAvailabilityBadges availability="out_of_stock" fallbackText="Hết hàng" />
  );
  assert.match(oosHtml, /data-testid="pdp-availability"[^>]*>(?:<[^>]+>)*Hết hàng<\/span>/);

  const soldHtml = renderToStaticMarkup(
    <PdpAvailabilityBadges availability="sold" fallbackText="Đã bán" />
  );
  assert.match(soldHtml, /data-testid="pdp-availability"[^>]*>(?:<[^>]+>)*Đã bán<\/span>/);
});

test("repeated page parts are one shared element, so the data sent to the browser holds each of them once", () => {
  // React sends an element object once and refers back to it; two equal copies are sent twice.
  assert.equal(ImperialFrameOverlay(), ImperialFrameOverlay());
  assert.equal(DropdownFrameOverlay(), DropdownFrameOverlay());

  const page = CatalogBrowser({
    basePath: "/danh-muc/am-tu-sa",
    filterState: { page: 1, pageSize: 20, sort: "newest", inStock: false, attrs: {} },
    productPage: null
  });
  const elements: ReactElement[] = [];
  const walk = (node: ReactNode): void => {
    if (Array.isArray(node)) return node.forEach(walk);
    if (!node || typeof node !== "object" || !("props" in node)) return;
    elements.push(node as ReactElement);
    walk((node.props as { children?: ReactNode }).children);
  };
  walk(page);
  const drawer = elements.find((element) => element.type === MobileCatalogFilterDrawer)!;
  const { filterContent } = drawer.props as { filterContent: ReactElement };
  assert.ok(elements.includes(filterContent), "the desktop sidebar renders the same element as the drawer");
  assert.doesNotMatch(renderToStaticMarkup(filterContent), / (id|for)="/);
});
