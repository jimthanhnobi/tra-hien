import assert from "node:assert/strict";
import { test } from "node:test";
import decode from "jsqr";
import QRCode from "qrcode";
import { countQueue, countTyped, emptyCount, type CountQueue } from "../src/lib/count-queue";
import { createRepeatGate, goodsWords, parsePastedList, priceText, quantityText, reviewGoods, splitScanAfterNumber, type GoodsRow } from "../src/lib/goods-list";
import type { VariantLookupItem } from "../src/lib/inventory-api";
import { addReceiptGoods } from "../src/lib/inventory-forms";
import { encodeVariantCode } from "../src/lib/product-qr";
import { readQrCodes, type Pixels } from "../src/lib/read-qr-image";

const id = (n: number) => `00000000-0000-7000-8000-${String(n).padStart(12, "0")}`;
const address = (n: number) => `https://tratamgiao.vn/q/${encodeVariantCode(id(n))}`;
const item = (n: number, isUniquePiece = false): VariantLookupItem => ({
  variantId: id(n), productId: id(900 + n), sku: `SP-${n}`, productName: `Món ${n}`, variantName: null, isUniquePiece,
  variantStatus: "active", productStatus: "active", availability: "in_stock"
});
let rowId = 0;
const row = (goods: VariantLookupItem | null, quantity = "1", price = "", suggestions: VariantLookupItem[] = []): GoodsRow =>
  ({ id: rowId++, text: goods?.sku ?? "?", item: goods, suggestions, suggestionTotal: suggestions.length, quantity, price });

test("a pasted list gives the goods, the quantity and the price of each line", () => {
  assert.deepEqual(parsePastedList("ATS-1\r\n\r\n  Ấm Tây Thi 200ml \nCH-2\t5\n"), [
    { text: "ATS-1", quantity: "", price: "" },
    { text: "Ấm Tây Thi 200ml", quantity: "", price: "" },
    { text: "CH-2\t5", quantity: "5", price: "" }
  ]);
  // The first column only numbers the lines.
  assert.deepEqual(parsePastedList("1\tATS-1\tẤm Tây Thi\t12\t128,5")[0], { text: "1\tATS-1\tẤm Tây Thi\t12\t128,5", quantity: "12", price: "128,5" });
  assert.deepEqual(["1\tATS-1\tẤm Tây Thi\t12\t128,5", "Ấm 200ml", "12"].map(goodsWords), ["ATS-1 Ấm Tây Thi", "Ấm 200ml", "12"]);
  // A selling price copied with the product is neither a quantity nor what the shop paid.
  assert.deepEqual(parsePastedList("ATS-1\tẤm\t1.250.000 đ\t3").map(({ quantity, price }) => [quantity, price]), [["3", ""]]);
  assert.deepEqual(parsePastedList("ATS-1\tẤm\t3\t250.000 đ").map(({ quantity, price }) => [quantity, price]), [["3", "250.000 đ"]]);
});

test("a heading row names the columns whatever their order", () => {
  const rows = parsePastedList("STT\tTên sản phẩm\tGiá bán\tGiá nhập\tSố lượng\n1\tẤm A\t900000\t120000\t4\n2\tẤm B\t800000\t\t");
  assert.deepEqual(rows.map(({ quantity, price }) => [quantity, price]), [["4", "120000"], ["", ""]]);
  assert.equal(rows[0].text, "1\tẤm A\t900000\t120000\t4");
  // A single line of goods is never taken for a heading.
  assert.equal(parsePastedList("Tên lạ nào đó\t5").length, 1);
});

test("figures from spreadsheets are read as Vietnamese or English, never guessed", () => {
  assert.deepEqual(["5", "1.200", "1,200", "1.250.000", "5,00", "5.0", "2,5", "năm"].map(quantityText), ["5", "1200", "1200", "1250000", "5", "5", "2,5", "năm"]);
  assert.deepEqual(["1,250,000", "1.250.000 đ", "120000.00", "120000"].map(text => priceText(text, "VND")), ["1250000", "1.250.000", "120000", "120000"]);
  assert.deepEqual(["128,5", "128.50", "1,250.50", "1,250", "99 tệ"].map(text => priceText(text, "CNY")), ["128,5", "128.50", "1250.50", "1250", "99"]);
});

