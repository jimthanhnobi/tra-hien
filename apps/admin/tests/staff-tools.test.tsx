import assert from "node:assert/strict";
import { test } from "node:test";
import { ApiError } from "../src/lib/api";
import { auditActorLabel, auditEntityHref, auditQuery, auditValue, NO_AUDIT_FILTERS } from "../src/lib/audit-api";
import { customerPermissions, eraseBlockers, validateReasonText } from "../src/lib/customers-forms";
import { visibleNavigation } from "../src/lib/navigation";
import { buildSalePrice, discountedPrice, hasSalePrice, newSalePricePeriod, percentOff, salePriceState, type SalePrice } from "../src/lib/sale-prices-api";
import { deliveryErrorLabel, mayHaveArrived, notificationOrderHref } from "../src/lib/system-api";

const id = "00000000-0000-7000-8000-000000000001";

test("the audit log asks for whole Vietnamese days and leaves empty filters out", () => {
  assert.deepEqual(auditQuery(NO_AUDIT_FILTERS, 1, 20), { page: 1, pageSize: 20 });
  assert.deepEqual(auditQuery({ ...NO_AUDIT_FILTERS, from: "2026-12-31", to: "2026-12-31" }, 2, 50), {
    from: "2026-12-31", to: "2027-01-01", page: 2, pageSize: 50
  });
});

test("audit rows read in plain words and link only to records with a page", () => {
  assert.equal(auditValue("[redacted]"), "đã ẩn");
  assert.equal(auditValue(null), "trống");
  assert.equal(auditActorLabel({ actorType: "system", actorName: null }), "Hệ thống");
  assert.equal(auditEntityHref({ entityType: "crm.customers", entityId: id }), `/customers/${id}`);
  assert.equal(auditEntityHref({ entityType: "platform.settings", entityId: null }), null);
  assert.equal(auditEntityHref({ entityType: "iam.staff_users", entityId: id }), null);
});

test("only a lost connection warns that the first message may have arrived", () => {
  assert.equal(mayHaveArrived("smtp_timeout"), true);
  assert.equal(mayHaveArrived("smtp_auth_failed"), false);
  assert.equal(mayHaveArrived(null), false);
  assert.equal(deliveryErrorLabel("something_new"), "Lỗi chưa rõ nguyên nhân.");
  assert.equal(notificationOrderHref({ channel: "email", template: "x", refType: "order", refId: id }), `/orders/${id}`);
  assert.equal(notificationOrderHref({ channel: "email", template: "x", refType: "customer", refId: id }), null);
});

test("the system log menu needs audit.read", () => {
  const has = (permissions: string[]) => visibleNavigation(permissions).some(item => item.path === "/system");
  assert.equal(has(["audit.read"]), true);
  assert.equal(has(["settings.write", "orders.read"]), false);
});

test("merge, erase and export each need their own permission", () => {
  const read = customerPermissions(["customers.read", "customers.write"], ["owner"]);
  assert.deepEqual([read.canMerge, read.canErase, read.canExport], [false, false, false]);
  const exporter = customerPermissions(["customers.read", "customers.export"]);
  assert.deepEqual([exporter.canMerge, exporter.canErase, exporter.canExport], [false, false, true]);
  assert.equal(customerPermissions(["customers.erase"]).canErase, false);
});

test("erase reasons and blockers", () => {
  assert.equal(validateReasonText("  ab ", 3, 500), "Vui lòng nhập ít nhất 3 ký tự.");
  assert.equal(validateReasonText("abc", 3, 500), null);
  assert.equal(validateReasonText("a".repeat(501), 3, 500), "Tối đa 500 ký tự.");
  const blocked = new ApiError(409, { code: "customer_erase_blocked", data: { blockingReasons: ["active_orders", "new_reason", 7] } });
  assert.deepEqual(eraseBlockers(blocked), ["Còn đơn hàng chưa xong", "Còn việc chưa xong"]);
  assert.deepEqual(eraseBlockers(new ApiError(409, { code: "concurrency_conflict" })), []);
});

test("a sale price is checked before it is sent and uses Vietnam time", () => {
  const draft = { price: "2.500.000", startsAt: "2026-12-25T00:00", endsAt: "2026-12-27T00:00", note: " Noel " };
  const built = buildSalePrice(draft, 3_000_000, "v1");
  assert.equal(built.payload?.salePriceVnd, 2_500_000);
  assert.equal(built.payload?.note, "Noel");
  assert.equal(Date.parse(built.payload!.startsAt), Date.parse("2026-12-24T17:00:00Z"));
  assert.equal(buildSalePrice(draft, 2_500_000, "v1").errors?.price, "Giá khuyến mãi phải thấp hơn giá niêm yết.");
  assert.equal(buildSalePrice({ ...draft, endsAt: draft.startsAt }, 3_000_000, "v1").errors?.endsAt, "Lúc kết thúc phải sau lúc bắt đầu.");
  assert.deepEqual(Object.keys(buildSalePrice({ price: "", startsAt: "", endsAt: "", note: "" }, 3_000_000, "v1").errors ?? {}).sort(), ["endsAt", "price", "startsAt"]);

  const row = { ...built.payload!, id, createdAt: draft.startsAt, startsAt: "2026-12-24T17:00:00Z", endsAt: "2026-12-26T17:00:00Z" } as SalePrice;
  assert.equal(hasSalePrice([row], built.payload!), true);
  assert.equal(hasSalePrice([{ ...row, salePriceVnd: 1 }], built.payload!), false);
  assert.equal(salePriceState(row, Date.parse(row.startsAt), 3_000_000), "active");
  assert.equal(salePriceState(row, Date.parse(row.endsAt), 3_000_000), "ended");
  assert.equal(salePriceState(row, Date.parse(row.startsAt) - 1, 3_000_000), "upcoming");
  // The list price was lowered to the sale price afterwards, so the shop sells at the list price.
  assert.equal(salePriceState(row, Date.parse(row.startsAt), 2_500_000), "ineffective");
  assert.equal(salePriceState(row, Date.parse(row.endsAt), 2_500_000), "ended");
});

test("a new sale price is suggested for 7 days from now, in Vietnamese time", () => {
  assert.deepEqual(newSalePricePeriod(Date.parse("2026-12-28T18:30:00Z")), { startsAt: "2026-12-29T01:30", endsAt: "2027-01-05T01:30" });
});

test("a typed percent gives a price rounded to a thousand đồng", () => {
  assert.equal(discountedPrice(3_000_000, "10"), "2.700.000");
  assert.equal(discountedPrice(1_250_000, "15"), "1.063.000");
  assert.equal(percentOff(3_000_000, 2_700_000), 10);
  for (const wrong of ["", "0", "100", "1,5", "-5", "abc"]) assert.equal(discountedPrice(3_000_000, wrong), "", wrong);
});
