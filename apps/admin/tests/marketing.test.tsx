import assert from "node:assert/strict";
import test from "node:test";
import { AdminApi, ApiError } from "../src/lib/api";
import { referralRulesText } from "../src/components/marketing/referrals-tab";
import {
  allowedNextCampaignStatuses,
  buildCampaignFilterPayload,
  buildCampaignFinanceWaterfallBars,
  buildCampaignFunnelBars,
  buildCreateVoucherPayload,
  buildPatchVoucherPayload,
  buildTrackingLinkUrl,
  storePublicHostLabel,
  computeManualSendProgress,
  exclusionReasonLabel,
  formatAttributionWindow,
  formatCampaignRate,
  formatCampaignRoi,
  formatVoucherDiscount,
  hasCostMetrics,
  isSafeZaloUrl,
  isTerminalCampaignStatus,
  isValidCampaignCode,
  isValidInternalTargetPath,
  isValidTrackingCodeFormat,
  isValidVoucherCode,
  MarketingApi,
  marketingQueryKeys,
  MAX_SKIP_REASON_LENGTH,
  referralRejectReasonLabel,
  referralStatusLabel,
  setVoucherDiscountType,
  trackingChannelLabel,
  validateCampaignForm,
  validateSkipReason,
  validateTrackingLinkForm,
  validateVoucherForm,
  vnLocalMs,
  vnLocalToUtcIso,
  voucherKindLabel,
  voucherStatusLabel,
  type CampaignMetricsView,
  type VoucherFormValues
} from "../src/lib/marketing-api";

test("P5-01: isValidInternalTargetPath rejects Open Redirects and accepts internal paths", () => {
  assert.equal(isValidInternalTargetPath("/"), true);
  assert.equal(isValidInternalTargetPath("/san-pham/am-tu-sa"), true);
  assert.equal(isValidInternalTargetPath("/danh-muc/am?page=2"), true);

  for (const bad of ["", "https://evil.example", "//evil.example", "/\\evil", "/a/../b", "/co khoang trang"]) {
    assert.equal(isValidInternalTargetPath(bad), false, `Expected invalid: ${bad}`);
  }
});

test("P5-01: validateTrackingLinkForm enforces code, targetPath, channel, label and future expiresAt on create", () => {
  const valid = validateTrackingLinkForm(
    {
      targetPath: "/san-pham/am-tu-sa",
      channel: "zalo_personal",
      label: "QR thẻ cảm ơn",
      code: "QrTet26A",
      expiresAt: "2099-01-01T00:00"
    },
    "create"
  );
  assert.equal(valid.ok, true);

  const invalid = validateTrackingLinkForm(
    {
      targetPath: "https://evil.example",
      channel: "invalid_channel",
      label: "x".repeat(161),
      code: "bad!",
      expiresAt: "2020-01-01T00:00"
    },
    "create"
  );
  assert.equal(invalid.ok, false);
  if (!invalid.ok) {
    assert.ok(invalid.errors.targetPath);
    assert.ok(invalid.errors.channel);
    assert.ok(invalid.errors.label);
    assert.ok(invalid.errors.code);
    assert.ok(invalid.errors.expiresAt);
  }
});

test("P5-01: helpers format tracking URL, channel labels, codes, and keep query keys isolated from auth", () => {
  assert.equal(buildTrackingLinkUrl("AbCd1234", "https://shop.trahien.vn/"), "https://shop.trahien.vn/r/AbCd1234");
  assert.equal(buildTrackingLinkUrl("AbCd1234"), "https://tratamgiao.vn/r/AbCd1234");
  assert.equal(storePublicHostLabel(), "tratamgiao.vn");
  assert.equal(trackingChannelLabel("zalo_personal"), "Zalo cá nhân");
  assert.equal(trackingChannelLabel(null), "Chưa gắn kênh");
  assert.equal(isValidTrackingCodeFormat("AbCd1234"), true);
  assert.equal(isValidTrackingCodeFormat("ab"), false);
  assert.notEqual(marketingQueryKeys.root[0], "auth");
  assert.notEqual(marketingQueryKeys.trackingLinks("", true, 1, 20)[0], "auth");
});

