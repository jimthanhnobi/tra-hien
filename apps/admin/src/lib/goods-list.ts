import type { VariantLookupItem } from "./inventory-api";
import { parseCny, type ReceiptCurrency } from "./cny";
import { INT32_MAX, parseCostVnd, quantityText } from "./inventory-forms";

export { quantityText };

/** Lists pasted from the product list or a spreadsheet (BR-INV-17). The server matches the goods, this file reads the numbers. */
export interface PastedLine {
  /** The whole line: the server skips the cells that hold only a number. */
  text: string;
  quantity: string;
  price: string;
  /** The money the heading or the cell names. */
  priceUnit?: PriceUnit;
  /** Several numbers and nothing to tell the quantity from a price or the stock: the staff member has to type it. */
  askQuantity?: true;
}
/** `unclear`: the column names no money while another one names that of the document. */
export type PriceUnit = ReceiptCurrency | "other" | "unclear";

const NUMBER = /^\d[\d\s.,]*$/;
const UNIT = "đồng|đ|₫|vnđ|vnd|¥|￥|元|cny|rmb|tệ|\\$|usd";
const MONEY = new RegExp(`^(?:(?:${UNIT})\\s*\\d[\\d\\s.,]*|\\d[\\d\\s.,]*(?:${UNIT}))$`, "iu");
const UNIT_TEXT = new RegExp(`^(?:${UNIT})\\s*|\\s*(?:${UNIT})$`, "giu");
/** Best heading first: a list may hold both "Số lượng" and "Số lượng nhập", and a count sheet both of those and "Thực đếm". */
const RECEIPT_HEADINGS = [/^(?:sl|so luong|so)? ?(?:thuc )?nhap\b/, /^(?:sl|so luong)\b/, /^(?:qty|quantity)$/];
const COUNT_HEADINGS = [/^(?:sl |so luong |so )?thuc dem\b/, /^(?:sl |so luong |so )?dem\b/, /^(?:sl |so luong |so )?thuc te\b/, /^(?:sl|so luong)\b(?!.*\bnhap\b)/, /^(?:qty|quantity)$/];
const PRICE_HEADINGS = [/^gia (?:nhap|von)\b/, /^unit_cost_(?:vnd|cny)$/, /^don gia (?:nhap|von)\b/, /^gia te\b/, /^don gia\b/, /^gia(?: *\(.*\))?$/];
/** What the shop sells for or has left is neither what it buys for nor how many came in. */
const OTHER_HEADING = /\b(?:ban|niem yet|ton|giu|khuyen mai|he thong|so sach|theo so)\b/;
const ADDRESS = /:\/\//;
const GOODS_HEADING = /^(?:stt|sku|ma|ma hang|ma san pham|ma sp|ten|ten hang|ten san pham|ten sp|san pham|bien the)$/;

function plain(text: string): string {
  return text.trim().toLowerCase().normalize("NFD").replace(/\p{M}/gu, "").replaceAll("đ", "d");
}

/** Every heading that fits, best first. "Tồn thực tế" is what was counted, not what the books say. */
const headingsAt = (headings: readonly string[], wanted: readonly RegExp[]) =>
  [...new Set(wanted.flatMap(pattern => headings.map(cell => cell.replace(/\bton (?:kho )?(?=thuc (?:te|dem)\b)/, "")).flatMap((cell, at) => pattern.test(cell) && !OTHER_HEADING.test(cell) ? [at] : [])))];

/** Which money a heading or a price names, if any. */
function priceUnit(text: string): PriceUnit | undefined {
  const words = plain(text);
  if (/[¥￥元]|(?:^|[^a-z])(?:te|cny|rmb)(?![a-z])/.test(words)) return "CNY";
  if (/₫|(?:^|[^a-z])(?:d|dong|vnd)(?![a-z])/.test(words)) return "VND";
  return /\$|usd/.test(words) ? "other" : undefined;
}

const isFigure = (cell: string) => NUMBER.test(cell) || MONEY.test(cell);

/** A price as spreadsheets show it, in the way the receipt form takes it. */
export function priceText(text: string, currency: ReceiptCurrency): string {
  const raw = text.trim().replace(UNIT_TEXT, "").replace(/\s/g, "");
  const english = /^[1-9]\d{0,2}(?:,\d{3})+(\.\d{1,2})?$/.exec(raw);
  const value = english ? raw.replaceAll(",", "") : raw;
  return currency === "VND" ? value.replace(/[.,]0{1,2}$/, "") : value;
}

