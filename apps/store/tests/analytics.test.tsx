import assert from "node:assert/strict";
import test from "node:test";
import {
  CONSENT_COOKIE_MAX_AGE_SECONDS,
  CONSENT_COOKIE_NAME,
  buildConsentCookieString,
  isAnalyticsGranted,
  parseConsentCookieValue,
  parseConsentFromCookieHeader
} from "../src/lib/analytics/consent";
import {
  UTM_COOKIE_MAX_AGE_SECONDS,
  UTM_COOKIE_NAME,
  buildUtmCookieString,
  extractUtmFromVisit,
  parseUtmFromCookieHeader,
  resolveFirstTouchUtmCapture,
  sanitizeReferrerHost,
  sanitizeUtmToken
} from "../src/lib/analytics/utm";
import {
  GA4_ECOMMERCE_EVENTS,
  buildAddPaymentInfoParams,
  buildAddShippingInfoParams,
  buildAddToCartParams,
  buildBeginCheckoutParams,
  buildConsentModeV2Payload,
  buildGtagScriptUrl,
  buildPurchaseParams,
  buildRemoveFromCartParams,
  buildSelectItemParams,
  buildViewItemListParams,
  buildViewItemParams,
  resolveGa4MeasurementId,
  sanitizeGa4MeasurementId
} from "../src/lib/analytics/ga4";
import {
  buildOrderConfirmationSnapshot,
  markOrderPurchaseEventSent,
  readOrderConfirmationSnapshot,
  saveOrderConfirmationSnapshot
} from "../src/lib/order-confirmation";
import { NextRequest } from "next/server";
import { proxy } from "../src/proxy";
import { buildStoreContentSecurityPolicy, parseMediaUploadOrigin } from "../src/lib/seo/csp";
import type { PublicSettings } from "../src/lib/server-api";