test("P5-02: campaign validation, state machine (GAP-P5-12), filter builder, and exclusion labels", () => {
  assert.equal(isValidCampaignCode("am-tu-sa-2026"), true);
  assert.equal(isValidCampaignCode("AB"), false);
  assert.equal(isValidCampaignCode("UPPER-CASE"), false);

  assert.deepEqual(allowedNextCampaignStatuses("draft"), ["active", "cancelled"]);
  assert.deepEqual(allowedNextCampaignStatuses("active"), ["completed", "cancelled"]);
  assert.deepEqual(allowedNextCampaignStatuses("completed"), []);
  assert.deepEqual(allowedNextCampaignStatuses("cancelled"), []);
  assert.equal(isTerminalCampaignStatus("completed"), true);
  assert.equal(isTerminalCampaignStatus("cancelled"), true);
  assert.equal(isTerminalCampaignStatus("draft"), false);

  const validCampaign = validateCampaignForm(
    {
      code: "tet-2026-zalo",
      name: "Chào hàng Tết 2026",
      kind: "new_arrival",
      channel: "zalo_personal",
      landingPath: "/san-pham/am-tu-sa",
      messageTemplate: "Chào {ten}, xem {san_pham} tại {link}",
      startsAt: "2026-12-10T08:00",
      endsAt: "2026-12-20T08:00",
      budgetVnd: "2000000"
    },
    "create"
  );
  assert.equal(validCampaign.ok, true);

  const invalidCampaign = validateCampaignForm(
    {
      code: "BAD!",
      name: "   ",
      kind: "new_arrival",
      channel: "zalo_personal",
      landingPath: "https://evil.example/redirect",
      messageTemplate: "",
      startsAt: "2026-12-20T08:00",
      endsAt: "2026-12-10T08:00",
      budgetVnd: "-100"
    },
    "create"
  );
  assert.equal(invalidCampaign.ok, false);
  if (!invalidCampaign.ok) {
    assert.ok(invalidCampaign.errors.code);
    assert.ok(invalidCampaign.errors.name);
    assert.ok(invalidCampaign.errors.landingPath);
    assert.ok(invalidCampaign.errors.endsAt);
    assert.ok(invalidCampaign.errors.budgetVnd);
  }

  const goodFilter = buildCampaignFilterPayload({
    customerGroups: ["retail"],
    vipFilter: "true",
    tagIds: [],
    purchasedWithinDays: "90",
    notPurchasedForDays: "",
    minLtvVnd: "1000000",
    maxLtvVnd: "5000000"
  });
  assert.equal(goodFilter.ok, true);
  if (goodFilter.ok) {
    assert.deepEqual(goodFilter.payload.customerGroups, ["retail"]);
    assert.equal(goodFilter.payload.isVip, true);
    assert.equal(goodFilter.payload.purchasedWithinDays, 90);
    assert.equal(goodFilter.payload.minLtvVnd, 1_000_000);
    assert.equal(goodFilter.payload.maxLtvVnd, 5_000_000);
  }

  const badLtvRange = buildCampaignFilterPayload({
    customerGroups: [],
    vipFilter: "",
    tagIds: [],
    purchasedWithinDays: "",
    notPurchasedForDays: "",
    minLtvVnd: "5000000",
    maxLtvVnd: "1000000"
  });
  assert.equal(badLtvRange.ok, false);

  assert.match(exclusionReasonLabel("no_consent"), /đồng ý nhận tin/);
  assert.match(exclusionReasonLabel("care_cooldown_180d"), /180 ngày/);
  assert.notEqual(marketingQueryKeys.campaigns("", "", "", 1, 20)[0], "auth");
});

