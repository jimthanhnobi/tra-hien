import assert from "node:assert/strict";
import test from "node:test";
import { renderToStaticMarkup } from "react-dom/server";
import { AdminApi, ApiError } from "../src/lib/api";
import {
  STAFF_PASSWORD_MAX_LENGTH,
  STAFF_PASSWORD_MIN_LENGTH,
  STAFF_ROLES,
  STAFF_ROLE_META,
  StaffApi,
  buildPatchStaffRequest,
  getEffectivePermissions,
  getStaffPermissionLabel,
  getStaffRoleLabel,
  isStaffRole,
  isValidUuid,
  staffDetailKey,
  staffListKey,
  staffRootKey,
  validateStaffPassword
} from "../src/lib/staff-api";
import { StaffScreen } from "../src/components/staff/staff-screen";

const NativeRequest = globalThis.Request;
globalThis.Request = class extends NativeRequest {
  constructor(input: RequestInfo | URL, init?: RequestInit) {
    super(
      typeof input === "string"
        ? new URL(input, "https://admin.example.invalid")
        : input,
      init
    );
  }
};

function mockStaffApi(
  reply: (request: Request) => Response | Promise<Response>
) {
  const requests: Request[] = [];
  const admin = new AdminApi((async (request: Request) => {
    requests.push(request);
    if (new URL(request.url).pathname === "/api/v1/admin/auth/csrf") {
      return Response.json({ token: "csrf-staff-unit" });
    }
    return reply(request);
  }) as typeof fetch);
  return { staffApi: new StaffApi(admin), requests };
}

test("BR-IAM-01 validateStaffPassword enforces all 5 rules and length boundaries", () => {
  const empty = validateStaffPassword("");
  assert.equal(empty.valid, false);
  assert.equal(empty.minLength, false);
  assert.equal(empty.maxLength, true);
  assert.equal(empty.hasUppercase, false);
  assert.equal(empty.hasLowercase, false);
  assert.equal(empty.hasDigit, false);
  assert.equal(empty.hasNonAlphanumeric, false);

  // Boundary: 11 chars fails minLength even with all 4 character classes
  const eleven = validateStaffPassword("Aa1!aaaaaaa");
  assert.equal(eleven.minLength, false);
  assert.equal(eleven.valid, false);

  // Boundary: exact 12 chars passes
  const twelve = validateStaffPassword("Aa1!aaaaaaaa");
  assert.equal(twelve.minLength, true);
  assert.equal(twelve.maxLength, true);
  assert.equal(twelve.hasUppercase, true);
  assert.equal(twelve.hasLowercase, true);
  assert.equal(twelve.hasDigit, true);
  assert.equal(twelve.hasNonAlphanumeric, true);
  assert.equal(twelve.valid, true);
  assert.equal("Aa1!aaaaaaaa".length, STAFF_PASSWORD_MIN_LENGTH);

  // Missing individual character classes
  assert.equal(validateStaffPassword("aa1!aaaaaaaa").hasUppercase, false);
  assert.equal(validateStaffPassword("aa1!aaaaaaaa").valid, false);

  assert.equal(validateStaffPassword("AA1!AAAAAAAA").hasLowercase, false);
  assert.equal(validateStaffPassword("AA1!AAAAAAAA").valid, false);

  assert.equal(validateStaffPassword("Aa!!aaaaaaaa").hasDigit, false);
  assert.equal(validateStaffPassword("Aa!!aaaaaaaa").valid, false);

  assert.equal(validateStaffPassword("Aa11aaaaaaaa").hasNonAlphanumeric, false);
  assert.equal(validateStaffPassword("Aa11aaaaaaaa").valid, false);

  // Boundary: exact 1024 chars passes; 1025 chars fails
  const maxValid = `Aa1!${"b".repeat(STAFF_PASSWORD_MAX_LENGTH - 4)}`;
  assert.equal(maxValid.length, STAFF_PASSWORD_MAX_LENGTH);
  assert.equal(validateStaffPassword(maxValid).valid, true);

  const tooLong = `${maxValid}c`;
  assert.equal(tooLong.length, STAFF_PASSWORD_MAX_LENGTH + 1);
  assert.equal(validateStaffPassword(tooLong).maxLength, false);
  assert.equal(validateStaffPassword(tooLong).valid, false);
});

test("buildPatchStaffRequest always populates all 5 PatchStaffRequest keys with null defaults", () => {
  const toggleOnly = buildPatchStaffRequest("rv-1", { isActive: false });
  assert.deepEqual(toggleOnly, {
    rowVersion: "rv-1",
    isActive: false,
    locked: null,
    roles: null,
    newPassword: null
  });
  assert.deepEqual(Object.keys(toggleOnly).sort(), [
    "isActive",
    "locked",
    "newPassword",
    "roles",
    "rowVersion"
  ]);

  const sourceRoles = ["sales", "content"];
  const rolePatch = buildPatchStaffRequest("rv-2", { roles: sourceRoles });
  sourceRoles.push("owner");
  assert.deepEqual(rolePatch, {
    rowVersion: "rv-2",
    isActive: null,
    locked: null,
    roles: ["sales", "content"],
    newPassword: null
  });

  const lockPatch = buildPatchStaffRequest("rv-3", { locked: true });
  assert.deepEqual(lockPatch, {
    rowVersion: "rv-3",
    isActive: null,
    locked: true,
    roles: null,
    newPassword: null
  });

  const resetPatch = buildPatchStaffRequest("rv-4", {
    newPassword: "TempPassword!2026"
  });
  assert.deepEqual(resetPatch, {
    rowVersion: "rv-4",
    isActive: null,
    locked: null,
    roles: null,
    newPassword: "TempPassword!2026"
  });
});

