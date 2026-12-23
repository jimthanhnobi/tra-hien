import type { components } from "@teapremium/api-client";
import { AdminApi, ApiError } from "./api";

type Schemas = components["schemas"];
export type SettingsGroup = Schemas["SettingsGroup"];
export type SettingsValue = Schemas["SettingsJsonValue"];

export const settingsKey = (group: string) => ["settings", group] as const;

export class SettingsApi {
  constructor(private readonly admin: AdminApi) {}

  async get(group: string, signal?: AbortSignal): Promise<SettingsGroup> {
    const { data } = await this.admin.client.GET("/api/v1/admin/settings/{group}", {
      params: { path: { group } },
      signal
    });
    if (!data) throw new ApiError(500, {});
    return data;
  }

  /** Sends only the keys that changed; the version makes a concurrent edit fail instead of being overwritten. */
  async put(group: string, version: string, values: Record<string, SettingsValue>): Promise<SettingsGroup> {
    const { data } = await this.admin.client.PUT("/api/v1/admin/settings/{group}", {
      params: { path: { group } },
      body: { version, values }
    });
    if (!data) throw new ApiError(500, {});
    return data;
  }
}
