import assert from "node:assert/strict";
import test from "node:test";
import { renderToStaticMarkup } from "react-dom/server";
import { SettingsScreen } from "../src/components/settings/settings-screen";
import { changedFields, fieldId, parseSettings, rebaseDraft, savedText, savedValue, settingSections, type Edits } from "../src/lib/settings-forms";
import type { SettingsValue } from "../src/lib/settings-api";

const section = (group: string) => settingSections.find(item => item.group === group)!;
const parse = (group: string, values: Record<string, SettingsValue>, edits: Edits) => parseSettings(section(group), values, edits);
const bank = { bin: "970436", bank_name: "Ngân hàng thử", account_number: "0123456789", account_name: "CUA HANG THU" };

test("settings screen is closed without settings.write", () => {
  const user = { permissions: ["content.write"] } as unknown as Parameters<typeof SettingsScreen>[0]["user"];
  assert.match(renderToStaticMarkup(<SettingsScreen user={user} />), /403/);
});

test("every field has its own id and only the changed keys are sent", () => {
  const ids = settingSections.flatMap(item => item.cards.flatMap(card => card.fields.map(fieldId)));
  assert.equal(new Set(ids).size, ids.length);

  const values = { "shipping.flat_fee_vnd": 30000, "shipping.free_threshold_vnd": 1000000 };
  assert.deepEqual(parse("shipping", values, { "shipping.flat_fee_vnd": "35.000" }), { ok: true, values: { "shipping.flat_fee_vnd": 35000 } });
  // The same amount written another way is not a change.
  assert.deepEqual(changedFields(section("shipping"), values, { "shipping.flat_fee_vnd": "30000" }), []);
  assert.deepEqual(parse("shipping", values, { "shipping.free_threshold_vnd": "" }), { ok: true, values: { "shipping.free_threshold_vnd": null } });
});

test("what was typed moves onto a newer copy, names what others changed, and ends when nothing differs", () => {
  const shipping = section("shipping");
  const group = (version: string, fee: number, free: number | null) => ({
    group: "shipping",
    version,
    values: { "shipping.flat_fee_vnd": fee, "shipping.free_threshold_vnd": free }
  });
  const draft = { base: group("1", 30000, 1000000), edits: { "shipping.flat_fee_vnd": "35.000" }, changedElsewhere: [] };

  const moved = rebaseDraft(shipping, draft, group("2", 40000, 1000000));
  assert.equal(moved?.base.version, "2");
  assert.deepEqual(moved?.edits, draft.edits);
  assert.deepEqual(moved?.changedElsewhere, ["shipping.flat_fee_vnd"]);
  // A second change elsewhere adds to the first.
  assert.deepEqual(rebaseDraft(shipping, moved!, group("3", 40000, null))?.changedElsewhere, ["shipping.flat_fee_vnd", "shipping.free_threshold_vnd"]);
  // The save went through but its answer was lost.
  assert.equal(rebaseDraft(shipping, draft, group("2", 35000, 1000000)), undefined);

  const [fee, free] = shipping.cards[0]!.fields;
  assert.equal(savedText(fee!, group("2", 40000, null).values), "40.000");
  assert.equal(savedText(free!, group("2", 40000, null).values), "để trống");
});

test("money and counts refuse anything that is not a plain whole number", () => {
  for (const wrong of ["", "-1", "1,5", "30.00", "1e5", "ba mươi", "99999999999999"]) {
    const result = parse("shipping", { "shipping.flat_fee_vnd": 30000 }, { "shipping.flat_fee_vnd": wrong });
    assert.equal(result.ok, false, wrong);
  }
  assert.equal(parse("orders", {}, { "orders.max_staff_discount_percent": "101" }).ok, false);
  assert.equal(parse("orders", {}, { "orders.bank_transfer_hold_hours": "0" }).ok, false);
});

test("a bank account is complete or not saved, and keeps leading zeros", () => {
  const edits = Object.fromEntries(Object.entries(bank).map(([key, value]) => ["payment.bank." + key, value]));
  assert.deepEqual(parse("payment", {}, edits), { ok: true, values: { "payment.bank": bank } });
  const partial = parse("payment", {}, { "payment.bank.account_number": "0123456789" });
  assert.equal(partial.ok, false);
  assert.deepEqual(Object.keys(partial.ok ? {} : partial.errors).sort(), ["payment.bank.account_name", "payment.bank.bank_name", "payment.bank.bin"]);
  assert.equal(parse("payment", { "payment.bank": bank }, { "payment.bank.bin": "97043" }).ok, false);
  // One changed part sends the whole account, because the API replaces it as a whole.
  assert.deepEqual(parse("payment", { "payment.bank": bank }, { "payment.bank.account_name": "TEN MOI" }), {
    ok: true,
    values: { "payment.bank": { ...bank, account_name: "TEN MOI" } }
  });
});

