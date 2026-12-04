import assert from "node:assert/strict";
import test from "node:test";
import { ApiError } from "../src/lib/api";
import { privateAssetUrl } from "../src/lib/orders-api";
import { readInteger, transactionTime, uncertainWrite, vietnamTime } from "../src/lib/orders-forms";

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
