import { expect, test, type Page } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";
import type { Auth } from "../../src/lib/api";
import type { TrackingLinkView } from "../../src/lib/marketing-api";

const STAFF_MARKETING_ID = "00000000-0000-7000-8000-000000000501";
const STAFF_CONTENT_ID = "00000000-0000-7000-8000-000000000502";

function makeAuth(id: string, displayName: string, permissions: string[]): Auth {
  return {
    passwordChangeRequired: false,
    totpRequired: false,
    user: {
      id,
      email: `${displayName.toLowerCase().replace(/\s+/g, ".")}@example.invalid`,
      displayName,
      isActive: true,
      mustChangePassword: false,
      totpEnabled: true,
      roles: ["staff"],
      rowVersion: "v1",
      permissions
    }
  };
}

const marketingAuth = makeAuth(STAFF_MARKETING_ID, "Hải Đăng", ["marketing.write"]);
const noMarketingAuth = makeAuth(STAFF_CONTENT_ID, "Linh Chi", ["content.write"]);

async function mockMarketingBackend(page: Page, auth: Auth) {
  let seq = 2;
  let links: TrackingLinkView[] = [
    {
      id: "00000000-0000-7000-8000-00000000a001",
      code: "QrTet26A",
      targetPath: "/san-pham/am-tu-sa",
      campaignId: null,
      channel: "zalo_personal",
      label: "Bài đăng ấm tử sa tháng 12",
      clickCount: 18,
      createdAt: "2026-12-01T08:00:00Z",
      expiresAt: null,
      isExpired: false
    }
  ];

  await page.route("**/api/v1/**", async route => {
    const req = route.request();
    const url = new URL(req.url());
    const pathname = url.pathname;
    const method = req.method();

    if (pathname === "/api/v1/admin/auth/me" && method === "GET") {
      await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(auth) });
      return;
    }

    if (pathname === "/api/v1/admin/auth/csrf" && method === "GET") {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ token: "csrf-marketing-1", actorId: auth.user.id })
      });
      return;
    }

    if (pathname === "/api/v1/admin/tracking-links" && method === "GET") {
      const channel = url.searchParams.get("channel") ?? "";
      const filtered = channel ? links.filter(item => item.channel === channel) : links;
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ items: filtered, page: 1, pageSize: 20, totalItems: filtered.length })
      });
      return;
    }

    if (pathname === "/api/v1/admin/tracking-links" && method === "POST") {
      const body = req.postDataJSON() as {
        targetPath: string;
        channel?: string | null;
        label?: string | null;
        code?: string | null;
        expiresAt?: string | null;
      };
      const created: TrackingLinkView = {
        id: `00000000-0000-7000-8000-00000000a00${seq++}`,
        code: body.code || `AutoLk0${seq}`,
        targetPath: body.targetPath,
        campaignId: null,
        channel: (body.channel ?? null) as TrackingLinkView["channel"],
        label: body.label ?? null,
        clickCount: 0,
        createdAt: "2026-12-07T09:00:00Z",
        expiresAt: body.expiresAt ?? null,
        isExpired: false
      };
      links = [created, ...links];
      await route.fulfill({ status: 201, contentType: "application/json", body: JSON.stringify(created) });
      return;
    }

    const itemMatch = /^\/api\/v1\/admin\/tracking-links\/([^/]+)$/.exec(pathname);
    if (itemMatch && method === "PATCH") {
      const id = itemMatch[1];
      const body = req.postDataJSON() as {
        targetPath?: string;
        channel?: string | null;
        label?: string | null;
        expiresAt?: string | null;
      };
      const target = links.find(x => x.id === id);
      if (!target) {
        await route.fulfill({ status: 404, contentType: "application/problem+json", body: JSON.stringify({ code: "not_found" }) });
        return;
      }
      const updated: TrackingLinkView = {
        ...target,
        targetPath: body.targetPath ?? target.targetPath,
        channel: (body.channel !== undefined ? body.channel : target.channel) as TrackingLinkView["channel"],
        label: body.label !== undefined ? body.label : target.label,
        expiresAt: body.expiresAt !== undefined ? body.expiresAt : target.expiresAt
      };
      links = links.map(x => (x.id === id ? updated : x));
      await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(updated) });
      return;
    }

    if (itemMatch && method === "DELETE") {
      const id = itemMatch[1];
      links = links.filter(x => x.id !== id);
      await route.fulfill({ status: 204 });
      return;
    }

    await route.fulfill({ status: 404, contentType: "application/problem+json", body: JSON.stringify({ code: "not_found" }) });
  });
}

