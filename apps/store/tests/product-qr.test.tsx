import assert from "node:assert/strict";
import test from "node:test";
import { NextRequest } from "next/server";
import { STORE_REQUEST_PATH_HEADER } from "../src/lib/seo/not-found";
import { proxy } from "../src/proxy";

const code = "AZjzonwdfkuaVQEjRWeJqw";

async function scan(path: string, answer: () => Response | Promise<Response>, init?: { method?: string }) {
  const asked: string[] = [];
  const { fetch: realFetch } = globalThis;
  const realBase = process.env.API_INTERNAL_URL;
  process.env.API_INTERNAL_URL = "http://api.test";
  globalThis.fetch = (async (input: RequestInfo | URL, options?: RequestInit) => {
    asked.push(String(input));
    assert.equal(options?.cache, "no-store");
    return answer();
  }) as typeof fetch;
  try {
    return { response: await proxy(new NextRequest(`https://tratamgiao.vn${path}`, init)), asked };
  } finally {
    globalThis.fetch = realFetch;
    if (realBase === undefined) delete process.env.API_INTERNAL_URL;
    else process.env.API_INTERNAL_URL = realBase;
  }
}

function assertHidden(response: Response) {
  assert.equal(response.headers.get("cache-control"), "no-store");
  assert.equal(response.headers.get("x-robots-tag"), "noindex, nofollow");
}

test("BR-CAT-16: a label opens the current product page, for this scan only", async () => {
  const { response, asked } = await scan(`/q/${code}?zarsrc=1&slug=/evil`, () => Response.json({ slug: "am-tay-thi", sku: "ATS-TAYTHI-LN-200" }));
  assert.deepEqual(asked, [`http://api.test/api/v1/store/qr/${code}`]);
  assert.equal(response.status, 302);
  assert.equal(new URL(response.headers.get("location")!).href, "https://tratamgiao.vn/san-pham/am-tay-thi?bien-the=ATS-TAYTHI-LN-200&zarsrc=1");
  assertHidden(response);

  const archived = await scan(`/q/${code}/`, () => Response.json({ slug: "am-da-ban", sku: null }));
  assert.equal(new URL(archived.response.headers.get("location")!).href, "https://tratamgiao.vn/san-pham/am-da-ban");
});

test("BR-CAT-16: an unknown label goes to the 404 page and is not reported as a broken link", async () => {
  const missing = () => Response.json({ code: "not_found" }, { status: 404 });
  for (const path of [`/q/${code}`, "/q/ngan", `/q/${code}/them`, "/q/a%2F..%2Fadmin%2Flogin"]) {
    const { response, asked } = await scan(path, missing);
    assert.equal(asked.length, path === `/q/${code}` ? 1 : 0, path);
    assert.equal(response.headers.get("x-middleware-next"), "1", path);
    assert.equal(response.headers.get(`x-middleware-request-${STORE_REQUEST_PATH_HEADER}`), null, path);
    assertHidden(response);
  }
});

test("BR-CAT-16: while the API is down a label answers 503, not 404", async () => {
  for (const answer of [() => new Response(null, { status: 502 }), () => Promise.reject(new Error("down"))]) {
    const { response } = await scan(`/q/${code}`, answer);
    assert.equal(response.status, 503);
    assert.ok(response.headers.get("retry-after"));
    assert.match(await response.text(), /Vui lòng thử lại/);
    assertHidden(response);
  }
  const head = await scan(`/q/${code}`, () => new Response(null, { status: 503 }), { method: "HEAD" });
  assert.equal(await head.response.text(), "");
});
