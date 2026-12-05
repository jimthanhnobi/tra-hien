import assert from "node:assert/strict";
import test from "node:test";
import { renderToStaticMarkup } from "react-dom/server";
import HomePage from "../src/app/page";
import {
  availabilityLabel,
  formatAttributeValue,
  formatVnd,
  normalizeVnPhone,
  orderStatusLabel
} from "../src/lib/format";

test("store home page renders safely without API_INTERNAL_URL and keeps same-origin API prefix", async () => {
  const prevUrl = process.env.API_INTERNAL_URL;
  delete process.env.API_INTERNAL_URL;
  try {
    const element = await HomePage();
    const html = renderToStaticMarkup(element);
    assert.match(html, /<h1[^>]*>Trà Hiên/);
    assert.match(html, /data-api-base-path="\/api"/);
  } finally {
    if (prevUrl !== undefined) process.env.API_INTERNAL_URL = prevUrl;
  }
});

test("format helpers format VND, VN phone numbers, availability, and order status labels", () => {
  assert.equal(formatVnd(3500000), "3.500.000 ₫");
  assert.equal(normalizeVnPhone("0912.345-678"), "+84912345678");
  assert.equal(normalizeVnPhone("+84912345678"), "+84912345678");
  assert.equal(normalizeVnPhone("0123456789"), null);
  assert.equal(availabilityLabel("in_stock"), "Còn hàng");
  assert.equal(availabilityLabel("out_of_stock"), "Hết hàng");
  assert.equal(availabilityLabel("sold"), "Đã bán");
  assert.equal(orderStatusLabel("pending", "bank_transfer", "unpaid"), "Chờ thanh toán");
  assert.equal(orderStatusLabel("pending", "cod", "unpaid"), "Chờ xác nhận");
  assert.equal(formatAttributeValue({ number: 180, unit: "ml" }), "180 ml");
  assert.equal(formatAttributeValue({ optionLabel: "Chu nê" }), "Chu nê");
});
