import { parseCny, type ReceiptCurrency } from "./cny";
import { INT32_MAX, parseCostVnd } from "./inventory-forms";
import type { VariantLookupItem } from "./inventory-api";

/** Lists pasted from the product list or a spreadsheet (BR-INV-17). The server matches the goods, this file reads the numbers. */
export interface PastedLine {
  /** The whole line: the server skips the cells that hold only a number. */
  text: string;
  quantity: string;
  price: string;
}

const NUMBER = /^\d[\d\s.,]*$/;
const MONEY = /^\d[\d\s.,]*(?:đ|₫|¥|vnd|cny|rmb|tệ)$/iu;
const QUANTITY_HEADING = /^(?:sl|so luong.*|so dem.*|thuc dem|dem|qty|quantity)$/;
const PRICE_HEADING = /^(?:gia|gia nhap.*|gia te.*|don gia.*|gia von.*|unit_cost_(?:vnd|cny))$/;
const GOODS_HEADING = /^(?:stt|sku|ma|ma hang|ma san pham|ma sp|ten|ten hang|ten san pham|ten sp|san pham|bien the)$/;

function plain(text: string): string {
  return text.trim().toLowerCase().normalize("NFD").replace(/\p{M}/gu, "").replaceAll("đ", "d");
}

/** "1.200" and "1,200" are twelve hundred, "5,00" is five. Anything else stays as typed for the staff member to correct. */
export function quantityText(text: string): string {
  const raw = text.trim();
  if (/^\d{1,3}(?:([.,])\d{3})(?:\1\d{3})*$/.test(raw)) return raw.replace(/[.,]/g, "");
  return /^\d+[.,]0{1,2}$/.test(raw) ? raw.replace(/[.,].*$/, "") : raw;
}

/** A price as spreadsheets show it, in the way the receipt form takes it. */
export function priceText(text: string, currency: ReceiptCurrency): string {
  const raw = text.replace(/(?:đ|₫|¥|vnd|cny|rmb|tệ)$/iu, "").replace(/\s/g, "");
  const english = /^\d{1,3}(?:,\d{3})+(\.\d{1,2})?$/.exec(raw);
  const value = english ? raw.replaceAll(",", "") : raw;
  return currency === "VND" ? value.replace(/[.,]0{1,2}$/, "") : value;
}

/**
 * With a heading row the columns are known by name. Without one, the first bare number after the goods is the quantity
 * and the number after it is the price. A figure marked as money before any quantity is a selling price, so it is left out.
 */
export function parsePastedList(text: string): PastedLine[] {
  const rows = text.split(/\r\n|\r|\n/).filter(line => line.trim()).map(line => line.split("\t").map(cell => cell.trim().replace(/^"(.*)"$/, "$1").trim()));
  const heading = rows[0]?.map(plain) ?? [];
  const named = heading.some(cell => GOODS_HEADING.test(cell)) && heading.every(cell => !/^\d/.test(cell));
  const quantityAt = named ? heading.findIndex(cell => QUANTITY_HEADING.test(cell)) : -1;
  const priceAt = named ? heading.findIndex(cell => PRICE_HEADING.test(cell)) : -1;
  return (named ? rows.slice(1) : rows).map(cells => {
    const line = { text: cells.join("\t").trim(), quantity: "", price: "" };
    if (named) return { ...line, quantity: cells[quantityAt] ?? "", price: cells[priceAt] ?? "" };
    const goods = cells.findIndex(cell => cell && !NUMBER.test(cell) && !MONEY.test(cell));
    if (goods < 0) return line;
    for (const cell of cells.slice(goods + 1)) {
      if (!line.quantity) {
        if (NUMBER.test(cell)) line.quantity = cell;
      } else if (NUMBER.test(cell) || MONEY.test(cell)) return { ...line, price: cell };
    }
    return line;
  });
}

/** The line without its bare numbers, to be corrected and looked up again. */
export const goodsWords = (text: string) => text.split("\t").filter(cell => cell && !NUMBER.test(cell) && !MONEY.test(cell)).join(" ") || text;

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

function reviewPrice(text: string, currency: ReceiptCurrency): string | undefined {
  if (!text.trim()) return undefined;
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
    const priceError = columns.price ? reviewPrice(row.price, columns.price.currency) : undefined;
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

/** The camera sees one label many times a second: it counts again only after being out of sight for `gap` ms. */
export function createRepeatGate(gap: number) {
  const seen = new Map<string, number>();
  return (code: string, now: number): boolean => {
    const last = seen.get(code);
    seen.set(code, now);
    return last === undefined || now - last > gap;
  };
}

/** A hand scanner used while the cursor stands in the count box: "6https://shop/q/…" is the count 6, then the next label. */
export function splitScanAfterNumber(text: string): { number: string; scan: string } | undefined {
  const match = /^(\d*?)(https?:\/\/\S+|[a-z][a-z0-9]*(?:-[a-z0-9]+)+)$/i.exec(text.trim());
  return match ? { number: match[1], scan: match[2] } : undefined;
}
