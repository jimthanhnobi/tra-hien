import assert from "node:assert/strict";
import test from "node:test";
import { renderToStaticMarkup } from "react-dom/server";
import {
  buildOrderConfirmationSnapshot,
  orderConfirmationStorageKey,
  readOrderConfirmationSnapshot,
  saveOrderConfirmationSnapshot
} from "../src/lib/order-confirmation";
import { renderVietQrDataUrl } from "../src/lib/vietqr";
import {
  buildBackendProductQuery,
  buildCatalogHref,
  encodeAttrFacetValue,
  hasActiveCatalogFilters,
  parseCatalogSearchParams
} from "../src/lib/catalog-query";
import { assertFoundOrThrow, UpstreamUnavailableError } from "../src/lib/server-api";
import { Pagination } from "../src/components/pagination";
import { buildJumpPages, buildPageItems } from "../src/lib/pagination";
import { buildFacetGroups } from "../src/lib/catalog-facets";
import { CatalogBrowser } from "../src/components/catalog-browser";

test("order confirmation snapshot stores under tp_order_confirm:{orderCode} with zero PII", () => {
  const store = new Map<string, string>();
  const mockStorage = {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => {
      store.set(k, v);
    }
  };

  // Even if caller passes extra PII properties at runtime, builder allowlist strips them.
  const createdWithExtra = {
    orderCode: "TH261205-0009",
    status: "pending",
    totalVnd: 3500000,
    paymentMethod: "bank_transfer",
    paymentInstructions: {
      bankName: "Vietcombank",
      accountNumber: "0123456789",
      accountName: "TRA HIEN",
      amountVnd: 3500000,
      transferContent: "TH261205-0009",
      vietQrPayload: "00020101021238570010A00000072701270006970436011001234567890208QRIBFTTA5303704540735000005802VN62170813TH261205-00096304ABCD",
      dueAt: "2026-12-06T15:00:00Z"
    },
    customerName: "Nguyễn Văn Bí Mật",
    phone: "+84912345678",
    email: "secret@example.com",
    addressLine: "123 Đường Bảo Mật"
  } as unknown as Parameters<typeof buildOrderConfirmationSnapshot>[0];

  const snapshot = buildOrderConfirmationSnapshot(
    createdWithExtra,
    [
      {
        sku: "ATS-CN-0001",
        productName: "Ấm Văn Lộ Chu Nê",
        variantName: "180ml",
        unitPriceVnd: 3500000,
        quantity: 1
      }
    ],
    "2026-12-05T15:00:00Z"
  );

  assert.equal(orderConfirmationStorageKey("TH261205-0009"), "tp_order_confirm:TH261205-0009");
  saveOrderConfirmationSnapshot(snapshot, mockStorage);

  const raw = store.get("tp_order_confirm:TH261205-0009") ?? "";
  assert.ok(raw.length > 0);
  assert.doesNotMatch(raw, /Nguyễn Văn Bí Mật|0912345678|84912345678|secret@example\.com|Đường Bảo Mật/);

  const loaded = readOrderConfirmationSnapshot("TH261205-0009", mockStorage);
  assert.ok(loaded);
  assert.equal(loaded.orderCode, "TH261205-0009");
  assert.equal(loaded.totalVnd, 3500000);
  assert.equal(loaded.items.length, 1);
  assert.equal(loaded.paymentInstructions?.transferContent, "TH261205-0009");
});

test("renderVietQrDataUrl generates local PNG data URL via qrcode and rejects empty input", async () => {
  const dataUrl = await renderVietQrDataUrl("00020101021238570010A00000072701270006970436011001234567890208QRIBFTTA5303704540735000005802VN6304ABCD");
  assert.match(dataUrl, /^data:image\/png;base64,/);
  await assert.rejects(() => renderVietQrDataUrl("   "));
});

test("catalog-query handles category, collection, and numeric attr min-max encoding", () => {
  assert.equal(encodeAttrFacetValue("180"), "180-180");
  assert.equal(encodeAttrFacetValue("180.5"), "180.5-180.5");
  assert.equal(encodeAttrFacetValue("180-180"), "180-180");
  assert.equal(encodeAttrFacetValue("hoa-mai"), "hoa-mai");

  const state = parseCatalogSearchParams({
    trang: "2",
    "danh-muc": "am-tu-sa",
    "bo-suu-tap": "qua-tang-cao-cap",
    "chat-lieu": "chu-ne",
    "gia-tu": "1000000",
    "con-hang": "1",
    "sap-xep": "price_asc",
    "attr.capacity_ml": "180",
    "attr.filter_type": "hoa-mai"
  });
  assert.equal(state.page, 2);
  assert.equal(state.category, "am-tu-sa");
  assert.equal(state.collection, "qua-tang-cao-cap");
  assert.equal(state.material, "chu-ne");
  assert.equal(state.priceMin, 1000000);
  assert.equal(state.inStock, true);
  assert.equal(state.sort, "price_asc");
  assert.equal(state.attrs.capacity_ml, "180-180");
  assert.equal(state.attrs.filter_type, "hoa-mai");
  assert.equal(hasActiveCatalogFilters(state), true);

  const href = buildCatalogHref("/tim-kiem", state);
  assert.match(href, /danh-muc=am-tu-sa/);
  assert.match(href, /bo-suu-tap=qua-tang-cao-cap/);
  assert.match(href, /attr\.capacity_ml=180-180/);
  assert.match(href, /attr\.filter_type=hoa-mai/);

  const backend = buildBackendProductQuery(state);
  assert.equal(backend.get("category"), "am-tu-sa");
  assert.equal(backend.get("collection"), "qua-tang-cao-cap");
  assert.equal(backend.get("material"), "chu-ne");
  assert.equal(backend.get("inStock"), "true");
  assert.equal(backend.get("attr.capacity_ml"), "180-180");
  assert.equal(backend.get("attr.filter_type"), "hoa-mai");
  assert.equal(backend.get("page"), "2");
});

