import { expect, test, type Page } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";
import type { Auth } from "../../src/lib/api";
import type {
  AdminReferralItemView,
  CampaignDetailView,
  CampaignMetricsView,
  CampaignRecipientItemView,
  CampaignSummaryView,
  TrackingLinkView,
  VoucherView
} from "../../src/lib/marketing-api";
import { closeModal, confirmDialog, getModal, selectCustomOption } from "./ui-helpers";

const STAFF_MARKETING_ID = "00000000-0000-7000-8000-000000000501";
const STAFF_CONTENT_ID = "00000000-0000-7000-8000-000000000502";
const PRODUCT_1_ID = "00000000-0000-7000-8000-00000000p101";
const CAMP_1_ID = "00000000-0000-7000-8000-00000000c101";
const CAMP_2_ID = "00000000-0000-7000-8000-00000000c102";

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
const ownerMarketingAuth = makeAuth(STAFF_MARKETING_ID, "Chủ Quán", [
  "marketing.write",
  "catalog.read",
  "costs.read",
  "pricing.write"
]);
const noMarketingAuth = makeAuth(STAFF_CONTENT_ID, "Linh Chi", ["content.write"]);

async function mockMarketingBackend(
  page: Page,
  auth: Auth,
  options: {
    includeSecondCampaign?: boolean;
    metricsLossScenario?: boolean;
    /** Extra products after the first one. */
    extraProducts?: number;
    /** Replaces the recipients of the first campaign by this many who still wait for a message. */
    waitingRecipients?: number;
    linkExpiresAt?: string;
    withdrawnRecipient?: boolean;
    writes?: { method: string; path: string; body: Record<string, unknown> }[];
  } = {}
) {
  let linkSeq = 3;
  let campSeq = 3;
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
      expiresAt: options.linkExpiresAt ?? null,
      isExpired: false
    }
  ];

  const catalog = [
    { id: PRODUCT_1_ID, name: "Ấm Tử Sa Chu Nê 180ml", skuBase: "AM-CN-01" },
    ...Array.from({ length: options.extraProducts ?? 0 }, (_, index) => {
      const number = String(index + 2).padStart(3, "0");
      return { id: `00000000-0000-7000-8000-000000000${number}`, name: `Trà mẫu ${number}`, skuBase: `TRA-${number}` };
    })
  ];

  const referrals: AdminReferralItemView[] = [
    {
      id: "00000000-0000-7000-8000-00000000rf01",
      referrerCustomerId: "00000000-0000-7000-8000-000000009001",
      referrerCustomerCode: "KH001001",
      referrerFullName: "Nguyễn Thị Trà",
      refereeCustomerId: "00000000-0000-7000-8000-000000009002",
      refereeCustomerCode: "KH001002",
      refereeFullName: "Trần Minh Đạo",
      firstOrderId: "00000000-0000-7000-8000-00000000d001",
      firstOrderCode: "TH261205-0001",
      firstOrderStatus: "delivered",
      status: "rewarded",
      welcomeDiscountVnd: 100000,
      rewardVoucherId: "00000000-0000-7000-8000-00000000v001",
      rewardVoucherCode: "THGT98AB",
      rejectReason: null,
      createdAt: "2026-12-01T08:00:00Z",
      qualifiedAt: "2026-12-09T08:00:00Z"
    }
  ];

  let voucherSeq = 2;
  let vouchers: VoucherView[] = [
    {
      id: "00000000-0000-7000-8000-00000000v001",
      code: "THGT98AB",
      kind: "referral_reward",
      discountType: "fixed",
      discountValue: 150000,
      maxDiscountVnd: null,
      minOrderVnd: 700000,
      usageLimit: 1,
      usedCount: 0,
      perCustomerLimit: 1,
      boundCustomerId: "00000000-0000-7000-8000-000000009001",
      boundCustomerCode: "KH001001",
      boundCustomerName: "Nguyễn Thị Trà",
      startsAt: "2026-12-01T00:00:00Z",
      endsAt: "2027-01-30T00:00:00Z",
      status: "active",
      createdBy: null,
      createdAt: "2026-12-09T08:00:00Z",
      rowVersion: "v-rv-1"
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

  if (options.includeSecondCampaign) {
    const camp1 = campaignDetails.get(CAMP_1_ID)!;
    camp1.status = "active";
    camp1.recipientStats = { total: 2, selected: 2, sent: 0, skipped: 0 };
    recipientsByCampaign.set(CAMP_1_ID, [
      {
        id: "00000000-0000-7000-8000-00000000r001",
        customerId: "00000000-0000-7000-8000-000000009001",
        customerCode: "KH001001",
        fullName: "Nguyễn Thị Trà",
        zaloName: "TraHienVIP",
        status: "selected",
        trackingLinkCode: "CmpLk88A",
        trackingUrl: "https://shop.trahien.vn/r/CmpLk88A",
        targetPath: "/san-pham/am-tu-sa",
        clickCount: 0,
        renderedMessage: "Chào Nguyễn Thị Trà, xem tại https://shop.trahien.vn/r/CmpLk88A",
        zaloUrl: "https://zalo.me/0901234567",
        contactable: true,
        sentAt: null,
        sentBy: null,
        skipReason: null
      },
      {
        id: "00000000-0000-7000-8000-00000000r002",
        customerId: "00000000-0000-7000-8000-000000009002",
        customerCode: "KH001002",
        fullName: "Trần Minh Đạo",
        zaloName: "MinhTraDao",
        status: "selected",
        trackingLinkCode: "CmpLk88B",
        trackingUrl: "https://shop.trahien.vn/r/CmpLk88B",
        targetPath: "/san-pham/am-tu-sa",
        clickCount: 0,
        renderedMessage: "Chào Trần Minh Đạo, xem tại https://shop.trahien.vn/r/CmpLk88B",
        zaloUrl: null,
        contactable: true,
        sentAt: null,
        sentBy: null,
        skipReason: null
      }
    ]);

    if (options.withdrawnRecipient) {
      // The API sends no Zalo contact for a customer who withdrew consent after the list was made.
      Object.assign(recipientsByCampaign.get(CAMP_1_ID)![1]!, { contactable: false, zaloName: null });
    }

    campaignDetails.set(CAMP_2_ID, {
      id: CAMP_2_ID,
      code: "cham-soc-khach-vip-12",
      name: "Chăm sóc khách VIP tháng 12",
      kind: "care",
      channel: "zalo_personal",
      status: "active",
      messageTemplate: "Hỏi thăm {ten} tại {link}",
      landingPath: "/san-pham/tra-shan-tuyet",
      startsAt: "2026-12-10T00:00:00Z",
      endsAt: "2026-12-31T00:00:00Z",
      budgetVnd: 1_000_000,
      createdBy: STAFF_MARKETING_ID,
      createdAt: "2026-12-07T08:30:00Z",
      updatedAt: "2026-12-07T08:30:00Z",
      rowVersion: "camp2-rv-1",
      products: [],
      recipientStats: { total: 1, selected: 1, sent: 0, skipped: 0 }
    });
    recipientsByCampaign.set(CAMP_2_ID, [
      {
        id: "00000000-0000-7000-8000-00000000r003",
        customerId: "00000000-0000-7000-8000-000000009003",
        customerCode: "KH001003",
        fullName: "Lê Hoàng Long",
        zaloName: "LongTraDao",
        status: "selected",
        trackingLinkCode: "CmpLk99C",
        trackingUrl: "https://shop.trahien.vn/r/CmpLk99C",
        targetPath: "/san-pham/tra-shan-tuyet",
        clickCount: 0,
        renderedMessage: "Hỏi thăm Lê Hoàng Long tại https://shop.trahien.vn/r/CmpLk99C",
        zaloUrl: "https://zalo.me/0909888777",
        contactable: true,
        sentAt: null,
        sentBy: null,
        skipReason: null
      }
    ]);
  }

  if (options.waitingRecipients) {
    const waiting = Array.from({ length: options.waitingRecipients }, (_, index): CampaignRecipientItemView => {
      const number = String(index + 1).padStart(3, "0");
      return {
        id: `00000000-0000-7000-8000-000000001${number}`,
        customerId: `00000000-0000-7000-8000-000000002${number}`,
        customerCode: `KH002${number}`,
        fullName: `Khách mẫu ${number}`,
        zaloName: null,
        status: "selected",
        trackingLinkCode: `CmpLk${number}`,
        trackingUrl: `https://shop.trahien.vn/r/CmpLk${number}`,
        targetPath: "/",
        clickCount: 0,
        renderedMessage: `Chào Khách mẫu ${number}`,
        zaloUrl: null,
        contactable: true,
        sentAt: null,
        sentBy: null,
        skipReason: null
      };
    });
    recipientsByCampaign.set(CAMP_1_ID, waiting);
    const campaign = campaignDetails.get(CAMP_1_ID)!;
    campaign.status = "active";
    campaign.recipientStats = { total: waiting.length, selected: waiting.length, sent: 0, skipped: 0 };
  }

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

    if (method !== "GET") {
      options.writes?.push({ method, path: pathname, body: (req.postDataJSON() ?? {}) as Record<string, unknown> });
    }

    if (pathname === "/api/v1/admin/products" && method === "GET") {
      const q = (url.searchParams.get("q") ?? "").toLowerCase();
      const pageNumber = Number(url.searchParams.get("page") ?? 1);
      const pageSize = Number(url.searchParams.get("pageSize") ?? 20);
      const found = catalog.filter(item => item.name.toLowerCase().includes(q) || item.skuBase.toLowerCase().includes(q));
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          items: found.slice((pageNumber - 1) * pageSize, pageNumber * pageSize).map(item => ({
            ...item,
            slug: item.skuBase.toLowerCase(),
            status: "active",
            productTypeId: "00000000-0000-7000-8000-00000000t001",
            updatedAt: "2026-12-01T00:00:00Z",
            media: [],
            variants: []
          })),
          page: pageNumber,
          pageSize,
          totalItems: found.length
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

    const campMetricsMatch = /^\/api\/v1\/admin\/campaigns\/([^/]+)\/metrics$/.exec(pathname);
    if (campMetricsMatch && method === "GET") {
      const id = campMetricsMatch[1];
      const detail = campaignDetails.get(id);
      if (!detail) {
        await route.fulfill({ status: 404, contentType: "application/problem+json", body: JSON.stringify({ code: "not_found" }) });
        return;
      }
      const canReadCosts = auth.user.permissions.includes("costs.read");
      const baseMetrics: CampaignMetricsView = {
        campaignId: detail.id,
        campaignCode: detail.code,
        campaignName: detail.name,
        kind: detail.kind,
        channel: detail.channel,
        status: detail.status,
        startsAt: detail.startsAt,
        endsAt: detail.endsAt,
        attributionWindowStartsAt: detail.startsAt,
        attributionWindowEndsAtExclusive: detail.endsAt ? "2027-01-14T00:00:00Z" : null,
        generatedAtUtc: "2026-12-20T08:00:00Z",
        budgetVnd: detail.budgetVnd,
        recipientsCount: Math.max(detail.recipientStats.total, 4),
        selectedRecipientsCount: detail.recipientStats.selected,
        sentRecipientsCount: Math.max(detail.recipientStats.sent, 3),
        skippedRecipientsCount: detail.recipientStats.skipped,
        clickedRecipientsCount: 2,
        totalNonBotClicksCount: 5,
        clickRatePercent: 66.67,
        attributedOrdersCount: 3,
        deliveredOrdersCount: 2,
        conversionRatePercent: 100,
        grossMerchandiseVnd: options.metricsLossScenario ? 1_000_000 : 3_000_000,
        shippingFeeRevenueVnd: 80_000,
        refundsVnd: options.metricsLossScenario ? 500_000 : 200_000,
        netRevenueVnd: options.metricsLossScenario ? 580_000 : 2_880_000,
        marketingExpenseVnd: 1_000_000
      };

      const body: CampaignMetricsView = canReadCosts
        ? {
            ...baseMetrics,
            soldCogsVnd: options.metricsLossScenario ? 1_200_000 : 1_300_000,
            returnRestockCogsVnd: 100_000,
            cogsVnd: options.metricsLossScenario ? 1_100_000 : 1_200_000,
            grossProfitVnd: options.metricsLossScenario ? -520_000 : 1_680_000,
            profitAfterMarketingVnd: options.metricsLossScenario ? -1_520_000 : 680_000,
            roiPercent: options.metricsLossScenario ? -152 : 68,
            missingOrderLineCostCount: options.metricsLossScenario ? 1 : 0,
            profitDefinitionNote:
              "Lãi sau marketing (GP - M); chưa trừ chi phí vận hành (F) và chi phí cố định/khác (X).",
            profitWarningMessage: options.metricsLossScenario ? "Lãi chưa chính xác" : null
          }
        : baseMetrics;

      await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(body) });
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
        products: catalog
          .filter(item => body.productIds.includes(item.id))
          .map(item => ({ productId: item.id, slug: item.skuBase.toLowerCase(), name: item.name, status: "active" })),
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
          zaloName: "TraHienVIP",
          status: "selected",
          trackingLinkCode: "CmpLk88A",
          trackingUrl: "https://shop.trahien.vn/r/CmpLk88A",
          targetPath: "/san-pham/am-tu-sa",
          clickCount: 0,
          renderedMessage:
            "Chào Nguyễn Thị Trà, xem Ấm Tử Sa Chu Nê 180ml tại https://shop.trahien.vn/r/CmpLk88A",
          zaloUrl: "https://zalo.me/0901234567",
          contactable: true,
          sentAt: null,
          sentBy: null,
          skipReason: null
        },
        {
          id: "00000000-0000-7000-8000-00000000r002",
          customerId: "00000000-0000-7000-8000-000000009002",
          customerCode: "KH001002",
          fullName: "Trần Minh Đạo",
          zaloName: "MinhTraDao",
          status: "selected",
          trackingLinkCode: "CmpLk88B",
          trackingUrl: "https://shop.trahien.vn/r/CmpLk88B",
          targetPath: "/san-pham/am-tu-sa",
          clickCount: 0,
          renderedMessage:
            "Chào Trần Minh Đạo, xem Ấm Tử Sa Chu Nê 180ml tại https://shop.trahien.vn/r/CmpLk88B",
          zaloUrl: null,
          contactable: true,
          sentAt: null,
          sentBy: null,
          skipReason: null
        }
      ];
      recipientsByCampaign.set(id, list);
      if (existing) {
        existing.recipientStats = { total: 2, selected: 2, sent: 0, skipped: 0 };
      }
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          campaignId: id,
          matchedCount: 4,
          eligibleCount: 2,
          createdCount: 2,
          totalRecipientsCount: 2,
          excluded: { no_consent: 1, do_not_contact: 1 }
        })
      });
      return;
    }

    if (campRecMatch && method === "GET") {
      const status = url.searchParams.get("status") ?? "";
      const all = recipientsByCampaign.get(campRecMatch[1]) ?? [];
      const items = status ? all.filter(item => item.status === status) : all;
      const pageNumber = Number(url.searchParams.get("page") ?? 1);
      const pageSize = Number(url.searchParams.get("pageSize") ?? 20);
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          items: items.slice((pageNumber - 1) * pageSize, pageNumber * pageSize),
          page: pageNumber,
          pageSize,
          totalItems: items.length
        })
      });
      return;
    }

    const markSentMatch = /^\/api\/v1\/admin\/campaigns\/([^/]+)\/recipients\/([^/]+)\/mark-sent$/.exec(pathname);
    if (markSentMatch && method === "POST") {
      const [, campId, recId] = markSentMatch;
      const existing = campaignDetails.get(campId);
      const list = recipientsByCampaign.get(campId) ?? [];
      const rec = list.find(x => x.id === recId);
      if (!existing || !rec) {
        await route.fulfill({ status: 404, contentType: "application/problem+json", body: JSON.stringify({ code: "not_found" }) });
        return;
      }
      if (recId === "00000000-0000-7000-8000-00000000r002") {
        await route.fulfill({
          status: 409,
          contentType: "application/problem+json",
          body: JSON.stringify({ code: "customer_not_contactable" })
        });
        return;
      }
      const updated: CampaignRecipientItemView = {
        ...rec,
        status: "sent",
        sentAt: "2026-12-07T10:15:00Z",
        sentBy: auth.user.id
      };
      const nextList = list.map(x => (x.id === recId ? updated : x));
      recipientsByCampaign.set(campId, nextList);
      existing.recipientStats = {
        total: nextList.length,
        selected: nextList.filter(x => x.status === "selected").length,
        sent: nextList.filter(x => x.status === "sent").length,
        skipped: nextList.filter(x => x.status === "skipped").length
      };
      await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(updated) });
      return;
    }

    const skipRecMatch = /^\/api\/v1\/admin\/campaigns\/([^/]+)\/recipients\/([^/]+)\/skip$/.exec(pathname);
    if (skipRecMatch && method === "POST") {
      const [, campId, recId] = skipRecMatch;
      const existing = campaignDetails.get(campId);
      const list = recipientsByCampaign.get(campId) ?? [];
      const rec = list.find(x => x.id === recId);
      const body = req.postDataJSON() as { reason?: string };
      if (!existing || !rec) {
        await route.fulfill({ status: 404, contentType: "application/problem+json", body: JSON.stringify({ code: "not_found" }) });
        return;
      }
      const updated: CampaignRecipientItemView = {
        ...rec,
        status: "skipped",
        skipReason: body.reason ?? null
      };
      const nextList = list.map(x => (x.id === recId ? updated : x));
      recipientsByCampaign.set(campId, nextList);
      existing.recipientStats = {
        total: nextList.length,
        selected: nextList.filter(x => x.status === "selected").length,
        sent: nextList.filter(x => x.status === "sent").length,
        skipped: nextList.filter(x => x.status === "skipped").length
      };
      await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(updated) });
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

    if (pathname === "/api/v1/admin/referrals" && method === "GET") {
      const status = url.searchParams.get("status") ?? "";
      const filtered = status ? referrals.filter(item => item.status === status) : referrals;
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ items: filtered, page: 1, pageSize: 20, totalItems: filtered.length })
      });
      return;
    }

    if (pathname === "/api/v1/admin/vouchers" && method === "GET") {
      if (!auth.user.permissions.includes("pricing.write")) {
        await route.fulfill({ status: 403, contentType: "application/problem+json", body: JSON.stringify({ code: "forbidden" }) });
        return;
      }
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ items: vouchers, page: 1, pageSize: 20, totalItems: vouchers.length })
      });
      return;
    }

    if (pathname === "/api/v1/admin/vouchers" && method === "POST") {
      if (!auth.user.permissions.includes("pricing.write")) {
        await route.fulfill({ status: 403, contentType: "application/problem+json", body: JSON.stringify({ code: "forbidden" }) });
        return;
      }
      const body = req.postDataJSON() as {
        code: string;
        discountType: "fixed" | "percent";
        discountValue: number;
        maxDiscountVnd?: number | null;
        minOrderVnd: number;
        usageLimit?: number | null;
        perCustomerLimit: number;
        boundCustomerId?: string | null;
        startsAt: string;
        endsAt: string;
        status?: "active" | "disabled" | null;
      };
      if (body.discountType === "fixed" && body.maxDiscountVnd != null) {
        await route.fulfill({
          status: 400,
          contentType: "application/problem+json",
          body: JSON.stringify({ code: "validation_failed", errors: { maxDiscountVnd: ["max_discount_only_for_percent"] } })
        });
        return;
      }
      const created: VoucherView = {
        id: `00000000-0000-7000-8000-00000000v00${voucherSeq++}`,
        code: body.code.toUpperCase(),
        kind: "manual",
        discountType: body.discountType,
        discountValue: body.discountValue,
        maxDiscountVnd: body.maxDiscountVnd ?? null,
        minOrderVnd: body.minOrderVnd,
        usageLimit: body.usageLimit ?? null,
        usedCount: 0,
        perCustomerLimit: body.perCustomerLimit,
        boundCustomerId: body.boundCustomerId ?? null,
        boundCustomerCode: null,
        boundCustomerName: null,
        startsAt: body.startsAt,
        endsAt: body.endsAt,
        status: body.status ?? "active",
        createdBy: auth.user.id,
        createdAt: "2026-12-10T08:00:00Z",
        rowVersion: "v-rv-1"
      };
      vouchers = [created, ...vouchers];
      await route.fulfill({ status: 201, contentType: "application/json", body: JSON.stringify(created) });
      return;
    }

    const voucherMatch = /^\/api\/v1\/admin\/vouchers\/([^/]+)$/.exec(pathname);
    if (voucherMatch && method === "PATCH") {
      if (!auth.user.permissions.includes("pricing.write")) {
        await route.fulfill({ status: 403, contentType: "application/problem+json", body: JSON.stringify({ code: "forbidden" }) });
        return;
      }
      const id = voucherMatch[1];
      const existing = vouchers.find(x => x.id === id);
      if (!existing) {
        await route.fulfill({ status: 404, contentType: "application/problem+json", body: JSON.stringify({ code: "not_found" }) });
        return;
      }
      const body = req.postDataJSON() as Partial<VoucherView> & { rowVersion: string };
      if (body.rowVersion !== existing.rowVersion) {
        await route.fulfill({ status: 409, contentType: "application/problem+json", body: JSON.stringify({ code: "concurrency_conflict" }) });
        return;
      }
      const effectiveType = body.discountType ?? existing.discountType;
      if (effectiveType === "fixed" && body.maxDiscountVnd != null) {
        await route.fulfill({
          status: 400,
          contentType: "application/problem+json",
          body: JSON.stringify({ code: "validation_failed", errors: { maxDiscountVnd: ["max_discount_only_for_percent"] } })
        });
        return;
      }
      const updated: VoucherView = {
        ...existing,
        discountType: body.discountType ?? existing.discountType,
        discountValue: body.discountValue ?? existing.discountValue,
        maxDiscountVnd: body.maxDiscountVnd !== undefined ? body.maxDiscountVnd : existing.maxDiscountVnd,
        minOrderVnd: body.minOrderVnd ?? existing.minOrderVnd,
        usageLimit: body.usageLimit !== undefined ? body.usageLimit : existing.usageLimit,
        perCustomerLimit: body.perCustomerLimit ?? existing.perCustomerLimit,
        status: body.status ?? existing.status,
        rowVersion: `${existing.rowVersion}-next`
      };
      vouchers = vouchers.map(x => (x.id === id ? updated : x));
      await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(updated) });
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
    const editCampaignModal = getModal(page, "Sửa chiến dịch am-tu-sa-thang-12");
    await expect(editCampaignModal).toBeVisible();
    await editCampaignModal.getByLabel("Tên chiến dịch").fill("Ấm Tử Sa tháng 12 (bản mới)");
    await editCampaignModal.getByRole("button", { name: "Lưu thay đổi" }).click();
    await expect(editCampaignModal.getByText(/Xung đột phiên bản \(409\)/)).toBeVisible();
    await editCampaignModal.getByRole("button", { name: "Tải lại bản mới nhất" }).click();
    await expect(editCampaignModal.getByText(/Xung đột phiên bản \(409\)/)).toBeHidden();
    await editCampaignModal.getByLabel("Tên chiến dịch").fill("Ấm Tử Sa tháng 12 (đã đồng bộ)");
    await editCampaignModal.getByRole("button", { name: "Lưu thay đổi" }).click();
    await expect(editCampaignModal).toBeHidden();
    await expect(page.getByText(/Đã cập nhật chiến dịch "Ấm Tử Sa tháng 12 \(đã đồng bộ\)"/)).toBeVisible();

    // Save products
    await page.getByRole("button", { name: "Thêm sản phẩm" }).click();
    const productPicker = getModal(page, "Thêm sản phẩm");
    await productPicker.getByLabel(/Chọn Ấm Tử Sa Chu Nê 180ml/).check();
    await productPicker.getByRole("button", { name: "Thêm 1 sản phẩm đã chọn" }).click();
    await expect(productPicker).toBeHidden();
    await page.getByRole("button", { name: "Lưu sản phẩm chiến dịch" }).click();
    await expect(page.getByText(/Đã cập nhật 1 sản phẩm gắn chiến dịch/)).toBeVisible();

    // Preview Consent Gate with exclusion breakdown -> then generate recipients & personalized tracking links
    await page.getByRole("button", { name: "Xem trước khách nhận tin" }).click();
    await expect(page.getByText(/Thiếu hoặc đã rút đồng ý nhận tin/)).toBeVisible();
    await expect(page.getByText("Nguyễn Thị Trà")).toBeVisible();

    await page.getByRole("button", { name: "Sinh người nhận & Tracking Links" }).click();
    await expect(page.getByText(/Đã sinh 2 người nhận & liên kết cá nhân hóa/)).toBeVisible();
    await expect(page.getByText("/r/CmpLk88A", { exact: true })).toBeVisible();

    // Draft disables mark-sent/skip until activated; activate -> run full P5-03 manual send flow!
    await expect(page.getByRole("button", { name: "Đã gửi cho Nguyễn Thị Trà" })).toBeDisabled();

    await page.getByRole("button", { name: "Kích hoạt chiến dịch" }).click();
    await expect(page.getByText(/Trạng thái mới: Đang chạy/)).toBeVisible();

    // P5-03: verify progress bar, rendered message, Copy confirmation, safe Zalo link, and null-phone fallback.
    const progressBar = page.getByRole("progressbar", { name: "Tiến độ gửi tay chiến dịch" });
    await expect(progressBar).toHaveAttribute("aria-valuenow", "0");
    await expect(progressBar).toHaveAttribute("aria-valuemax", "2");

    const openZaloLink = page.getByRole("link", { name: "Mở Zalo cho Nguyễn Thị Trà" });
    await expect(openZaloLink).toHaveAttribute("href", "https://zalo.me/0901234567");
    await expect(openZaloLink).toHaveAttribute("target", "_blank");
    await expect(openZaloLink).toHaveAttribute("rel", "noopener noreferrer");

    await page.getByRole("button", { name: "Sao chép tin nhắn cho Nguyễn Thị Trà" }).click();
    await expect(page.getByText(/Đã sao chép nội dung tin nhắn cho Nguyễn Thị Trà/)).toBeVisible();

    // Recipient #2 has zaloUrl = null -> NO broken Zalo link, displays fallback + copy Zalo name button.
    await expect(page.getByRole("link", { name: "Mở Zalo cho Trần Minh Đạo" })).toHaveCount(0);
    await expect(page.getByText("Không có SĐT Zalo")).toBeVisible();
    await expect(page.getByRole("button", { name: "Sao chép tên Zalo của Trần Minh Đạo" })).toBeVisible();

    // Mark-sent #1 succeeds -> progress 1/2 (50%).
    await page.getByRole("button", { name: "Đã gửi cho Nguyễn Thị Trà" }).click();
    await expect(page.getByText(/Đã đánh dấu đã gửi cho Nguyễn Thị Trà/)).toBeVisible();
    await expect(progressBar).toHaveAttribute("aria-valuenow", "1");

    // Mark-sent #2 triggers 409 customer_not_contactable -> clear alert shown.
    await page.getByRole("button", { name: "Đã gửi cho Trần Minh Đạo" }).click();
    await expect(page.getByRole("alert").getByText(/Khách hàng không còn đủ điều kiện liên hệ/)).toBeVisible();

    // Skip #2 via Dialog with preset reason -> axe-core WCAG 2.1 AA inside dialog -> submit -> progress 2/2 (100%).
    await page.getByRole("button", { name: "Bỏ qua người nhận Trần Minh Đạo" }).click();
    await expect(page.getByRole("heading", { name: "Bỏ qua người nhận — Trần Minh Đạo" })).toBeVisible();

    const skipDialogA11y = await new AxeBuilder({ page })
      .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"])
      .analyze();
    expect(skipDialogA11y.violations).toEqual([]);

    await page.getByRole("button", { name: "Khách đã rút đồng ý nhận tin" }).click();
    await page.getByRole("button", { name: "Xác nhận bỏ qua" }).click();
    await expect(page.getByText("Đã bỏ qua người nhận Trần Minh Đạo")).toBeVisible();
    await expect(progressBar).toHaveAttribute("aria-valuenow", "2");

    await page.getByRole("button", { name: "Đánh dấu hoàn tất" }).click();
    await confirmDialog(page, "Xác nhận hoàn tất", /Đánh dấu hoàn tất/);
    await expect(page.getByText(/Trạng thái cuối — khóa thêm người nhận/)).toBeVisible();
    await expect(page.getByRole("button", { name: "Sinh người nhận & Tracking Links" })).toBeDisabled();

    // A toast that is still fading in has a lower contrast than the settled one.
    await page.evaluate(() => Promise.all([...document.querySelectorAll("[data-ui-toast]")]
      .flatMap(toast => toast.getAnimations().map(animation => animation.finished))));
    const workspaceA11y = await new AxeBuilder({ page })
      .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"])
      .analyze();
    expect(workspaceA11y.violations).toEqual([]);
  });

  for (const width of [1280, 390]) {
    test(`a customer who withdrew consent can only be skipped, not sent to (${width}px)`, async ({ page }) => {
      await page.setViewportSize({ width, height: 900 });
      await mockMarketingBackend(page, marketingAuth, { includeSecondCampaign: true, withdrawnRecipient: true });
      await page.goto("/marketing");
      await page.getByRole("button", { name: "Quản lý" }).first().click();

      const panel = page.getByRole("region", { name: /Màn hình gửi tay chiến dịch/ });
      await expect(panel.getByText("Trần Minh Đạo", { exact: true })).toBeVisible();
      await expect(panel.getByText("Không còn được liên hệ")).toHaveCount(1);
      // Only the first customer keeps the message, Zalo and sent actions.
      await expect(panel.getByRole("button", { name: width === 390 ? "Sao chép tin nhắn" : /^Sao chép tin nhắn cho/ })).toHaveCount(1);
      await expect(panel.getByRole("link", { name: /^Mở Zalo/ })).toHaveCount(1);
      await expect(panel.getByRole("button", { name: /^Đã gửi/ })).toHaveCount(1);
      await expect(panel.getByRole("button", { name: /^Bỏ qua/ })).toHaveCount(2);

      const row = width === 390
        ? panel.getByRole("button", { name: "Tùy chọn gửi tay cho Trần Minh Đạo" })
        : panel.getByRole("row").filter({ hasText: "Trần Minh Đạo" });
      const menu = page.getByRole("menu");
      // Opening the panel scrolls the page, and a scroll closes the menu: read it in one go and open it again if needed.
      await expect(async () => {
        await page.keyboard.press("Escape");
        await row.click(width === 390 ? {} : { button: "right", position: { x: 5, y: 5 } });
        const labels = (await menu.getByRole("menuitem").allInnerTexts()).join("\n");
        expect(labels).toContain("Sao chép mã khách hàng");
        expect(labels).toContain("Bỏ qua người nhận");
        expect(labels).not.toMatch(/tin nhắn|liên kết|đã gửi/i);
      }).toPass({ timeout: 15_000 });
      await page.keyboard.press("Escape");

      const a11y = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"]).analyze();
      expect(a11y.violations).toEqual([]);
    });
  }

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
    const createLinkModal = getModal(page, "Tạo liên kết theo dõi mới");
    await expect(createLinkModal).toBeVisible();

    await createLinkModal.getByLabel("Đường dẫn đích").fill("https://evil.example/phish");
    await createLinkModal.getByRole("button", { name: "Tạo liên kết", exact: true }).click();
    await expect(createLinkModal.getByText(/Đường dẫn đích phải là đường dẫn nội bộ hợp lệ/)).toBeVisible();

    await createLinkModal.getByLabel("Đường dẫn đích").fill("/danh-muc/am-tu-sa");
    await selectCustomOption(createLinkModal, "Kênh tiếp thị", "offline");
    await createLinkModal.getByLabel("Nhãn mô tả (nội bộ)").fill("QR thẻ cảm ơn hộp quà");
    await createLinkModal.getByLabel(/Mã rút gọn tùy chọn/).fill("QrHopQua1");
    await createLinkModal.getByRole("button", { name: "Tạo liên kết", exact: true }).click();
    await expect(createLinkModal).toBeHidden();

    await expect(page.getByText("Đã tạo liên kết theo dõi /r/QrHopQua1")).toBeVisible();
    await expect(page.getByText("/r/QrHopQua1", { exact: true })).toBeVisible();

    // Open QR Code dialog -> verify local data URI image generated by qrcode package + download link + axe-core
    await page.getByRole("button", { name: "Xem mã QR của /r/QrHopQua1" }).click();
    const qrModal = getModal(page, "Mã QR — /r/QrHopQua1");
    await expect(qrModal).toBeVisible();
    const qrImg = qrModal.getByRole("img", { name: "Mã QR cho liên kết /r/QrHopQua1" });
    await expect(qrImg).toBeVisible();
    await expect(qrImg).toHaveAttribute("src", /^data:image\/png;base64,/);
    await expect(qrModal.getByRole("link", { name: "Tải ảnh PNG" })).toHaveAttribute("download", "qr-QrHopQua1.png");

    const qrA11y = await new AxeBuilder({ page })
      .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"])
      .analyze();
    expect(qrA11y.violations).toEqual([]);
    await closeModal(qrModal);

    // Edit newly created link
    await page.getByRole("button", { name: "Sửa liên kết /r/QrHopQua1" }).click();
    const editLinkModal = getModal(page, "Sửa liên kết /r/QrHopQua1");
    await expect(editLinkModal).toBeVisible();
    await editLinkModal.getByLabel("Đường dẫn đích").fill("/chu-de/qua-bieu-tet");
    await editLinkModal.getByRole("button", { name: "Lưu thay đổi" }).click();
    await expect(editLinkModal).toBeHidden();
    await expect(page.getByText("Đã cập nhật liên kết /r/QrHopQua1")).toBeVisible();
    await expect(page.getByText("/chu-de/qua-bieu-tet")).toBeVisible();

    // Delete link
    await page.getByRole("button", { name: "Xóa liên kết /r/QrHopQua1" }).click();
    await confirmDialog(page, "Xác nhận xóa", "Xóa liên kết /r/QrHopQua1?");
    await expect(page.getByText("Đã xóa liên kết /r/QrHopQua1")).toBeVisible();
    await expect(page.getByText("/r/QrHopQua1", { exact: true })).toHaveCount(0);
  });

  test("P5-03 R2: failed clipboard copy never shows 'Đã chép' and switching to a cached campaign resets ManualSendPanel state", async ({
    page
  }) => {
    await mockMarketingBackend(page, marketingAuth, { includeSecondCampaign: true });
    await page.goto("/marketing");

    const camp1Row = page.locator("tr", { hasText: "am-tu-sa-thang-12" });
    const camp2Row = page.locator("tr", { hasText: "cham-soc-khach-vip-12" });

    // Pre-cache Campaign 2 detail first so switching back later renders immediately from React Query cache.
    await camp2Row.getByRole("button", { name: "Quản lý" }).click();
    await expect(page.getByRole("heading", { name: /Chăm sóc khách VIP tháng 12/ })).toBeVisible();
    await expect(page.getByText("Lê Hoàng Long", { exact: true })).toBeVisible();

    // Open Campaign 1 and simulate both Clipboard API and execCommand copy failure.
    await camp1Row.getByRole("button", { name: "Quản lý" }).click();
    await expect(page.getByRole("heading", { name: /Giới thiệu Ấm Tử Sa tháng 12/ })).toBeVisible();

    await page.evaluate(() => {
      Object.defineProperty(navigator, "clipboard", {
        configurable: true,
        value: {
          writeText: () => Promise.reject(new Error("Clipboard denied"))
        }
      });
      document.execCommand = () => false;
    });

    const copyBtn = page.getByRole("button", { name: "Sao chép tin nhắn cho Nguyễn Thị Trà" });
    await copyBtn.click();

    await expect(
      page.getByRole("alert").getByText(/Không thể tự sao chép nội dung tin nhắn cho Nguyễn Thị Trà/)
    ).toBeVisible();
    // Button must stay in uncopied state (never flip to "Đã chép").
    await expect(copyBtn).toHaveText("Chép tin");
    await expect(page.getByRole("button", { name: "Đã chép tin nhắn cho Nguyễn Thị Trà" })).toHaveCount(0);

    // Also trigger a 409 actionError on Campaign 1 before switching to cached Campaign 2.
    await page.getByRole("button", { name: "Đã gửi cho Trần Minh Đạo" }).click();
    await expect(page.getByRole("alert").getByText(/Khách hàng không còn đủ điều kiện liên hệ/)).toBeVisible();

    // Switch to cached Campaign 2 -> key={activeDetail.id} remounts ManualSendPanel and clears stale alert/notice!
    await camp2Row.getByRole("button", { name: "Quản lý" }).click();
    await expect(page.getByRole("heading", { name: /Chăm sóc khách VIP tháng 12/ })).toBeVisible();
    await expect(page.getByText("Lê Hoàng Long", { exact: true })).toBeVisible();
    const manualSendRegion = page.getByRole("region", { name: /Màn hình gửi tay chiến dịch/ });
    await expect(manualSendRegion.getByRole("alert")).toHaveCount(0);
    await expect(
      manualSendRegion.getByRole("status").filter({ hasNotText: /^Trang \d+ \/ \d+/ })
    ).toHaveCount(0);
    await expect(page.getByText(/Khách hàng không còn đủ điều kiện liên hệ/)).toHaveCount(0);
    await expect(page.getByText(/Không thể tự sao chép/)).toHaveCount(0);
  });

  test("P5-04: renders full Campaign Metrics (SVG funnel + waterfall, negative profit/ROI, missing-cost alert) for costs.read owner and omits cost/profit cleanly for sales", async ({
    page
  }) => {
    // 1) Owner WITH costs.read -> sees full cost/profit/ROI cards (including negative values & BR-FIN-03 warning) + 0 a11y violations.
    await mockMarketingBackend(page, ownerMarketingAuth, { metricsLossScenario: true });
    await page.goto("/marketing");
    await page.getByRole("button", { name: "Quản lý" }).click();

    await expect(page.getByRole("heading", { name: "Hiệu quả chiến dịch", exact: true })).toBeVisible();
    await expect(page.getByRole("img", { name: /Biểu đồ phễu chuyển đổi chiến dịch/ })).toBeVisible();
    await expect(page.getByRole("img", { name: /Biểu đồ cơ cấu doanh thu thuần/ })).toBeVisible();
    await expect(page.getByRole("alert").filter({ hasText: "Lãi chưa chính xác" })).toBeVisible();
    await expect(page.getByText("-1.520.000 ₫", { exact: true })).toBeVisible();
    await expect(page.getByText("-152,0%", { exact: true })).toBeVisible();
    await expect(page.getByText(/chưa trừ chi phí vận hành \(F\)/).first()).toBeVisible();

    const ownerMetricsA11y = await new AxeBuilder({ page })
      .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"])
      .analyze();
    expect(ownerMetricsA11y.violations).toEqual([]);

    // 2) Sales WITHOUT costs.read -> sees funnel + NR + M, NEVER sees COGS/GP/ROI cards or fake 0đ, sees permission gate notice + 0 a11y violations.
    await page.unroute("**/api/v1/**");
    await mockMarketingBackend(page, marketingAuth, { metricsLossScenario: false });
    await page.goto("/marketing");
    await page.getByRole("button", { name: "Quản lý" }).click();

    await expect(page.getByRole("heading", { name: "Hiệu quả chiến dịch", exact: true })).toBeVisible();
    await expect(page.getByText("2.880.000 ₫", { exact: true })).toBeVisible();
    await expect(page.getByText("1.000.000 ₫", { exact: true })).toBeVisible();
    await expect(page.getByRole("heading", { name: "Chỉ số giá vốn, lãi gộp & ROI bị giới hạn" })).toBeVisible();
    await expect(page.getByText("Giá vốn hàng bán", { exact: true })).toHaveCount(0);
    await expect(page.getByText("Lãi sau marketing", { exact: true })).toHaveCount(0);
    await expect(page.getByText("Tỷ lệ lãi trên chi phí (ROI)", { exact: true })).toHaveCount(0);

    const salesMetricsA11y = await new AxeBuilder({ page })
      .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"])
      .analyze();
    expect(salesMetricsA11y.violations).toEqual([]);
  });

  test("P5-05: hides Voucher tab without pricing.write, manages Referrals & Vouchers CRUD with pricing.write, and passes WCAG 2.1 AA", async ({
    page
  }) => {
    // 1) Sales WITHOUT pricing.write -> sees Referrals tab, MUST NOT see Voucher tab.
    await mockMarketingBackend(page, marketingAuth);
    await page.goto("/marketing");
    await expect(page.getByRole("tab", { name: "Giới thiệu bạn bè" })).toBeVisible();
    await expect(page.getByRole("tab", { name: "Mã giảm giá (Voucher)" })).toHaveCount(0);

    await page.getByRole("tab", { name: "Giới thiệu bạn bè" }).click();
    await expect(page.getByText("TH261205-0001")).toBeVisible();
    await expect(page.getByText("THGT98AB")).toBeVisible();
    // Without the settings permission no amount is promised to customers.
    await expect(page.getByText(/Mức giảm và quà tặng do chủ shop đặt trong phần Cài đặt/)).toBeVisible();

    const refA11y = await new AxeBuilder({ page })
      .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"])
      .analyze();
    expect(refA11y.violations).toEqual([]);

    // 2) Owner WITH pricing.write -> sees Voucher tab, creates a new manual voucher, toggles status, passes WCAG 2.1 AA.
    await page.unroute("**/api/v1/**");
    await mockMarketingBackend(page, ownerMarketingAuth);
    await page.goto("/marketing");
    await page.getByRole("tab", { name: "Mã giảm giá (Voucher)" }).click();

    await expect(page.getByText("THGT98AB")).toBeVisible();
    await page.getByRole("button", { name: "Tạo voucher mới" }).click();
    const voucherModal = getModal(page, "Tạo mã giảm giá (Voucher) mới");
    await expect(voucherModal).toBeVisible();
    await voucherModal.locator("#voucher-code").fill("TET2026");
    // Exercise switching percent (with maxDiscountVnd) -> fixed: must clear maxDiscountVnd and NOT fail backend 400 validation.
    await selectCustomOption(voucherModal, "Loại giảm giá", "percent");
    await voucherModal.locator("#voucher-discount-value").fill("20");
    await voucherModal.locator("#voucher-max-discount").fill("300000");
    await selectCustomOption(voucherModal, "Loại giảm giá", "fixed");
    await expect(voucherModal.locator("#voucher-max-discount")).toHaveCount(0);
    await voucherModal.locator("#voucher-discount-value").fill("200000");
    await voucherModal.locator("#voucher-min-order").fill("1000000");
    await voucherModal.getByRole("button", { name: "Tạo voucher" }).click();
    await expect(voucherModal).toBeHidden();

    await expect(page.getByText("Đã tạo mã giảm giá TET2026")).toBeVisible();
    await expect(page.getByText("TET2026", { exact: true })).toBeVisible();

    await page.getByRole("button", { name: "Tạm tắt voucher TET2026" }).click();
    await expect(page.getByText("Đã tạm tắt mã giảm giá TET2026")).toBeVisible();

    const voucherA11y = await new AxeBuilder({ page })
      .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"])
      .analyze();
    expect(voucherA11y.violations).toEqual([]);
  });

  test("blocks users without marketing.write with 403", async ({ page }) => {
    await mockMarketingBackend(page, noMarketingAuth);
    await page.goto("/marketing");
    await expect(page.getByRole("heading", { name: "Bạn chưa có quyền truy cập" })).toBeVisible();
  });
});

