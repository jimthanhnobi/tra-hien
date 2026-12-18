import { expect, test } from "@playwright/test";
import { clickSegmentedTab, getModal } from "./ui-helpers";

const staffId = "00000000-0000-7000-8000-000000000001";
const reviewId1 = "00000000-0000-7000-8000-000000000101";
const reviewId2 = "00000000-0000-7000-8000-000000000102";
const orderId = "00000000-0000-7000-8000-000000000201";
const orderLineId = "00000000-0000-7000-8000-000000000301";
const orderLineId2 = "00000000-0000-7000-8000-000000000302";
const productId = "00000000-0000-7000-8000-000000000401";
const variantId = "00000000-0000-7000-8000-000000000501";
const customerId1 = "00000000-0000-7000-8000-000000000601";
const customerId2 = "00000000-0000-7000-8000-000000000602";

test("P5-07 Admin /content Reviews tab lists pending reviews, approves, and rejects with reason", async ({ page }) => {
  const reviews = [
    {
      id: reviewId1,
      productId,
      productName: "Ấm Văn Lộ Chu Nê",
      productSlug: "am-van-lo-chu-ne",
      orderLineId,
      orderCode: "TP261201RV01",
      customerId: customerId1,
      displayName: "Anh T.",
      rating: 5,
      content: "Ấm tử sa đất chu nê hoàn thiện rất tinh xảo, nắp khít và rót nước rất êm.",
      status: "pending",
      rejectReason: null as string | null,
      createdAt: "2026-12-07T08:00:00Z",
      moderatedBy: null as string | null,
      moderatedAt: null as string | null,
      media: []
    },
    {
      id: reviewId2,
      productId,
      productName: "Ấm Văn Lộ Chu Nê",
      productSlug: "am-van-lo-chu-ne",
      orderLineId: orderLineId2,
      orderCode: "TP261201RV02",
      customerId: customerId2,
      displayName: "Chị L.",
      rating: 1,
      content: "Quảng cáo bán sim số đẹp liên hệ 0909999999 ngay hôm nay nhé.",
      status: "pending",
      rejectReason: null as string | null,
      createdAt: "2026-12-07T07:00:00Z",
      moderatedBy: null as string | null,
      moderatedAt: null as string | null,
      media: []
    }
  ];

  await page.route("**/api/v1/admin/**", async (route) => {
    const reqUrl = new URL(route.request().url());
    const resource = reqUrl.pathname.slice("/api/v1/admin/".length);
    const method = route.request().method();

    if (resource === "auth/me") {
      return route.fulfill({
        json: {
          passwordChangeRequired: false,
          totpRequired: false,
          user: {
            id: staffId,
            email: "content@example.invalid",
            displayName: "Nội dung",
            isActive: true,
            mustChangePassword: false,
            totpEnabled: true,
            roles: ["content"],
            permissions: ["content.write", "content.publish"],
            rowVersion: "1"
          }
        }
      });
    }
    if (resource === "auth/csrf") return route.fulfill({ json: { token: "review-csrf", actorId: staffId } });
    if (resource === "articles") return route.fulfill({ json: { items: [], page: 1, pageSize: 20, totalItems: 0 } });
    if (resource === "reviews" && method === "GET") {
      const status = reqUrl.searchParams.get("status");
      const filtered = status ? reviews.filter((r) => r.status === status) : reviews;
      return route.fulfill({ json: { items: filtered, page: 1, pageSize: 20, totalItems: filtered.length } });
    }
    if (resource === `reviews/${reviewId1}/approve` && method === "POST") {
      expect(route.request().headers()["x-csrf-token"]).toBe("review-csrf");
      reviews[0].status = "approved";
      reviews[0].moderatedBy = staffId;
      reviews[0].moderatedAt = "2026-12-08T08:00:00Z";
      return route.fulfill({ json: reviews[0] });
    }
    if (resource === `reviews/${reviewId2}/reject` && method === "POST") {
      expect(route.request().headers()["x-csrf-token"]).toBe("review-csrf");
      const body = route.request().postDataJSON() as { reason: string };
      reviews[1].status = "rejected";
      reviews[1].rejectReason = body.reason;
      reviews[1].moderatedBy = staffId;
      reviews[1].moderatedAt = "2026-12-08T08:01:00Z";
      return route.fulfill({ json: reviews[1] });
    }
    throw new Error("Unexpected Admin route " + resource);
  });

  await page.goto("/content");
  await clickSegmentedTab(page, "Đánh giá", { exact: true });
  await expect(page.getByText("Ấm tử sa đất chu nê hoàn thiện rất tinh xảo")).toBeVisible();

  const firstReviewRow = page.getByRole("row", { name: /TP261201RV01/ });
  await firstReviewRow.getByRole("button", { name: "Duyệt hiển thị" }).click();
  await expect(page.getByText("Đã duyệt đánh giá")).toBeVisible();

  const secondReviewRow = page.getByRole("row", { name: /TP261201RV02/ });
  await secondReviewRow.getByRole("button", { name: "Từ chối", exact: true }).click();
  const rejectModal = getModal(page, "Từ chối đánh giá sản phẩm");
  await expect(rejectModal).toBeVisible();
  await rejectModal.getByLabel(/Lý do từ chối \(tối thiểu 3 ký tự\)/).fill("Spam quảng cáo số điện thoại");
  await rejectModal.getByRole("button", { name: "Xác nhận từ chối" }).click();
  await expect(rejectModal).toBeHidden();
  await expect(page.getByText("Đã từ chối đánh giá.")).toBeVisible();
});