test("P5-03: isSafeZaloUrl, validateSkipReason, and computeManualSendProgress enforce DEC-17 safety rules", () => {
  assert.equal(isSafeZaloUrl("https://zalo.me/0901234567"), true);
  assert.equal(isSafeZaloUrl("https://zalo.me/0381234567"), true);
  for (const unsafe of [
    null,
    undefined,
    "",
    "https://zalo.me/0000000000",
    "https://zalo.me/+84901234567",
    "https://zalo.me/090123456",
    "http://zalo.me/0901234567",
    "https://evil.example/0901234567",
    "javascript:alert(1)"
  ]) {
    assert.equal(isSafeZaloUrl(unsafe), false, `Expected unsafe Zalo URL to be rejected: ${String(unsafe)}`);
  }

  const okReason = validateSkipReason("  Khách đã rút đồng ý  ");
  assert.equal(okReason.ok, true);
  if (okReason.ok) assert.equal(okReason.reason, "Khách đã rút đồng ý");

  assert.equal(validateSkipReason("   ").ok, false);
  assert.equal(validateSkipReason("bad\u0000text").ok, false);
  assert.equal(validateSkipReason("a".repeat(MAX_SKIP_REASON_LENGTH)).ok, true);
  assert.equal(validateSkipReason("a".repeat(MAX_SKIP_REASON_LENGTH + 1)).ok, false);

  const emptyProgress = computeManualSendProgress({ total: 0, selected: 0, sent: 0, skipped: 0 });
  assert.equal(emptyProgress.processed, 0);
  assert.equal(emptyProgress.percent, 0);

  const partial = computeManualSendProgress({ total: 4, selected: 1, sent: 2, skipped: 1 });
  assert.equal(partial.processed, 3);
  assert.equal(partial.percent, 75);

  const careCooldownErr = new ApiError(409, { code: "care_cooldown_180d" });
  assert.equal(careCooldownErr.code, "care_cooldown_180d");
  assert.match(careCooldownErr.message, /180 ngày/);

  const recentMsgErr = new ApiError(409, { code: "recent_campaign_message" });
  assert.equal(recentMsgErr.code, "recent_campaign_message");
  assert.match(recentMsgErr.message, /chiến dịch khác/);
});

test("P5-04: campaign metrics helpers handle costs.read gating, negative profit/ROI, null bounds, and SVG chart bars", () => {
  const salesMetrics: CampaignMetricsView = {
    campaignId: "00000000-0000-7000-8000-00000000c101",
    campaignCode: "am-tu-sa-12",
    campaignName: "Ấm Tử Sa 12",
    kind: "new_arrival",
    channel: "zalo_personal",
    status: "active",
    startsAt: null,
    endsAt: null,
    attributionWindowStartsAt: null,
    attributionWindowEndsAtExclusive: null,
    generatedAtUtc: "2026-12-20T08:00:00Z",
    budgetVnd: 2_000_000,
    recipientsCount: 10,
    selectedRecipientsCount: 2,
    sentRecipientsCount: 8,
    skippedRecipientsCount: 0,
    clickedRecipientsCount: 4,
    totalNonBotClicksCount: 9,
    clickRatePercent: 50,
    attributedOrdersCount: 3,
    deliveredOrdersCount: 2,
    conversionRatePercent: 50,
    grossMerchandiseVnd: 2_000_000,
    shippingFeeRevenueVnd: 60_000,
    refundsVnd: 200_000,
    netRevenueVnd: 1_860_000,
    marketingExpenseVnd: 1_000_000
  };

  // Without costs.read fields, hasCostMetrics MUST be false and waterfall bars MUST be empty.
  assert.equal(hasCostMetrics(salesMetrics), false);
  assert.deepEqual(buildCampaignFinanceWaterfallBars(salesMetrics), []);
  assert.match(formatAttributionWindow(null, null), /Toàn thời gian/);
  assert.match(formatAttributionWindow("2026-12-01T00:00:00Z", null), /không giới hạn kết thúc/);
  assert.match(formatAttributionWindow(null, "2026-12-24T00:00:00Z"), /\+14 ngày/);
  assert.equal(formatCampaignRate(50), "50,0%");
  assert.equal(formatCampaignRate(null), "—");
  assert.match(formatCampaignRoi(null), /chưa có chi phí M/);
  assert.equal(formatCampaignRoi(140), "+140,0%");
  assert.equal(formatCampaignRoi(-65.25), "-65,25%");

  const funnel = buildCampaignFunnelBars(salesMetrics);
  assert.equal(funnel.length, 5);
  assert.equal(funnel[0]?.ratio, 1);
  assert.equal(funnel[4]?.count, 2);

  // With costs.read and negative GP / negative profitAfterMarketingVnd (no clamping < 0).
  const ownerLossMetrics: CampaignMetricsView = {
    ...salesMetrics,
    soldCogsVnd: 2_400_000,
    returnRestockCogsVnd: 100_000,
    cogsVnd: 2_300_000,
    grossProfitVnd: -440_000,
    profitAfterMarketingVnd: -1_440_000,
    roiPercent: -144,
    missingOrderLineCostCount: 1,
    profitDefinitionNote: "Lãi sau marketing (GP - M); chưa trừ chi phí vận hành (F) và chi phí cố định/khác (X).",
    profitWarningMessage: "Lãi chưa chính xác"
  };

  assert.equal(hasCostMetrics(ownerLossMetrics), true);
  const waterfall = buildCampaignFinanceWaterfallBars(ownerLossMetrics);
  assert.equal(waterfall.length, 5);
  assert.equal(waterfall[2]?.code, "GP");
  assert.equal(waterfall[2]?.value, -440_000);
  assert.equal(waterfall[2]?.tone, "negative");
  assert.equal(waterfall[4]?.code, "GP-M");
  assert.equal(waterfall[4]?.value, -1_440_000);
  assert.equal(waterfall[4]?.tone, "negative");

  // Query key isolation from auth.
  assert.notEqual(marketingQueryKeys.campaignMetrics(salesMetrics.campaignId)[0], "auth");
});

