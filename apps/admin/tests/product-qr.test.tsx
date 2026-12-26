import assert from "node:assert/strict";
import { test } from "node:test";
import decode from "jsqr";
import QRCode from "qrcode";
import { inventoryQrHref } from "../src/lib/inventory-qr";
import { countPages, labelPages, labelsPerSheet, type LabelPrintJob } from "../src/lib/label-sheet";
import { decodeVariantCode, encodeVariantCode, parseProductQr, readScan } from "../src/lib/product-qr";
import { LABEL_SIZES, QR_BOX, QUIET_ZONE, labelSvg, qrPath, type LabelContent, type LabelSize } from "../src/lib/qr-label";

const admin = "https://admin.example.invalid";
// The same pair is checked in VariantLookupTests.cs, so both sides read the same bytes.
const variantId = "0198f3a2-7c1d-7e4b-9a55-0123456789ab";
const code = "AZjzonwdfkuaVQEjRWeJqw";
const address = `https://tratamgiao.vn/q/${code}`;
const old = { productId: "00000000-0000-7000-8000-abcdef000001", variantId: "00000000-0000-7000-8000-abcdef000002" };

test("a variant code reads back to the same id and accepts no other spelling", () => {
  assert.equal(encodeVariantCode(variantId), code);
  assert.equal(decodeVariantCode(code), variantId);
  for (let index = 0; index < 200; index++) {
    const id = crypto.randomUUID();
    assert.equal(decodeVariantCode(encodeVariantCode(id)), id);
  }
  for (const bad of ["", code.slice(1), `${code}A`, `${code.slice(0, 21)}x`, `${code.slice(0, 20)}+w`, "A".repeat(22)]) assert.equal(decodeVariantCode(bad), undefined, bad);
});

test("new and old labels are read, whatever domain the shop had", () => {
  for (const good of [address, ` ${address}\n`, `${address}/`, `${address}?zarsrc=1`, `http://localhost:3000/q/${code}`, `tratamgiao.vn/q/${code}`]) {
    assert.deepEqual(parseProductQr(good, admin), { variantId }, good);
  }
  assert.deepEqual(parseProductQr(`${admin}${inventoryQrHref(old)}`, admin), old);
  for (const bad of [code, "https://tratamgiao.vn/san-pham/am", `https://tratamgiao.vn/q/${code}/x`, `https://a@tratamgiao.vn/q/${code}`, `javascript:/q/${code}`,
    `https://other.example.invalid${inventoryQrHref(old)}`, `${address}?${"a".repeat(512)}`]) assert.equal(parseProductQr(bad, admin), undefined, bad);
});

test("a scan is a label, a code or name to look up, a foreign address, or spoiled by the Vietnamese keyboard", () => {
  assert.deepEqual(readScan(address, admin), { kind: "qr", target: { variantId } });
  assert.deepEqual(readScan(" ATS-TAYTHI-LN-200 ", admin), { kind: "text", text: "ATS-TAYTHI-LN-200" });
  assert.deepEqual(readScan("Ấm Tây Thi 200/250ml", admin), { kind: "text", text: "Ấm Tây Thi 200/250ml" });
  assert.deepEqual(readScan("https://example.invalid/khac", admin), { kind: "foreign" });
  assert.deepEqual(readScan(`https://trâtmgiao.vn/q/${code}`, admin), { kind: "typing" });
  assert.deepEqual(readScan("  ", admin), { kind: "empty" });
});

const content: LabelContent = { url: address, name: "Ấm tử sa Tây Thi – Lục Nê <200ml> & \"đẹp\"", variant: null, sku: "ATS-TAYTHI-LN-200", price: "1.250.000 ₫" };
const measure = (text: string, size: number) => text.length * size * 0.55;