for (const width of [390, 1280]) {
  test(`a product after the first hundred can be linked to a campaign at ${width}px, by keyboard`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    const writes: { method: string; path: string; body: Record<string, unknown> }[] = [];
    await mockMarketingBackend(page, marketingAuth, { extraProducts: 119, writes });
    await page.goto("/marketing");
    await page.getByRole("button", { name: "Quản lý" }).click();

    const add = page.getByRole("button", { name: "Thêm sản phẩm" });
    await add.focus();
    await page.keyboard.press("Enter");
    const picker = getModal(page, "Thêm sản phẩm");
    await expect(picker.getByText("Chiến dịch tối đa 200 sản phẩm.")).toBeVisible();
    await expect(picker.getByLabel("Tìm sản phẩm theo tên hoặc SKU")).toBeFocused();
    await page.keyboard.type("Trà mẫu 115");
    const choice = picker.getByLabel(/Chọn Trà mẫu 115/);
    await expect(choice).toBeVisible();
    await choice.focus();
    await page.keyboard.press("Space");
    const pickerA11y = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"]).analyze();
    expect(pickerA11y.violations).toEqual([]);
    await picker.getByRole("button", { name: "Thêm 1 sản phẩm đã chọn" }).press("Enter");
    await expect(picker).toBeHidden();
    await expect(add).toBeFocused();

    const chosen = page.getByRole("list", { name: "Sản phẩm đã chọn cho chiến dịch" });
    await expect(chosen.getByText("Trà mẫu 115")).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    await page.getByRole("button", { name: "Lưu sản phẩm chiến dịch" }).click();
    await expect(page.getByText(/Đã cập nhật 1 sản phẩm gắn chiến dịch/)).toBeVisible();
    expect(writes.at(-1)?.body.productIds).toEqual(["00000000-0000-7000-8000-000000000115"]);

    // A saved product stays visible and removable although it is far down the catalogue.
    await chosen.getByRole("button", { name: "Bỏ Trà mẫu 115" }).click();
    await expect(page.getByText("Chưa gắn sản phẩm nào.")).toBeVisible();
    const pageA11y = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"]).analyze();
    expect(pageA11y.violations).toEqual([]);
  });

  test(`manual sending goes back a page after the last row of the last page at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await mockMarketingBackend(page, marketingAuth, { waitingRecipients: 21 });
    await page.goto("/marketing");
    await page.getByRole("button", { name: "Quản lý" }).click();

    const sending = page.getByRole("region", { name: /Màn hình gửi tay chiến dịch/ });
    await selectCustomOption(sending, "Lọc trạng thái người nhận", "selected");
    await sending.getByRole("button", { name: "Trang sau" }).click();
    // Rows on a wide screen, cards on a phone.
    const customer = (name: string) => sending.getByText(name, { exact: true }).filter({ visible: true }).first();
    await expect(customer("Khách mẫu 021")).toBeVisible();
    await sending.getByRole("button", { name: /^Đã gửi/ }).click();

    await expect(customer("Khách mẫu 001")).toBeVisible();
    await expect(customer("Khách mẫu 020")).toBeVisible();
    await expect(sending.getByText("Không có người nhận nào khớp trạng thái đang lọc.")).toHaveCount(0);
  });
}

test("staff without the catalog see plain words, not a permission code, on a campaign without products", async ({ page }) => {
  await mockMarketingBackend(page, makeAuth(STAFF_MARKETING_ID, "Hải Đăng", ["marketing.write"]));
  await page.goto("/marketing");
  await page.getByRole("button", { name: "Quản lý" }).click();
  await expect(page.getByText("Chưa gắn sản phẩm nào (bạn chưa có quyền xem danh mục sản phẩm).")).toBeVisible();
  await expect(page.getByText("catalog.read")).toHaveCount(0);
});

test("date and time picker in a dialog works by keyboard alone", async ({ page }) => {
  await mockMarketingBackend(page, ownerMarketingAuth);
  await page.goto("/marketing");
  await page.getByRole("tab", { name: "Mã giảm giá (Voucher)" }).click();
  await page.getByRole("button", { name: "Sửa voucher THGT98AB" }).click();
  const voucher = getModal(page, /THGT98AB/);
  const trigger = voucher.getByRole("combobox", { name: "Bắt đầu hiệu lực" });
  await trigger.focus();
  await page.keyboard.press("Enter");
  const picker = page.getByRole("dialog", { name: "Chọn Bắt đầu hiệu lực" });
  const tabTo = async (role: "button" | "textbox" | "option", name: string) => {
    for (let step = 0; step < 12; step += 1) {
      await page.keyboard.press("Tab");
      if (await picker.getByRole(role, { name, exact: true }).evaluate(node => node === document.activeElement)) return;
    }
    throw new Error(`Tab never reached ${name}`);
  };
  await tabTo("button", "01/12/2026");
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("Enter");
  await expect(trigger).toContainText("02/12/2026 07:00");
  await tabTo("textbox", "Giờ");
  await page.keyboard.type("09");
  await tabTo("textbox", "Phút");
  await page.keyboard.type("30");
  await expect(trigger).toContainText("02/12/2026 09:30");
  await page.keyboard.press("Escape");
  await expect(picker).toBeHidden();
  await expect(voucher).toBeVisible();
  await expect(trigger).toBeFocused();
});

test.describe("on a computer outside Vietnam", () => {
  test.use({ timezoneId: "America/New_York" });

  test("campaign, voucher and tracking link times are Vietnam times", async ({ page }) => {
    const writes: { method: string; path: string; body: Record<string, unknown> }[] = [];
    await mockMarketingBackend(page, ownerMarketingAuth, { linkExpiresAt: "2099-06-30T17:00:00Z", writes });
    await page.goto("/marketing");
    await page.getByRole("button", { name: "Quản lý" }).click();
    await page.getByRole("button", { name: "Sửa thông tin" }).click();
    const campaign = getModal(page, "Sửa chiến dịch am-tu-sa-thang-12");
    await expect(campaign.getByRole("combobox", { name: "Thời điểm bắt đầu" })).toContainText("10/12/2026 07:00");
    await expect(campaign.getByRole("combobox", { name: "Thời điểm kết thúc" })).toContainText("31/12/2026 07:00");
    await campaign.getByRole("combobox", { name: "Thời điểm bắt đầu" }).click();
    const picker = page.getByRole("dialog", { name: "Chọn Thời điểm bắt đầu" });
    await picker.getByRole("button", { name: "11/12/2026", exact: true }).click();
    await page.keyboard.press("Escape");
    await campaign.getByRole("button", { name: "Lưu thay đổi" }).click();
    await expect.poll(() => writes.find(write => write.method === "PATCH")?.body.startsAt).toBe("2026-12-11T00:00:00.000Z");

    await page.goto("/marketing");
    await page.getByRole("tab", { name: "Mã giảm giá (Voucher)" }).click();
    await page.getByRole("button", { name: "Sửa voucher THGT98AB" }).click();
    const voucher = getModal(page, /THGT98AB/);
    await expect(voucher.getByRole("combobox", { name: "Bắt đầu hiệu lực" })).toContainText("01/12/2026 07:00");
    await expect(voucher.getByRole("combobox", { name: "Kết thúc hiệu lực" })).toContainText("30/01/2027 07:00");
    await closeModal(voucher);

    await page.getByRole("tab", { name: "Liên kết theo dõi & mã QR" }).click();
    await page.getByRole("button", { name: "Sửa liên kết /r/QrTet26A" }).click();
    const link = getModal(page, "Sửa liên kết /r/QrTet26A");
    await expect(link.getByText("01/07/2099 00:00")).toBeVisible();
    await link.getByRole("button", { name: "Lưu thay đổi" }).click();
    await expect(link).toBeHidden();
    expect(writes.at(-1)?.body.expiresAt).toBe("2099-06-30T17:00:00.000Z");
  });
});
