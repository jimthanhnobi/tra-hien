import { expect, test, type Page } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";
import type { Auth } from "../../src/lib/api";
import type {
  CampaignDetailView,
  CampaignRecipientItemView,
  CampaignSummaryView,
  TrackingLinkView
} from "../../src/lib/marketing-api";

const STAFF_MARKETING_ID = "00000000-0000-7000-8000-000000000501";
const STAFF_CONTENT_ID = "00000000-0000-7000-8000-000000000502";
const PRODUCT_1_ID = "00000000-0000-7000-8000-00000000p101";
const CAMP_1_ID = "00000000-0000-7000-8000-00000000c101";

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

const marketingAuth = makeAuth(STAFF_MARKETING_ID, "Hải Đăng", ["marketing.write", "catalog.read"]);
const noMarketingAuth = makeAuth(STAFF_CONTENT_ID, "Linh Chi", ["content.write"]);

async function mockMarketingBackend(page: Page, auth: Auth) {
  let linkSeq = 2;
  let campSeq = 2;
  let patchConflictOnce = true;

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

  const campaignDetails = new Map<string, CampaignDetailView>([
    [
      CAMP_1_ID,
      {
        id: CAMP_1_ID,
        code: "am-tu-sa-thang-12",
        name: "Giới thiệu Ấm Tử Sa tháng 12",
        kind: "new_arrival",
        channel: "zalo_personal",
        status: "draft",
        messageTemplate: "Chào {ten}, xem {san_pham} tại {link}",
        landingPath: "/san-pham/am-tu-sa",
        startsAt: "2026-12-10T00:00:00Z",
        endsAt: "2026-12-31T00:00:00Z",
        budgetVnd: 2_000_000,
        createdBy: STAFF_MARKETING_ID,
        createdAt: "2026-12-07T08:00:00Z",
        updatedAt: "2026-12-07T08:00:00Z",
        rowVersion: "camp-rv-1",
        products: [],
        recipientStats: { total: 0, selected: 0, sent: 0, skipped: 0 }
      }
    ]
  ]);

  const recipientsByCampaign = new Map<string, CampaignRecipientItemView[]>([
    [CAMP_1_ID, []]
  ]);

  const toSummary = (d: CampaignDetailView): CampaignSummaryView => ({
    id: d.id,
    code: d.code,
    name: d.name,
    kind: d.kind,
    channel: d.channel,
    status: d.status,
    landingPath: d.landingPath,
    startsAt: d.startsAt,
    endsAt: d.endsAt,
    budgetVnd: d.budgetVnd,
    productCount: d.products.length,
    recipientCount: d.recipientStats.total,
    sentCount: d.recipientStats.sent,
    createdAt: d.createdAt,
    updatedAt: d.updatedAt,
    rowVersion: d.rowVersion
  });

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

    if (pathname === "/api/v1/admin/products" && method === "GET") {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          items: [
            {
              id: PRODUCT_1_ID,
              name: "Ấm Tử Sa Chu Nê 180ml",
              slug: "am-tu-sa-chu-ne-180ml",
              skuBase: "AM-CN-01",
              status: "published",
              productTypeId: "00000000-0000-7000-8000-00000000t001",
              updatedAt: "2026-12-01T00:00:00Z",
              media: [],
              variants: []
            }
          ],
          page: 1,
          pageSize: 100,
          totalItems: 1
        })
      });
      return;
    }

    // Campaigns routes
    if (pathname === "/api/v1/admin/campaigns" && method === "GET") {
      const items = [...campaignDetails.values()].map(toSummary);
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ items, page: 1, pageSize: 20, totalItems: items.length })
      });
      return;
    }

    if (pathname === "/api/v1/admin/campaigns" && method === "POST") {
      const body = req.postDataJSON() as {
        code: string;
        name: string;
        kind: CampaignDetailView["kind"];
        channel: CampaignDetailView["channel"];
        landingPath?: string | null;
        messageTemplate?: string | null;
        startsAt?: string | null;
        endsAt?: string | null;
        budgetVnd?: number | null;
      };
      const id = `00000000-0000-7000-8000-00000000c10${campSeq++}`;
      const created: CampaignDetailView = {
        id,
        code: body.code,
        name: body.name,
        kind: body.kind,
        channel: body.channel,
        status: "draft",
        messageTemplate: body.messageTemplate ?? null,
        landingPath: body.landingPath ?? null,
        startsAt: body.startsAt ?? null,
        endsAt: body.endsAt ?? null,
        budgetVnd: body.budgetVnd ?? null,
        createdBy: auth.user.id,
        createdAt: "2026-12-07T09:00:00Z",
        updatedAt: "2026-12-07T09:00:00Z",
        rowVersion: "camp-new-rv-1",
        products: [],
        recipientStats: { total: 0, selected: 0, sent: 0, skipped: 0 }
      };
      campaignDetails.set(id, created);
      recipientsByCampaign.set(id, []);
      await route.fulfill({ status: 201, contentType: "application/json", body: JSON.stringify(created) });
      return;
    }

    const campItemMatch = /^\/api\/v1\/admin\/campaigns\/([^/]+)$/.exec(pathname);
    if (campItemMatch && method === "GET") {
      const detail = campaignDetails.get(campItemMatch[1]);
      await route.fulfill(
        detail
          ? { status: 200, contentType: "application/json", body: JSON.stringify(detail) }
          : { status: 404, contentType: "application/problem+json", body: JSON.stringify({ code: "not_found" }) }
      );
      return;
    }

    if (campItemMatch && method === "PATCH") {
      const id = campItemMatch[1];
      const existing = campaignDetails.get(id);
      if (!existing) {
        await route.fulfill({ status: 404, contentType: "application/problem+json", body: JSON.stringify({ code: "not_found" }) });
        return;
      }
      const body = req.postDataJSON() as {
        rowVersion: string;
        name?: string;
        status?: CampaignDetailView["status"];
        budgetVnd?: number | null;
      };
      if (body.name && patchConflictOnce) {
        patchConflictOnce = false;
        existing.rowVersion = "camp-rv-fresh";
        await route.fulfill({
          status: 409,
          contentType: "application/problem+json",
          body: JSON.stringify({ code: "concurrency_conflict" })
        });
        return;
      }
      const updated: CampaignDetailView = {
        ...existing,
        name: body.name ?? existing.name,
        status: body.status ?? existing.status,
        budgetVnd: body.budgetVnd !== undefined ? body.budgetVnd : existing.budgetVnd,
        rowVersion: `${existing.rowVersion}-next`
      };
      campaignDetails.set(id, updated);
      await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(updated) });
      return;
    }

    const campProductsMatch = /^\/api\/v1\/admin\/campaigns\/([^/]+)\/products$/.exec(pathname);
    if (campProductsMatch && method === "PUT") {
      const id = campProductsMatch[1];
      const existing = campaignDetails.get(id);
      if (!existing) {
        await route.fulfill({ status: 404, contentType: "application/problem+json", body: JSON.stringify({ code: "not_found" }) });
        return;
      }
      const body = req.postDataJSON() as { productIds: string[] };
      const updated: CampaignDetailView = {
        ...existing,
        products: body.productIds.includes(PRODUCT_1_ID)
          ? [{ productId: PRODUCT_1_ID, slug: "am-tu-sa-chu-ne-180ml", name: "Ấm Tử Sa Chu Nê 180ml", status: "published" }]
          : [],
        rowVersion: `${existing.rowVersion}-p`
      };
      campaignDetails.set(id, updated);
      await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(updated) });
      return;
    }

    const campPreviewMatch = /^\/api\/v1\/admin\/campaigns\/([^/]+)\/recipients\/preview$/.exec(pathname);
    if (campPreviewMatch && method === "POST") {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          campaignId: campPreviewMatch[1],
          matchedCount: 4,
          eligibleCount: 1,
          excluded: {
            no_consent: 2,
            do_not_contact: 1
          },
          sample: [
            {
              customerId: "00000000-0000-7000-8000-000000009001",
              customerCode: "KH001001",
              fullName: "Nguyễn Thị Trà",
              customerGroup: "retail",
              isVip: true,
              lifetimeValueVnd: 4_500_000,
              lastDeliveredAt: "2026-11-20T05:00:00Z",
              hasPhone: true,
              hasZaloName: true,
              hasEmail: false
            }
          ]
        })
      });
      return;
    }

    const campRecMatch = /^\/api\/v1\/admin\/campaigns\/([^/]+)\/recipients$/.exec(pathname);
    if (campRecMatch && method === "POST") {
      const id = campRecMatch[1];
      const existing = campaignDetails.get(id);
      const list: CampaignRecipientItemView[] = [
        {
          id: "00000000-0000-7000-8000-00000000r001",
          customerId: "00000000-0000-7000-8000-000000009001",
          customerCode: "KH001001",
          fullName: "Nguyễn Thị Trà",
          status: "selected",
          trackingLinkCode: "CmpLk88A",
          targetPath: "/san-pham/am-tu-sa",
          clickCount: 0,
          sentAt: null,
          skipReason: null
        }
      ];
      recipientsByCampaign.set(id, list);
      if (existing) {
        existing.recipientStats = { total: 1, selected: 1, sent: 0, skipped: 0 };
      }
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          campaignId: id,
          matchedCount: 4,
          eligibleCount: 1,
          createdCount: 1,
          totalRecipientsCount: 1,
          excluded: { no_consent: 2, do_not_contact: 1 }
        })
      });
      return;
    }

    if (campRecMatch && method === "GET") {
      const items = recipientsByCampaign.get(campRecMatch[1]) ?? [];
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ items, page: 1, pageSize: 20, totalItems: items.length })
      });
      return;
    }

    // Tracking links routes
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
        id: `00000000-0000-7000-8000-00000000a00${linkSeq++}`,
        code: body.code || `AutoLk0${linkSeq}`,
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

