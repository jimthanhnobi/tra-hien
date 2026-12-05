import assert from "node:assert/strict";
import test from "node:test";
import {
  CheckoutOrderSubmitter,
  StoreApiError,
  StoreBrowserApi,
  extractPriceChangedQuote,
  type PlaceStoreOrderRequest
} from "../src/lib/browser-api";

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" }
  });
}

test("StoreBrowserApi fetches fresh CSRF for unsafe methods and attaches X-CSRF-TOKEN", async () => {
  const calls: Array<{ url: string; method: string; csrf: string | null; cache?: string; credentials?: string }> = [];
  let csrfSeq = 0;

  const mockFetch: typeof fetch = async (input, init) => {
    const req = input instanceof Request ? input : new Request(String(input), init);
    const url = new URL(req.url, "http://localhost");
    calls.push({
      url: url.pathname,
      method: req.method,
      csrf: req.headers.get("X-CSRF-TOKEN"),
      cache: init?.cache ?? req.cache,
      credentials: init?.credentials ?? req.credentials
    });

    if (url.pathname === "/api/v1/store/auth/csrf") {
      csrfSeq += 1;
      return jsonResponse({ token: `csrf-token-${csrfSeq}`, actorId: null });
    }
    if (url.pathname === "/api/v1/store/cart" && req.method === "GET") {
      return jsonResponse({
        items: [],
        merchandiseVnd: 0,
        totalQuantity: 0,
        hasUnavailableItems: false,
        warnings: []
      });
    }
    if (url.pathname.startsWith("/api/v1/store/cart/items/") && req.method === "PUT") {
      return jsonResponse({
        items: [],
        merchandiseVnd: 3500000,
        totalQuantity: 1,
        hasUnavailableItems: false,
        warnings: []
      });
    }
    return jsonResponse({}, 404);
  };

  const api = new StoreBrowserApi(mockFetch, "http://store.test");
  await api.getCart();
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, "/api/v1/store/cart");

  await api.putCartItem("00000000-0000-0000-0000-000000000001", 1);
  assert.equal(calls.length, 3);
  assert.equal(calls[1].url, "/api/v1/store/auth/csrf");
  assert.equal(calls[1].cache, "no-store");
  assert.equal(calls[1].credentials, "include");
  assert.equal(calls[2].method, "PUT");
  assert.equal(calls[2].csrf, "csrf-token-1");
});

test("CheckoutOrderSubmitter enforces Idempotency-Key + replay-only on uncertain errors and resets on price_changed", async () => {
  const dispatches: Array<{ key: string; mode?: string }> = [];
  let seq = 0;
  let behavior: "network_error" | "price_changed" | "reconcile" | "ok" = "network_error";

  const sampleBody: PlaceStoreOrderRequest = {
    contact: { name: "Nguyễn Văn A", phone: "+84912345678", email: null },
    shipping: {
      receiverName: "Nguyễn Văn A",
      receiverPhone: "+84912345678",
      provinceCode: "01",
      wardCode: "00001",
      addressLine: "123 Đường Láng"
    },
    saveAddress: false,
    customerNote: null,
    paymentMethod: "bank_transfer",
    discountCode: null,
    referralCode: null,
    acceptTerms: true,
    marketingConsent: false,
    expectedTotalVnd: 3500000,
    website: null
  };

  const submitter = new CheckoutOrderSubmitter(
    {
      placeOrder: async (_body, key, mode) => {
        dispatches.push({ key, mode });
        if (behavior === "network_error") {
          throw new TypeError("Failed to fetch");
        }
        if (behavior === "price_changed") {
          throw new StoreApiError(409, {
            code: "price_changed",
            data: {
              expectedTotalVnd: 3500000,
              quote: {
                lines: [],
                merchandiseVnd: 3600000,
                discountVnd: 0,
                discountLabel: null,
                shippingFeeVnd: 0,
                totalVnd: 3600000,
                hasUnavailableItems: false,
                warnings: []
              }
            }
          });
        }
        if (behavior === "reconcile") {
          throw new StoreApiError(409, { code: "idempotency_reconciliation_required" });
        }
        return {
          orderCode: "TH261205-0001",
          status: "pending",
          totalVnd: 3600000,
          paymentMethod: "bank_transfer",
          paymentInstructions: null
        };
      }
    },
    () => `00000000-0000-4000-8000-00000000000${++seq}`
  );

  // 1. Initial call fails with uncertain network error -> phase = uncertain
  await assert.rejects(() => submitter.submit(sampleBody));
  assert.equal(dispatches[0].key, "00000000-0000-4000-8000-000000000001");
  assert.equal(dispatches[0].mode, undefined);
  assert.equal(submitter.getState().phase, "uncertain");

  // 2. Retry same payload -> reuses SAME key with replay-only!
  behavior = "ok";
  const created = await submitter.submit(sampleBody);
  assert.equal(created.orderCode, "TH261205-0001");
  assert.equal(dispatches[1].key, "00000000-0000-4000-8000-000000000001");
  assert.equal(dispatches[1].mode, "replay-only");
  assert.equal(submitter.getState().phase, "idle");

  // 3. Price changed (409) resets key so next submit gets a fresh UUID
  behavior = "price_changed";
  let caught: unknown;
  try {
    await submitter.submit(sampleBody);
  } catch (err) {
    caught = err;
  }
  const freshQuote = extractPriceChangedQuote(caught);
  assert.ok(freshQuote);
  assert.equal(freshQuote.totalVnd, 3600000);
  assert.equal(submitter.getState().phase, "idle");

  behavior = "ok";
  await submitter.submit({ ...sampleBody, expectedTotalVnd: 3600000 });
  assert.equal(dispatches[3].key, "00000000-0000-4000-8000-000000000003");
  assert.equal(dispatches[3].mode, undefined);

  // 4. Reconciliation required blocks blind resubmission
  behavior = "reconcile";
  await assert.rejects(() => submitter.submit(sampleBody));
  assert.equal(submitter.getState().phase, "reconcile");
  await assert.rejects(() => submitter.submit(sampleBody), (err) => {
    return err instanceof StoreApiError && err.code === "idempotency_reconciliation_required";
  });
});