test("the same goods on several lines are added up once and never with two prices", () => {
  const columns = { quantity: { label: "Số lượng", min: 1 as const }, price: { label: "Giá", currency: "VND" as const } };
  const { reviews, goods } = reviewGoods([
    row(item(1), "2", "1000"), row(item(1), "3"), row(item(1), "1", "2000"), row(null), row(null, "1", "", [item(2)]),
    row(item(3), "0"), row(item(4), "1", "abc"), row(item(5, true), "1"), row(item(5, true), "1"), row(item(6, true), "2")
  ], columns);
  assert.deepEqual(reviews.map(review => review.state), ["ready", "ready", "invalid", "missing", "choose", "invalid", "invalid", "ready", "invalid", "invalid"]);
  assert.deepEqual(goods.map(line => [line.item.sku, line.quantity, line.price]), [["SP-1", 5, "1000"], ["SP-5", 1, ""]]);
  // A count may be zero but not left out.
  const count = { quantity: { label: "Số đếm", min: 0 as const } };
  assert.deepEqual(reviewGoods([row(item(1), "0"), row(item(2), "")], count).reviews.map(review => review.state), ["ready", "invalid"]);
  // Without columns only the goods matter.
  assert.deepEqual(reviewGoods([row(item(5, true), ""), row(item(5, true), "")], {}).goods.length, 1);
});

test("the camera counts one label once until it has left the picture", () => {
  const accept = createRepeatGate(1500);
  assert.deepEqual([accept("a", 0), accept("a", 200), accept("a", 1600), accept("b", 1700), accept("a", 1800), accept("a", 3400)], [true, false, false, true, false, true]);
});

test("a label scanned into the count box is told apart from the number before it", () => {
  assert.deepEqual(splitScanAfterNumber(`6${address(1)}`), { number: "6", scan: address(1) });
  assert.deepEqual(splitScanAfterNumber(address(1)), { number: "", scan: address(1) });
  assert.deepEqual(splitScanAfterNumber("12ATS-TAYTHI-LN-200"), { number: "12", scan: "ATS-TAYTHI-LN-200" });
  for (const text of ["6", "", "6a", "-6", "6,5"]) assert.equal(splitScanAfterNumber(text), undefined, text);
});

test("goods scanned while a number is being typed wait for their turn", () => {
  const scan = (state: CountQueue, ...ids: string[]) => countQueue(state, { type: "scan", goods: ids.map(variantId => ({ variantId, counted: variantId === "c" ? "4" : "" })) });
  let state = scan(emptyCount, "a");
  assert.equal(state.variantId, "a");
  // Not counted yet: the first piece is kept for later.
  state = scan(state, "b");
  assert.deepEqual([state.variantId, state.waiting], ["b", ["a"]]);
  state = countQueue(state, { type: "type", text: "7" });
  assert.ok(countTyped(state));
  state = scan(state, "a", "c", "b");
  assert.deepEqual([state.variantId, state.text, state.waiting], ["b", "7", ["c", "a"]]);
  assert.equal(countQueue(state, { type: "saved", variantId: "x", counted: () => "" }), state);
  state = countQueue(state, { type: "saved", variantId: "b", counted: variantId => variantId === "c" ? "4" : "" });
  assert.deepEqual(state, { variantId: "c", text: "4", opened: "4", waiting: ["a"] });
  assert.equal(countTyped(state), false);
  // Already counted and left alone: nothing to come back for.
  state = scan(state, "d");
  assert.deepEqual([state.variantId, state.waiting], ["d", ["a"]]);
  state = countQueue(countQueue(state, { type: "drop", variantId: "a" }), { type: "saved", variantId: "d", counted: () => "" });
  assert.deepEqual(state, emptyCount);
});

