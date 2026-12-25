/** The list of QR codes on A4: each code with its number, SKU, name and price, to look up, scan or cut out. */
import { printPages, type LabelPrintOutcome, type PrintOptions } from "./label-sheet";
import { QUIET_ZONE, escapeXml, qrPath, type LabelContent, type QrMatrix } from "./qr-label";

const COLUMNS = 2;
const ROWS = 8;
export const QR_LIST_PER_PAGE = COLUMNS * ROWS;

export const countListPages = (codes: number) => Math.ceil(codes / QR_LIST_PER_PAGE);

const style = `@page{size:A4 portrait;margin:0}
.sheet{box-sizing:border-box;width:210mm;height:296.5mm;padding:8mm 9mm 0;color:#1f1b16}
.head{display:flex;justify-content:space-between;align-items:center;height:9mm;font-size:3.4mm;line-height:1}
.head b{font-size:4.2mm}
.codes{display:grid;grid-template-columns:repeat(${COLUMNS},96mm);grid-auto-rows:34mm}
.code{box-sizing:border-box;display:flex;align-items:center;gap:2mm;padding:1mm 2mm 1mm 1mm;outline:.1mm dashed #9a9a9a;outline-offset:-.05mm;overflow:hidden}
.code svg{flex:none;width:31mm;height:31mm}
.text{min-width:0;flex:1;line-height:1.3}
.text p{margin:0;overflow-wrap:anywhere}
.number{font-size:2.9mm;color:#6b6258}
.sku{font-size:3.5mm;font-weight:700}
.name{display:-webkit-box;-webkit-box-orient:vertical;-webkit-line-clamp:3;overflow:hidden;font-size:3.3mm}
.price{padding-top:.6mm;font-size:3.8mm;font-weight:700}`;

export function qrListItem(qr: Pick<QrMatrix, "size" | "data">, { name, variant, sku, price }: LabelContent, number: number): string {
  const side = qr.size + 2 * QUIET_ZONE;
  return `<div class="code"><svg xmlns="http://www.w3.org/2000/svg" role="img" aria-label="${escapeXml(`Mã QR ${sku}`)}" viewBox="0 0 ${side} ${side}"><path transform="translate(${QUIET_ZONE} ${QUIET_ZONE})" d="${qrPath(qr)}" fill="#000" shape-rendering="crispEdges"/></svg>`
    + `<div class="text"><p class="number">${number}</p><p class="sku">${escapeXml(sku)}</p><p class="name">${escapeXml([name, variant].filter(Boolean).join(" · "))}</p>${price ? `<p class="price">${escapeXml(price)}</p>` : ""}</div></div>`;
}

export function* qrListPages(matrix: (url: string) => Pick<QrMatrix, "size" | "data">, codes: readonly LabelContent[], date: string): Generator<{ html: string; items: number }> {
  const pages = countListPages(codes.length);
  for (let page = 0; page < pages; page++) {
    const start = page * QR_LIST_PER_PAGE;
    const part = codes.slice(start, start + QR_LIST_PER_PAGE);
    yield {
      html: `<div class="head"><b>Danh sách mã QR sản phẩm</b><span>${escapeXml(date)} · Trang ${page + 1}/${pages}</span></div><div class="codes">${part.map((code, index) => qrListItem(matrix(code.url), code, start + index + 1)).join("")}</div>`,
      items: part.length
    };
  }
}

/** Call it straight from a click, otherwise the browser blocks the window. */
export function printQrList(matrix: (url: string) => Pick<QrMatrix, "size" | "data">, codes: readonly LabelContent[], options?: PrintOptions): Promise<LabelPrintOutcome> {
  return printPages({
    title: "Danh sách mã QR Trà Tâm Giao",
    style,
    pages: qrListPages(matrix, codes, new Date().toLocaleDateString("vi-VN", { timeZone: "Asia/Ho_Chi_Minh" })),
    total: codes.length,
    unit: "mã"
  }, options);
}
