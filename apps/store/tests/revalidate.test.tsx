import assert from "node:assert/strict";
import test from "node:test";
import {
  MAX_REVALIDATE_TAG_LENGTH,
  MAX_REVALIDATE_TAGS,
  validateRevalidateTags,
  verifyRevalidateSecret
} from "../src/lib/revalidate";

test("verifyRevalidateSecret fails closed when secret env is missing", () => {
  const res = verifyRevalidateSecret("any-secret", undefined);
  assert.equal(res.ok, false);
  if (!res.ok) {
    assert.equal(res.status, 503);
    assert.equal(res.code, "revalidate_not_configured");
  }
});

test("verifyRevalidateSecret rejects empty, mismatched, and different-length secrets", () => {
  for (const provided of ["", "short", "a-much-longer-secret-value-that-differs", "wrong-secret-01"]) {
    const res = verifyRevalidateSecret(provided, "exact-secret-01");
    assert.equal(res.ok, false);
    if (!res.ok) {
      assert.equal(res.status, 401);
      assert.equal(res.code, "unauthorized");
    }
  }
  const ok = verifyRevalidateSecret("exact-secret-01", "exact-secret-01");
  assert.equal(ok.ok, true);
});

test("validateRevalidateTags enforces count (1..200), length (<=200), non-control chars, and deduplication", () => {
  assert.equal(validateRevalidateTags(null).ok, false);
  assert.equal(validateRevalidateTags({ tags: [] }).ok, false);
  assert.equal(
    validateRevalidateTags({
      tags: Array.from({ length: MAX_REVALIDATE_TAGS + 1 }, (_, i) => `tag-${i}`)
    }).ok,
    false
  );
  assert.equal(validateRevalidateTags({ tags: ["   "] }).ok, false);
  assert.equal(validateRevalidateTags({ tags: ["a".repeat(MAX_REVALIDATE_TAG_LENGTH + 1)] }).ok, false);
  assert.equal(validateRevalidateTags({ tags: ["product:am-1\r\n"] }).ok, false);
  assert.equal(validateRevalidateTags({ tags: ["product:am-1\u0000"] }).ok, false);

  const valid = validateRevalidateTags({
    tags: ["catalog", "product:am-chu-ne", "catalog", "a".repeat(MAX_REVALIDATE_TAG_LENGTH)]
  });
  assert.equal(valid.ok, true);
  if (valid.ok) {
    assert.deepEqual(valid.tags, [
      "catalog",
      "product:am-chu-ne",
      "a".repeat(MAX_REVALIDATE_TAG_LENGTH)
    ]);
  }
});
