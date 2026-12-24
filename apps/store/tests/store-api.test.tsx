import assert from "node:assert/strict";
import test from "node:test";
import {
  BROWSER_TIMEOUT_MS,
  CheckoutOrderSubmitter,
  newOrderKey,
  ORDER_TIMEOUT_MS,
  StoreApiError,
  StoreBrowserApi,
  extractPriceChangedQuote,
  type AccountConsentsView,
  type PlaceStoreOrderRequest
} from "../src/lib/browser-api";
import {
  ACCOUNT_CONSENT_CHANNELS,
  ACCOUNT_CONSENT_PURPOSES,
  buildConsentDraft,
  buildConsentPutPayload,
  consentSourceLabel,
  consentStatusLabel,
  countWithdrawnTransitions
} from "../src/lib/account-consents";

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

test("order keys are distinct version 4 UUIDs", () => {
  const keys = Array.from({ length: 200 }, newOrderKey);
  assert.equal(new Set(keys).size, keys.length);
  for (const key of keys) assert.match(key, /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
});

test("CheckoutOrderSubmitter enforces Idempotency-Key + replay-only on uncertain errors and resets on price_changed", async () => {
  const dispatches: Array<{ key: string; mode?: string; total: number }> = [];
  let seq = 0;
  let behavior: "network_error" | "price_changed" | "reconcile" | "ok" | 403 | 429 = "network_error";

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
      placeOrder: async (body, key, mode) => {
        dispatches.push({ key, mode, total: Number(body.expectedTotalVnd) });
        if (behavior === "network_error") {
          throw new TypeError("Failed to fetch");
        }
        if (typeof behavior === "number") {
          throw new StoreApiError(behavior, {});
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
  assert.equal(dispatches.length, 5, "nothing is sent while the customer has not checked");

  // 5. The customer confirms there is no order -> the next submit is a new order with a new key
  submitter.confirmNoOrder();
  behavior = "network_error";
  await assert.rejects(() => submitter.submit(sampleBody));
  assert.equal(dispatches[5].mode, undefined);
  assert.notEqual(dispatches[5].key, dispatches[4].key);

  // 6. Editing the form after a lost connection still asks about the ORIGINAL order first, and
  //    confirmNoOrder() cannot skip that question.
  submitter.confirmNoOrder();
  behavior = "ok";
  await submitter.submit({ ...sampleBody, expectedTotalVnd: 1 });
  assert.deepEqual(dispatches[6], { key: dispatches[5].key, mode: "replay-only", total: 3500000 });

  // 7. A replay that is only slowed down can be asked again; one that is refused has no more answers.
  behavior = "network_error";
  await assert.rejects(() => submitter.submit(sampleBody));
  behavior = 429;
  await assert.rejects(() => submitter.submit(sampleBody));
  assert.equal(submitter.getState().phase, "uncertain");
  behavior = 403;
  await assert.rejects(() => submitter.submit(sampleBody));
  assert.equal(submitter.getState().phase, "reconcile");

  // 8. The same refusal of a first dispatch means no order was made.
  submitter.confirmNoOrder();
  await assert.rejects(() => submitter.submit(sampleBody));
  assert.equal(submitter.getState().phase, "idle");
});

test("StoreBrowserApi getAccountConsents and putAccountConsents enforce CSRF and no-store", async () => {
  const calls: Array<{ url: string; method: string; csrf: string | null; body?: unknown }> = [];
  const sampleView: AccountConsentsView = {
    doNotContact: false,
    items: [
      {
        channel: "zalo_personal",
        purpose: "marketing_new_products",
        granted: true,
        status: "granted",
        source: "account",
        capturedAt: "2026-12-07T08:00:00Z",
        grantedAt: "2026-12-07T08:00:00Z",
        revokedAt: null
      }
    ]
  };

  const mockFetch: typeof fetch = async (input, init) => {
    const req = input instanceof Request ? input : new Request(String(input), init);
    const url = new URL(req.url, "http://localhost");
    const body = req.method === "PUT" ? await req.clone().json() : undefined;
    calls.push({ url: url.pathname, method: req.method, csrf: req.headers.get("X-CSRF-TOKEN"), body });

    if (url.pathname === "/api/v1/store/auth/csrf") {
      return jsonResponse({ token: "csrf-consents-1", actorId: "22222222-2222-4222-8222-222222222201" });
    }
    if (url.pathname === "/api/v1/account/consents") {
      return jsonResponse(sampleView);
    }
    return jsonResponse({}, 404);
  };

  const api = new StoreBrowserApi(mockFetch, "http://store.test");
  const initial = await api.getAccountConsents();
  assert.equal(initial.items.length, 1);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].method, "GET");

  const payload = buildConsentPutPayload(buildConsentDraft(initial.items));
  assert.equal(payload.items.length, 8);
  const updated = await api.putAccountConsents(payload);
  assert.equal(updated.items[0].status, "granted");
  assert.equal(calls.length, 3);
  assert.equal(calls[1].url, "/api/v1/store/auth/csrf");
  assert.equal(calls[2].url, "/api/v1/account/consents");
  assert.equal(calls[2].method, "PUT");
  assert.equal(calls[2].csrf, "csrf-consents-1");
});

test("account-consents helpers build canonical 4x2 matrix, detect withdrawals, and map Vietnamese labels", () => {
  assert.equal(ACCOUNT_CONSENT_CHANNELS.length, 4);
  assert.equal(ACCOUNT_CONSENT_PURPOSES.length, 2);

  const items: AccountConsentsView["items"] = [
    {
      channel: "zalo_personal",
      purpose: "marketing_new_products",
      granted: true,
      status: "granted",
      source: "checkout",
      capturedAt: "2026-12-07T08:00:00Z",
      grantedAt: "2026-12-07T08:00:00Z",
      revokedAt: null
    },
    {
      channel: "email",
      purpose: "marketing_promotions",
      granted: false,
      status: "revoked",
      source: "account",
      capturedAt: "2026-12-07T08:05:00Z",
      grantedAt: null,
      revokedAt: "2026-12-07T08:05:00Z"
    }
  ];

  const draft = buildConsentDraft(items);
  assert.equal(Object.keys(draft).length, 8);
  assert.equal(draft["zalo_personal:marketing_new_products"], true);
  assert.equal(draft["email:marketing_promotions"], false);
  assert.equal(draft["sms:marketing_new_products"], false);

  assert.equal(countWithdrawnTransitions(items, draft), 0);
  const nextDraft = {
    ...draft,
    "zalo_personal:marketing_new_products": false,
    "email:marketing_promotions": true
  };
  assert.equal(countWithdrawnTransitions(items, nextDraft), 1);

  assert.equal(consentStatusLabel("granted"), "Đang nhận");
  assert.equal(consentStatusLabel("revoked"), "Đã rút đồng ý");
  assert.equal(consentStatusLabel("not_set"), "Chưa đăng ký");
  assert.equal(consentSourceLabel("checkout"), "Trang thanh toán");
  assert.equal(consentSourceLabel("account"), "Trang tài khoản");
  assert.equal(consentSourceLabel(null), null);
});

test("a stalled request ends at its time limit; a stalled order is asked about again, never sent as a new one", async (t) => {
  const limits: number[] = [];
  t.mock.method(AbortSignal, "timeout", (ms: number) => {
    limits.push(ms);
    // The real limit, shortened: only the order itself stalls below.
    return ms === ORDER_TIMEOUT_MS ? AbortSignal.abort(new DOMException("timed out", "TimeoutError")) : undefined;
  });
  const sent: Array<{ key: string | null; mode: string | null; body: string }> = [];
  let stalled = true;
  const api = new StoreBrowserApi((async (input: RequestInfo | URL, init?: RequestInit) => {
    const request = input instanceof Request ? input : new Request(String(input), init);
    if (new URL(request.url).pathname.endsWith("/auth/csrf")) return jsonResponse({ token: "t", actorId: null });
    sent.push({
      key: request.headers.get("Idempotency-Key"),
      mode: request.headers.get("Idempotency-Mode"),
      body: await request.text()
    });
    if (stalled) {
      init!.signal!.throwIfAborted();
      assert.fail("the order request carries no time limit");
    }
    return jsonResponse({ orderCode: "TH261205-0009" }, 201);
  }) as typeof fetch, "http://store.test");

  const submitter = new CheckoutOrderSubmitter(api);
  const order = { customerNote: "first" } as PlaceStoreOrderRequest;
  await assert.rejects(submitter.submit(order), { name: "TimeoutError" });
  assert.equal(submitter.getState().phase, "uncertain");
  assert.deepEqual(limits, [BROWSER_TIMEOUT_MS, ORDER_TIMEOUT_MS]);

  stalled = false;
  const created = await submitter.submit({ customerNote: "edited" } as PlaceStoreOrderRequest);
  assert.equal(created.orderCode, "TH261205-0009");
  assert.equal(sent.length, 2);
  assert.equal(sent[0].mode, null);
  assert.deepEqual(sent[1], { ...sent[0], mode: "replay-only" });
});
