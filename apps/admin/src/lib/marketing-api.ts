import type { components } from "@teapremium/api-client";
import { AdminApi, ApiError } from "./api";

type Schemas = components["schemas"];
export type TrackingLinkView = Schemas["TrackingLinkView"];
export type TrackingLinkPage = Schemas["TrackingLinkPage"];
export type CreateTrackingLinkRequest = Schemas["CreateTrackingLinkRequest"];
export type UpdateTrackingLinkRequest = Schemas["UpdateTrackingLinkRequest"];

export const TRACKING_CHANNELS = [
  { value: "zalo_personal", label: "Zalo cá nhân" },
  { value: "zalo_oa", label: "Zalo OA" },
  { value: "facebook", label: "Facebook" },
  { value: "google_ads", label: "Google Ads" },
  { value: "sms", label: "SMS" },
  { value: "email", label: "Email" },
  { value: "offline", label: "Tại cửa hàng / QR in" },
  { value: "other", label: "Khác" }
] as const;

export type TrackingChannel = (typeof TRACKING_CHANNELS)[number]["value"];

const CHANNEL_LABELS: Record<string, string> = Object.fromEntries(
  TRACKING_CHANNELS.map(item => [item.value, item.label])
);

export function trackingChannelLabel(channel: string | null | undefined): string {
  if (!channel) return "Chưa gắn kênh";
  return CHANNEL_LABELS[channel] ?? channel;
}

export function isValidTrackingCodeFormat(code: string): boolean {
  return /^[A-Za-z0-9]{6,12}$/.test(code);
}

export function isValidInternalTargetPath(targetPath: string): boolean {
  const trimmed = targetPath.trim();
  if (!trimmed || trimmed.length > 500 || !trimmed.startsWith("/") || trimmed.startsWith("//")) {
    return false;
  }
  if (trimmed.includes("\\") || /[\u0000-\u001F\u007F\s]/.test(trimmed)) {
    return false;
  }
  const pathOnly = trimmed.split(/[?#]/, 1)[0] ?? "";
  for (const segment of pathOnly.split("/").filter(Boolean)) {
    if (segment === "." || segment === "..") return false;
  }
  return true;
}

export interface TrackingLinkFormValues {
  targetPath: string;
  channel: string;
  label: string;
  code: string;
  expiresAt: string;
}

export function validateTrackingLinkForm(
  values: TrackingLinkFormValues,
  mode: "create" | "edit"
): { ok: true } | { ok: false; errors: Partial<Record<keyof TrackingLinkFormValues, string>> } {
  const errors: Partial<Record<keyof TrackingLinkFormValues, string>> = {};
  const trimmedPath = values.targetPath.trim();
  if (!isValidInternalTargetPath(trimmedPath)) {
    errors.targetPath = "Đường dẫn đích phải là đường dẫn nội bộ hợp lệ bắt đầu bằng '/' (ví dụ /san-pham/am-tu-sa).";
  }

  const trimmedChannel = values.channel.trim();
  if (trimmedChannel && !(trimmedChannel in CHANNEL_LABELS)) {
    errors.channel = "Kênh theo dõi không hợp lệ.";
  }

  const trimmedLabel = values.label.trim();
  if (trimmedLabel.length > 160) {
    errors.label = "Nhãn mô tả tối đa 160 ký tự.";
  }

  if (mode === "create") {
    const trimmedCode = values.code.trim();
    if (trimmedCode && !isValidTrackingCodeFormat(trimmedCode)) {
      errors.code = "Mã tùy chọn phải gồm 6–12 ký tự chữ hoặc số (A-Z, a-z, 0-9).";
    }
  }

  const trimmedExpires = values.expiresAt.trim();
  if (trimmedExpires) {
    const parsed = Date.parse(trimmedExpires);
    if (Number.isNaN(parsed)) {
      errors.expiresAt = "Thời điểm hết hạn không hợp lệ.";
    } else if (mode === "create" && parsed <= Date.now()) {
      errors.expiresAt = "Thời điểm hết hạn phải lớn hơn thời điểm hiện tại.";
    }
  }

  return Object.keys(errors).length === 0 ? { ok: true } : { ok: false, errors };
}

export function resolveStorePublicBaseUrl(): string {
  const configured = process.env.NEXT_PUBLIC_STORE_URL?.trim();
  if (configured) {
    try {
      const parsed = new URL(configured);
      if (parsed.protocol === "http:" || parsed.protocol === "https:") {
        return parsed.origin + parsed.pathname.replace(/\/+$/, "");
      }
    } catch {
      // Fall back to canonical default below.
    }
  }
  return "https://shop.trahien.vn";
}

export function buildTrackingLinkUrl(code: string, storeBaseUrl?: string): string {
  const base = (storeBaseUrl ?? resolveStorePublicBaseUrl()).replace(/\/+$/, "");
  return `${base}/r/${encodeURIComponent(code)}`;
}

export function formatVietnamDateTime(iso: string | null | undefined): string {
  if (!iso) return "—";
  const parsed = new Date(iso);
  if (Number.isNaN(parsed.getTime())) return "—";
  return new Intl.DateTimeFormat("vi-VN", {
    timeZone: "Asia/Ho_Chi_Minh",
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false
  }).format(parsed);
}

// Query keys MUST NOT start with "auth" so AdminRuntime.clearOtherQueries() automatically purges marketing data on logout/401/permission change.
export const marketingQueryKeys = {
  root: ["marketing"] as const,
  trackingLinks: (channel: string, includeExpired: boolean, page: number, pageSize: number) =>
    ["marketing", "tracking-links", channel, includeExpired, page, pageSize] as const
};

function required<T>(data: T | undefined): T {
  if (data === undefined) throw new ApiError(502, {});
  return data;
}

export class MarketingApi {
  private readonly client;

  constructor(admin: AdminApi, readonly actorId: string) {
    this.client = admin.forActor(actorId);
  }

  async listTrackingLinks(
    query: { channel?: string; includeExpired?: boolean; page: number; pageSize: number },
    signal?: AbortSignal
  ): Promise<TrackingLinkPage> {
    const { data } = await this.client.GET("/api/v1/admin/tracking-links", {
      params: { query },
      signal
    });
    return required(data);
  }

  async createTrackingLink(body: CreateTrackingLinkRequest): Promise<TrackingLinkView> {
    const { data } = await this.client.POST("/api/v1/admin/tracking-links", { body });
    return required(data);
  }

  async updateTrackingLink(id: string, body: UpdateTrackingLinkRequest): Promise<TrackingLinkView> {
    const { data } = await this.client.PATCH("/api/v1/admin/tracking-links/{id}", {
      params: { path: { id } },
      body
    });
    return required(data);
  }

  async deleteTrackingLink(id: string): Promise<void> {
    await this.client.DELETE("/api/v1/admin/tracking-links/{id}", {
      params: { path: { id } }
    });
  }
}
