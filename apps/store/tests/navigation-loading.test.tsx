import assert from "node:assert/strict";
import test from "node:test";
import { loadingKind } from "../src/lib/navigation-loading";

const here = "https://shop.test/cua-hang?trang=2";

test("mỗi loại trang có khung chờ đúng hình", () => {
  assert.equal(loadingKind(here, "/danh-muc/am-tu-sa"), "listing");
  assert.equal(loadingKind(here, "/san-pham/am-tay-thi"), "product");
  assert.equal(loadingKind(here, "/bai-viet/chon-am"), "page");
  assert.equal(loadingKind(here, "/cua-hang?trang=3"), "grid");
});

test("không hiện khung chờ khi không mở trang mới", () => {
  assert.equal(loadingKind(here, "/cua-hang?trang=2#bo-loc"), null);
  assert.equal(loadingKind(here, "https://zalo.me/123"), null);
  assert.equal(loadingKind(here, "tel:0900000000"), null);
  assert.equal(loadingKind(here, "/feed.xml"), null);
});