test.describe("P5-01 Admin /marketing Tracking Links CRUD, QR Code & WCAG 2.1 AA", () => {
  test("creates, validates Open Redirect, edits, renders local QR PNG, deletes links, and passes axe-core WCAG 2.1 AA", async ({
    page
  }) => {
    await mockMarketingBackend(page, marketingAuth);
    await page.goto("/marketing");

    await expect(page.getByRole("heading", { name: "Liên kết theo dõi & mã QR" })).toBeVisible();
    await expect(page.getByText("/r/QrTet26A")).toBeVisible();

    // WCAG 2.1 AA audit on main /marketing page
    const mainA11y = await new AxeBuilder({ page })
      .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"])
      .analyze();
    expect(mainA11y.violations).toEqual([]);

    // Open Create dialog -> test Open Redirect client validation -> then create valid link
    await page.getByRole("button", { name: "Tạo liên kết mới" }).click();
    await expect(page.getByRole("heading", { name: "Tạo liên kết theo dõi mới" })).toBeVisible();

    await page.getByLabel("Đường dẫn đích *").fill("https://evil.example/phish");
    await page.getByRole("button", { name: "Tạo liên kết", exact: true }).click();
    await expect(page.getByText(/Đường dẫn đích phải là đường dẫn nội bộ hợp lệ/)).toBeVisible();

    await page.getByLabel("Đường dẫn đích *").fill("/danh-muc/am-tu-sa");
    await page.getByLabel("Kênh tiếp thị").selectOption("offline");
    await page.getByLabel("Nhãn mô tả (nội bộ)").fill("QR thẻ cảm ơn hộp quà");
    await page.getByLabel(/Mã rút gọn tùy chọn/).fill("QrHopQua1");
    await page.getByRole("button", { name: "Tạo liên kết", exact: true }).click();

    await expect(page.getByText("Đã tạo liên kết theo dõi /r/QrHopQua1.")).toBeVisible();
    await expect(page.getByText("/r/QrHopQua1", { exact: true })).toBeVisible();

    // Open QR Code dialog -> verify local data URI image generated by qrcode package + download link + axe-core
    await page.getByRole("button", { name: "Xem mã QR của /r/QrHopQua1" }).click();
    const qrImg = page.getByRole("img", { name: "Mã QR cho liên kết /r/QrHopQua1" });
    await expect(qrImg).toBeVisible();
    await expect(qrImg).toHaveAttribute("src", /^data:image\/png;base64,/);
    await expect(page.getByRole("link", { name: "Tải ảnh PNG" })).toHaveAttribute("download", "qr-QrHopQua1.png");

    const qrA11y = await new AxeBuilder({ page })
      .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"])
      .analyze();
    expect(qrA11y.violations).toEqual([]);
    await page.getByRole("button", { name: "Đóng hộp thoại mã QR" }).click();

    // Edit newly created link
    await page.getByRole("button", { name: "Sửa liên kết /r/QrHopQua1" }).click();
    await page.getByLabel("Đường dẫn đích *").fill("/chu-de/qua-bieu-tet");
    await page.getByRole("button", { name: "Lưu thay đổi" }).click();
    await expect(page.getByText("Đã cập nhật liên kết /r/QrHopQua1.")).toBeVisible();
    await expect(page.getByText("/chu-de/qua-bieu-tet")).toBeVisible();

    // Delete link
    await page.getByRole("button", { name: "Xóa liên kết /r/QrHopQua1" }).click();
    await page.getByRole("button", { name: "Xác nhận xóa", exact: true }).click();
    await expect(page.getByText("Đã xóa liên kết /r/QrHopQua1.")).toBeVisible();
    await expect(page.getByText("/r/QrHopQua1", { exact: true })).toHaveCount(0);
  });

  test("blocks users without marketing.write with 403", async ({ page }) => {
    await mockMarketingBackend(page, noMarketingAuth);
    await page.goto("/marketing");
    await expect(page.getByRole("heading", { name: "Bạn chưa có quyền truy cập" })).toBeVisible();
  });
});