/** The column that names the money of the document, else one that names none, else one in the wrong money, to be shown as such. */
function priceColumn(heading: readonly string[], currency: ReceiptCurrency): { at: number; unit: PriceUnit | undefined } {
  const found = headingsAt(heading, PRICE_HEADINGS).map(at => ({ at, unit: priceUnit(heading[at]) }));
  const best = found.find(({ unit }) => unit === currency) ?? found.find(({ unit }) => !unit) ?? found[0];
  if (!best) return { at: -1, unit: undefined };
  const namedElsewhere = heading.some((cell, at) => at !== best.at && /^(?:gia|don gia|thanh tien|tong tien|tien|unit_cost)/.test(cell) && !OTHER_HEADING.test(cell) && priceUnit(cell) === currency);
  return best.unit || !namedElsewhere ? best : { at: best.at, unit: "unclear" };
}

/**
 * With a heading row the columns are known by name. Without one, the first bare number after the goods is the quantity
 * and the number after it is the price. A figure marked as money before any quantity is a selling price, so it is left out.
 * Rows of the shop's own Excel list hold a selling price, the stock and a QR address: no quantity is read from those, nor
 * from a number of six digits or more, which is money.
 */
export function parsePastedList(text: string, columns: GoodsColumns = {}): PastedLine[] {
  const rows = text.split(/\r\n|\r|\n/).filter(line => line.trim()).map(line => line.split("\t").map(cell => cell.trim().replace(/^"(.*)"$/, "$1").trim()));
  const heading = rows[0]?.map(plain) ?? [];
  const named = heading.some(cell => GOODS_HEADING.test(cell)) && heading.every(cell => !/^\d/.test(cell));
  const quantityAt = named ? headingsAt(heading, columns.quantity?.min === 0 ? COUNT_HEADINGS : RECEIPT_HEADINGS)[0] ?? -1 : -1;
  const { at: priceAt, unit: headingUnit } = named ? priceColumn(heading, columns.price?.currency ?? "VND") : { at: -1, unit: undefined };
  const withPrice = <T extends PastedLine>(line: T, price: string): T => {
    const unit = price ? priceUnit(price) ?? headingUnit : undefined;
    return { ...line, price, ...(unit ? { priceUnit: unit } : {}) };
  };
  return (named ? rows.slice(1) : rows).map(cells => {
    const line: PastedLine = { text: cells.join("\t").trim(), quantity: "", price: "" };
    if (named) return withPrice({ ...line, quantity: cells[quantityAt] ?? "" }, cells[priceAt] ?? "");
    const goods = cells.findIndex(cell => cell && !isFigure(cell));
    if (goods < 0) return line;
    const figures = cells.slice(goods + 1).filter(isFigure).length;
    if (figures > 2 || (figures > 0 && cells.some(cell => ADDRESS.test(cell)))) return { ...line, askQuantity: true };
    for (const cell of cells.slice(goods + 1)) {
      if (!line.quantity) {
        if (NUMBER.test(cell) && cell.replace(/\D/g, "").length >= 6) return { ...line, askQuantity: true };
        if (NUMBER.test(cell)) line.quantity = cell;
      } else if (isFigure(cell)) return withPrice(line, cell);
    }
    return line;
  });
}

/** The line without its bare numbers, to be corrected and looked up again. */
export const goodsWords = (text: string) => text.split("\t").filter(cell => cell && !isFigure(cell) && !(ADDRESS.test(cell) && text.includes("\t"))).join(" ") || text;

const nameKey = (text: string) => plain(text).replace(/[^a-z0-9]+/g, " ").trim();

/** The code is right but the name beside it is not the name of these goods: the code may have been copied from another row. */
export function otherNameBeside(text: string, item: Pick<VariantLookupItem, "sku" | "productName" | "variantName">): boolean {
  const cells = text.split("\t").filter(cell => cell && !isFigure(cell) && !ADDRESS.test(cell));
  const sku = item.sku.toUpperCase();
  if (!cells.some(cell => cell.toUpperCase().includes(sku))) return false;
  const beside = cells.map(cell => nameKey(cell.toUpperCase().includes(sku) ? cell.replace(new RegExp(sku.replace(/[^A-Z0-9]/g, "\\$&"), "i"), " ") : cell)).filter(Boolean);
  const [product, full] = [nameKey(item.productName), nameKey(`${item.productName} ${item.variantName ?? ""}`)];
  return beside.length > 0 && !beside.some(cell => full.includes(cell) || cell.includes(product));
}

export interface GoodsColumns {
  quantity?: { label: string; min: 0 | 1 };
  price?: { label: string; currency: ReceiptCurrency };
}

/** One line of the preview. */
export interface GoodsRow {
  id: number;
  text: string;
  item: VariantLookupItem | null;
  suggestions: readonly VariantLookupItem[];
  suggestionTotal: number;
  quantity: string;
  price: string;
  priceUnit?: PriceUnit;
}

