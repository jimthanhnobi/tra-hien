import type { components } from "@teapremium/api-client";
import { isUpstreamOutage, serverStoreFetch } from "@/lib/server-api";

type StoreQrTarget = components["schemas"]["StoreQrTarget"];

export const PRODUCT_QR_ROBOTS = "noindex, nofollow";
/** 22 base64url characters: the variant id. The API checks that it is a real one. */
const LABEL_PATH = /^\/q\/([A-Za-z0-9_-]{22})\/?$/;

export type ProductQrResult = { kind: "found"; path: string } | { kind: "missing" } | { kind: "unavailable" };

export function isProductQrPath(pathname: string): boolean {
  return pathname.startsWith("/q/");
}

/** Where the label at this path leads. Asked again on every scan, so a sold, moved or hidden product is never stale. */
export async function resolveProductQr(pathname: string): Promise<ProductQrResult> {
  const code = LABEL_PATH.exec(pathname)?.[1];
  if (!code) return { kind: "missing" };
  const res = await serverStoreFetch<StoreQrTarget>(`/api/v1/store/qr/${code}`, { cache: "no-store" });
  if (isUpstreamOutage(res)) return { kind: "unavailable" };
  if (!res.data?.slug) return { kind: "missing" };
  const variant = res.data.sku ? `?${new URLSearchParams({ "bien-the": res.data.sku })}` : "";
  return { kind: "found", path: `/san-pham/${encodeURIComponent(res.data.slug)}${variant}` };
}
