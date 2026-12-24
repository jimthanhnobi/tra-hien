const FIGURE_WITH_CAPTION_OR_IMG =
  /<figure\b[^>]*>(?:(?!<\/figure>)[\s\S])*<figcaption\b[\s\S]*?<\/figure>|<img\b(?:[^>"']|"[^"]*"|'[^']*')*>/gi;

/**
 * Hiện alt của ảnh thành dòng chú thích ngay dưới ảnh.
 * Dùng span để hợp lệ cả khi ảnh nằm trong thẻ p; ảnh đã có figcaption thì giữ nguyên.
 * aria-hidden vì trình đọc màn hình đã đọc alt của chính ảnh đó.
 */
export function withImageCaptions(html: string): string {
  return html.replace(FIGURE_WITH_CAPTION_OR_IMG, (match) => {
    if (!/^<img/i.test(match)) return match;
    const found = /\salt=(?:"([^"]*)"|'([^']*)')/i.exec(match);
    const alt = (found?.[1] ?? found?.[2] ?? "").trim();
    if (!alt) return match;
    const text = alt.replace(/</g, "&lt;").replace(/>/g, "&gt;");
    return `<span class="rich-image">${match}<span class="rich-image-caption" aria-hidden="true">${text}</span></span>`;
  });
}