test("FR-CAT-10 catalog-query rejects unsupported sort=popular and falls back to newest", () => {
  const fromPopular = parseCatalogSearchParams({ "sap-xep": "popular" });
  assert.equal(fromPopular.sort, "newest");
  assert.equal(buildBackendProductQuery(fromPopular).get("sort"), "newest");
  assert.doesNotMatch(buildBackendProductQuery(fromPopular).toString(), /sort=popular/);

  const fromPhoBien = parseCatalogSearchParams({ sort: "pho-bien" });
  assert.equal(fromPhoBien.sort, "newest");
  assert.equal(buildBackendProductQuery(fromPhoBien).get("sort"), "newest");
  assert.equal(hasActiveCatalogFilters(fromPopular), false);
});

test("CatalogBrowser renders Vietnamese category/collection facets and disambiguated numeric attr ranges", () => {
  const html = renderToStaticMarkup(
    <CatalogBrowser
      basePath="/tim-kiem"
      filterState={parseCatalogSearchParams({})}
      productPage={{
        items: [],
        page: 1,
        pageSize: 20,
        totalItems: 0,
        facets: [
          { key: "category", value: "am-tu-sa", label: "Ấm tử sa", productCount: 2, type: null },
          { key: "collection", value: "qua-tang-cao-cap", label: "Quà tặng cao cấp", productCount: 2, type: null },
          { key: "attr.capacity_ml", value: "180", label: "180", productCount: 1, type: "am_tu_sa" },
          { key: "attr.capacity_ml", value: "180", label: "180", productCount: 1, type: "chen_tra" }
        ]
      }}
    />
  );

  assert.match(html, /Danh mục/);
  assert.match(html, /Bộ sưu tập/);
  assert.match(html, /danh-muc=am-tu-sa/);
  assert.match(html, /bo-suu-tap=qua-tang-cao-cap/);
  assert.match(html, /loai=am_tu_sa&amp;attr\.capacity_ml=180-180/);
  assert.match(html, /loai=chen_tra&amp;attr\.capacity_ml=180-180/);
});

test("pagination keeps first, last and neighbours and fits seven slots", () => {
  const show = (current: number, total: number) =>
    buildPageItems(current, total)
      .map((item) => (item.type === "gap" ? "…" : String(item.page)))
      .join(" ");
  assert.equal(show(1, 1), "1");
  assert.equal(show(4, 7), "1 2 3 4 5 6 7");
  assert.equal(show(1, 45), "1 2 3 … 45");
  assert.equal(show(4, 45), "1 2 3 4 5 … 45");
  assert.equal(show(20, 45), "1 … 19 20 21 … 45");
  assert.equal(show(42, 45), "1 … 41 42 43 44 45");
  assert.equal(show(45, 45), "1 … 43 44 45");
  for (let page = 1; page <= 45; page += 1) assert.ok(buildPageItems(page, 45).length <= 7);
});

test("BR-SEO-54 every page of a long list is at most two links away from any other page", () => {
  assert.deepEqual(buildJumpPages(3, 7), []);
  assert.deepEqual(buildJumpPages(1, 150), [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 20, 30, 40, 50, 60, 70, 80, 90, 100, 110, 120, 130, 140, 150]);
  for (const total of [8, 45, 150, 1000]) {
    const links = (page: number) => new Set(buildJumpPages(page, total));
    for (const from of [1, Math.ceil(total / 2), total]) {
      const reached = new Set([...links(from)].flatMap((page) => [page, ...links(page)]));
      for (let page = 1; page <= total; page += 1) assert.ok(reached.has(page), `${from} -> ${page} / ${total}`);
    }
  }
  assert.ok(buildJumpPages(75, 150).length <= 30);
});

