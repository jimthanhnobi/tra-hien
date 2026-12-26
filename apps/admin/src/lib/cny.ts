/**
 * Yuan prices (BR-INV-15). The server decides every đồng cost; the screen repeats the same sum on whole numbers
 * (hundredths of a yuan × hundredths of a đồng) only to show it while typing, so binary fractions never appear.
 */
export type ReceiptCurrency = "VND" | "CNY";

const MAX_CNY_HUNDREDTHS = 999_999_999;
const MIN_RATE = 1_000;
const MAX_RATE = 10_000;
/** A rate this far from the last one is worth a second look; it is never refused. */
const RATE_WARNING_PERCENT = 5;

const decimalFormat = new Intl.NumberFormat("vi-VN", { maximumFractionDigits: 2 });

/** "3650,5", "3.650,5", "3650.5" and "3.650" as Vietnamese people type them, in hundredths. Null when it is not such a number. */
export function parseHundredths(value: string): number | null {
  const raw = value.trim();
  let match: RegExpExecArray | null;
  // Groups of three never start with a zero, so "0.500" is a slip, not five hundred.
  if (/^(?:\d+|[1-9]\d{0,2}(?:\.\d{3})+)(?:,\d{1,2})?$/.test(raw)) {
    match = /^([\d.]+)(?:,(\d{1,2}))?$/.exec(raw);
  } else {
    match = /^(\d+)\.(\d{1,2})$/.exec(raw);
  }
  if (!match) return null;
  const hundredths = Number(match[1].replaceAll(".", "") + (match[2] ?? "").padEnd(2, "0"));
  return Number.isSafeInteger(hundredths) ? hundredths : null;
}

export function parseCny(value: string): number {
  const hundredths = parseHundredths(value);
  if (hundredths === null || hundredths > MAX_CNY_HUNDREDTHS) {
    throw new Error("Nhập giá tệ, tối đa 2 số lẻ. Ví dụ: 128,5.");
  }
  return hundredths / 100;
}

export function parseRate(value: string): number {
  const hundredths = parseHundredths(value);
  if (hundredths === null) throw new Error("Nhập số đồng cho 1 tệ, tối đa 2 số lẻ. Ví dụ: 3650,5.");
  if (hundredths < MIN_RATE * 100 || hundredths > MAX_RATE * 100) {
    throw new Error("Tỷ giá phải từ 1.000 đến 10.000 đồng cho 1 tệ. Kiểm tra lại có gõ thiếu hay thừa số không.");
  }
  return hundredths / 100;
}

/** Đồng cost of one piece while typing; null until both numbers make sense. */
export function cnyToVnd(cny: string, rate: string): number | null {
  const price = parseHundredths(cny);
  const exchange = parseHundredths(rate);
  if (price === null || exchange === null || price > MAX_CNY_HUNDREDTHS) return null;
  return Number((BigInt(price) * BigInt(exchange) + BigInt(5_000)) / BigInt(10_000));
}

/** The same sum, but only at a rate the server would take: a mistyped rate must not leave a believable đồng price. */
export function cnyToVndAtValidRate(cny: string, rate: string): number | null {
  try {
    parseRate(rate);
  } catch {
    return null;
  }
  return cnyToVnd(cny, rate);
}

/** For an input box: 3650.5 → "3650,5". */
export function decimalText(value: number | string | null | undefined): string {
  return value === null || value === undefined || value === "" ? "" : String(Number(value)).replace(".", ",");
}

export function formatRate(value: number | string | null | undefined): string {
  return value === null || value === undefined || value === "" ? "—" : decimalFormat.format(Number(value));
}

export function formatCny(value: number | string | null | undefined): string {
  return value === null || value === undefined || value === "" ? "—" : `${decimalFormat.format(Number(value))} tệ`;
}

export function rateWarning(rate: string, last: number | null | undefined): string | null {
  const hundredths = parseHundredths(rate);
  if (hundredths === null || !last) return null;
  const percent = (hundredths / 100 / last - 1) * 100;
  if (Math.abs(percent) < RATE_WARNING_PERCENT) return null;
  return `${percent > 0 ? "Cao" : "Thấp"} hơn lần trước ${decimalFormat.format(Math.round(Math.abs(percent) * 10) / 10)}% (lần trước ${formatRate(last)}). Nếu đúng thì cứ lưu.`;
}
