import { expect, test, type Page } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";
import type { Auth } from "../../src/lib/api";
import type { StaffView } from "../../src/lib/staff-api";
import { confirmDialog, getModal } from "./ui-helpers";

const ownerId = "00000000-0000-7000-8000-000000000201";
const salesId = "00000000-0000-7000-8000-000000000202";
const contentId = "00000000-0000-7000-8000-000000000203";
const createdId = "00000000-0000-7000-8000-000000000204";

function makeStaff(overrides: Partial<StaffView> & { id: string; email: string; displayName: string }): StaffView {
  return {
    isActive: true,
    mustChangePassword: false,
    totpEnabled: false,
    roles: ["sales"],
    permissions: ["catalog.read", "orders.read"],
    rowVersion: "rv-init-1",
    ...overrides
  };
}

function makeAuth(user: StaffView): Auth {
  return {
    passwordChangeRequired: false,
    totpRequired: false,
    user
  };
}

const ownerUser = makeStaff({
  id: ownerId,
  email: "owner@example.invalid",
  displayName: "Chủ Shop Trà Tâm Giao",
  totpEnabled: true,
  roles: ["owner"],
  permissions: ["staff.manage", "settings.write", "catalog.read"],
  rowVersion: "rv-owner-1"
});

const salesUser = makeStaff({
  id: salesId,
  email: "sales@example.invalid",
  displayName: "Trần Bán Hàng",
  isActive: true,
  mustChangePassword: true,
  totpEnabled: false,
  roles: ["sales"],
  permissions: ["catalog.read", "orders.read", "orders.write"],
  rowVersion: "rv-sales-1"
});

const contentUser = makeStaff({
  id: contentId,
  email: "content@example.invalid",
  displayName: "Lê Nội Dung",
  isActive: false,
  mustChangePassword: false,
  totpEnabled: true,
  roles: ["content"],
  permissions: ["catalog.read", "content.write"],
  rowVersion: "rv-content-1"
});

interface RecordedWrite {
  method: string;
  path: string;
  csrf: string | undefined;
  body: Record<string, unknown>;
}