test("UUID validation and StaffApi guard invalid IDs before network requests", async () => {
  const validId = "00000000-0000-7000-8000-000000000101";
  assert.equal(isValidUuid(validId), true);
  assert.equal(isValidUuid(validId.toUpperCase()), true);
  assert.equal(isValidUuid(""), false);
  assert.equal(isValidUuid("not-a-uuid"), false);
  assert.equal(isValidUuid("../auth/me"), false);
  assert.equal(isValidUuid(`${validId}x`), false);

  const { staffApi, requests } = mockStaffApi(() =>
    Response.json({
      id: validId,
      email: "staff@example.invalid",
      displayName: "Nhân viên",
      isActive: true,
      mustChangePassword: false,
      totpEnabled: false,
      roles: ["sales"],
      permissions: ["orders.read"],
      rowVersion: "rv-1"
    })
  );

  await assert.rejects(
    staffApi.get("bad-id"),
    (error: unknown) =>
      error instanceof ApiError &&
      error.status === 400 &&
      error.code === "validation_failed"
  );
  await assert.rejects(
    staffApi.patch("../escape", buildPatchStaffRequest("rv-1", { locked: true })),
    (error: unknown) =>
      error instanceof ApiError &&
      error.status === 400 &&
      error.code === "validation_failed"
  );
  assert.equal(requests.length, 0);

  await staffApi.get(validId);
  await staffApi.patch(validId, buildPatchStaffRequest("rv-1", { locked: true }));
  assert.equal(requests.length, 3); // GET + CSRF + PATCH
  assert.equal(requests[0].method, "GET");
  assert.equal(
    new URL(requests[0].url).pathname,
    `/api/v1/admin/staff/${validId}`
  );
  assert.equal(requests[2].method, "PATCH");
  assert.equal(requests[2].headers.get("X-CSRF-TOKEN"), "csrf-staff-unit");
  assert.deepEqual(await requests[2].json(), {
    rowVersion: "rv-1",
    isActive: null,
    locked: true,
    roles: null,
    newPassword: null
  });
});

test("ApiError maps last_active_owner to exact Vietnamese message", () => {
  const err = new ApiError(409, { code: "last_active_owner" });
  assert.equal(err.status, 409);
  assert.equal(err.code, "last_active_owner");
  assert.equal(
    err.message,
    "Không thể tắt hoạt động, khóa hoặc gỡ vai trò của chủ shop hoạt động cuối cùng."
  );
});

test("Role metadata strictly matches backend StaffPermissions.ByRole without invented roles", () => {
  assert.deepEqual(STAFF_ROLES, ["owner", "sales", "content"]);
  assert.equal(isStaffRole("owner"), true);
  assert.equal(isStaffRole("sales"), true);
  assert.equal(isStaffRole("content"), true);
  assert.equal(isStaffRole("manager"), false);
  assert.equal(isStaffRole("warehouse"), false);
  assert.equal(isStaffRole("accountant"), false);

  assert.equal(getStaffRoleLabel("owner"), "Chủ shop");
  assert.equal(getStaffRoleLabel("sales"), "Bán hàng & Kho");
  assert.equal(getStaffRoleLabel("content"), "Nội dung & SEO");
  assert.equal(getStaffRoleLabel("unknown_role"), "unknown_role");

  assert.equal(STAFF_ROLE_META.owner.permissions.length, 28);
  assert.equal(STAFF_ROLE_META.sales.permissions.length, 11);
  assert.equal(STAFF_ROLE_META.content.permissions.length, 6);

  const combined = getEffectivePermissions(["sales", "content", "unknown"]);
  // 11 + 6 minus 2 overlap (catalog.read, inventory.read) = 15 unique permissions
  assert.equal(combined.length, 15);
  assert.equal(combined.includes("catalog.read"), true);
  assert.equal(combined.includes("content.publish"), true);
  assert.equal(combined.includes("orders.write"), true);
  assert.equal(combined.includes("staff.manage"), false);
  assert.equal(getStaffPermissionLabel("staff.manage"), "Quản lý tài khoản & phân quyền nhân viên");

  assert.deepEqual(staffRootKey, ["staff-admin"]);
  assert.deepEqual(staffListKey(2, 20), ["staff-admin", "list", 2, 20]);
  assert.deepEqual(staffDetailKey("abc"), ["staff-admin", "detail", "abc"]);
});

test("StaffScreen renders 403 SSR-safely when staff.manage permission is absent", () => {
  const html = renderToStaticMarkup(
    <StaffScreen
      user={{
        id: "00000000-0000-7000-8000-000000000102",
        email: "sales@example.invalid",
        displayName: "Nhân viên bán hàng",
        isActive: true,
        mustChangePassword: false,
        totpEnabled: false,
        roles: ["sales"],
        permissions: ["orders.read", "orders.write"],
        rowVersion: "secret-rv-do-not-render"
      }}
    />
  );
  assert.match(html, /403/);
  assert.match(html, /Bạn chưa có quyền truy cập/);
  assert.equal(html.includes("secret-rv-do-not-render"), false);
});
