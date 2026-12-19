import assert from "node:assert/strict";
import { test } from "node:test";
import { inventoryQrAuthHref, inventoryQrHref, inventoryQrTarget, parseInventoryQr, parseInventoryQrReturn } from "../src/lib/inventory-qr";

const origin = "https://admin.example.invalid";
const ids = { productId: "00000000-0000-7000-8000-abcdef000001", variantId: "00000000-0000-7000-8000-abcdef000002" };
const href = inventoryQrHref(ids);

test("QR canonical round trip for a pair of stable IDs, including login", () => {
  assert.deepEqual(inventoryQrTarget(ids.productId.toUpperCase(), ids.variantId), ids);
  assert.deepEqual(parseInventoryQr(new URL(href, origin).href, origin), ids);
  assert.deepEqual(parseInventoryQr(href, origin), ids);
  const returned = new URL(inventoryQrAuthHref("/login", ids), origin).searchParams.get("returnTo");
  assert.deepEqual(parseInventoryQrReturn(returned), ids);
});

test("QR rejects foreign origin, other destinations, ambiguous IDs and oversized data", () => {
  for (const input of [
    `http://admin.example.invalid${href}`,
    `https://external.example.invalid${href}`,
    `https://admin.example.invalid@external.example.invalid${href}`,
    `https://user@admin.example.invalid${href}`,
    `//admin.example.invalid${href}`,
    href.replace("/inventory/adjustments", "/login"),
    href.replace(ids.variantId, "../not-a-uuid"),
    `${href}&variantId=${ids.variantId}`,
    `${href}&returnTo=/login`,
    `${href}#section`,
    `${href}${"a".repeat(512)}`
  ]) assert.equal(parseInventoryQr(input, origin), undefined, input);
  assert.equal(parseInventoryQrReturn(new URL(href, origin).href), undefined);
  assert.equal(parseInventoryQrReturn([href]), undefined);
  assert.equal(inventoryQrTarget([ids.productId], ids.variantId), undefined);
});
