import assert from "node:assert/strict";
import { test } from "node:test";
import decode from "jsqr";
import QRCode from "qrcode";
import { countQueue, countTyped, emptyCount, type CountQueue } from "../src/lib/count-queue";
import { createRepeatGate, goodsWords, otherNameBeside, parsePastedList, priceText, quantityText, reviewGoods, splitScanAfterNumber, unitMismatch, type GoodsRow } from "../src/lib/goods-list";
import type { VariantLookupItem } from "../src/lib/inventory-api";
import { addReceiptGoods } from "../src/lib/inventory-forms";
import { encodeVariantCode } from "../src/lib/product-qr";
import { readQrCodes, readQrCodesInTime, type Pixels } from "../src/lib/read-qr-image";
import { saveCount, settleLostCounts, type LostCounts } from "../src/lib/stocktake-count";
import { ApiError } from "../src/lib/api";
import type { StocktakeView } from "../src/lib/inventory-api";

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

test("a label that stays in the picture while the camera waits is not new afterwards", () => {
  const accept = createRepeatGate(1500);
  const watch = (code: string, from: number, to: number, paused: boolean) => {
    let counted = 0;
    for (let now = from; now <= to; now += 100) if (accept(code, now, paused)) counted++;
    return counted;
  };
  assert.equal(watch("a", 0, 500, false), 1);
  assert.equal(watch("a", 600, 5000, true), 0);
  assert.equal(watch("a", 5100, 6000, false), 0);
  // Held up during the next pause: nobody has heard of it yet, so it counts once when the pause ends.
  assert.equal(watch("b", 6100, 9000, true), 0);
  assert.equal(watch("b", 9100, 10_000, false), 1);
  // Taken away and brought back while the camera waits: a new piece.
  assert.equal(watch("a", 9000, 9500, true), 0);
  assert.equal(watch("a", 9600, 10_000, false), 1);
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

const review = (text: string, currency: "VND" | "CNY") => parsePastedList(text, { price: { label: "Giá", currency } }).map(line => reviewGoods([{ ...row(item(1), "1", unitMismatch(line.priceUnit, currency) ? line.price : priceText(line.price, currency)), ...(line.priceUnit ? { priceUnit: line.priceUnit } : {}) }],
  { quantity: { label: "Số lượng", min: 1 }, price: { label: "Giá", currency } }).reviews[0].state);

test("a price in the other money is an error, whichever way the money is named", () => {
  for (const text of ["ATS-1\t2\t¥128", "ATS-1\t2\t128 tệ", "ATS-1\t2\t128 CNY", "Mã\tSố lượng\tGiá tệ\nATS-1\t2\t128", "Mã\tSL\tGiá nhập (¥)\nATS-1\t2\t128", "Mã\tSL\tunit_cost_cny\nATS-1\t2\t128"]) {
    assert.deepEqual([review(text, "VND"), review(text, "CNY")], [["invalid"], ["ready"]], text);
  }
  for (const text of ["ATS-1\t2\t45.000 đ", "ATS-1\t2\t₫45000", "ATS-1\t2\t45000 VNĐ", "Mã\tSL\tGiá nhập (đ)\nATS-1\t2\t45000", "Mã\tSL\tunit_cost_vnd\nATS-1\t2\t45000"]) {
    assert.deepEqual([review(text, "CNY"), review(text, "VND")], [["invalid"], ["ready"]], text);
  }
  assert.deepEqual([review("ATS-1\t2\t$12", "VND"), review("ATS-1\t2\t$12", "CNY"), review("Mã\tSL\tĐơn giá\nATS-1\t2\t12", "CNY")], [["invalid"], ["invalid"], ["ready"]]);
  assert.deepEqual(["₫45000", "¥128,5", "128,5 tệ"].map((text, index) => priceText(text, index ? "CNY" : "VND")), ["45000", "128,5", "128,5"]);
});

test("a selling price or the stock is never taken for the purchase price or the quantity", () => {
  const columns = (text: string) => parsePastedList(text).map(({ quantity, price }) => [quantity, price])[0];
  assert.deepEqual(columns("Mã\tSố lượng tồn\tSố lượng nhập\tĐơn giá bán\tGiá nhập\nATS-1\t87\t5\t900000\t120000"), ["5", "120000"]);
  assert.deepEqual(columns("Mã\tĐơn giá bán\tGiá niêm yết (đ)\tTồn kho\tSL tồn\nATS-1\t900000\t950000\t87\t87"), ["", ""]);
  assert.deepEqual(columns("Mã\tGiá\tGiá nhập\tSL\nATS-1\t900000\t120000\t4"), ["4", "120000"]);
});

test("rows of the shop's own Excel list without their heading ask for the quantity", () => {
  const exported = `1\tATS-1\tẤm Tây Thi\t200ml\tẤm trà\tTrà cụ / Ấm\tĐang bán\t1250000\t87\t67\t${address(1)}`;
  const without = `1\tATS-1\tẤm Tây Thi\t\tẤm trà\tTrà cụ / Ấm\tĐang bán\t1250000\t${address(1)}`;
  for (const text of [exported, without, "ATS-1\tẤm\t1250000\t87\t67"]) assert.deepEqual(parsePastedList(text), [{ text, quantity: "", price: "", askQuantity: true }]);
  assert.equal(parsePastedList(`ATS-1\t${address(1)}`)[0].askQuantity, undefined);
  assert.equal(goodsWords(without), "ATS-1 Ấm Tây Thi Ấm trà Trà cụ / Ấm Đang bán");
});

test("a fraction is not turned into hundreds, and a thousand with its dot can be added to", () => {
  assert.deepEqual(["0,500", "0.500", "1.000"].map(quantityText), ["0,500", "0.500", "1000"]);
  const lines = ["1.000", "", "2,5", "abc"].map((quantity, index) => ({ variantId: id(index + 1), quantity, unitCostVnd: "", isExisting: false }));
  const added = addReceiptGoods(lines, [1, 2, 3, 4].map(n => ({ variantId: id(n), isUniquePiece: false, quantity: 1 })), { currency: "VND", canReadCosts: true });
  assert.deepEqual([added.lines.map(line => line.quantity), added.unread], [["1001", "1", "2,5", "abc"], [id(3), id(4)]]);
});

test("a right code beside another name is pointed out", () => {
  const goods = { sku: "ATS-1", productName: "Ấm Tây Thi – Lục Nê", variantName: "200ml" };
  for (const text of ["ATS-1", "ATS-1\tẤm Tây Thi - Lục Nê - 200ml", "ats-1 am tay thi luc ne", "1\tATS-1\tẤm Tây Thi – Lục Nê\tẤm trà\tĐang bán\t5", "ATS-1\t5", "Tên khác"]) assert.equal(otherNameBeside(text, goods), false, text);
  for (const text of ["ATS-1\tChén men tro", "ATS-1 Chén men tro"]) assert.equal(otherNameBeside(text, goods), true, text);
});

test("reading a busy picture stops in time and keeps what was found", async () => {
  const shown = picture(300, 300, [{ text: address(24), x: 150, y: 150, module: 7 }]);
  assert.deepEqual(await readQrCodesInTime(shown, decode), { codes: [address(24)], timedOut: false });
  // Hundreds of squares that look like corners of codes.
  const size = 1400, data = new Uint8ClampedArray(size * size * 4).fill(255);
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const [u, v] = [x % 36, y % 36].map(place => Math.abs(Math.floor(place / 4) - 4));
    const ring = Math.max(u, v);
    if (ring < 2 || ring === 3) data.fill(20, (y * size + x) * 4, (y * size + x) * 4 + 3);
  }
  const start = performance.now();
  let ticks = 0;
  const timer = setInterval(() => { ticks++; }, 10);
  const { timedOut } = await readQrCodesInTime({ data, width: size, height: size }, decode, 600);
  clearInterval(timer);
  assert.equal(timedOut, true);
  assert.ok(performance.now() - start < 3_000, `${performance.now() - start} ms`);
  assert.ok(ticks > 3, `${ticks} ticks`);
});

test("a count whose answer was lost is found again, and only another person's count is a conflict", async () => {
  const me = id(700), other = id(701);
  const line = (countedQty: number, countedBy = me, second = countedQty) => ({ variantId: id(1), countedQty, systemQtyAtCount: 5, countedAt: new Date(second * 1000).toISOString(), countedBy });
  const view = (version: string, lines: StocktakeView["lines"]) => ({ document: { id: id(800), status: "counting", rowVersion: version }, lines }) as StocktakeView;
  const shop = (start: StocktakeView) => {
    const server = { view: start, writes: [] as number[], loseWrites: 0, loseReads: 0 };
    return Object.assign(server, { api: {
      getStocktake: async () => { if (server.loseReads-- > 0) throw new TypeError("offline"); return server.view; },
      countStocktakeLine: async (_: string, __: string, version: string, countedQty: number) => {
        if (version !== server.view.document.rowVersion) throw new ApiError(409, { code: "concurrency_conflict" });
        server.writes.push(countedQty);
        server.view = view(`v${server.writes.length + 1}`, [line(countedQty, me, 100 + server.writes.length)]);
        if (server.loseWrites-- > 0) throw new TypeError("offline");
        return server.view;
      }
    } });
  };
  const seen = view("v1", []);
  const send = (server: ReturnType<typeof shop>, countedQty: number, lost: LostCounts) => saveCount({ api: server.api, seen, variantId: id(1), countedQty, lost, userId: me });

  // The network is back at once: one write, no question asked.
  let lost: LostCounts = new Map(), server = shop(seen);
  server.loseWrites = 1;
  assert.equal((await send(server, 1, lost)).lines[0].countedQty, 1);
  assert.deepEqual([server.writes, lost.size], [[1], 0]);

  // Nothing can be read either: the same number again is found saved, a higher one replaces it.
  for (const [again, writes] of [[1, [1]], [3, [1, 3]]] as const) {
    lost = new Map(); server = shop(seen); server.loseWrites = 1; server.loseReads = 1;
    await assert.rejects(send(server, 1, lost), TypeError);
    assert.equal((await send(server, again, lost)).lines[0].countedQty, again);
    assert.deepEqual([server.writes, lost.size], [writes, 0]);
  }

  // Lost, and then somebody else counted the same goods, even to the same number.
  lost = new Map(); server = shop(seen); server.loseWrites = 1; server.loseReads = 1;
  await assert.rejects(send(server, 1, lost), TypeError);
  server.view = view("v9", [line(1, other)]);
  await assert.rejects(send(server, 1, lost), (error: ApiError) => error.status === 409);
  assert.deepEqual(settleLostCounts(new Map([[id(1), { before: line(2), quantities: [3, 5], scans: true }]]), view("v9", [line(5)]), me), { recorded: [{ key: id(1), added: 3 }], overtaken: [] });
  // A typed number that arrived after all takes nothing off the scans made since.
  assert.deepEqual(settleLostCounts(new Map([[id(1), { before: undefined, quantities: [6], scans: false }]]), view("v9", [line(6)]), me), { recorded: [{ key: id(1), added: 0 }], overtaken: [] });
  assert.deepEqual(settleLostCounts(lost, server.view, me), { recorded: [], overtaken: [id(1)] });
  assert.equal(lost.size, 0);
});

test("the quantity column depends on the document", () => {
  const quantity = (text: string, min: 0 | 1) => parsePastedList(text, { quantity: { label: "", min } })[0].quantity;
  const sheet = "Mã\tSố lượng hệ thống\tSố lượng\tSố lượng nhập\tThực đếm\nATS-1\t87\t40\t5\t85";
  assert.deepEqual([quantity(sheet, 1), quantity(sheet, 0)], ["5", "85"]);
  assert.deepEqual([quantity("Mã\tSố lượng\tSố đếm\nATS-1\t40\t39", 0), quantity("Mã\tSố lượng\tSố đếm\nATS-1\t40\t39", 1)], ["39", "40"]);
  assert.deepEqual(["Số lượng tồn", "SL sổ sách", "Số lượng hệ thống", "Số lượng nhập"].map(heading => quantity(`Mã\t${heading}\nATS-1\t9`, 0)), ["", "", "", ""]);
  for (const heading of ["SL", "Số thực đếm", "Tồn thực tế", "Tồn kho thực tế", "Số lượng tồn thực tế"]) assert.equal(quantity(`Mã\tTồn kho\t${heading}\nATS-1\t87\t9`, 0), "9", heading);
  assert.equal(quantity("Mã\tTồn thực tế\nATS-1\t9", 1), "");
});

test("the price column is the one in the money of the document", () => {
  const price = (text: string, currency: "VND" | "CNY") => { const line = parsePastedList(text, { price: { label: "", currency } })[0]; return [line.price, line.priceUnit]; };
  const both = "Mã\tGiá nhập\tĐơn giá (tệ)\nATS-1\t450000\t128";
  assert.deepEqual([price(both, "CNY"), price(both, "VND")], [["128", "CNY"], ["450000", undefined]]);
  const dong = "Mã\tGiá nhập\tĐơn giá (đ)\nATS-1\t128\t450000";
  assert.deepEqual([price(dong, "VND"), price(dong, "CNY")], [["450000", "VND"], ["128", undefined]]);
  // Only the total names its money, so the bare column is not taken for it.
  const total = "Mã\tSL\tĐơn giá\tThành tiền (tệ)\nATS-1\t2\t450000\t256";
  assert.deepEqual([price(total, "CNY"), review(total, "CNY")], [["450000", "unclear"], ["invalid"]]);
  assert.deepEqual(price("Mã\tGiá bán (đ)\tGiá nhập\nATS-1\t900000\t450000", "VND"), ["450000", undefined]);
});

test("a number of six digits after the name is money, not a quantity", () => {
  for (const text of ["ATS-1\t1250000", "ATS-1\tẤm\t1.250.000\t3", "ATS-1\t450000"]) assert.deepEqual(parsePastedList(text), [{ text, quantity: "", price: "", askQuantity: true }]);
  assert.equal(parsePastedList("ATS-1\t10.000\t450000")[0].quantity, "10.000");
});