/** A picture with codes drawn at any size and angle, as if labels were photographed from above. */
function picture(width: number, height: number, codes: { text: string; x: number; y: number; module: number; angle?: number }[], shade: (x: number, y: number) => number = () => 1): Pixels {
  const data = new Uint8ClampedArray(width * height * 4).fill(255);
  const drawn = codes.map(code => ({ ...code, modules: QRCode.create(code.text, { errorCorrectionLevel: "M" }).modules, cos: Math.cos(code.angle ?? 0), sin: Math.sin(code.angle ?? 0) }));
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    let value = 235;
    for (const { modules, module, cos, sin, x: cx, y: cy } of drawn) {
      const column = Math.floor(((x - cx) * cos + (y - cy) * sin) / module + modules.size / 2);
      const line = Math.floor(((y - cy) * cos - (x - cx) * sin) / module + modules.size / 2);
      if (column >= 0 && line >= 0 && column < modules.size && line < modules.size && modules.data[line * modules.size + column]) value = 25;
    }
    data.fill(value * shade(x, y), (y * width + x) * 4, (y * width + x) * 4 + 3);
  }
  return { data, width, height };
}

test("every label in one picture is read, also the same one twice", () => {
  const sheet = Array.from({ length: 12 }, (_, i) => ({ text: address(i === 11 ? 1 : i + 1), x: 160 + (i % 4) * 300, y: 160 + Math.floor(i / 4) * 280, module: 4 }));
  assert.deepEqual(readQrCodes(picture(1220, 900, sheet), decode).sort(), sheet.map(code => code.text).sort());
});

test("tilted labels of different sizes and a shadow across the picture are read", () => {
  const codes = [
    { text: address(21), x: 220, y: 230, module: 6, angle: 0.35 },
    { text: address(22), x: 620, y: 220, module: 4, angle: 2 },
    { text: address(23), x: 420, y: 600, module: 5, angle: -0.6 }
  ];
  assert.deepEqual(readQrCodes(picture(840, 800, codes, x => 1 - 0.6 * Math.min(1, Math.max(0, (x - 300) / 200))), decode).sort(), codes.map(code => code.text).sort());
  assert.deepEqual(readQrCodes(picture(400, 300, []), decode), []);
  assert.deepEqual(readQrCodes(picture(300, 300, [{ text: address(24), x: 150, y: 150, module: 7 }]), decode), [address(24)]);
});

test("goods added to a receipt keep a price that is there and never pass 500 lines", () => {
  const line = (variantId: string, quantity: string, unitCostVnd: string, isExisting = false) => ({ variantId, quantity, unitCostVnd, isExisting });
  const goods = (n: number, quantity: number, price = "", isUniquePiece = false) => ({ variantId: id(n), isUniquePiece, quantity, price });
  const added = addReceiptGoods([line(id(1), "2", "1000"), line(id(2), "", ""), line(id(3), "1", "", true)], [goods(1, 3, "2000"), goods(2, 1, "50"), goods(3, 1, "70"), goods(4, 2, "80"), goods(5, 1, "", true), goods(5, 1, "", true)], { currency: "VND", canReadCosts: false });
  assert.deepEqual(added.lines.map(row => [row.quantity, row.unitCostVnd]), [["5", "1000"], ["1", "50"], ["2", ""], ["2", "80"], ["1", ""]]);
  // One price was typed before, the other is saved but hidden from this reader.
  assert.equal(added.keptPrices, 2);
  assert.deepEqual(addReceiptGoods([line(id(1), "1", "9")], [goods(1, 1, "12,5")], { currency: "CNY", canReadCosts: true }).lines, [{ ...line(id(1), "2", "9"), unitCostCny: "12,5" }]);
  const full = Array.from({ length: 500 }, (_, i) => line(id(100 + i), "1", "1"));
  const more = addReceiptGoods(full, [goods(1, 1), goods(100, 1)], { currency: "VND", canReadCosts: true }).lines;
  assert.deepEqual([more.length, more[0].quantity], [500, "2"]);
});
