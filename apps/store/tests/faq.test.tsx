import assert from "node:assert/strict";
import test from "node:test";
import { parseFaq } from "../src/lib/faq";

test("h2 là nhóm, h3 là câu hỏi, phần dưới là câu trả lời", () => {
  const faq = parseFaq(
    "<p>Mở đầu</p><h2>Giao hàng</h2><h3>Phí <strong>bao nhiêu</strong> &amp; khi nào?</h3><p>A<br>B</p><ul><li><p>C</p></li></ul><h3>Kiểm hàng?</h3><p>Được</p><h2>Đổi trả</h2><h3>Bị vỡ?</h3><p>Đổi mới</p>"
  );
  assert.ok(faq);
  assert.equal(faq.introHtml, "<p>Mở đầu</p>");
  assert.deepEqual(faq.groups.map((g) => [g.titleHtml, g.items.length]), [["Giao hàng", 2], ["Đổi trả", 1]]);
  assert.deepEqual(faq.groups[0]?.items[0], {
    questionHtml: "Phí bao nhiêu &amp; khi nào?",
    answerHtml: "<p>A<br>B</p><ul><li><p>C</p></li></ul>"
  });
});

test("chỉ dùng h2 thì mỗi h2 là một câu hỏi", () => {
  const faq = parseFaq("<h2>Một?</h2><p>1</p><h2>Hai?</h2><p>2</p>");
  assert.deepEqual(faq?.groups.map((g) => [g.titleHtml, g.items.map((i) => i.questionHtml)]), [[null, ["Một?", "Hai?"]]]);
});

test("tiêu đề nằm trong trích dẫn vẫn thuộc câu trả lời", () => {
  const faq = parseFaq("<h3>Hỏi?</h3><blockquote><h3>Trong</h3><p>x</p></blockquote><p>y</p>");
  assert.equal(faq?.groups[0]?.items.length, 1);
  assert.equal(faq?.groups[0]?.items[0]?.answerHtml, "<blockquote><h3>Trong</h3><p>x</p></blockquote><p>y</p>");
});

test("câu chưa có trả lời không hiện, không có câu nào thì trả null", () => {
  assert.equal(parseFaq("<h2>Nhóm</h2><h3>Hỏi?</h3><p></p><h3>Có?</h3><p>Rồi</p>")?.groups[0]?.items.length, 1);
  assert.equal(parseFaq("<h2>Nhóm</h2><h3>Hỏi?</h3><p> </p>"), null);
  assert.equal(parseFaq("<p>Chỉ có chữ</p>"), null);
  assert.equal(parseFaq(null), null);
});