test("the extra page links stay folded away and appear only on long lists", () => {
  const render = (totalPages: number) =>
    renderToStaticMarkup(<Pagination currentPage={1} totalPages={totalPages} hrefFor={(page) => `/cua-hang?trang=${page}`} />);
  assert.doesNotMatch(render(7), /<details/);
  const long = render(150);
  assert.match(long, /<details(?![^>]*\bopen\b)[^>]*>/);
  assert.match(long, /<a[^>]*href="\/cua-hang\?trang=70"/);
});

test("catalog filters group capacities into ranges, use Vietnamese names and hide useless groups", () => {
  const capacities = [100, 160, 200, 210, 230, 260, 300, 450];
  const facets = [
    { key: "type", value: "teapot", label: "Ấm", productCount: 8, type: null },
    ...Array.from({ length: 9 }, (_, index) => ({
      key: "material",
      value: `dat-${index}`,
      label: `đất ${index}`,
      productCount: index + 1,
      type: null
    })),
    { key: "attr.filter_type", value: "khac", label: "Khác", productCount: 7, type: "teapot" },
    { key: "attr.filter_type", value: "7_lo", label: "7 lỗ", productCount: 1, type: "teapot" },
    ...capacities.map((ml) => ({
      key: "attr.capacity_ml",
      value: `${ml}.00`,
      label: `${ml}.00`,
      productCount: 1,
      type: "teapot"
    }))
  ];
  const groups = buildFacetGroups(facets, parseCatalogSearchParams({}), 8);
  assert.deepEqual(
    groups.map((group) => [group.title, group.open]),
    [
      ["Chất liệu", true],
      ["Dung tích", true],
      ["Kiểu lọc", false]
    ]
  );
  const [material, capacity, filterType] = groups;
  assert.equal(material?.visible[0]?.label, "Đất 8");
  assert.equal(material?.visible.length, 6);
  assert.equal(material?.more.length, 3);
  assert.deepEqual(
    capacity?.visible.map((option) => [option.label, option.count]),
    [
      ["Dưới 150ml", 1],
      ["150 – 199ml", 1],
      ["200 – 249ml", 3],
      ["250 – 299ml", 1],
      ["300 – 399ml", 1],
      ["Từ 400ml", 1]
    ]
  );
  assert.deepEqual(filterType?.visible.map((option) => option.label), ["7 lỗ", "Khác"]);

  const href = buildCatalogHref("/cua-hang", capacity?.visible[2]?.nextState ?? {});
  // The API looks at every product type that has this attribute, not only the ones in view, so the type goes along.
  assert.equal(href, "/cua-hang?loai=teapot&attr.capacity_ml=200-249.99");
  assert.equal(
    buildCatalogHref("/cua-hang", filterType?.visible[0]?.nextState ?? {}),
    "/cua-hang?loai=teapot&attr.filter_type=7_lo"
  );
  assert.equal(
    buildCatalogHref("/cua-hang", material?.visible[0]?.nextState ?? {}),
    "/cua-hang?chat-lieu=dat-8"
  );

  // Khi đã chọn một khoảng, API chỉ còn trả vài mức nhưng khoảng đang chọn vẫn phải hiện để bỏ được.
  const selectedState = parseCatalogSearchParams({ "attr.capacity_ml": "200-249.99" });
  const selected = buildFacetGroups(
    facets.filter((facet) => ["200.00", "210.00", "230.00"].includes(facet.value)),
    selectedState,
    3
  );
  assert.equal(selected.length, 1);
  assert.equal(selected[0]?.visible[0]?.selected, true);
  assert.equal(buildCatalogHref("/cua-hang", selected[0]?.visible[0]?.nextState ?? {}), "/cua-hang");
});

test("assertFoundOrThrow invokes onNotFound only for HTTP 404 and throws UpstreamUnavailableError for 5xx/unreachable", () => {
  let notFoundCalled = false;
  assert.throws(
    () =>
      assertFoundOrThrow({ status: 404, data: null }, "sản phẩm x", () => {
        notFoundCalled = true;
        throw new Error("NEXT_NOT_FOUND");
      }),
    /NEXT_NOT_FOUND/
  );
  assert.equal(notFoundCalled, true);

  let calledOn503 = false;
  assert.throws(
    () =>
      assertFoundOrThrow({ status: 503, data: null, unreachable: true }, "sản phẩm x", () => {
        calledOn503 = true;
        throw new Error("NEXT_NOT_FOUND");
      }),
    UpstreamUnavailableError
  );
  assert.equal(calledOn503, false);

  let calledOn500 = false;
  assert.throws(
    () =>
      assertFoundOrThrow({ status: 500, data: null }, "danh mục y", () => {
        calledOn500 = true;
        throw new Error("NEXT_NOT_FOUND");
      }),
    UpstreamUnavailableError
  );
  assert.equal(calledOn500, false);

  const ok = assertFoundOrThrow({ status: 200, data: { slug: "ok" } }, "ok", () => {
    throw new Error("unexpected");
  });
  assert.equal(ok.slug, "ok");
});