async function setupStaffMock(
  page: Page,
  options: {
    actor: StaffView;
    initialStaff: StaffView[];
    extraTotalItems?: number;
    conflictOnPatchIds?: Set<string>;
    lastActiveOwnerIds?: Set<string>;
  }
) {
  const staffList = options.initialStaff.map((s) => ({ ...s, roles: [...s.roles], permissions: [...s.permissions] }));
  const staffGetCalls: string[] = [];
  const writes: RecordedWrite[] = [];
  let csrfSeq = 0;

  await page.route("**/api/v1/admin/**", async (route) => {
    const url = new URL(route.request().url());
    const path = url.pathname.slice("/api/v1/admin/".length);
    const method = route.request().method();

    if (path === "auth/me") {
      return route.fulfill({ json: makeAuth(options.actor) });
    }
    if (path === "auth/csrf") {
      return route.fulfill({ json: { token: `csrf-staff-${++csrfSeq}`, actorId: options.actor.id } });
    }

    if (path === "staff" && method === "GET") {
      staffGetCalls.push(url.search);
      const pageNum = Number(url.searchParams.get("page") ?? "1");
      const pageSize = Number(url.searchParams.get("pageSize") ?? "20");
      const totalItems = options.extraTotalItems ?? staffList.length;
      if (pageNum === 1) {
        return route.fulfill({
          json: {
            items: staffList.slice(0, pageSize),
            page: pageNum,
            pageSize,
            totalItems
          }
        });
      }
      return route.fulfill({
        json: {
          items: [
            makeStaff({
              id: "00000000-0000-7000-8000-000000000299",
              email: "page2@example.invalid",
              displayName: "Nhân Viên Trang Hai",
              roles: ["content"],
              rowVersion: "rv-page2-1"
            })
          ],
          page: pageNum,
          pageSize,
          totalItems
        }
      });
    }

    if (path === "staff" && method === "POST") {
      const body = route.request().postDataJSON() as Record<string, unknown>;
      writes.push({
        method,
        path,
        csrf: route.request().headers()["x-csrf-token"],
        body
      });
      const created = makeStaff({
        id: createdId,
        email: String(body.email),
        displayName: String(body.displayName),
        isActive: true,
        mustChangePassword: true,
        totpEnabled: false,
        roles: (body.roles as string[]) ?? [],
        rowVersion: "rv-created-1"
      });
      staffList.push(created);
      return route.fulfill({ json: created });
    }

    const detailMatch = /^staff\/([0-9a-f-]+)$/i.exec(path);
    if (detailMatch && method === "GET") {
      const targetId = detailMatch[1];
      staffGetCalls.push(`detail:${targetId}`);
      const found = staffList.find((s) => s.id === targetId);
      if (!found) {
        return route.fulfill({ status: 404, json: { code: "not_found" } });
      }
      return route.fulfill({ json: found });
    }

    if (detailMatch && method === "PATCH") {
      const targetId = detailMatch[1];
      const body = route.request().postDataJSON() as Record<string, unknown>;
      writes.push({
        method,
        path,
        csrf: route.request().headers()["x-csrf-token"],
        body
      });
      const found = staffList.find((s) => s.id === targetId);
      if (!found) {
        return route.fulfill({ status: 404, json: { code: "not_found" } });
      }
      if (options.conflictOnPatchIds?.has(targetId)) {
        options.conflictOnPatchIds.delete(targetId);
        found.rowVersion = `${found.rowVersion}-server-fresh`;
        return route.fulfill({
          status: 409,
          json: { code: "concurrency_conflict" }
        });
      }
      if (
        options.lastActiveOwnerIds?.has(targetId) &&
        (body.isActive === false ||
          body.locked === true ||
          (Array.isArray(body.roles) && !body.roles.includes("owner")))
      ) {
        return route.fulfill({
          status: 409,
          json: { code: "last_active_owner" }
        });
      }
      if (typeof body.isActive === "boolean") found.isActive = body.isActive;
      if (Array.isArray(body.roles)) found.roles = body.roles as string[];
      if (typeof body.newPassword === "string") found.mustChangePassword = true;
      found.rowVersion = `${found.rowVersion}-next`;
      return route.fulfill({ json: found });
    }

    throw new Error(`Unexpected admin API route: ${method} ${path}`);
  });

  return { staffGetCalls, writes, staffList };
}

test("User without staff.manage sees 403 and triggers 0 /api/v1/admin/staff requests", async ({
  page
}) => {
  const { staffGetCalls } = await setupStaffMock(page, {
    actor: salesUser,
    initialStaff: [ownerUser, salesUser]
  });

  await page.goto("/staff");
  await expect(page.getByRole("heading", { name: "Bạn chưa có quyền truy cập" })).toBeVisible();
  await expect(page.getByText("403")).toBeVisible();
  expect(staffGetCalls).toEqual([]);
});

