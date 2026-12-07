import { expect, test } from "@playwright/test";

const HUMAN_UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

test.describe("P5-01 Storefront /r/[code] Tracking Redirect, Bot Defense, Open Redirect, and Consent Gate", () => {
  test("redirects human click with no-store + noindex, sets HttpOnly tp_attr & tp_vid, and preserves SEO target page", async ({
    browser
  }) => {
    const context = await browser.newContext({ userAgent: HUMAN_UA });
    try {
      const page = await context.newPage();

      // Inspect raw 302 redirect response directly via request API on the same context
      const rawRes = await context.request.get("/r/ZaloTeapot1", {
        maxRedirects: 0,
        headers: { "User-Agent": HUMAN_UA }
      });
      expect(rawRes.status()).toBe(302);
      expect(rawRes.headers()["location"]).toBe("/san-pham/am-van-lo-chu-ne");
      expect(rawRes.headers()["cache-control"]).toContain("no-store");
      expect(rawRes.headers()["x-robots-tag"]).toContain("noindex");
      expect(rawRes.headers()["x-robots-tag"]).toContain("nofollow");

      // Navigate through browser so cookies persist on target page
      const finalRes = await page.goto("/r/ZaloTeapot1", { waitUntil: "domcontentloaded" });
      expect(finalRes?.status()).toBe(200);
      expect(page.url()).toContain("/san-pham/am-van-lo-chu-ne");

      const cookies = await context.cookies();
      const tpVid = cookies.find((c) => c.name === "tp_vid");
      const tpAttr = cookies.find((c) => c.name === "tp_attr");
      expect(tpVid).toBeDefined();
      expect(tpVid?.httpOnly).toBe(true);
      expect(tpVid?.sameSite).toBe("Lax");
      expect(tpAttr).toBeDefined();
      expect(tpAttr?.httpOnly).toBe(true);
      expect(tpAttr?.sameSite).toBe("Lax");

      const attrPayload = JSON.parse(decodeURIComponent(tpAttr!.value)) as {
        link_code: string;
        clicked_at: string;
      };
      expect(attrPayload.link_code).toBe("ZaloTeapot1");
      expect(Number.isNaN(Date.parse(attrPayload.clicked_at))).toBe(false);
    } finally {
      await context.close();
    }
  });

  test("ignores bots (Googlebot and HeadlessChrome) with 0 attribution cookies and defends against Open Redirect + expired links", async ({
    request
  }) => {
    // Bot UA gets 302 to targetPath with NO Set-Cookie for tp_attr / tp_vid.
    for (const botUa of ["Googlebot/2.1 (+http://www.google.com/bot.html)", "Mozilla/5.0 HeadlessChrome/131.0"]) {
      const botRes = await request.get("/r/ZaloTeapot1", {
        maxRedirects: 0,
        headers: { "User-Agent": botUa }
      });
      expect(botRes.status()).toBe(302);
      expect(botRes.headers()["location"]).toContain("/san-pham/am-van-lo-chu-ne");
      const setCookies = botRes.headersArray().filter((h) => h.name.toLowerCase() === "set-cookie");
      expect(setCookies.some((h) => h.value.includes("tp_attr=") || h.value.includes("tp_vid="))).toBe(false);
    }

    // Open Redirect defense: upstream returns https://evil.example/phish -> storefront MUST coerce to "/".
    const evilRes = await request.get("/r/UnsafeEvil1", {
      maxRedirects: 0,
      headers: { "User-Agent": HUMAN_UA }
    });
    expect(evilRes.status()).toBe(302);
    expect(new URL(evilRes.headers()["location"]!, "http://127.0.0.1:3102").pathname).toBe("/");

    // Expired & unknown links redirect cleanly to "/" without cookies.
    for (const badPath of ["/r/ExpiredLk1", "/r/NoSuchCode99"]) {
      const res = await request.get(badPath, {
        maxRedirects: 0,
        headers: { "User-Agent": HUMAN_UA }
      });
      expect(res.status()).toBe(302);
      expect(new URL(res.headers()["location"]!, "http://127.0.0.1:3102").pathname).toBe("/");
      const setCookies = res.headersArray().filter((h) => h.name.toLowerCase() === "set-cookie");
      expect(setCookies.some((h) => h.value.includes("tp_attr="))).toBe(false);
    }

    // Internal click endpoint MUST be blocked by public storefront proxy (404).
    const proxyBlocked = await request.post("/api/v1/store/links/ZaloTeapot1/click", {
      data: { userAgent: HUMAN_UA }
    });
    expect(proxyBlocked.status()).toBe(404);
  });

  test("respects cookie consent gate when attribution_requires_cookie_consent is active", async ({ request }) => {
    const withoutConsent = await request.get("/r/ConsentGate1", {
      maxRedirects: 0,
      headers: { "User-Agent": HUMAN_UA }
    });
    expect(withoutConsent.status()).toBe(302);
    expect(withoutConsent.headers()["location"]).toContain("/san-pham/am-van-lo-chu-ne");
    const noConsentCookies = withoutConsent.headersArray().filter((h) => h.name.toLowerCase() === "set-cookie");
    expect(noConsentCookies.some((h) => h.value.includes("tp_attr="))).toBe(false);

    const consentCookie = encodeURIComponent(JSON.stringify({ v: 1, analytics: true }));
    const withConsent = await request.get("/r/ConsentGate1", {
      maxRedirects: 0,
      headers: {
        "User-Agent": HUMAN_UA,
        Cookie: `tp_consent=${consentCookie}`
      }
    });
    expect(withConsent.status()).toBe(302);
    const consentCookies = withConsent.headersArray().filter((h) => h.name.toLowerCase() === "set-cookie");
    expect(consentCookies.some((h) => h.value.includes("tp_attr="))).toBe(true);
    expect(consentCookies.some((h) => h.value.includes("tp_vid="))).toBe(true);
  });
});