test("BR-SEO-94 tp_consent cookie serializes with 180-day Max-Age, SameSite=Lax, HTTPS Secure, and zero PII", () => {
  const httpsGranted = buildConsentCookieString("granted", { secure: true });
  assert.match(httpsGranted, new RegExp(`^${CONSENT_COOKIE_NAME}=`));
  assert.match(httpsGranted, new RegExp(`Max-Age=${CONSENT_COOKIE_MAX_AGE_SECONDS}`));
  assert.equal(CONSENT_COOKIE_MAX_AGE_SECONDS, 15_552_000);
  assert.match(httpsGranted, /Path=\//);
  assert.match(httpsGranted, /SameSite=Lax/);
  assert.match(httpsGranted, /; Secure$/);

  const httpDenied = buildConsentCookieString("denied", { secure: false });
  assert.doesNotMatch(httpDenied, /Secure/);
  assert.match(httpDenied, /SameSite=Lax/);

  assert.equal(parseConsentFromCookieHeader(httpsGranted.split(";")[0]), "granted");
  assert.equal(parseConsentFromCookieHeader(`foo=1; ${httpDenied.split(";")[0]}; bar=2`), "denied");
  assert.equal(isAnalyticsGranted("granted"), true);
  assert.equal(isAnalyticsGranted("denied"), false);
  assert.equal(isAnalyticsGranted("unknown"), false);

  // Fail-closed on malformed, tampered, or oversized cookies
  assert.equal(parseConsentCookieValue(null), "unknown");
  assert.equal(parseConsentCookieValue(""), "unknown");
  assert.equal(parseConsentCookieValue("not-json"), "unknown");
  assert.equal(parseConsentCookieValue('{"v":2,"analytics":true}'), "unknown");
  assert.equal(parseConsentCookieValue('{"v":1,"analytics":"yes"}'), "unknown");
  assert.equal(parseConsentCookieValue("a".repeat(600)), "unknown");
});

test("BR-MKT-09 & BR-SEO-95 tp_utm captures 4 allowlisted first-touch keys independently of GA4 and never overwrites", () => {
  assert.equal(sanitizeUtmToken("  Google_Ads-2026!@#  "), "google_ads-2026");
  assert.equal(sanitizeUtmToken("x".repeat(150))?.length, 100);
  assert.equal(sanitizeReferrerHost("https://WWW.Google.com.vn/search?q=am+tu+sa&phone=0912345678"), "www.google.com.vn");
  assert.equal(sanitizeReferrerHost("javascript:alert(1)"), null);

  // Captures utm_source, utm_medium, utm_campaign, referrer_host and drops non-allowlisted keys (e.g. utm_content)
  const firstVisit = resolveFirstTouchUtmCapture({
    existingCookieHeader: "",
    search: "?utm_source=Google&utm_medium=CPC&utm_campaign=Tet_2026&utm_content=banner_1&email=a@b.com",
    referrer: "https://www.google.com/search?q=am+tu+sa",
    currentHostname: "shop.trahien.vn",
    secure: true
  });
  assert.equal(firstVisit.shouldWrite, true);
  assert.ok(firstVisit.cookieString);
  assert.match(firstVisit.cookieString, new RegExp(`^${UTM_COOKIE_NAME}=`));
  assert.match(firstVisit.cookieString, new RegExp(`Max-Age=${UTM_COOKIE_MAX_AGE_SECONDS}`));
  assert.match(firstVisit.cookieString, /SameSite=Lax/);
  assert.match(firstVisit.cookieString, /; Secure$/);
  assert.deepEqual(firstVisit.value, {
    utm_source: "google",
    utm_medium: "cpc",
    utm_campaign: "tet_2026",
    referrer_host: "www.google.com"
  });
  assert.doesNotMatch(firstVisit.cookieString, /utm_content|banner_1|email|search|am\+tu\+sa/i);

  // First-touch immutability: second UTM visit MUST NOT overwrite existing valid cookie
  const existingPair = firstVisit.cookieString.split(";")[0];
  const secondVisit = resolveFirstTouchUtmCapture({
    existingCookieHeader: existingPair,
    search: "?utm_source=facebook&utm_medium=social&utm_campaign=retarget",
    referrer: "https://l.facebook.com/",
    currentHostname: "shop.trahien.vn",
    secure: true
  });
  assert.equal(secondVisit.shouldWrite, false);
  assert.equal(secondVisit.cookieString, null);
  assert.deepEqual(secondVisit.value, firstVisit.value);

  // Organic Google referrer without UTM params still captures referrer_host for BR-SEO-95 google_organic
  const organicVisit = extractUtmFromVisit({
    search: "",
    referrer: "https://www.google.com.vn/search?q=am+tu+sa",
    currentHostname: "shop.trahien.vn"
  });
  assert.deepEqual(organicVisit, { referrer_host: "www.google.com.vn" });

  // Self-referrer is ignored
  const selfVisit = extractUtmFromVisit({
    search: "",
    referrer: "https://shop.trahien.vn/danh-muc/am-tu-sa",
    currentHostname: "shop.trahien.vn"
  });
  assert.equal(selfVisit, null);

  // Cookie round-trip matches backend CheckoutUtm parser expectations
  const encoded = buildUtmCookieString({ utm_source: "zalo", utm_campaign: "ra_mat" });
  assert.ok(encoded);
  assert.deepEqual(parseUtmFromCookieHeader(encoded.split(";")[0]), {
    utm_source: "zalo",
    utm_campaign: "ra_mat"
  });
});

test("BR-SEO-87 & BR-SEO-94 GA4 Measurement ID sanitizer rejects injection and resolves PublicSettings before env fallback", () => {
  assert.equal(sanitizeGa4MeasurementId("G-TRAHIEN001"), "G-TRAHIEN001");
  assert.equal(sanitizeGa4MeasurementId("  G-AB12  "), "G-AB12");
  assert.equal(sanitizeGa4MeasurementId("g-trahien001"), null);
  assert.equal(sanitizeGa4MeasurementId("G-123"), null);
  assert.equal(sanitizeGa4MeasurementId('G-1234"><script>alert(1)</script>'), null);
  assert.equal(sanitizeGa4MeasurementId("UA-123456-1"), null);
  assert.equal(buildGtagScriptUrl("G-TRAHIEN001"), "https://www.googletagmanager.com/gtag/js?id=G-TRAHIEN001");
  assert.equal(buildGtagScriptUrl("G-BAD&x=1"), null);

  const settingsWithGa4 = {
    seo: { ga4MeasurementId: "G-FROMSETTINGS1" }
  } as unknown as PublicSettings;
  assert.equal(resolveGa4MeasurementId(settingsWithGa4, "G-FROMENV0001"), "G-FROMSETTINGS1");

  const settingsWithoutGa4 = {
    seo: { ga4MeasurementId: null }
  } as unknown as PublicSettings;
  assert.equal(resolveGa4MeasurementId(settingsWithoutGa4, "G-FROMENV0001"), "G-FROMENV0001");
  assert.equal(resolveGa4MeasurementId(null, undefined), null);

  assert.deepEqual(buildConsentModeV2Payload(true), {
    analytics_storage: "granted",
    ad_storage: "denied",
    ad_user_data: "denied",
    ad_personalization: "denied"
  });
  assert.deepEqual(buildConsentModeV2Payload(false), {
    analytics_storage: "denied",
    ad_storage: "denied",
    ad_user_data: "denied",
    ad_personalization: "denied"
  });
});

test("BR-SEO-94 all 9 ecommerce event builders emit strict schema with currency VND and zero PII", () => {
  assert.equal(GA4_ECOMMERCE_EVENTS.length, 9);

  // Attempt to smuggle extra PII properties at runtime via type cast
  const itemWithSmuggledPii = {
    itemId: "ATS-CN-0001-180ML",
    itemName: "Ấm Văn Lộ Chu Nê",
    itemVariant: "180ml",
    price: 3500000,
    quantity: 2,
    customerName: "Nguyễn Văn Bí Mật",
    phone: "+84912345678",
    email: "secret@example.com",
    addressLine: "123 Đường Bảo Mật"
  } as unknown as Parameters<typeof buildViewItemParams>[0];

  const payloads = [
    buildViewItemListParams({ listId: "cat:am-tu-sa", listName: "Ấm tử sa", items: [itemWithSmuggledPii] }),
    buildSelectItemParams({ listId: "cat:am-tu-sa", listName: "Ấm tử sa", item: itemWithSmuggledPii }),
    buildViewItemParams(itemWithSmuggledPii),
    buildAddToCartParams([itemWithSmuggledPii]),
    buildRemoveFromCartParams([itemWithSmuggledPii]),
    buildBeginCheckoutParams({ valueVnd: 7000000, items: [itemWithSmuggledPii] }),
    buildAddShippingInfoParams({ valueVnd: 7000000, shippingFeeVnd: 0, items: [itemWithSmuggledPii] }),
    buildAddPaymentInfoParams({ valueVnd: 7000000, paymentMethod: "bank_transfer", items: [itemWithSmuggledPii] }),
    buildPurchaseParams({ orderCode: "TH261205-0099", valueVnd: 7000000, items: [itemWithSmuggledPii] })
  ];

  const serializedAll = JSON.stringify(payloads);
  assert.doesNotMatch(
    serializedAll,
    /Nguyễn Văn Bí Mật|0912345678|84912345678|secret@example\.com|123 Đường Bảo Mật|customerName|addressLine/
  );

  const shippingPayload = payloads[6] as ReturnType<typeof buildAddShippingInfoParams>;
  assert.equal(shippingPayload.shipping_tier, "free_shipping");
  assert.equal(shippingPayload.currency, "VND");

  const paymentPayload = payloads[7] as ReturnType<typeof buildAddPaymentInfoParams>;
  assert.equal(paymentPayload.payment_type, "bank_transfer");
  assert.equal(paymentPayload.currency, "VND");

  const purchasePayload = payloads[8] as ReturnType<typeof buildPurchaseParams>;
  assert.equal(purchasePayload.transaction_id, "TH261205-0099");
  assert.equal(purchasePayload.value, 7000000);
  assert.equal(purchasePayload.currency, "VND");
  assert.equal(purchasePayload.items[0].item_id, "ATS-CN-0001-180ML");
  assert.equal(purchasePayload.items[0].item_variant, "180ml");
  assert.equal(purchasePayload.items[0].price, 3500000);
  assert.equal(purchasePayload.items[0].quantity, 2);
});

test("BR-SEO-94 purchase deduplication marks tp_order_confirm:{orderCode} once and prevents reload double-fire", () => {
  const store = new Map<string, string>();
  const mockStorage = {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => {
      store.set(k, v);
    }
  };

  const snapshot = buildOrderConfirmationSnapshot(
    {
      orderCode: "TH261205-0100",
      status: "pending",
      totalVnd: 3500000,
      paymentMethod: "cod",
      paymentInstructions: null
    },
    [
      {
        sku: "ATS-CN-0001-180ML",
        productName: "Ấm Văn Lộ Chu Nê",
        variantName: "180ml",
        unitPriceVnd: 3500000,
        quantity: 1
      }
    ]
  );

  saveOrderConfirmationSnapshot(snapshot, mockStorage);
  assert.equal(readOrderConfirmationSnapshot("TH261205-0100", mockStorage)?.purchaseEventSent, false);

  assert.equal(markOrderPurchaseEventSent("TH261205-0100", mockStorage), true);
  assert.equal(readOrderConfirmationSnapshot("TH261205-0100", mockStorage)?.purchaseEventSent, true);

  // Subsequent mark (simulating page reload) returns false
  assert.equal(markOrderPurchaseEventSent("TH261205-0100", mockStorage), false);
});

test("ISR-safe Content-Security-Policy allows GA4 + VietQR data: images without per-request nonces or production unsafe-eval", () => {
  const prodCsp = buildStoreContentSecurityPolicy({ isDev: false });
  assert.doesNotMatch(prodCsp, /nonce-/);
  assert.doesNotMatch(prodCsp, /unsafe-eval/);
  assert.match(prodCsp, /default-src 'self'/);
  assert.match(prodCsp, /object-src 'none'/);
  assert.match(prodCsp, /base-uri 'self'/);
  assert.match(prodCsp, /frame-ancestors 'self'/);
  assert.match(prodCsp, /script-src [^;]*https:\/\/www\.googletagmanager\.com/);
  assert.match(prodCsp, /connect-src [^;]*https:\/\/\*\.google-analytics\.com/);
  assert.match(prodCsp, /connect-src [^;]*https:\/\/\*\.analytics\.google\.com/);
  assert.match(prodCsp, /img-src [^;]*data:/);
  assert.match(prodCsp, /img-src [^;]*https:/);

  const devCsp = buildStoreContentSecurityPolicy({ isDev: true });
  assert.match(devCsp, /unsafe-eval/);
});

test("CSP enforces strict frame-src 'self' without YouTube third-party origins", () => {
  const prodCsp = buildStoreContentSecurityPolicy({ isDev: false });
  assert.match(prodCsp, /(?:^|;\s*)frame-src 'self'(?:;|$)/);
  assert.doesNotMatch(prodCsp, /youtube\.com|youtube-nocookie\.com/i);
});

test("CSP opens connect-src to exactly the configured R2 upload address, and stays closed without one", () => {
  const origin = `https://${"0a".repeat(16)}.r2.cloudflarestorage.com`;
  const connectSrc = (value: string | undefined) =>
    buildStoreContentSecurityPolicy({ mediaUploadOrigin: parseMediaUploadOrigin(value) })
      .split("; ")
      .find((directive) => directive.startsWith("connect-src "))!
      .split(" ");

  assert.equal(connectSrc(origin).filter((source) => source === origin).length, 1);
  assert.equal(connectSrc(`${origin}/`).filter((source) => source === origin).length, 1);

  const closed = connectSrc(undefined);
  for (const refused of [
    "",
    "https://*.r2.cloudflarestorage.com",
    "http://" + origin.slice("https://".length),
    `${origin}/bucket`,
    `${origin}; script-src *`,
    `${origin}.evil.example`,
    "https://media.example.test"
  ]) {
    assert.deepEqual(connectSrc(refused), closed, refused);
  }
  assert.ok(closed.every((source) => !source.includes("r2.cloudflarestorage.com")));
});

test("only the review page may reach R2, with the address read when the server runs", async () => {
  const origin = `https://${"0a".repeat(16)}.r2.cloudflarestorage.com`;
  const previous = process.env.MEDIA_UPLOAD_ORIGIN;
  const policy = async (path: string) =>
    (await proxy(new NextRequest(`http://localhost${path}`))).headers.get("content-security-policy");
  try {
    process.env.MEDIA_UPLOAD_ORIGIN = origin;
    assert.ok((await policy("/danh-gia/Token-1"))?.includes(` ${origin};`));
    assert.equal(await policy("/gio-hang"), null);
    delete process.env.MEDIA_UPLOAD_ORIGIN;
    assert.equal(await policy("/danh-gia/Token-1"), null);
  } finally {
    if (previous === undefined) delete process.env.MEDIA_UPLOAD_ORIGIN;
    else process.env.MEDIA_UPLOAD_ORIGIN = previous;
  }
});