test("P5-05: voucher validation, formatting, referral labels, and query key isolation", () => {
  assert.equal(isValidVoucherCode("TET2026"), true);
  assert.equal(isValidVoucherCode("ab"), false);
  assert.equal(isValidVoucherCode("BAD-CODE"), false);

  assert.equal(
    formatVoucherDiscount({ discountType: "fixed", discountValue: 150000, maxDiscountVnd: null }),
    "150.000 ₫"
  );
  assert.equal(
    formatVoucherDiscount({ discountType: "percent", discountValue: 15, maxDiscountVnd: 300000 }),
    "15% (tối đa 300.000 ₫)"
  );

  assert.equal(referralStatusLabel("rewarded"), "Đã phát hành thưởng");
  assert.match(referralRejectReasonLabel("order_cancelled"), /hủy/);
  assert.match(referralRejectReasonLabel("order_delivery_failed"), /thất bại/);
  assert.match(referralRejectReasonLabel("order_below_minimum"), /dưới mức tối thiểu/);
  assert.match(referralRejectReasonLabel("commercial_refund"), /hoàn tiền thương mại/);
  assert.match(referralRejectReasonLabel("referrer_erased"), /xóa dữ liệu/);
  assert.match(referralRejectReasonLabel("yearly_reward_cap_reached"), /20 lượt thưởng\/năm/);
  assert.equal(voucherKindLabel("referral_reward"), "Thưởng giới thiệu");
  assert.equal(voucherStatusLabel("disabled"), "Đã tạm tắt");

  const percentForm: VoucherFormValues = {
    code: "TET2026",
    discountType: "percent",
    discountValue: "20",
    maxDiscountVnd: "300000",
    minOrderVnd: "500000",
    usageLimit: "100",
    perCustomerLimit: "1",
    boundCustomerId: "",
    startsAt: "2026-12-10T00:00",
    endsAt: "2026-12-31T23:59",
    status: "active"
  };
  assert.equal(validateVoucherForm(percentForm, "create").ok, true);
  assert.equal(buildCreateVoucherPayload(percentForm).maxDiscountVnd, 300000);
  assert.equal(buildPatchVoucherPayload("rv-1", percentForm).maxDiscountVnd, 300000);

  // Switching discountType from percent -> fixed MUST clear maxDiscountVnd and send null to backend.
  const staleFixedForm: VoucherFormValues = {
    ...percentForm,
    discountType: "fixed",
    discountValue: "150000"
  };
  const staleFixedValidation = validateVoucherForm(staleFixedForm, "create");
  assert.equal(staleFixedValidation.ok, false);
  if (!staleFixedValidation.ok) {
    assert.ok(staleFixedValidation.errors.maxDiscountVnd);
  }
  assert.equal(buildCreateVoucherPayload(staleFixedForm).maxDiscountVnd, null);
  assert.equal(buildPatchVoucherPayload("rv-1", staleFixedForm).maxDiscountVnd, null);

  const switchedToFixed = setVoucherDiscountType(
    { ...percentForm, discountValue: "150000" },
    "fixed"
  );
  assert.equal(switchedToFixed.discountType, "fixed");
  assert.equal(switchedToFixed.maxDiscountVnd, "");
  assert.equal(validateVoucherForm(switchedToFixed, "create").ok, true);
  assert.equal(buildCreateVoucherPayload(switchedToFixed).maxDiscountVnd, null);
  assert.equal(buildPatchVoucherPayload("rv-1", switchedToFixed).maxDiscountVnd, null);

  const invalidVoucher = validateVoucherForm(
    {
      code: "X",
      discountType: "percent",
      discountValue: "60",
      maxDiscountVnd: "0",
      minOrderVnd: "-1",
      usageLimit: "0",
      perCustomerLimit: "0",
      boundCustomerId: "not-a-uuid",
      startsAt: "2026-12-20T00:00",
      endsAt: "2026-12-10T00:00",
      status: "active"
    },
    "create"
  );
  assert.equal(invalidVoucher.ok, false);
  if (!invalidVoucher.ok) {
    assert.ok(invalidVoucher.errors.code);
    assert.ok(invalidVoucher.errors.discountValue);
    assert.ok(invalidVoucher.errors.maxDiscountVnd);
    assert.ok(invalidVoucher.errors.minOrderVnd);
    assert.ok(invalidVoucher.errors.usageLimit);
    assert.ok(invalidVoucher.errors.perCustomerLimit);
    assert.ok(invalidVoucher.errors.boundCustomerId);
    assert.ok(invalidVoucher.errors.endsAt);
  }

  assert.notEqual(marketingQueryKeys.referrals("", 1, 20)[0], "auth");
  assert.notEqual(marketingQueryKeys.vouchers("", "", "", 1, 20)[0], "auth");
});

