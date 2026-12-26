import assert from "node:assert/strict";
import { test } from "node:test";
import QRCode from "qrcode";
import { MAX_SELECTED, pickProducts, pickedText, type PickedProduct } from "../src/lib/product-selection";
import { QR_LIST_PER_PAGE, countListPages, qrListItem, qrListPages } from "../src/lib/qr-list-sheet";

const product = (id: string, codes: PickedProduct["codes"] = [{ sku: `SKU-${id}` }]): PickedProduct => ({ id, name: `Món ${id}`, codes });

test("a selection keeps its order, takes new names and stops at the limit", () => {
  const first = pickProducts(new Map(), [product("a"), product("b")]);
  assert.deepEqual([[...first.picked.keys()], first.left], [["a", "b"], 0]);
  const renamed = pickProducts(first.picked, [{ ...product("a"), name: "Tên mới" }]);
  assert.deepEqual([[...renamed.picked.keys()], renamed.picked.get("a")!.name], [["a", "b"], "Tên mới"]);
  assert.equal(first.picked.get("a")!.name, "Món a");

  const full = pickProducts(first.picked, Array.from({ length: MAX_SELECTED }, (_, index) => product(String(index))));
  assert.deepEqual([full.picked.size, full.left], [MAX_SELECTED, 2]);
  assert.equal(pickProducts(full.picked, [product("a")]).left, 0);
});

test("copied text has one line per variant and never breaks a cell", () => {
  const products = [product("a", [{ sku: "A-1", name: "200 ml" }, { sku: "A-2", name: null }]), { ...product("b"), name: " Ấm\ttử\nsa " }, product("c", [])];
  assert.deepEqual(pickedText(products, false), { text: "A-1\nA-2\nSKU-b", lines: 3 });
  assert.deepEqual(pickedText(products, true), { text: "A-1\tMón a - 200 ml\nA-2\tMón a\nSKU-b\tẤm tử sa", lines: 3 });
});

test("copied cells never start a formula in Excel", () => {
  const names = ["=HYPERLINK(1)", "+84", "-5%", "@ấm", "\t=1", "\r=1", "Ấm = trà"];
  assert.deepEqual(pickedText(names.map((name, index) => ({ ...product(String(index)), name })), true).text.split("\n").map(line => line.split("\t")[1]),
    ["'=HYPERLINK(1)", "'+84", "'-5%", "'@ấm", "'=1", "'=1", "Ấm = trà"]);
});

test("the A4 list numbers every code, splits pages and escapes names", () => {
  const matrix = (url: string) => QRCode.create(url, { errorCorrectionLevel: "M" }).modules;
  const codes = Array.from({ length: QR_LIST_PER_PAGE + 1 }, (_, index) => ({ url: `https://tratamgiao.vn/q/${index}`, name: `<b>Ấm</b> ${index}`, variant: null, sku: `S-${index}`, price: index ? null : "1.000 ₫" }));
  const pages = [...qrListPages(matrix, codes, "25/12/2026")];
  assert.deepEqual(pages.map(page => page.items), [QR_LIST_PER_PAGE, 1]);
  assert.equal(countListPages(codes.length), 2);
  assert.ok(pages[1]!.html.includes("Trang 2/2") && pages[1]!.html.includes(`<p class="number">${QR_LIST_PER_PAGE + 1}</p>`));
  const item = qrListItem(matrix(codes[0]!.url), codes[0]!, 1);
  assert.ok(item.includes("&#60;b&#62;Ấm") && !item.includes("<b>") && item.includes("1.000 ₫"));
  assert.ok(!qrListItem(matrix(codes[1]!.url), codes[1]!, 2).includes('class="price"'));
  assert.deepEqual([...qrListPages(matrix, [], "")], []);
});