test("payment methods keep at least one", () => {
  const values = { "payment.methods_enabled": ["cod", "bank_transfer"] };
  assert.deepEqual(parse("payment", values, { "payment.methods_enabled.bank_transfer": false }), {
    ok: true,
    values: { "payment.methods_enabled": ["cod"] }
  });
  assert.equal(parse("payment", values, { "payment.methods_enabled.bank_transfer": false, "payment.methods_enabled.cod": false }).ok, false);
});

test("reward voucher, day ranges, emails, links and GA4 are checked before sending", () => {
  const voucher = { type: "fixed", value: 100000, max_discount_vnd: null, min_order_vnd: 500000, valid_days: 90 };
  const stored = { "referral.reward_voucher": voucher };
  assert.equal(parse("referral", stored, { "referral.reward_voucher.type": "percent" }).ok, false);
  assert.deepEqual(parse("referral", stored, { "referral.reward_voucher.type": "percent", "referral.reward_voucher.value": "10" }), {
    ok: true,
    values: { "referral.reward_voucher": { ...voucher, type: "percent", value: 10 } }
  });
  assert.equal(parse("seo", { "seo.transit_days": { min: 1, max: 5 } }, { "seo.transit_days.min": "6" }).ok, false);
  assert.deepEqual(parse("notify", {}, { "notify.shop_emails": "a@example.invalid\n b@example.invalid, a@example.invalid" }), {
    ok: true,
    values: { "notify.shop_emails": ["a@example.invalid", "b@example.invalid"] }
  });
  assert.equal(parse("notify", {}, { "notify.shop_emails": "khong-phai-email" }).ok, false);
  for (const link of ["http://zalo.me/1", "javascript:alert(1)", "https://u:p@zalo.me/1", "zalo"]) {
    assert.equal(parse("site", {}, { "site.zalo_url": link }).ok, false, link);
  }
  assert.equal(parse("seo", {}, { "seo.analytics.ga4_measurement_id": "UA-123" }).ok, false);
  assert.deepEqual(parse("seo", { "seo.analytics": { ga4_measurement_id: "G-ABCD1234" } }, { "seo.analytics.ga4_measurement_id": "" }), {
    ok: true,
    values: { "seo.analytics": { ga4_measurement_id: null } }
  });
});

test("shop details: links are completed, phone numbers checked, and every detail but the name can be cleared", () => {
  const send = (edits: Edits, saved: Record<string, SettingsValue> = {}) => parse("site", saved, edits);
  assert.deepEqual(send({ "site.zalo_url": " 0909 123 456 ", "site.facebook_url": "facebook.com/tratamgiao", "site.hotline": "0909 123 456" }), {
    ok: true,
    values: { "site.zalo_url": "https://zalo.me/0909123456", "site.facebook_url": "https://facebook.com/tratamgiao", "site.hotline": "0909 123 456" }
  });
  // The same number typed again is not a change.
  assert.deepEqual(changedFields(section("site"), { "site.zalo_url": "https://zalo.me/0909123456" }, { "site.zalo_url": "0909123456" }), []);
  assert.equal(send({ "site.hotline": "12345" }).ok, false);
  const saved = { "site.name": "Trà thử", "site.hotline": "0900000000", "site.address": "Số 1", "site.opening_hours": "8h", "site.zalo_url": "https://zalo.me/1", "site.facebook_url": "https://facebook.com/a" };
  for (const key of Object.keys(saved)) {
    const cleared = send({ [key]: "" }, saved);
    if (key === "site.name") assert.equal(cleared.ok, false);
    else assert.deepEqual(cleared, { ok: true, values: { [key]: null } });
  }
});

test("a setting that was never saved shows as empty, not as undefined", () => {
  for (const item of settingSections) {
    for (const field of item.cards.flatMap(card => card.fields)) {
      assert.ok(["", false, "fixed"].includes(savedValue(field, {})), fieldId(field));
    }
  }
});