/** Paints the QR path of a label the way a printer with `dots` per millimetre would, then reads it. */
function readPrinted(svg: string, size: LabelSize, dots: number) {
  const [, x, y, scale, path] = /<path transform="translate\((\S+) (\S+)\) scale\((\S+)\) translate\(4 4\)" d="([^"]+)"/.exec(svg)!.map((value, index) => index && index < 4 ? Number(value) : value) as [string, number, number, number, string];
  const { width, height } = LABEL_SIZES[size];
  const unit = height / 30 * dots;
  const [w, h] = [Math.round(width * dots), Math.round(height * dots)];
  const pixels = new Uint8ClampedArray(w * h * 4).fill(255);
  for (const [, startX, startY, run] of path.matchAll(/M(\d+) (\d+)h(\d+)v1h-\d+z/g)) {
    const left = (x + (Number(startX) + QUIET_ZONE) * scale) * unit, right = left + Number(run) * scale * unit;
    const top = (y + (Number(startY) + QUIET_ZONE) * scale) * unit, bottom = top + scale * unit;
    for (let row = Math.round(top); row < Math.round(bottom); row++) for (let column = Math.round(left); column < Math.round(right); column++) {
      pixels.fill(0, (row * w + column) * 4, (row * w + column) * 4 + 3);
    }
  }
  return decode(pixels, w, h)?.data;
}

test("the code on every label size reads back to the exact address, also on a 203 dpi printer", () => {
  const { modules } = QRCode.create(address, { errorCorrectionLevel: "M" });
  for (const size of Object.keys(LABEL_SIZES) as LabelSize[]) {
    const svg = labelSvg(modules, size, content, null, measure);
    for (const dots of [8, 16]) assert.equal(readPrinted(svg, size, dots), address, `${size} ${dots}`);
    // One module stays large enough for an ordinary phone camera.
    assert.ok(QR_BOX.size / (modules.size + 2 * QUIET_ZONE) * LABEL_SIZES[size].height / 30 >= 0.4, size);
    assert.ok(svg.includes("&#60;200ml&#62; &#38;") && !svg.includes("<200ml"));
    assert.ok(svg.includes("Quét để xem sản phẩm") && svg.includes("1.250.000 ₫"));
  }
  assert.ok(!labelSvg(modules, "small", { ...content, price: null }, null, measure).includes("₫"));
  assert.equal(qrPath({ size: 2, data: Uint8Array.from([1, 1, 0, 1]) }), "M0 0h2v1h-2zM1 1h1v1h-1z");
});

test("labels fill A4 sheets in order, after the places already used", () => {
  assert.deepEqual(labelsPerSheet("small"), { columns: 4, rows: 9, count: 36 });
  assert.deepEqual(labelsPerSheet("medium"), { columns: 2, rows: 7, count: 14 });
  assert.deepEqual(labelsPerSheet("large"), { columns: 2, rows: 4, count: 8 });

  const other = { ...content, sku: "B" };
  const job = (value: Partial<LabelPrintJob>): LabelPrintJob => ({ labels: [{ content, copies: 3 }, { content: other, copies: 0 }, { content: other, copies: 6 }], size: "large", paper: "a4", skip: 0, ...value });
  const skus = (value: LabelPrintJob) => [...labelPages(value)].map(page => page.map(label => label?.sku ?? "-").join(""));
  const a = content.sku;
  assert.deepEqual(skus(job({})), [`${a.repeat(3)}BBBBB`, "B"]);
  assert.deepEqual(skus(job({ skip: 2 })), [`--${a.repeat(3)}BBB`, "BBB"]);
  assert.deepEqual(skus(job({ paper: "roll", skip: 5 })), [a, a, a, ..."BBBBBB"]);
  assert.deepEqual(skus(job({ labels: [{ content, copies: 1 }], skip: 7 })), [`-------${a}`]);
  assert.deepEqual(skus(job({ labels: [{ content, copies: 0 }], skip: 3 })), []);
  for (const value of [job({}), job({ skip: 7 }), job({ paper: "roll" }), job({ labels: [], skip: 3 }), job({ size: "small", labels: [{ content, copies: 72 }] })]) {
    assert.equal(countPages(value), [...labelPages(value)].length);
  }
});
