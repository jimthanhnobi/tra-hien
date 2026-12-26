import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";

const GOOGLE_ANALYTICS_URL_PATTERN =
  /googletagmanager\.com|google-analytics\.com|analytics\.google\.com/i;

type NormalizedDataLayerEntry = unknown[];

async function readNormalizedDataLayer(page: import("@playwright/test").Page) {
  return page.evaluate(() => {
    const raw = (window as unknown as { dataLayer?: unknown[] }).dataLayer;
    if (!Array.isArray(raw)) return null;
    return raw.map((entry) => {
      if (Array.isArray(entry)) return entry;
      if (entry && typeof entry === "object" && "length" in entry) {
        return Array.from(entry as ArrayLike<unknown>);
      }
      return [entry];
    });
  }) as Promise<NormalizedDataLayerEntry[] | null>;
}

test.describe("P3-18 GA4 Consent Hard-Gate, 9 Ecommerce Events, tp_utm First-Touch, and CSP", () => {
  test("records where a visitor came from, and nothing for a visit without a source", async ({ context, page }) => {
    const source = async () => (await context.cookies()).find((cookie) => cookie.name === "tp_utm")?.value;

    await page.goto("/", { waitUntil: "networkidle" });
    await page.goto("/san-pham/am-van-lo-chu-ne", { waitUntil: "networkidle", referer: `${new URL(page.url()).origin}/` });
    expect(await source()).toBeUndefined();

    await page.goto("/san-pham/am-van-lo-chu-ne", { waitUntil: "networkidle", referer: "https://www.google.com/" });
    await expect.poll(async () => decodeURIComponent((await source()) ?? "")).toBe('{"referrer_host":"www.google.com"}');
  });

  test("hard-gates Google requests before consent and after reject, captures tp_utm first-touch, and serves ISR-safe CSP", async ({
    page,
    context
  }) => {
    const googleRequests: string[] = [];
    page.on("request", (req) => {
      if (GOOGLE_ANALYTICS_URL_PATTERN.test(req.url())) {
        googleRequests.push(req.url());
      }
    });

    await page.addInitScript(() => {
      const violations: Array<{ directive: string; blockedURI: string }> = [];
      (window as unknown as { __cspViolations?: typeof violations }).__cspViolations = violations;
      window.addEventListener("securitypolicyviolation", (event) => {
        violations.push({
          directive: event.violatedDirective,
          blockedURI: event.blockedURI
        });
      });
    });

    const response = await page.goto(
      "/?utm_source=Google&utm_medium=CPC&utm_campaign=Ra_Mat_2026&utm_content=should_drop",
      { referer: "https://www.google.com.vn/search?q=am+tu+sa", waitUntil: "networkidle" }
    );
    expect(response?.status()).toBe(200);

    // Verify ISR-safe Content-Security-Policy header on storefront response
    const cspHeader = response?.headers()["content-security-policy"] ?? "";
    expect(cspHeader).toContain("https://www.googletagmanager.com");
    expect(cspHeader).toContain("object-src 'none'");
    expect(cspHeader).not.toContain("nonce-");

    // Hard-gate BR-SEO-87/94: ZERO Google network requests and NO dataLayer before consent
    expect(googleRequests).toEqual([]);
    expect(await readNormalizedDataLayer(page)).toBeNull();

    // Banner visible with 2 equal-prominence buttons
    const banner = page.getByTestId("cookie-consent-banner");
    await expect(banner).toBeVisible();
    await expect(page.getByTestId("cookie-banner-reject")).toHaveText("Từ chối");
    await expect(page.getByTestId("cookie-banner-accept")).toHaveText("Đồng ý");

    // tp_utm first-touch captured independently BEFORE consent (only 4 allowlisted keys)
    const cookiesBeforeConsent = await context.cookies();
    const utmBefore = cookiesBeforeConsent.find((c) => c.name === "tp_utm");
    expect(utmBefore).toBeDefined();
    expect(utmBefore?.sameSite).toBe("Lax");
    const parsedUtmBefore = JSON.parse(decodeURIComponent(utmBefore!.value));
    expect(parsedUtmBefore).toEqual({
      utm_source: "google",
      utm_medium: "cpc",
      utm_campaign: "ra_mat_2026",
      referrer_host: "www.google.com.vn"
    });
    expect(parsedUtmBefore.utm_content).toBeUndefined();

    // Decline analytics consent
    await page.getByTestId("cookie-banner-reject").click();
    await expect(banner).toBeHidden();

    const cookiesAfterReject = await context.cookies();
    const consentCookie = cookiesAfterReject.find((c) => c.name === "tp_consent");
    expect(consentCookie).toBeDefined();
    expect(consentCookie?.sameSite).toBe("Lax");
    // 180 days max-age (+/- 1 day tolerance for test clock)
    const nowSec = Math.floor(Date.now() / 1000);
    expect((consentCookie?.expires ?? 0) - nowSec).toBeGreaterThan(179 * 86400);
    expect((consentCookie?.expires ?? 0) - nowSec).toBeLessThanOrEqual(181 * 86400);
    expect(JSON.parse(decodeURIComponent(consentCookie!.value))).toEqual({
      v: 1,
      analytics: false
    });

    // Navigate with a second UTM campaign after declining: still 0 Google requests, tp_utm NOT overwritten
    await page.goto(
      "/danh-muc/am-tu-sa?utm_source=facebook&utm_medium=social&utm_campaign=second_visit",
      { waitUntil: "networkidle" }
    );
    await page.goto("/san-pham/am-van-lo-chu-ne", { waitUntil: "networkidle" });

    expect(googleRequests).toEqual([]);
    expect(await readNormalizedDataLayer(page)).toBeNull();

    const cookiesSecondVisit = await context.cookies();
    const utmAfter = cookiesSecondVisit.find((c) => c.name === "tp_utm");
    expect(JSON.parse(decodeURIComponent(utmAfter!.value))).toEqual({
      utm_source: "google",
      utm_medium: "cpc",
      utm_campaign: "ra_mat_2026",
      referrer_host: "www.google.com.vn"
    });

    const cspViolations = await page.evaluate(
      () => (window as unknown as { __cspViolations?: unknown[] }).__cspViolations ?? []
    );
    expect(cspViolations).toEqual([]);
  });

  test("activates Consent Mode v2 + gtag.js after accept, emits all 9 BR-SEO-94 events with 0 PII, dedupes purchase on reload, and revokes via footer", async ({
    page,
    context
  }) => {
    const googleRequests: string[] = [];
    page.on("request", (req) => {
      if (GOOGLE_ANALYTICS_URL_PATTERN.test(req.url())) {
        googleRequests.push(req.url());
      }
    });

    // Deterministic offline stub for gtag.js so CI/Docker never depends on external network
    await page.route(GOOGLE_ANALYTICS_URL_PATTERN, async (route) => {
      await route.fulfill({
        status: 200,
        contentType: "application/javascript; charset=utf-8",
        body: "window.__tpMockGtagLoaded = true;"
      });
    });

    await page.addInitScript(() => {
      const violations: Array<{ directive: string; blockedURI: string }> = [];
      (window as unknown as { __cspViolations?: typeof violations }).__cspViolations = violations;
      window.addEventListener("securitypolicyviolation", (event) => {
        violations.push({
          directive: event.violatedDirective,
          blockedURI: event.blockedURI
        });
      });
    });

    // 1. Land on category page -> still 0 Google requests prior to clicking Accept
    await page.goto("/danh-muc/am-tu-sa", { waitUntil: "networkidle" });
    expect(googleRequests).toEqual([]);
    await expect(page.getByTestId("cookie-consent-banner")).toBeVisible();

    // 2. Accept consent -> tp_consent granted, Consent Mode v2 + gtag.js loaded, view_item_list fires
    await page.getByTestId("cookie-banner-accept").click();
    await expect(page.getByTestId("cookie-consent-banner")).toBeHidden();

    await expect
      .poll(() => googleRequests.some((u) => u.includes("googletagmanager.com/gtag/js?id=G-TRAHIEN001")))
      .toBe(true);
    await expect
      .poll(() => page.evaluate(() => (window as unknown as { __tpMockGtagLoaded?: boolean }).__tpMockGtagLoaded))
      .toBe(true);

    const consentCookies = await context.cookies();
    const consentCookie = consentCookies.find((c) => c.name === "tp_consent");
    expect(consentCookie?.sameSite).toBe("Lax");
    expect(JSON.parse(decodeURIComponent(consentCookie!.value))).toEqual({
      v: 1,
      analytics: true
    });

    const recordedEvents: Array<{ name: string; params: Record<string, unknown> }> = [];
    const collectDataLayerEvents = async () => {
      const entries = (await readNormalizedDataLayer(page)) ?? [];
      for (const entry of entries) {
        if (entry[0] === "event" && typeof entry[1] === "string" && entry[2] && typeof entry[2] === "object") {
          recordedEvents.push({
            name: entry[1],
            params: entry[2] as Record<string, unknown>
          });
        }
      }
      return entries;
    };

    const initialEntries = await collectDataLayerEvents();
    // Verify Consent Mode v2 granted analytics_storage while keeping ad signals denied
    const consentUpdate = initialEntries.find((e) => e[0] === "consent" && e[1] === "update");
    expect(consentUpdate?.[2]).toEqual({
      analytics_storage: "granted",
      ad_storage: "denied",
      ad_user_data: "denied",
      ad_personalization: "denied"
    });
    expect(recordedEvents.some((e) => e.name === "view_item_list")).toBe(true);

    // 3. Click product card -> select_item + navigate to PDP -> view_item
    await page.getByRole("link", { name: "Ấm Văn Lộ Chu Nê" }).first().click();
    await page.waitForURL("**/san-pham/am-van-lo-chu-ne");
    await expect(page.getByTestId("pdp-selected-sku")).toContainText("ATS-CN-0001-180ML");

    // Increase quantity to 2 and add to cart -> add_to_cart
    await page.getByRole("button", { name: "Tăng số lượng" }).click();
    await expect(page.getByTestId("pdp-qty")).toHaveText("2");
    await page.getByTestId("pdp-add-to-cart").click();
    await expect(page.getByTestId("pdp-cart-feedback")).toContainText("Đã thêm");

    // 4. Go to cart -> decrease qty -> remove_from_cart
    await page.getByRole("link", { name: "Xem giỏ hàng" }).click();
    await page.waitForURL("**/gio-hang");
    await expect(page.getByTestId("cart-item-ATS-CN-0001-180ML")).toBeVisible();
    await page.getByRole("button", { name: "Giảm số lượng Ấm Văn Lộ Chu Nê" }).click();
    await expect(page.getByTestId("cart-merchandise-total")).toContainText("3.500.000");

    // 5. Proceed to checkout -> begin_checkout, add_shipping_info, add_payment_info
    await page.getByTestId("cart-proceed-checkout").click();
    await page.waitForURL("**/thanh-toan");
    await expect(page.getByTestId("checkout-quote-hint")).toBeVisible();

    const piiName = "Nguyễn Văn Bí Mật";
    const piiPhone = "0912345678";
    const piiEmail = "secret-buyer@example.com";
    const piiAddress = "99 Phố Bí Mật, Tây Hồ";

    await page.locator("#contact-name").fill(piiName);
    await page.locator("#contact-phone").fill(piiPhone);
    await page.locator("#contact-email").fill(piiEmail);
    await page.locator("#shipping-province").selectOption("79");
    await expect(page.getByTestId("checkout-total-vnd")).toBeVisible();
    await page.locator("#shipping-ward").selectOption("26734");
    await page.locator("#shipping-address").fill(piiAddress);
    await page.locator('input[name="paymentMethod"][value="cod"]').check();
    await page.locator("#checkout-accept-terms").check();

    // 6. Submit order -> purchase on confirmation page
    await page.getByTestId("checkout-submit-btn").click();
    await page.waitForURL("**/dat-hang-thanh-cong/**");
    const orderCode = (await page.getByTestId("confirm-order-code").textContent())?.trim() ?? "";
    expect(orderCode.length).toBeGreaterThan(3);

    // Collect full SPA session dataLayer (App Router keeps window.dataLayer across client navigations)
    const allSessionEntries = (await readNormalizedDataLayer(page)) ?? [];
    const sessionEvents = allSessionEntries
      .filter((e) => e[0] === "event" && typeof e[1] === "string")
      .map((e) => ({ name: e[1] as string, params: e[2] as Record<string, unknown> }));

    expect(sessionEvents.filter((e) => e.name === "begin_checkout")).toHaveLength(1);

    const expectedNineEvents = [
      "view_item_list",
      "select_item",
      "view_item",
      "add_to_cart",
      "remove_from_cart",
      "begin_checkout",
      "add_shipping_info",
      "add_payment_info",
      "purchase"
    ] as const;

    for (const eventName of expectedNineEvents) {
      expect(
        sessionEvents.some((e) => e.name === eventName),
        `Expected GA4 event '${eventName}' to have been emitted. Actual: ${sessionEvents
          .map((e) => e.name)
          .join(", ")}`
      ).toBe(true);
    }

    // Verify purchase payload exact schema
    const purchaseEvents = sessionEvents.filter((e) => e.name === "purchase");
    expect(purchaseEvents).toHaveLength(1);
    expect(purchaseEvents[0].params.transaction_id).toBe(orderCode);
    expect(purchaseEvents[0].params.currency).toBe("VND");
    expect(Number(purchaseEvents[0].params.value)).toBeGreaterThan(0);
    const purchaseItems = purchaseEvents[0].params.items as Array<Record<string, unknown>>;
    expect(purchaseItems[0].item_id).toBe("ATS-CN-0001-180ML");
    expect(purchaseItems[0].item_name).toBe("Ấm Văn Lộ Chu Nê");
    expect(purchaseItems[0].item_variant).toBe("180ml");

    // Verify ZERO PII leaked into ANY GA4 event payload or cookie
    const serializedDataLayer = JSON.stringify(allSessionEntries);
    expect(serializedDataLayer).not.toContain(piiName);
    expect(serializedDataLayer).not.toContain(piiPhone);
    expect(serializedDataLayer).not.toContain("84912345678");
    expect(serializedDataLayer).not.toContain(piiEmail);
    expect(serializedDataLayer).not.toContain(piiAddress);
    expect(serializedDataLayer).not.toContain("Tây Hồ");

    // 7. Reload order confirmation page -> MUST NOT duplicate `purchase` (deduped via tp_order_confirm:{orderCode})
    await page.reload({ waitUntil: "networkidle" });
    const reloadedEntries = (await readNormalizedDataLayer(page)) ?? [];
    const purchaseAfterReload = reloadedEntries.filter(
      (e) => e[0] === "event" && e[1] === "purchase"
    );
    expect(purchaseAfterReload).toHaveLength(0);

    // 8. Reopen cookie settings via Footer "Cài đặt cookie", check WCAG 2.1 AA, and revoke consent
    await page.getByTestId("footer-cookie-settings").click();
    const dialog = page.getByTestId("cookie-preferences-dialog");
    await expect(dialog).toBeVisible();
    await expect(page.getByTestId("cookie-current-status")).toContainText("Đang đồng ý");

    const dialogAxe = await new AxeBuilder({ page })
      .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"])
      .analyze();
    expect(dialogAxe.violations).toEqual([]);

    await page.getByTestId("cookie-dialog-reject").click();
    await expect(dialog).toBeHidden();

    // Verify immediate Consent Mode v2 revoke + ga-disable kill switch + cookie update
    const afterRevokeEntries = (await readNormalizedDataLayer(page)) ?? [];
    const revokedConsentEntry = [...afterRevokeEntries]
      .reverse()
      .find((e) => e[0] === "consent" && e[1] === "update");
    expect(revokedConsentEntry?.[2]).toEqual({
      analytics_storage: "denied",
      ad_storage: "denied",
      ad_user_data: "denied",
      ad_personalization: "denied"
    });
    const gaDisabled = await page.evaluate(
      () => (window as unknown as Record<string, unknown>)["ga-disable-G-TRAHIEN001"]
    );
    expect(gaDisabled).toBe(true);

    const cookiesAfterRevoke = await context.cookies();
    const revokedCookie = cookiesAfterRevoke.find((c) => c.name === "tp_consent");
    expect(JSON.parse(decodeURIComponent(revokedCookie!.value))).toEqual({
      v: 1,
      analytics: false
    });

    // After revocation, navigating to PDP emits ZERO Google requests and ZERO new events
    const requestCountBeforeRevokedNav = googleRequests.length;
    await page.goto("/san-pham/am-van-lo-chu-ne", { waitUntil: "networkidle" });
    expect(googleRequests.length).toBe(requestCountBeforeRevokedNav);
    expect(await readNormalizedDataLayer(page)).toBeNull();

    // Verify zero CSP violations across the entire journey
    const cspViolations = await page.evaluate(
      () => (window as unknown as { __cspViolations?: unknown[] }).__cspViolations ?? []
    );
    expect(cspViolations).toEqual([]);
  });

  test("returning visitor with pre-existing tp_consent=granted emits view_item_list, view_item, and single purchase on fresh loads without duplicate consent updates, and dialog restores focus", async ({
    page,
    context
  }) => {
    const googleRequests: string[] = [];
    page.on("request", (req) => {
      if (GOOGLE_ANALYTICS_URL_PATTERN.test(req.url())) {
        googleRequests.push(req.url());
      }
    });

    await page.route(GOOGLE_ANALYTICS_URL_PATTERN, async (route) => {
      await route.fulfill({
        status: 200,
        contentType: "application/javascript; charset=utf-8",
        body: "window.__tpMockGtagLoaded = true;"
      });
    });

    // Pre-seed granted tp_consent cookie BEFORE visiting any page (returning visitor)
    await context.addCookies([
      {
        name: "tp_consent",
        value: encodeURIComponent(JSON.stringify({ v: 1, analytics: true })),
        url: "http://127.0.0.1:3102",
        sameSite: "Lax"
      }
    ]);

    // 1. Fresh load of category page -> view_item_list MUST fire despite bottom-up React useEffect order
    await page.goto("/danh-muc/am-tu-sa", { waitUntil: "networkidle" });
    await expect(page.getByTestId("cookie-consent-banner")).toBeHidden();
    await expect
      .poll(() => googleRequests.some((u) => u.includes("googletagmanager.com/gtag/js?id=G-TRAHIEN001")))
      .toBe(true);

    const listEntries = (await readNormalizedDataLayer(page)) ?? [];
    expect(listEntries.some((e) => e[0] === "event" && e[1] === "view_item_list")).toBe(true);
    const consentUpdateEntries = listEntries.filter((e) => e[0] === "consent" && e[1] === "update");
    expect(consentUpdateEntries).toHaveLength(1);

    // Verify dialog focus management: open via footer button -> dialog focused -> Escape returns focus to trigger
    const footerTrigger = page.getByTestId("footer-cookie-settings");
    await footerTrigger.focus();
    await footerTrigger.click();
    const dialog = page.getByTestId("cookie-preferences-dialog");
    await expect(dialog).toBeVisible();
    await expect(dialog).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(dialog).toBeHidden();
    await expect(footerTrigger).toBeFocused();

    // 2. Fresh load of PDP -> view_item MUST fire
    await page.goto("/san-pham/am-van-lo-chu-ne", { waitUntil: "networkidle" });
    const pdpEntries = (await readNormalizedDataLayer(page)) ?? [];
    const viewItemEvent = pdpEntries.find((e) => e[0] === "event" && e[1] === "view_item");
    expect(viewItemEvent).toBeDefined();
    const viewItemParams = viewItemEvent?.[2] as { items?: Array<{ item_id?: string }> };
    expect(viewItemParams.items?.[0]?.item_id).toBe("ATS-CN-0001-180ML");

    // 3. Fresh load of order confirmation with unsent snapshot -> purchase fires ONCE, reload fires 0 times
    const orderCode = "TH261205-8888";
    await page.evaluate((code) => {
      window.sessionStorage.setItem(
        `tp_order_confirm:${code}`,
        JSON.stringify({
          orderCode: code,
          status: "pending",
          totalVnd: 3500000,
          paymentMethod: "cod",
          createdAtIso: "2026-12-05T15:00:00Z",
          items: [
            {
              sku: "ATS-CN-0001-180ML",
              productName: "Ấm Văn Lộ Chu Nê",
              variantName: "180ml",
              unitPriceVnd: 3500000,
              quantity: 1
            }
          ],
          paymentInstructions: null,
          purchaseEventSent: false
        })
      );
    }, orderCode);

    await page.goto(`/dat-hang-thanh-cong/${orderCode}`, { waitUntil: "networkidle" });
    const confirmEntries = (await readNormalizedDataLayer(page)) ?? [];
    const purchaseEvents = confirmEntries.filter((e) => e[0] === "event" && e[1] === "purchase");
    expect(purchaseEvents).toHaveLength(1);
    expect((purchaseEvents[0][2] as { transaction_id?: string }).transaction_id).toBe(orderCode);

    // Reloading confirmation page must NOT re-emit purchase
    await page.reload({ waitUntil: "networkidle" });
    const confirmReloadEntries = (await readNormalizedDataLayer(page)) ?? [];
    const purchaseAfterReload = confirmReloadEntries.filter(
      (e) => e[0] === "event" && e[1] === "purchase"
    );
    expect(purchaseAfterReload).toHaveLength(0);
  });

  test("malformed tp_consent cookie fails closed with 0 Google requests, null dataLayer, and visible banner", async ({
    page,
    context
  }) => {
    const googleRequests: string[] = [];
    page.on("request", (req) => {
      if (GOOGLE_ANALYTICS_URL_PATTERN.test(req.url())) {
        googleRequests.push(req.url());
      }
    });

    await context.addCookies([
      {
        name: "tp_consent",
        value: "%7Bbroken-json-value",
        url: "http://127.0.0.1:3102",
        sameSite: "Lax"
      }
    ]);

    await page.goto("/danh-muc/am-tu-sa", { waitUntil: "networkidle" });
    await expect(page.getByTestId("cookie-consent-banner")).toBeVisible();
    expect(googleRequests).toEqual([]);
    expect(await readNormalizedDataLayer(page)).toBeNull();
  });

  test("on a phone the cookie banner takes at most a quarter of the screen and offers both choices equally", async ({
    page
  }) => {
    for (const viewport of [{ width: 360, height: 740 }, { width: 390, height: 844 }]) {
      await page.setViewportSize(viewport);
      await page.goto("/");
      const banner = (await page.getByTestId("cookie-consent-banner").boundingBox())!;
      expect(banner.height).toBeLessThanOrEqual(viewport.height / 4);
      const reject = (await page.getByTestId("cookie-banner-reject").boundingBox())!;
      const accept = (await page.getByTestId("cookie-banner-accept").boundingBox())!;
      expect(reject.y).toBe(accept.y);
      expect(Math.abs(reject.width - accept.width)).toBeLessThanOrEqual(1);
      expect(reject.height).toBe(accept.height);
      expect(reject.height).toBeGreaterThanOrEqual(40);
      await expect(page.getByTestId("cookie-consent-banner").getByRole("link", { name: "Chính sách bảo mật" })).toBeVisible();
    }
  });
});
