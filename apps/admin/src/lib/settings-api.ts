import type { components } from "@teapremium/api-client";
import { AdminApi, ApiError } from "./api";

type Schemas = components["schemas"];

export type SettingsGroup = Schemas["SettingsGroup"];

export const siteSettingsKey = ["settings", "site"] as const;

/** Shop details shown to customers. Keys match backend `SettingsCatalog` (`site.*`). */
export const SITE_FIELDS = [
  "name",
  "hotline",
  "address",
  "openingHours",
  "zaloUrl",
  "facebookUrl"
] as const;
export type SiteField = (typeof SITE_FIELDS)[number];
export type SiteDraft = Record<SiteField, string>;

const SITE_KEYS: Readonly<Record<SiteField, string>> = {
  name: "site.name",
  hotline: "site.hotline",
  address: "site.address",
  openingHours: "site.opening_hours",
  zaloUrl: "site.zalo_url",
  facebookUrl: "site.facebook_url"
};

export function siteDraftFrom(group: SettingsGroup): SiteDraft {
  const values = group.values as Record<string, unknown>;
  const read = (field: SiteField) => {
    const value = values[SITE_KEYS[field]];
    return typeof value === "string" ? value : "";
  };
  return {
    name: read("name"),
    hotline: read("hotline"),
    address: read("address"),
    openingHours: read("openingHours"),
    zaloUrl: read("zaloUrl"),
    facebookUrl: read("facebookUrl")
  };
}

function isPhone(value: string): boolean {
  if (!/^\+?[\d\s.\-()]+$/.test(value)) return false;
  const digits = value.replace(/\D/g, "").length;
  return digits >= 8 && digits <= 15;
}

/** Accepts what the Owner naturally types: a Zalo phone number, or a link without `https://`. */
export function normalizeSiteDraft(draft: SiteDraft): SiteDraft {
  const clean = (value: string) => value.replace(/\s+/g, " ").trim();
  const link = (value: string) => {
    const text = value.trim();
    return text && !/^[a-z][a-z\d+.-]*:/i.test(text) ? `https://${text}` : text;
  };
  const zalo = draft.zaloUrl.trim();
  return {
    name: clean(draft.name),
    hotline: clean(draft.hotline),
    address: clean(draft.address),
    openingHours: clean(draft.openingHours),
    zaloUrl: isPhone(zalo) ? `https://zalo.me/${zalo.replace(/\D/g, "")}` : link(zalo),
    facebookUrl: link(draft.facebookUrl)
  };
}

function isHttpsUrl(value: string): boolean {
  try {
    const url = new URL(value);
    return url.protocol === "https:" && url.hostname.includes(".") && !url.username && !url.password;
  } catch {
    return false;
  }
}

/** Expects a normalized draft; `saved` is needed because a shop name cannot be removed once set. */
export function validateSiteDraft(
  draft: SiteDraft,
  saved: SiteDraft
): Partial<Record<SiteField, string>> {
  const errors: Partial<Record<SiteField, string>> = {};
  if (!draft.name && saved.name) errors.name = "Tên cửa hàng không được để trống.";
  if (draft.hotline && !isPhone(draft.hotline)) {
    errors.hotline = "Số điện thoại cần từ 8 đến 15 chữ số, ví dụ 0912 345 678.";
  }
  if (draft.zaloUrl && !isHttpsUrl(draft.zaloUrl)) {
    errors.zaloUrl = "Nhập số Zalo hoặc đường dẫn bắt đầu bằng https://.";
  }
  if (draft.facebookUrl && !isHttpsUrl(draft.facebookUrl)) {
    errors.facebookUrl = "Nhập đường dẫn trang Facebook bắt đầu bằng https://.";
  }
  return errors;
}

/** Only changed fields are sent; a cleared optional field is sent as null so it leaves the website. */
export function buildSiteValues(
  draft: SiteDraft,
  saved: SiteDraft
): Record<string, string | null> {
  const values: Record<string, string | null> = {};
  for (const field of SITE_FIELDS) {
    if (draft[field] !== saved[field]) values[SITE_KEYS[field]] = draft[field] || null;
  }
  return values;
}

export class SettingsApi {
  constructor(private readonly admin: AdminApi) {}

  async getSite(signal?: AbortSignal): Promise<SettingsGroup> {
    const { data } = await this.admin.client.GET("/api/v1/admin/settings/{group}", {
      params: { path: { group: "site" } },
      signal
    });
    if (!data) throw new ApiError(502, {});
    return data;
  }

  async putSite(version: string, values: Record<string, string | null>): Promise<SettingsGroup> {
    const { data } = await this.admin.client.PUT("/api/v1/admin/settings/{group}", {
      params: { path: { group: "site" } },
      body: { version, values }
    });
    if (!data) throw new ApiError(502, {});
    return data;
  }
}
