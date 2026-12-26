import assert from "node:assert/strict";
import test from "node:test";
import { AdminApi, ApiError } from "../src/lib/api";
import { privateAssetUrl } from "../src/lib/orders-api";
import { notSellableReason, orderErrorDetails, readInteger, transactionTime, uncertainWrite, vietnamNow, vietnamTime } from "../src/lib/orders-forms";
import { noteServerDate, resetServerClock, serverNow } from "../src/lib/server-clock";

test("money values accept integer VND and reject unsafe or ambiguous numeric inputs", () => {
  assert.equal(readInteger("0", "shipping"), 0);
  assert.equal(readInteger("15000", "fee"), 15000);
  for (const value of ["", "-1", "1.5", "1e3", "9007199254740992"]) {
    assert.throws(() => readInteger(value, "amount"), ApiError);
  }
  assert.throws(() => readInteger("0", "refund", 1), ApiError);
});

test("business dates encode Vietnam offset and preserve an immediate timestamp", () => {
  assert.equal(vietnamTime("2026-12-03T13:17"), "2026-12-03T13:17:00+07:00");
  assert.throws(() => vietnamTime("2026-02-30T13:17"), ApiError);
  const before = Date.now();
  const latest = transactionTime("");
  assert.ok(latest.endsWith("+07:00"));
  assert.ok(Date.parse(latest) >= before && Date.parse(latest) <= Date.now());
});

test("a blank business time follows the server clock when the staff computer is fast or slow", async t => {
  const server = Date.parse("2026-12-25T03:00:00.400Z");
  t.after(resetServerClock);
  for (const skew of [60_000, -60_000]) {
    resetServerClock();
    t.mock.timers.reset();
    t.mock.timers.enable({ apis: ["Date"], now: server + skew });
    const api = new AdminApi((async () => Response.json({}, { headers: { Date: new Date(server).toUTCString() } })) as typeof fetch);
    await api.createAdministrativeGeoClient().GET("/api/v1/store/provinces", { baseUrl: "https://admin.example.invalid" });
    const sent = Date.parse(transactionTime(""));
    assert.ok(sent <= server && server - sent < 1000, `skew ${skew} sent ${sent - server} ms from the server`);
    assert.equal(vietnamNow(), "2026-12-25T10:00");
    assert.equal(transactionTime("2026-12-25T09:30"), "2026-12-25T09:30:00+07:00");
  }
});

test("the server clock keeps its closest sample, never runs ahead and survives a changed local clock", t => {
  t.after(resetServerClock);
  t.mock.timers.enable({ apis: ["Date"], now: 1_000_000_900 });
  resetServerClock();
  noteServerDate(null); noteServerDate("not a date");
  assert.equal(serverNow(), 1_000_000_900);
  const at = (ms: number) => new Date(ms).toUTCString();
  noteServerDate(at(1_000_000_000));
  assert.equal(serverNow(), 1_000_000_000);
  t.mock.timers.tick(200);
  noteServerDate(at(1_000_001_000));
  assert.equal(serverNow(), 1_000_001_000);
  t.mock.timers.tick(800);
  noteServerDate(at(1_000_001_000));
  assert.equal(serverNow(), 1_000_001_800);
  // The local clock is moved one minute ahead: the next answer corrects it.
  t.mock.timers.setTime(1_000_062_000);
  noteServerDate(at(1_000_002_000));
  assert.equal(serverNow(), 1_000_002_000);
});

test("a blank time is never earlier than what the server recorded for the previous step", t => {
  t.mock.timers.enable({ apis: ["Date"], now: Date.parse("2026-12-25T02:00:00.400Z") });
  t.after(resetServerClock);
  resetServerClock();
  noteServerDate("Fri, 25 Dec 2026 02:00:00 GMT");
  const older = "2026-12-25T01:59:00+00:00", created = "2026-12-25T02:00:00.3712345+00:00", picked = "2026-12-25T02:00:00.3719876+00:00";
  assert.equal(transactionTime("", [older, picked, null, created]), picked);
  assert.equal(transactionTime("", [older, undefined]), "2026-12-25T09:00:00.000+07:00");
  assert.equal(transactionTime("2026-12-25T08:30", [picked]), "2026-12-25T08:30:00+07:00");
});

test("uncertain failures retain request identity and definite business failures release it", () => {
  assert.equal(uncertainWrite(new TypeError("connection lost")), true);
  assert.equal(uncertainWrite(new ApiError(502, {})), true);
  assert.equal(uncertainWrite(new ApiError(409, { code: "idempotency_key_reused" })), true);
  assert.equal(uncertainWrite(new ApiError(409, { code: "concurrency_conflict" })), false);
  assert.equal(uncertainWrite(new ApiError(422, { code: "discount_requires_owner" })), false);
});

test("evidence locations must be live, HTTPS and credential-free", () => {
  const future = "2099-01-01T00:00:00Z";
  assert.equal(privateAssetUrl("https://assets.example.invalid/file", future)?.protocol, "https:");
  assert.equal(privateAssetUrl("http://assets.example.invalid/file", future), null);
  assert.equal(privateAssetUrl("https://user:pass@assets.example.invalid/file", future), null);
  assert.equal(privateAssetUrl("https://assets.example.invalid/file", "2000-01-01T00:00:00Z"), null);
});

test("refused orders are explained in words, never as raw server values", () => {
  const stock = orderErrorDetails(new ApiError(409, { code: "out_of_stock", errors: {
    a: ['{"variantId":"a","sku":"TRA-01","available":2}'], b: ['{"variantId":"b","sku":"TRA-02","available":0}'], c: ["{broken"]
  } }));
  assert.deepEqual(stock?.details, ["TRA-01: chỉ còn bán thêm được 2.", "TRA-02: đã hết hàng."]);
  const blocked = orderErrorDetails(new ApiError(422, { code: "variant_not_sellable", data: { items: [
    { sku: "TRA-03", reason: "price_not_sellable" }, { sku: null, reason: "not_found" }, { sku: "TRA-04", reason: "new_code" }
  ] } }));
  assert.deepEqual(blocked?.details, ["TRA-03: chưa có giá bán hợp lệ.", "Một sản phẩm: không còn trong danh mục.", "TRA-04: không bán được."]);
  assert.deepEqual(orderErrorDetails(new ApiError(422, { code: "variant_not_sellable" }))?.details, []);
  assert.deepEqual(orderErrorDetails(new ApiError(400, { code: "validation_failed", errors: { discountNote: ["discount_note_required"] } }))?.details,
    ["Nhập lý do giảm giá."]);
  assert.equal(orderErrorDetails(new ApiError(400, { code: "validation_failed", errors: { lines: ["Nhập số nguyên hợp lệ."] } })), null);
});

test("only variants on sale with a valid price can be put on an order", () => {
  assert.equal(notSellableReason("active", "active", 1), null);
  assert.equal(notSellableReason("draft", "active", 1), "Chưa mở bán");
  assert.equal(notSellableReason("archived", "active", 1), "Đã ngừng bán");
  assert.equal(notSellableReason("active", "inactive", 1), "Biến thể đang tắt");
  for (const price of [null, undefined, 0, 10_000_000_001]) assert.equal(notSellableReason("active", "active", price), "Chưa có giá bán");
});
