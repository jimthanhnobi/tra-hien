import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { AppRouterContext } from "next/dist/shared/lib/app-router-context.shared-runtime";
import { renderToStaticMarkup } from "react-dom/server";
import { HeroSection } from "../src/components/home/hero-section";
import {
  StoryAndJournalSection,
  type EnrichedHomeArticle
} from "../src/components/home/story-and-journal-section";
import { ProductDetailClient } from "../src/components/product-detail-client";
import SiteHeaderAccountMenu from "../src/components/site-header-account-menu";
import { SiteHeader } from "../src/components/site-header";
import { galleryMayAdvance, wrapPhotoIndex } from "../src/lib/pdp-gallery";

const SRC_DIR = path.resolve(process.cwd(), "src");
const PUBLIC_DIR = path.resolve(process.cwd(), "public");

function listFiles(dir: string): string[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    return entry.isDirectory() ? listFiles(full) : [full];
  });
}

function article(slug: string): EnrichedHomeArticle {
  return {
    slug,
    title: `Bài viết ${slug}`,
    excerpt: `Tóm tắt ${slug}`,
    publishedAt: "2026-12-01T08:00:00Z",
    coverUrl: null
  } as EnrichedHomeArticle;
}

const countArticles = (html: string) => (html.match(/<article/g) ?? []).length;
const renderArticles = (slugs: string[]) =>
  renderToStaticMarkup(<StoryAndJournalSection artisans={[]} articles={slugs.map(article)} />);

test("DEC-STORE-PREVIEW-01 account menu keeps its shop links and has no preview toggle", () => {
  const html = renderToStaticMarkup(<SiteHeaderAccountMenu onClose={() => undefined} />);
  assert.match(html, /href="\/tai-khoan"/);
  assert.match(html, /href="\/tra-cuu-don"/);
  assert.doesNotMatch(html, /Tùy chỉnh giao diện|menuitemcheckbox|studio/i);
});

test("DEC-STORE-PREVIEW-01 no store source reads an old preview preference or keeps preset switches", () => {
  const sources = listFiles(SRC_DIR).filter((file) => /\.(tsx?|css)$/.test(file));
  assert.ok(sources.length > 50);
  for (const file of sources) {
    const text = fs.readFileSync(file, "utf8");
    assert.doesNotMatch(
      text,
      /Tùy chỉnh giao diện|["'`](?:trahien_|tra_tam_giao_studio_)|preview-runtime|preview-theme-config|preview-studio-setups/,
      path.relative(SRC_DIR, file)
    );
    if (file.endsWith(".css")) {
      assert.doesNotMatch(text, /(?::root|html)(?::not\()?\[data-/, path.relative(SRC_DIR, file));
    }
  }
});

test("locked look renders the approved header and hero without alternative presets", () => {
  const header = renderToStaticMarkup(<SiteHeader navigation={null} settings={null} />);
  assert.match(header, /data-testid="site-header-top-band"/);
  assert.match(header, /data-testid="site-header-nav-bar"/);
  assert.equal((header.match(/logo-tam-giao-mark/g) ?? []).length > 0, true);
  assert.doesNotMatch(header, /logo-tam-giao-mark-light/);

  const hero = renderToStaticMarkup(<HeroSection brandName="Trà Tâm Giao" />);
  assert.equal((hero.match(/<img/g) ?? []).length, 1);
  assert.match(hero, /hero-gaiwan-ash/);
});

test("home journal shows only real articles and never sample guide cards", () => {
  assert.equal(renderArticles([]), "");
  for (const slugs of [["mot"], ["mot", "hai"], ["mot", "hai", "ba"]]) {
    const html = renderArticles(slugs);
    assert.equal(countArticles(html), slugs.length);
    for (const slug of slugs) assert.match(html, new RegExp(`href="/kien-thuc/${slug}"`));
    assert.doesNotMatch(html, /Cách khai ấm Tử Sa mới mua|Chọn dáng ấm Tây Thi/);
  }
});

const renderPdp = (photoCount: number) =>
  renderToStaticMarkup(
    <AppRouterContext.Provider
      value={{ push() {}, replace() {}, refresh() {}, back() {}, forward() {}, prefetch() {} } as never}
    >
      <ProductDetailClient
        product={{ name: "Ấm Tây Thi", slug: "am-tay-thi", variants: [] }}
        gallery={Array.from({ length: photoCount }, (_, i) => i + 1).map((n) => ({
          url: `/anh-${n}.webp`,
          variantId: null,
          alt: `Ảnh ${n}`,
          thumbAlt: `Ảnh nhỏ ${n}`,
          mainProps: { src: `/anh-${n}.webp` },
          thumbProps: { src: `/anh-${n}.webp` }
        }))}
        variantDisplay={{}}
      />
    </AppRouterContext.Provider>
  );

test("PDP gallery shows product photos only and no sample video ships with the store", () => {
  const html = renderPdp(2);
  assert.match(html, /th-pdp-counter">1 \/ 2</);
  assert.doesNotMatch(html, /video/i);

  assert.deepEqual(listFiles(PUBLIC_DIR).filter((file) => /\.(mp4|webm|mov)$/i.test(file)), []);
});

test("PDP gallery with no photo or one photo has nothing to browse", () => {
  const controls = /th-pdp-counter|pdp-gallery-prev|pdp-gallery-next|th-pdp-thumb-btn/;

  const none = renderPdp(0);
  assert.match(none, /Chưa có hình ảnh sản phẩm/);
  assert.doesNotMatch(none, /data-testid="pdp-main-image"/);
  assert.doesNotMatch(none, controls);

  const one = renderPdp(1);
  assert.equal((one.match(/data-testid="pdp-main-image"/g) ?? []).length, 1);
  assert.doesNotMatch(one, controls);
});

test("PDP gallery index wraps around at both ends", () => {
  assert.equal(wrapPhotoIndex(0, 1, 3), 1);
  assert.equal(wrapPhotoIndex(2, 1, 3), 0);
  assert.equal(wrapPhotoIndex(0, -1, 3), 2);
  assert.equal(wrapPhotoIndex(0, 1, 1), 0);
  assert.equal(wrapPhotoIndex(0, -1, 1), 0);
  assert.equal(wrapPhotoIndex(0, 1, 0), 0);
});

test("WCAG 2.2.2 PDP gallery advances only while nobody is using it", () => {
  const idle = { count: 2, hovered: false, focused: false, picked: false };
  assert.equal(galleryMayAdvance(idle), true);
  assert.equal(galleryMayAdvance({ ...idle, count: 1 }), false);
  assert.equal(galleryMayAdvance({ ...idle, count: 0 }), false);
  assert.equal(galleryMayAdvance({ ...idle, hovered: true }), false);
  assert.equal(galleryMayAdvance({ ...idle, focused: true }), false);
  assert.equal(galleryMayAdvance({ ...idle, picked: true }), false);
});
