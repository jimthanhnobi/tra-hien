import assert from "node:assert/strict";
import test from "node:test";
import {
  buildTrackingLinkUrl,
  isValidInternalTargetPath,
  isValidTrackingCodeFormat,
  marketingQueryKeys,
  trackingChannelLabel,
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