test.describe("P5-01 & P5-02 Admin /marketing Campaigns, Consent Gate, Tracking Links & WCAG 2.1 AA", () => {
  test("manages campaigns lifecycle (xmin 409, state machine, products, Consent Gate preview + generate) and passes axe-core WCAG 2.1 AA", async ({
    page
  }) => {
    await mockMarketingBackend(page, marketingAuth);
    await page.goto("/marketing");

    await expect(page.getByRole("heading", { name: "Quản lý Tiếp thị & Chiến dịch" })).toBeVisible();
    await expect(page.getByText("Giới thiệu Ấm Tử Sa tháng 12")).toBeVisible();

    const initialA11y = await new AxeBuilder({ page })
      .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"])
      .analyze();
    expect(initialA11y.violations).toEqual([]);

    // Open campaign detail workspace
    await page.getByRole("button", { name: "Quản lý" }).click();
    await expect(page.getByRole("heading", { name: /Giới thiệu Ấm Tử Sa tháng 12/ })).toBeVisible();

    // Edit campaign -> trigger 409 xmin conflict -> reload fresh -> save succeeds
    await page.getByRole("button", { name: "Sửa thông tin" }).click();
    await page.getByLabel("Tên chiến dịch *").fill("Ấm Tử Sa tháng 12 (bản mới)");
    await page.getByRole("button", { name: "Lưu thay đổi" }).click();
    await expect(page.getByText(/Xung đột phiên bản \(409\)/)).toBeVisible();
    await page.getByRole("button", { name: "Tải lại bản mới nhất" }).click();
    await page.getByLabel("Tên chiến dịch *").fill("Ấm Tử Sa tháng 12 (đã đồng bộ)");
    await page.getByRole("button", { name: "Lưu thay đổi" }).click();
    await expect(page.getByText(/Đã cập nhật chiến dịch "Ấm Tử Sa tháng 12 \(đã đồng bộ\)"/)).toBeVisible();

    // Save products
    await page.getByLabel("Ấm Tử Sa Chu Nê 180ml").check();
    await page.getByRole("button", { name: "Lưu sản phẩm chiến dịch" }).click();
    await expect(page.getByText(/Đã cập nhật 1 sản phẩm gắn chiến dịch/)).toBeVisible();

    // Preview Consent Gate with exclusion breakdown -> then generate recipients & personalized tracking links
    await page.getByRole("button", { name: "Xem trước & Kiểm Consent Gate" }).click();
    await expect(page.getByText(/Thiếu hoặc đã rút đồng ý nhận tin \(Consent Gate\)/)).toBeVisible();
    await expect(page.getByText("Nguyễn Thị Trà")).toBeVisible();

    await page.getByRole("button", { name: "Sinh người nhận & Tracking Links" }).click();
    await expect(page.getByText(/Đã sinh 1 người nhận và liên kết theo dõi cá nhân hóa/)).toBeVisible();
    await expect(page.getByText("/r/CmpLk88A")).toBeVisible();

    // State machine transitions: draft -> active -> completed (locks generate button)
    await page.getByRole("button", { name: "Kích hoạt chiến dịch" }).click();
    await expect(page.getByText(/sang Đang chạy/)).toBeVisible();

    await page.getByRole("button", { name: "Đánh dấu hoàn tất" }).click();
    await expect(page.getByText(/Trạng thái cuối — khóa thêm người nhận/)).toBeVisible();
    await expect(page.getByRole("button", { name: "Sinh người nhận & Tracking Links" })).toBeDisabled();

    const workspaceA11y = await new AxeBuilder({ page })
      .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"])
      .analyze();
    expect(workspaceA11y.violations).toEqual([]);
  });

  test("creates, validates Open Redirect, edits, renders local QR PNG, deletes tracking links, and passes axe-core WCAG 2.1 AA", async ({
    page
  }) => {
    await mockMarketingBackend(page, marketingAuth);
    await page.goto("/marketing");

    await page.getByRole("tab", { name: "Liên kết theo dõi & mã QR" }).click();
    await expect(page.getByRole("heading", { name: "Liên kết theo dõi & mã QR" })).toBeVisible();
    await expect(page.getByText("/r/QrTet26A")).toBeVisible();

    // WCAG 2.1 AA audit on Tracking Links tab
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
