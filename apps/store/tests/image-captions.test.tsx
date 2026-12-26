import assert from "node:assert/strict";
import test from "node:test";
import { withImageCaptions } from "../src/lib/image-captions";

test("alt của ảnh hiện thành chú thích dưới ảnh", () => {
  const out = withImageCaptions('<p>A</p><img src="/a.jpg" alt="Ấm Tây Thi &amp; chén" width="8">');
  assert.equal(
    out,
    '<p>A</p><span class="rich-image"><img src="/a.jpg" alt="Ấm Tây Thi &amp; chén" width="8"><span class="rich-image-caption" aria-hidden="true">Ấm Tây Thi &amp; chén</span></span>'
  );
});

test("ảnh không có alt hoặc đã có figcaption thì giữ nguyên", () => {
  for (const html of [
    '<img src="/a.jpg">',
    '<img src="/a.jpg" alt=" ">',
    '<figure><img src="/a.jpg" alt="A"><figcaption>B</figcaption></figure>'
  ]) {
    assert.equal(withImageCaptions(html), html);
  }
});

test("figure không chú thích không nuốt figure kế sau", () => {
  const second = '<figure><img src="/b.jpg" alt="B"><figcaption>B</figcaption></figure>';
  const out = withImageCaptions(`<figure><img src="/a.jpg" alt="A"></figure>${second}`);
  assert.equal(out.match(/rich-image-caption/g)?.length, 1);
  assert.ok(out.endsWith(second));
});

test("ký tự thẻ trong alt không thành HTML", () => {
  const out = withImageCaptions('<img src="/a.jpg" alt="a <b> c">');
  assert.ok(out.includes(">a &lt;b&gt; c</span>"));
  assert.equal(out.match(/<b>/g)?.length, 1);
});
