import assert from "node:assert/strict";
import test from "node:test";
import { renderToStaticMarkup } from "react-dom/server";
import { AdminApi } from "../src/lib/api";
import {
  SettingsApi,
  buildSiteValues,
  normalizeSiteDraft,
  siteDraftFrom,
  validateSiteDraft,
  type SettingsGroup
} from "../src/lib/settings-api";
import { SettingsScreen } from "../src/components/settings/settings-screen";

const NativeRequest = globalThis.Request;
globalThis.Request = class extends NativeRequest {
  constructor(input: RequestInfo | URL, init?: RequestInit) {
    super(typeof input === "string" ? new URL(input, "https://admin.example.invalid") : input, init);
  }
};

const version = "a".repeat(64);
const group: SettingsGroup = {
  group: "site",
  version,
  values: { "site.name": "Trà Tâm Giao", "site.hotline": "0909 123 456", "site.address": null }
};
const saved = siteDraftFrom(group);

test("site settings: unset and cleared values read as empty text", () => {
  assert.deepEqual(saved, {
    name: "Trà Tâm Giao", hotline: "0909 123 456", address: "", openingHours: "", zaloUrl: "", facebookUrl: ""
  });
});

test("site settings: Zalo numbers and links without https:// are completed", () => {
  const draft = normalizeSiteDraft({
    ...saved, hotline: "  0909   123 456 ", zaloUrl: "0909 123 456", facebookUrl: "facebook.com/tratamgiao"
  });
  assert.equal(draft.hotline, "0909 123 456");
  assert.equal(draft.zaloUrl, "https://zalo.me/0909123456");
  assert.equal(draft.facebookUrl, "https://facebook.com/tratamgiao");
  assert.deepEqual(validateSiteDraft(draft, saved), {});
});

test("site settings: rejects bad phone, unsafe links, and removing the shop name", () => {
  const errors = validateSiteDraft(normalizeSiteDraft({
    ...saved, name: " ", hotline: "12345", zaloUrl: "javascript:alert(1)", facebookUrl: "http://facebook.com/x"
  }), saved);
  assert.deepEqual(Object.keys(errors).sort(), ["facebookUrl", "hotline", "name", "zaloUrl"]);
});

test("site settings: sends only changed keys with version and CSRF, null for a cleared field", async () => {
  const requests: Request[] = [];
  const admin = new AdminApi((async (request: Request) => {
    requests.push(request);
    return Response.json(new URL(request.url).pathname.endsWith("/csrf") ? { token: "csrf-settings" } : group);
  }) as typeof fetch);
  const values = buildSiteValues({ ...saved, hotline: "", address: "Số 1 Đường Mẫu" }, saved);
  assert.deepEqual(values, { "site.hotline": null, "site.address": "Số 1 Đường Mẫu" });
  await new SettingsApi(admin).putSite(version, values);
  const put = requests.at(-1)!;
  assert.equal(put.method, "PUT");
  assert.equal(new URL(put.url).pathname, "/api/v1/admin/settings/site");
  assert.equal(put.headers.get("x-csrf-token"), "csrf-settings");
  assert.deepEqual(await put.json(), { version, values });
});

test("SettingsScreen renders 403 without settings.write", () => {
  const html = renderToStaticMarkup(
    <SettingsScreen
      user={{
        id: "00000000-0000-7000-8000-000000000102", email: "content@example.invalid", displayName: "Nội dung",
        isActive: true, mustChangePassword: false, totpEnabled: false, roles: ["content"],
        permissions: ["content.write"], rowVersion: "rv"
      }}
    />
  );
  assert.match(html, /403/);
});