test("P5-07 Admin delivered order detail issues manual review link for Zalo sharing", async ({ page }) => {
  await page.route("**/api/v1/admin/**", async (route) => {
    const reqUrl = new URL(route.request().url());
    const resource = reqUrl.pathname.slice("/api/v1/admin/".length);
    const method = route.request().method();

    if (resource === "auth/me") {
      return route.fulfill({
        json: {
          passwordChangeRequired: false,
          totpRequired: false,
          user: {
            id: staffId,
            email: "owner@example.invalid",
            displayName: "Chủ shop",
            isActive: true,
            mustChangePassword: false,
            totpEnabled: true,
            roles: ["owner"],
            permissions: ["orders.read", "orders.write"],
            rowVersion: "1"
          }
        }
      });
    }
    if (resource === "auth/csrf") return route.fulfill({ json: { token: "order-csrf", actorId: staffId } });
    if (resource === `orders/${orderId}` && method === "GET") {
      return route.fulfill({
        json: {
          id: orderId,
          code: "TP261201RV01",
          origin: "web",
          salesChannel: "web",
          customerId: customerId1,
          customerCode: "KH-9001",
          status: "delivered",
          paymentMethod: "cod",
          paymentStatus: "paid",
          isBackfilled: false,
          contactName: "Nguyễn Văn Tuấn",
          contactPhone: "+84901111111",
          contactEmail: "buyer@example.invalid",
          receiverName: "Nguyễn Văn Tuấn",
          receiverPhone: "+84901111111",
          provinceCode: "79",
          provinceName: "TP. HCM",
          wardCode: "26734",
          wardName: "Bến Nghé",
          addressLine: "12 Nguyễn Huệ",
          customerNote: null,
          internalNote: null,
          statusReason: null,
          voucherId: null,
          referralCode: null,
          acquisitionSource: "direct",
          isFirstPurchase: true,
          subtotalVnd: 3500000,
          discountVnd: 0,
          discountNote: null,
          shippingFeeVnd: 0,
          totalVnd: 3500000,
          paidVnd: 3500000,
          refundedVnd: 0,
          overpaymentRefundedVnd: 0,
          confirmedPaidVnd: 3500000,
          effectivePaidVnd: 3500000,
          netPaidVnd: 3500000,
          remainingToPayVnd: 0,
          overpaidVnd: 0,
          isOverpaid: false,
          needsRefund: false,
          isExpiring: false,
          paymentDueAt: null,
          createdByStaffId: staffId,
          placedAt: "2026-12-01T08:00:00Z",
          confirmedAt: "2026-12-01T09:00:00Z",
          shippedAt: "2026-12-02T08:00:00Z",
          deliveredAt: "2026-12-03T08:00:00Z",
          failedAt: null,
          cancelledAt: null,
          createdAt: "2026-12-01T08:00:00Z",
          updatedAt: "2026-12-03T08:00:00Z",
          rowVersion: "1",
          warnings: [],
          lines: [
            {
              id: orderLineId,
              variantId,
              productId,
              sku: "ATS-CN-0001-180",
              productName: "Ấm Văn Lộ Chu Nê",
              variantName: "180ml",
              quantity: 1,
              returnedQuantity: 0,
              listPriceVnd: 3500000,
              unitPriceVnd: 3500000,
              priceSource: "list",
              lineTotalVnd: 3500000,
              unitCostVnd: null,
              priceOverrideReason: null
            }
          ],
          payments: [],
          refunds: [],
          shipments: [],
          returns: [],
          history: []
        }
      });
    }
    if (resource === `order-lines/${orderLineId}/review-link` && method === "POST") {
      expect(route.request().headers()["x-csrf-token"]).toBe("order-csrf");
      return route.fulfill({
        json: {
          orderLineId,
          orderId,
          orderCode: "TP261201RV01",
          productId,
          productName: "Ấm Văn Lộ Chu Nê",
          token: "TokZalo123",
          reviewUrl: "https://shop.trahien.vn/danh-gia/TokZalo123",
          expiresAt: "2027-02-06T08:00:00Z",
          reviewRequestedAt: "2026-12-08T08:00:00Z"
        }
      });
    }
    throw new Error("Unexpected Admin route " + resource);
  });

  await page.goto(`/orders/${orderId}`);
  await page.getByRole("button", { name: "Lấy link đánh giá" }).click();
  await expect(page.getByLabel("Link đánh giá Ấm Văn Lộ Chu Nê")).toHaveValue(
    "https://shop.trahien.vn/danh-gia/TokZalo123"
  );
  await expect(page.getByRole("button", { name: "Sao chép link" })).toBeVisible();
});
