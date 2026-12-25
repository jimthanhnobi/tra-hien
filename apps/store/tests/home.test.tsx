import assert from "node:assert/strict";
import test from "node:test";
import { renderToStaticMarkup } from "react-dom/server";
import type { ReactElement, ReactNode } from "react";
import HomePage from "../src/app/page";
import { CatalogBrowser } from "../src/components/catalog-browser";
import { MobileCatalogFilterDrawer } from "../src/components/mobile-catalog-filter-drawer";
import { DropdownFrameOverlay } from "../src/components/ui/dropdown-frame-overlay";
import { ImperialFrameOverlay } from "../src/components/ui/imperial-frame-overlay";
import { PdpAvailabilityBadges } from "../src/components/pdp-variant-parts";
import { ContactDetails } from "../src/components/contact-details";
import { SiteFooter } from "../src/components/site-footer";
import { SiteHeader } from "../src/components/site-header";
import {
  availabilityLabel,
  formatAttributeValue,
  formatVnd,
  normalizeVnPhone,
  orderStatusLabel
} from "../src/lib/format";
import type { PublicSettings } from "../src/lib/server-api";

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
  assert.match(html, /href="\/trang\/chinh-sach-thanh-toan"/);
  assert.match(html, /href="\/trang\/lien-he"/);
  assert.match(html, /href="\/trang\/chinh-sach-bao-mat"/);
  assert.match(html, /href="\/trang\/dieu-khoan-su-dung"/);
  assert.match(html, /data-cookie-settings-slot="p3-18"/);
});

test("BR-SEO-97 footer and contact page show the same shop details from Admin settings, and nothing when unset", () => {
  const settings = {
    site: {
      name: "Trà Tâm Giao",
      hotline: "0909 123 456",
      address: "Số 1 Đường Mẫu, Phường Mẫu",
      openingHours: "8h–22h",
      zaloUrl: "https://zalo.me/0909123456",
      facebookUrl: "javascript:alert(1)"
    }
  } as unknown as PublicSettings;
  const contact = renderToStaticMarkup(<ContactDetails settings={settings} />);
  const footer = renderToStaticMarkup(<SiteFooter settings={settings} navigation={null} />);
  for (const html of [contact, footer]) {
    assert.match(html, /href="tel:0909123456"/);
    assert.match(html, /Số 1 Đường Mẫu, Phường Mẫu/);
    assert.match(html, /8h–22h/);
    assert.match(html, /href="https:\/\/zalo\.me\/0909123456"/);
    assert.doesNotMatch(html, /javascript:/);
  }
  assert.equal(renderToStaticMarkup(<ContactDetails settings={null} />), "");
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

test("footer lists every parent category once, in two columns when the list is long", () => {
  const render = (count: number) => {
    const categories = Array.from({ length: count }, (_, i) => ({ slug: `cha-${i}`, name: `Cha ${i}`, children: [] }));
    return renderToStaticMarkup(<SiteFooter settings={null} navigation={{ categories, collections: [] }} />);
  };
  assert.doesNotMatch(render(7), /grid-flow-col/);
  const long = render(15);
  assert.match(long, /grid-flow-col grid-cols-2[^>]*grid-template-rows:repeat\(8, auto\)/);
  for (let i = 0; i < 15; i++) assert.equal(long.split(`href="/danh-muc/cha-${i}"`).length - 1, 1);
});

test("header category menu: one column with child flyouts when short, two scrollable columns with the children listed when long", () => {
  const parents = (count: number) =>
    Array.from({ length: count }, (_, i) => ({
      slug: `cha-${i}`,
      name: `Cha ${i}`,
      children: i === 0 ? [{ slug: "con", name: "Con", children: [{ slug: "chau", name: "Cháu", children: [] }] }] : []
    }));
  const render = (count: number) =>
    renderToStaticMarkup(<SiteHeader settings={null} navigation={{ categories: parents(count), collections: [] }} />);

  const short = render(10);
  assert.doesNotMatch(short, /header-category-columns/);
  assert.match(short, /store-tree-submenu/);

  const long = render(24);
  assert.match(long, /header-category-columns/);
  assert.match(long, /overflow-y-auto/);
  assert.doesNotMatch(long, /store-tree-submenu/);

  const links = (html: string, slug: string) => html.split(`href="/danh-muc/${slug}"`).length - 1;
  for (const parent of parents(10)) assert.equal(links(short, parent.slug), 1, parent.slug);
  for (const parent of parents(24)) assert.equal(links(long, parent.slug), 1, parent.slug);
  for (const slug of ["con", "chau"]) {
    assert.equal(links(short, slug), 1, slug);
    assert.equal(links(long, slug), 1, slug);
  }
  // "Xem tất cả sản phẩm" opens the indexed shop page, not the noindex search page.
  for (const html of [short, long]) assert.match(html, /href="\/cua-hang"/);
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
