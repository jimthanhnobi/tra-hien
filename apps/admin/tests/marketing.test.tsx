import assert from "node:assert/strict";
import test from "node:test";
import {
  allowedNextCampaignStatuses,
  buildCampaignFilterPayload,
  buildTrackingLinkUrl,
  exclusionReasonLabel,
  isTerminalCampaignStatus,
  isValidCampaignCode,
  isValidInternalTargetPath,
  isValidTrackingCodeFormat,
  marketingQueryKeys,
  trackingChannelLabel,
  validateCampaignForm,
  validateTrackingLinkForm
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

  assert.match(exclusionReasonLabel("no_consent"), /Consent Gate/);
  assert.match(exclusionReasonLabel("care_cooldown_180d"), /180 ngày/);
  assert.notEqual(marketingQueryKeys.campaigns("", "", "", 1, 20)[0], "auth");
});