export interface GoodsLine {
  item: VariantLookupItem;
  quantity: number;
  /** As typed, already checked; empty when the list had none. */
  price: string;
}

export type RowReview =
  | { state: "choose" | "missing" }
  | { state: "ready" | "invalid"; quantityError?: string; priceError?: string; note?: string };

export function reviewQuantity(text: string, min: 0 | 1): number | string {
  if (!text.trim()) return min ? "Nhập số lượng." : "Nhập số đếm.";
  const value = Number(text.trim());
  return /^\d+$/.test(text.trim()) && value >= min && value <= INT32_MAX ? value : min ? "Phải là số nguyên từ 1." : "Phải là số nguyên từ 0.";
}

const UNIT_NAMES: Readonly<Record<PriceUnit, string>> = { CNY: "tệ", VND: "đồng", other: "loại tiền khác", unclear: "" };

/** Yuan taken for đồng, or the other way round, would be wrong some three thousand times over. */
export const unitMismatch = (unit: PriceUnit | undefined, currency: ReceiptCurrency) => unit !== undefined && unit !== currency;

function reviewPrice(text: string, currency: ReceiptCurrency, unit: PriceUnit | undefined): string | undefined {
  if (!text.trim()) return undefined;
  if (unit === "unclear") return "Không rõ cột giá này tính bằng tệ hay đồng, vì cột khác mới ghi loại tiền. Nhập lại giá.";
  if (unitMismatch(unit, currency)) return `Giá này ghi bằng ${UNIT_NAMES[unit!]}, phiếu đang tính bằng ${UNIT_NAMES[currency]}. Sửa lại giá, hoặc đổi loại tiền của phiếu rồi dán lại.`;
  try { if (currency === "CNY") parseCny(text); else parseCostVnd(text); return undefined; } catch (error) {
    return error instanceof Error ? error.message : "Giá không hợp lệ.";
  }
}

/** The same goods on several lines become one: quantities add up, prices must agree. */
export function reviewGoods(rows: readonly GoodsRow[], columns: GoodsColumns): { reviews: RowReview[]; goods: GoodsLine[] } {
  const groups = new Map<string, { first: number; total: number; price: string }>();
  const reviews = rows.map((row, index): RowReview => {
    if (!row.item) return { state: row.suggestions.length ? "choose" : "missing" };
    const quantity = columns.quantity ? reviewQuantity(row.quantity, columns.quantity.min) : 1;
    const quantityError = typeof quantity === "string" ? quantity : undefined;
    const priceError = columns.price ? reviewPrice(row.price, columns.price.currency, row.priceUnit) : undefined;
    if (quantityError || priceError) return { state: "invalid", quantityError, priceError };
    const amount = quantity as number;
    const group = groups.get(row.item.variantId);
    if (columns.quantity && row.item.isUniquePiece && (group?.total ?? 0) + amount > 1) return { state: "invalid", quantityError: "Hàng độc bản chỉ có 1 cái." };
    if (!group) {
      groups.set(row.item.variantId, { first: index, total: amount, price: row.price.trim() });
      return { state: "ready" };
    }
    if (columns.price && row.price.trim() && group.price && row.price.trim() !== group.price) {
      return { state: "invalid", priceError: `Giá khác dòng ${group.first + 1} của cùng món.` };
    }
    group.total += amount;
    group.price ||= row.price.trim();
    return { state: "ready", note: columns.quantity ? `Trùng dòng ${group.first + 1}, cộng dồn số lượng.` : `Trùng dòng ${group.first + 1}.` };
  });
  const goods = [...groups.entries()].map(([, group]) => ({ item: rows[group.first].item!, quantity: group.total, price: group.price }));
  return { reviews, goods };
}

/**
 * The camera sees one label many times a second: it counts again only after being out of sight for `gap` ms.
 * While paused nothing counts, but labels are still watched: one that stayed in the picture is not new afterwards,
 * and one first held up during the pause counts when it ends.
 */
export function createRepeatGate(gap: number) {
  const seen = new Map<string, { at: number; counted: boolean }>();
  return (code: string, now: number, paused = false): boolean => {
    const last = seen.get(code);
    const counted = last !== undefined && now - last.at <= gap && last.counted;
    seen.set(code, { at: now, counted: counted || !paused });
    return !counted && !paused;
  };
}

/** A hand scanner used while the cursor stands in the count box: "6https://shop/q/…" is the count 6, then the next label. */
export function splitScanAfterNumber(text: string): { number: string; scan: string } | undefined {
  const match = /^(\d*?)(https?:\/\/\S+|[a-z][a-z0-9]*(?:-[a-z0-9]+)+)$/i.exec(text.trim());
  return match ? { number: match[1], scan: match[2] } : undefined;
}
