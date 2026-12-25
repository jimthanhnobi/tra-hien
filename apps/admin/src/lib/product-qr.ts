import { parseInventoryQr } from "./inventory-qr";
import { isUuid } from "./inventory-forms";

/**
 * Every variant has one QR code: https://<shop>/q/<code>, where <code> is the variant id in base64url (BR-CAT-16).
 * A customer's camera opens the product page; a scanner inside Admin reads the variant from the same label.
 * The server writes the address (ProductsApi.labels), because Admin does not know the shop's address.
 */
export interface ProductQrTarget {
  variantId: string;
  /** Only in labels printed before 25/12/2026, which opened the adjustment page. */
  productId?: string;
}

export const maxScanLength = 512;
const LABEL_ADDRESS = /^(?:https?:\/\/)?[a-z0-9.-]+(?::\d{1,5})?\/q\/([\w-]{22})\/?(?:[?#]\S*)?$/i;

export function encodeVariantCode(variantId: string): string {
  if (!isUuid(variantId)) throw new Error("variantId");
  const bytes = variantId.replaceAll("-", "").match(/../g)!.map(hex => parseInt(hex, 16));
  return btoa(String.fromCharCode(...bytes)).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/, "");
}

export function decodeVariantCode(code: string): string | undefined {
  if (!/^[\w-]{22}$/.test(code)) return undefined;
  const hex = Array.from(atob(code.replaceAll("-", "+").replaceAll("_", "/")), char => char.charCodeAt(0).toString(16).padStart(2, "0")).join("");
  const id = hex.replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/, "$1-$2-$3-$4-$5");
  return isUuid(id) && !/^[0-]+$/.test(id) && encodeVariantCode(id) === code ? id : undefined;
}

/**
 * Reads the current label and the old one. The shop's host is not compared: the server still has to know the variant,
 * and labels must survive a change of domain. Never open the scanned address itself.
 */
export function parseProductQr(value: string, adminOrigin: string): ProductQrTarget | undefined {
  const input = value.trim();
  if (input.length > maxScanLength) return undefined;
  const code = LABEL_ADDRESS.exec(input)?.[1];
  if (!code) return parseInventoryQr(input, adminOrigin);
  const variantId = decodeVariantCode(code);
  return variantId ? { variantId } : undefined;
}

export type ScanReading =
  | { kind: "qr"; target: ProductQrTarget }
  /** A SKU or a name: ask InventoryApi.lookup. */
  | { kind: "text"; text: string }
  /** An address that is not one of the shop's labels. */
  | { kind: "foreign" }
  /** The Vietnamese keyboard changed what the hand scanner typed. */
  | { kind: "typing" }
  | { kind: "empty" };

/** What came from the camera, a hand scanner or the keyboard. */
export function readScan(value: string, adminOrigin: string): ScanReading {
  const text = value.trim();
  if (!text) return { kind: "empty" };
  const target = parseProductQr(text, adminOrigin);
  if (target) return { kind: "qr", target };
  if (/^h\S{2,6}:\/\/|\/q\/|\/inventory\/adjustments\?/iu.test(text)) return /[^\x20-\x7e]/.test(text) ? { kind: "typing" } : { kind: "foreign" };
  return { kind: "text", text };
}

export const scanProblems = {
  foreign: "Mã không hợp lệ. Hãy quét tem QR sản phẩm của shop.",
  typing: "Bộ gõ tiếng Việt đang bật nên máy quét gõ sai chữ. Hãy chuyển sang gõ tiếng Anh rồi quét lại."
} as const;