test("times typed in marketing forms are Vietnam times on a computer in another time zone", () => {
  const before = process.env.TZ;
  process.env.TZ = "America/New_York";
  try {
    assert.notEqual(new Date("2026-12-10T08:00").toISOString(), "2026-12-10T01:00:00.000Z");
    const form: VoucherFormValues = {
      code: "TET2026", discountType: "fixed", discountValue: "100000", maxDiscountVnd: "", minOrderVnd: "0",
      usageLimit: "", perCustomerLimit: "1", boundCustomerId: "",
      startsAt: "2026-12-10T08:00", endsAt: "2026-12-11T00:00", status: "active"
    };
    assert.equal(buildCreateVoucherPayload(form).startsAt, "2026-12-10T01:00:00.000Z");
    assert.equal(buildPatchVoucherPayload("v1", form).endsAt, "2026-12-10T17:00:00.000Z");
    assert.equal(vnLocalToUtcIso("2026-12-10T08:00"), "2026-12-10T01:00:00.000Z");
    assert.equal(vnLocalToUtcIso("  "), null);
    assert.ok(Number.isNaN(vnLocalMs("2026-02-30T08:00")));
  } finally {
    if (before === undefined) delete process.env.TZ;
    else process.env.TZ = before;
  }
});

test("the referral text quotes the amounts set in settings and no amount when they cannot be read", () => {
  const values = {
    "referral.welcome_discount_vnd": 50_000, "referral.welcome_min_order_vnd": 300_000,
    "referral.qualify_after_days": 10, "referral.max_rewards_per_year": 5,
    "referral.reward_voucher": { type: "fixed", value: 100_000, max_discount_vnd: null, min_order_vnd: 500_000, valid_days: 90 }
  };
  const text = referralRulesText(values);
  for (const part of ["300.000 ₫", "50.000 ₫", "10 ngày", "100.000 ₫", "5 lần"]) assert.ok(text.includes(part), part);
  assert.match(referralRulesText({ ...values, "referral.reward_voucher": { type: "percent", value: 15, max_discount_vnd: 200_000 } }), /15% \(nhiều nhất 200\.000 ₫\)/);
  for (const missing of [undefined, {}, { ...values, "referral.reward_voucher": null }]) {
    assert.doesNotMatch(referralRulesText(missing), /\d/);
  }
});

test("the campaign pick list reads every page", async t => {
  const pages: string[] = [];
  const NativeRequest = globalThis.Request;
  t.after(() => { globalThis.Request = NativeRequest; });
  globalThis.Request = class extends NativeRequest {
    constructor(input: RequestInfo | URL, init?: RequestInit) {
      super(typeof input === "string" ? new URL(input, "https://admin.example.invalid") : input, init);
    }
  };
  const admin = new AdminApi((async (input: Request) => {
    const page = new URL(input.url).searchParams.get("page")!;
    pages.push(page);
    return Response.json({ items: page === "1" ? Array.from({ length: 100 }, (_, i) => ({ id: `c${i}` })) : [{ id: "c100" }], page: Number(page), pageSize: 100, totalItems: 101 });
  }) as typeof fetch);
  const rows = await new MarketingApi(admin, "staff-1").listAllCampaigns();
  assert.deepEqual(pages, ["1", "2"]);
  assert.equal(rows.at(-1)?.id, "c100");
});