test("Owner manages staff: list pagination, create with CSRF, edit roles, reset password, active/lock toggles, 409 conflicts", async ({
  page
}) => {
  const conflictIds = new Set<string>([salesId]);
  const lastOwnerIds = new Set<string>([ownerId]);
  const mock = await setupStaffMock(page, {
    actor: ownerUser,
    initialStaff: [ownerUser, salesUser, contentUser],
    extraTotalItems: 21,
    conflictOnPatchIds: conflictIds,
    lastActiveOwnerIds: lastOwnerIds
  });

  await page.goto("/staff");

  // List renders with BR-IAM-07 notice, STT, self badge, roles & status badges
  const main = page.getByRole("main");
  await expect(page.getByRole("heading", { name: "Nhân viên & Phân quyền" })).toBeVisible();
  await expect(page.getByText("Lưu ý bảo mật tài khoản (BR-IAM-07)")).toBeVisible();
  await expect(main.getByText("Chủ Shop Trà Tâm Giao", { exact: true })).toBeVisible();
  await expect(main.getByText("Bạn", { exact: true })).toBeVisible();
  await expect(main.getByText("Chờ đổi mật khẩu")).toBeVisible();
  await expect(main.getByText("Đã bật 2FA").first()).toBeVisible();
  await expect(main.getByText("Chưa bật 2FA")).toBeVisible();
  await expect(main.getByText("Ngừng hoạt động")).toBeVisible();

  // Never render rowVersion in DOM
  await expect(page.locator("body")).not.toContainText("rv-owner-1");
  await expect(page.locator("body")).not.toContainText("rv-sales-1");

  // Pagination to page 2 preserves continuous STT (21)
  await page.getByRole("button", { name: "Trang sau" }).click();
  await expect(main.getByText("Nhân Viên Trang Hai", { exact: true })).toBeVisible();
  await expect(page.getByRole("cell", { name: "21", exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Trang trước" }).click();
  await expect(main.getByText("Chủ Shop Trà Tâm Giao", { exact: true })).toBeVisible();

  // 1. Create Staff Modal: validates BR-IAM-01 client-side & sends X-CSRF-TOKEN
  await page.getByRole("button", { name: "Thêm nhân viên" }).click();
  const createModal = getModal(page, "Thêm nhân viên mới");
  await expect(createModal).toBeVisible();

  await createModal.getByLabel(/Tên hiển thị/).fill("Phạm Kho Vận");
  await createModal.getByLabel(/Email công việc/).fill("sales-new@example.invalid");
  await createModal.getByLabel(/^Mật khẩu tạm thời/).fill("weak");
  await createModal.getByRole("button", { name: "Tạo tài khoản" }).click();
  await expect(
    createModal.getByText(/chưa đáp ứng đủ 5 tiêu chuẩn bảo mật BR-IAM-01/)
  ).toBeVisible();
  expect(mock.writes).toHaveLength(0);

  // Fill strong BR-IAM-01 password and submit
  const createdSecret = "StrongPass!2026";
  await createModal.getByLabel(/^Mật khẩu tạm thời/).fill(createdSecret);
  await expect(createModal.locator('[data-rule="length"]')).toHaveAttribute("data-satisfied", "true");
  await expect(createModal.locator('[data-rule="special"]')).toHaveAttribute("data-satisfied", "true");
  await createModal.getByRole("button", { name: "Tạo tài khoản" }).click();
  await expect(createModal).toBeHidden();

  expect(mock.writes).toHaveLength(1);
  expect(mock.writes[0].method).toBe("POST");
  expect(mock.writes[0].path).toBe("staff");
  expect(mock.writes[0].csrf).toMatch(/^csrf-staff-\d+$/);
  expect(mock.writes[0].body).toEqual({
    displayName: "Phạm Kho Vận",
    email: "sales-new@example.invalid",
    initialPassword: createdSecret,
    roles: ["sales"]
  });
  await expect(main.getByText("Phạm Kho Vận", { exact: true })).toBeVisible();
  // Password never leaks in DOM or toast
  await expect(page.locator("body")).not.toContainText(createdSecret);

  // Re-opening Create modal shows cleared password input
  await page.getByRole("button", { name: "Thêm nhân viên" }).click();
  const reopenedCreate = getModal(page, "Thêm nhân viên mới");
  await expect(reopenedCreate.getByLabel(/^Mật khẩu tạm thời/)).toHaveValue("");
  await reopenedCreate.getByRole("button", { name: "Hủy" }).click();
  await expect(reopenedCreate).toBeHidden();

  // 2. Edit Roles Modal: triggers 409 concurrency_conflict -> reload -> succeeds with fresh rowVersion
  const salesRow = page.getByRole("row", { name: /Trần Bán Hàng/ });
  await salesRow.getByRole("button", { name: "Phân quyền" }).click();
  const rolesModal = getModal(page, "Phân quyền nhân viên");
  await expect(rolesModal).toBeVisible();
  await expect(rolesModal.getByText("11 quyền")).toBeVisible();
  await rolesModal.getByLabel("Nội dung & SEO").check();
  await expect(rolesModal.getByText("15 quyền")).toBeVisible();
  await rolesModal.getByRole("button", { name: "Lưu phân quyền" }).click();

  // First submit hits 409 concurrency_conflict
  await expect(rolesModal.getByText(/xung đột phiên bản/)).toBeVisible();
  const saveRolesBtn = rolesModal.getByRole("button", { name: "Lưu phân quyền" });
  await expect(saveRolesBtn).toBeDisabled();
  await rolesModal.getByRole("button", { name: "Tải lại bản mới" }).click();
  await expect(saveRolesBtn).toBeEnabled();

  // Re-check content role after reload and save successfully with refreshed rowVersion
  await rolesModal.getByLabel("Nội dung & SEO").check();
  await saveRolesBtn.click();
  await expect(rolesModal).toBeHidden();

  const lastRoleWrite = mock.writes.at(-1)!;
  expect(lastRoleWrite.method).toBe("PATCH");
  expect(lastRoleWrite.path).toBe(`staff/${salesId}`);
  expect(lastRoleWrite.csrf).toMatch(/^csrf-staff-\d+$/);
  expect(lastRoleWrite.body).toEqual({
    rowVersion: "rv-sales-1-server-fresh",
    isActive: null,
    locked: null,
    roles: ["sales", "content"],
    newPassword: null
  });

  // 3. Reset Password Modal: validates BR-IAM-01 + confirm match + BR-IAM-06 warning
  await salesRow.getByRole("button", { name: "Mở thao tác cho Trần Bán Hàng" }).click();
  await page.getByRole("menuitem", { name: "Đặt lại mật khẩu", exact: true }).click();
  const resetModal = getModal(page, "Đặt lại mật khẩu nhân viên");
  await expect(resetModal).toBeVisible();
  await expect(resetModal.getByText(/Thu hồi phiên ngay lập tức \(BR-IAM-06\)/)).toBeVisible();

  await resetModal.getByLabel(/^Mật khẩu tạm thời mới/).fill("short");
  await resetModal.getByLabel(/^Xác nhận mật khẩu tạm thời/).fill("mismatch");
  await resetModal.getByRole("button", { name: "Đặt lại mật khẩu" }).click();
  await expect(resetModal.getByText(/chưa đáp ứng đủ 5 tiêu chuẩn/)).toBeVisible();
  await expect(resetModal.getByText("Mật khẩu xác nhận chưa khớp.")).toBeVisible();

  const resetSecret = "ResetPass!2026";
  await resetModal.getByLabel(/^Mật khẩu tạm thời mới/).fill(resetSecret);
  await resetModal.getByLabel(/^Xác nhận mật khẩu tạm thời/).fill(resetSecret);
  await resetModal.getByRole("button", { name: "Đặt lại mật khẩu" }).click();
  await expect(resetModal).toBeHidden();
  await expect(page.locator("body")).not.toContainText(resetSecret);

  const resetWrite = mock.writes.at(-1)!;
  expect(resetWrite.body).toEqual({
    rowVersion: "rv-sales-1-server-fresh-next",
    isActive: null,
    locked: null,
    roles: null,
    newPassword: resetSecret
  });

  // 4. Toggle Active (deactivate -> reactivate) & Lock / Unlock ConfirmDialogs
  await salesRow.getByRole("button", { name: "Mở thao tác cho Trần Bán Hàng" }).click();
  await page.getByRole("menuitem", { name: "Ngừng hoạt động", exact: true }).click();
  await confirmDialog(page, "Ngừng hoạt động", "Ngừng hoạt động tài khoản?", { exact: true });
  expect(mock.writes.at(-1)?.body.isActive).toBe(false);
  await expect(salesRow.getByText("Ngừng hoạt động", { exact: true })).toBeVisible();

  await salesRow.getByRole("button", { name: "Mở thao tác cho Trần Bán Hàng" }).click();
  await page.getByRole("menuitem", { name: "Kích hoạt lại", exact: true }).click();
  await confirmDialog(page, "Kích hoạt lại", "Kích hoạt lại tài khoản?", { exact: true });
  expect(mock.writes.at(-1)?.body.isActive).toBe(true);
  await expect(salesRow.getByText("Hoạt động", { exact: true })).toBeVisible();

  await salesRow.getByRole("button", { name: "Mở thao tác cho Trần Bán Hàng" }).click();
  await page.getByRole("menuitem", { name: "Khóa đăng nhập", exact: true }).click();
  await confirmDialog(page, "Khóa đăng nhập", "Khóa đăng nhập tài khoản?", { exact: true });
  expect(mock.writes.at(-1)?.body.locked).toBe(true);

  await salesRow.getByRole("button", { name: "Mở thao tác cho Trần Bán Hàng" }).click();
  await page.getByRole("menuitem", { name: "Mở khóa đăng nhập", exact: true }).click();
  await confirmDialog(page, "Mở khóa đăng nhập", "Mở khóa đăng nhập tài khoản?", { exact: true });
  expect(mock.writes.at(-1)?.body.locked).toBe(false);

  // 5. 409 last_active_owner handling on last active owner deactivation
  const ownerRow = page.getByRole("row", { name: /Chủ Shop Trà Tâm Giao/ });
  await ownerRow.getByRole("button", { name: "Mở thao tác cho Chủ Shop Trà Tâm Giao" }).click();
  await page.getByRole("menuitem", { name: "Ngừng hoạt động", exact: true }).click();
  const lastOwnerConfirm = getModal(page, "Ngừng hoạt động tài khoản?");
  await lastOwnerConfirm.getByRole("button", { name: "Ngừng hoạt động", exact: true }).click();
  await expect(
    lastOwnerConfirm.getByText(
      "Không thể tắt hoạt động, khóa hoặc gỡ vai trò của chủ shop hoạt động cuối cùng."
    )
  ).toBeVisible();
  await lastOwnerConfirm.getByRole("button", { name: "Hủy" }).click();
  await expect(lastOwnerConfirm).toBeHidden();

  // Verify zero web storage writes
  const storageCounts = await page.evaluate(() => ({
    local: window.localStorage.length,
    session: window.sessionStorage.length
  }));
  expect(storageCounts).toEqual({ local: 0, session: 0 });
});

test("Non-owner with staff.manage cannot select owner role in Create or Edit modals", async ({
  page
}) => {
  const delegatedManager = makeStaff({
    id: salesId,
    email: "manager-delegated@example.invalid",
    displayName: "Quản Lý Ủy Quyền",
    roles: ["sales"],
    permissions: ["staff.manage", "orders.read"],
    rowVersion: "rv-mgr-1"
  });
  await setupStaffMock(page, {
    actor: delegatedManager,
    initialStaff: [ownerUser, delegatedManager]
  });

  await page.goto("/staff");
  await page.getByRole("button", { name: "Thêm nhân viên" }).click();
  const createModal = getModal(page, "Thêm nhân viên mới");
  await expect(createModal.getByLabel("Chủ shop")).toBeDisabled();
  await expect(createModal.getByLabel("Bán hàng & Kho")).toBeEnabled();
  await createModal.getByRole("button", { name: "Hủy" }).click();
  await expect(createModal).toBeHidden();

  const row = page.getByRole("row", { name: /Quản Lý Ủy Quyền/ });
  await row.getByRole("button", { name: "Phân quyền" }).click();
  const rolesModal = getModal(page, "Phân quyền nhân viên");
  await expect(rolesModal.getByLabel("Chủ shop")).toBeDisabled();
  await expect(rolesModal.getByLabel("Nội dung & SEO")).toBeEnabled();
});

test("Staff screen passes WCAG 2.1 AA Axe-core on desktop and mobile (390x844) with zero horizontal overflow", async ({
  page
}) => {
  await setupStaffMock(page, {
    actor: ownerUser,
    initialStaff: [ownerUser, salesUser, contentUser]
  });

  // Desktop WCAG 2.1 AA
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto("/staff");
  await expect(page.getByRole("heading", { name: "Nhân viên & Phân quyền" })).toBeVisible();
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)
  ).toBe(true);
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);

  // Create Modal WCAG 2.1 AA
  await page.getByRole("button", { name: "Thêm nhân viên" }).click();
  const createModal = getModal(page, "Thêm nhân viên mới");
  await expect(createModal).toBeVisible();
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
  await createModal.getByRole("button", { name: "Hủy" }).click();
  await expect(createModal).toBeHidden();

  // Mobile 390x844: mobile cards, #STT badge, zero overflow, zero Axe violations
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(page.locator('[data-mobile-row-number="1"]')).toBeVisible();
  await expect(
    page.getByRole("main").getByText("Chủ Shop Trà Tâm Giao", { exact: true })
  ).toBeVisible();
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)
  ).toBe(true);
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
});
