import assert from "node:assert/strict";
import test from "node:test";
import { isValidElement, type ReactElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import StoreError from "../src/app/error";
import GlobalError from "../src/app/global-error";
import { ProductReviewsSection } from "../src/components/product-reviews-section";
import { StoreCartToast, type CartToastItem } from "../src/components/store-cart-toast";
import { storeApi, type StoreCartView } from "../src/lib/browser-api";
import { runPdpCartCommit, runQuickCardAddToCart } from "../src/lib/cart-add-action";
import * as serverApi from "../src/lib/server-api";
import type { StoreProductReviewsView } from "../src/lib/server-api";

/** Runs one read against a fake API and says whether Next.js would keep its answer on disk. */
async function isKept(read: () => Promise<unknown>): Promise<boolean> {
  const previousFetch = globalThis.fetch;
  const previousUrl = process.env.API_INTERNAL_URL;
  process.env.API_INTERNAL_URL = "http://api.invalid";
  const inits: RequestInit[] = [];
  globalThis.fetch = (async (_input: RequestInfo | URL, init?: RequestInit) => {
    inits.push(init ?? {});
    return Response.json({});
  }) as typeof fetch;
  try {
    await read();
  } finally {
    globalThis.fetch = previousFetch;
    if (previousUrl === undefined) delete process.env.API_INTERNAL_URL;
    else process.env.API_INTERNAL_URL = previousUrl;
  }
  assert.equal(inits.length, 1);
  const kept = inits[0].next?.revalidate !== undefined;
  assert.equal(inits[0].cache, kept ? undefined : "no-store");
  return kept;
}

test("product lists with free input leave no file on disk; plain and one-group lists stay cached", async () => {
  const list = (query: string) => isKept(() => serverApi.getStoreProducts(new URLSearchParams(query)));
  for (const query of [
    "sort=newest&page=1&pageSize=20",
    "sort=price_asc&page=20&pageSize=20",
    "category=am-tu-sa&inStock=true&sort=newest&page=1&pageSize=20",
    "type=am_tu_sa&inStock=true&page=1&pageSize=9",
    "landing=am-duoi-5-trieu&sort=newest&page=2&pageSize=20"
  ]) {
    assert.equal(await list(query), true, query);
  }
  for (const query of [
    "priceMin=1&sort=newest&page=1&pageSize=20",
    "category=am-tu-sa&priceMax=5000000&page=1",
    "attr.capacity_ml=180-180&page=1",
    "category=am-tu-sa&material=chu-ne&page=1",
    "q=am&page=1",
    "sort=newest&page=21&pageSize=20",
    "category=am-tu-sa&page=99999999"
  ]) {
    assert.equal(await list(query), false, query);
  }
});

test("page numbers past any real list are not kept for reviews, articles and authors", async () => {
  for (const read of [
    (page: number) => serverApi.getStoreProductReviews("am-the", page),
    (page: number) => serverApi.getStoreArticles({ page }),
    (page: number) => serverApi.getStoreAuthor("chu-ban", page)
  ]) {
    assert.equal(await isKept(() => read(1)), true);
    assert.equal(await isKept(() => read(20)), true);
    assert.equal(await isKept(() => read(21)), false);
  }
});

test("NFR-12: a customer review photo is never served through /_next/image, which outlives its deletion", () => {
  const url = "https://media.example.com/review/anh.webp";
  const html = renderToStaticMarkup(
    <ProductReviewsSection
      productSlug="am-the"
      currentPage={1}
      reviews={
        {
          items: [
            {
              id: "r1",
              displayName: "Anh T.",
              rating: 5,
              content: "Tốt",
              verifiedPurchase: true,
              createdAt: "2026-12-01T00:00:00Z",
              media: [{ assetId: "a1", url, alt: "Ảnh", width: 1200, height: 900 }]
            }
          ],
          aggregate: { count: 1, average: 5 },
          totalItems: 1,
          page: 1,
          pageSize: 10
        } as unknown as StoreProductReviewsView
      }
    />
  );
  assert.ok(html.includes(`src="${url}"`));
  assert.match(html, /loading="lazy"/);
  assert.doesNotMatch(html, /_next\/image|srcset/i);
});

/** Presses the only button of an error page rendered without a browser. */
function pressButton(node: ReactNode): void {
  const stack: ReactNode[] = [node];
  while (stack.length > 0) {
    const item = stack.pop();
    if (Array.isArray(item)) stack.push(...item);
    else if (isValidElement(item)) {
      const { type, props } = item as ReactElement<{ onClick?: () => void; children?: ReactNode }>;
      if (type === "button") return props.onClick?.();
      stack.push(props.children);
    }
  }
  assert.fail("no button");
}

test("the retry button of both error pages asks the server again", () => {
  for (const ErrorPage of [StoreError, GlobalError]) {
    let retried = 0;
    pressButton(ErrorPage({ error: new Error("x"), retry: () => void (retried += 1) }));
    assert.equal(retried, 1, ErrorPage.name);
  }
});

/** A cart that keeps at most `max` of the one piece. */
async function withCart<T>(held: number, max: number, run: () => Promise<T>): Promise<T> {
  const { getCart, putCartItem } = storeApi;
  const view = (quantity: number) =>
    ({ items: quantity > 0 ? [{ variantId: "v1", quantity }] : [], totalQuantity: quantity, warnings: [] }) as unknown as StoreCartView;
  storeApi.getCart = async () => view(held);
  storeApi.putCartItem = async (_id, quantity) => view(Math.min(quantity, max));
  try {
    return await run();
  } finally {
    Object.assign(storeApi, { getCart, putCartItem });
  }
}

test("BR-CRT-02: the message says how many pieces were really added", async () => {
  const commit = async (mode: "add" | "buy", held: number, quantity: number, max: number) => {
    const toasts: Array<Omit<CartToastItem, "id">> = [];
    let opened = 0;
    const tracked: unknown[] = [];
    const feedback = await withCart(held, max, () =>
      runPdpCartCommit({
        mode, quantity, variantId: "v1", sku: "S", variantName: null, productName: "Ấm", productSlug: "am",
        priceVnd: 1000, imageUrl: null, imageAlt: "",
        setTotalQuantity: () => {},
        showCartToast: (toast) => void toasts.push(toast),
        trackEvent: (name) => tracked.push(name) > 0,
        onBuySuccess: () => void (opened += 1)
      })
    );
    return { toast: toasts[0], feedback, opened, tracked: tracked.length };
  };

  const full = await commit("add", 0, 2, 9);
  assert.equal(full.toast.addedQuantity, 2);
  assert.equal(full.toast.message, undefined);
  assert.equal(full.feedback?.message, "Đã thêm Ấm vào giỏ hàng.");

  const part = await commit("add", 2, 3, 4);
  assert.equal(part.toast.addedQuantity, 2);
  assert.match(part.feedback!.message, /^Chỉ thêm được 2 sản phẩm\. Giỏ hàng đã có 4/);

  const none = await commit("add", 1, 1, 1);
  assert.equal(none.toast.title, "Sản phẩm đã có trong giỏ");
  assert.equal(none.toast.addedQuantity, 0);
  assert.equal(none.tracked, 0);
  const html = renderToStaticMarkup(<StoreCartToast toast={{ ...none.toast, id: 1 }} onClose={() => {}} />);
  assert.doesNotMatch(html, />\+/);
  assert.match(html, /số lượng tối đa/);

  assert.deepEqual(
    [await commit("buy", 0, 1, 9), await commit("buy", 1, 2, 2)].map(({ opened, toast }) => [opened, toast?.addedQuantity]),
    [[1, undefined], [1, 1]]
  );
});

test("the product card does not say 'Đã thêm' when the cart already holds the last piece", async () => {
  const toasts: Array<Omit<CartToastItem, "id">> = [];
  const add = (held: number) =>
    withCart(held, 1, () =>
      runQuickCardAddToCart({
        productSlug: "am", productName: "Ấm", representativeVariantId: "v1", priceVnd: 1000, coverUrl: null, coverAlt: null,
        setTotalQuantity: () => {},
        showCartToast: (toast) => void toasts.push(toast),
        trackEvent: () => true
      })
    );
  assert.equal(await add(0), true);
  assert.equal(await add(1), false);
  assert.deepEqual(toasts.map((toast) => toast.addedQuantity), [1, 0]);
  assert.match(toasts[1].message!, /số lượng tối đa/);
});
