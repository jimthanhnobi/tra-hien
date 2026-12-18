import { isUuid } from "./inventory-forms";

export const adjustmentQrPath = "/inventory/adjustments";
export const maxInventoryQrLength = 512;

export interface InventoryQrTarget {
  productId: string;
  variantId: string;
}

export function inventoryQrTarget(productId: unknown, variantId: unknown): InventoryQrTarget | undefined {
  if (typeof productId !== "string" || !isUuid(productId) || typeof variantId !== "string" || !isUuid(variantId)) {
    return undefined;
  }
  return { productId: productId.toLowerCase(), variantId: variantId.toLowerCase() };
}

export function inventoryQrHref(target: InventoryQrTarget): string {
  return `${adjustmentQrPath}?${new URLSearchParams({ productId: target.productId, variantId: target.variantId })}`;
}

export function parseInventoryQr(value: string, origin: string): InventoryQrTarget | undefined {
  const input = value.trim();
  if (input.length > maxInventoryQrLength || !/^(https?:\/\/|\/inventory\/adjustments\?)/i.test(input)) return undefined;
  try {
    const url = new URL(input, origin);
    if (url.origin !== origin || url.pathname !== adjustmentQrPath || url.username || url.password || url.hash) return undefined;
    const keys = [...url.searchParams.keys()];
    if (keys.length !== 2) return undefined;
    return inventoryQrTarget(url.searchParams.get("productId"), url.searchParams.get("variantId"));
  } catch {
    return undefined;
  }
}

export function parseInventoryQrReturn(value: unknown): InventoryQrTarget | undefined {
  if (typeof value !== "string" || !value.startsWith(`${adjustmentQrPath}?`)) return undefined;
  return parseInventoryQr(value, "https://admin.invalid");
}

export function inventoryQrAuthHref(path: string, target?: InventoryQrTarget): string {
  return target ? `${path}?${new URLSearchParams({ returnTo: inventoryQrHref(target) })}` : path;
}

export function inventoryQrAtLocation(location: Location): InventoryQrTarget | undefined {
  if (location.pathname === adjustmentQrPath) return parseInventoryQr(location.href, location.origin);
  if (["/login", "/change-password", "/totp-setup"].includes(location.pathname)) {
    const values = new URLSearchParams(location.search).getAll("returnTo");
    return values.length === 1 ? parseInventoryQrReturn(values[0]) : undefined;
  }
  return undefined;
}
