import assert from "node:assert/strict";
import test from "node:test";
import robots from "../src/app/robots";

test("BR-SEO-13 admin robots.txt disallows all crawlers", () => {
  const result = robots();
  assert.deepEqual(result, {
    rules: {
      userAgent: "*",
      disallow: "/"
    }
  });
});
