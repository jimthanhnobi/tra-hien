/** Trang tĩnh trong Admin được hiển thị dạng bấm câu hỏi để mở câu trả lời. */
export const FAQ_PAGE_SLUG = "cau-hoi-thuong-gap";

export interface FaqItem {
  /** Chữ đã bỏ thẻ, ký tự đặc biệt vẫn ở dạng mã hóa HTML. */
  questionHtml: string;
  answerHtml: string;
}

export interface FaqGroup {
  titleHtml: string | null;
  introHtml: string;
  items: FaqItem[];
}

export interface FaqContent {
  introHtml: string;
  groups: FaqGroup[];
}

const TAG = /<(\/?)([a-z][a-z0-9]*)\b(?:[^>"']|"[^"]*"|'[^']*')*>/gi;
const VOID_TAGS = new Set(["br", "img", "hr", "col", "wbr", "input"]);

interface Section {
  level: 2 | 3;
  headingHtml: string;
  bodyHtml: string;
}

const inlineText = (html: string) => html.replace(TAG, "").replace(/\s+/g, " ").trim();
const hasContent = (html: string) => /<img\b/i.test(html) || inlineText(html).length > 0;

/** Tách theo h2/h3 nằm ngoài cùng; tiêu đề nằm trong bảng, trích dẫn vẫn thuộc câu trả lời. */
function splitSections(html: string): { introHtml: string; sections: Section[] } {
  const sections: Section[] = [];
  let introHtml = "";
  let depth = 0;
  let bodyStart = 0;
  let heading: { level: 2 | 3; textStart: number } | null = null;

  const closeBody = (end: number) => {
    const body = html.slice(bodyStart, end).trim();
    const last = sections.at(-1);
    if (last) last.bodyHtml = body;
    else introHtml = body;
  };

  for (const match of html.matchAll(TAG)) {
    const name = match[2]!.toLowerCase();
    if (VOID_TAGS.has(name)) continue;
    if (!match[1]) {
      if (depth === 0 && (name === "h2" || name === "h3")) {
        closeBody(match.index);
        heading = { level: name === "h2" ? 2 : 3, textStart: match.index + match[0].length };
      }
      depth += 1;
      continue;
    }
    depth = Math.max(0, depth - 1);
    if (depth === 0 && heading) {
      sections.push({
        level: heading.level,
        headingHtml: inlineText(html.slice(heading.textStart, match.index)),
        bodyHtml: ""
      });
      bodyStart = match.index + match[0].length;
      heading = null;
    }
  }
  closeBody(html.length);
  return { introHtml, sections };
}

/**
 * h2 = tên nhóm, h3 = câu hỏi, phần bên dưới = câu trả lời.
 * h2 không có h3 nào bên dưới thì chính nó là một câu hỏi.
 * Câu hỏi chưa có câu trả lời thì chưa hiện. Không có câu hỏi nào thì trả null.
 */
export function parseFaq(html: string | null | undefined): FaqContent | null {
  if (!html?.trim()) return null;
  const { introHtml, sections } = splitSections(html);
  const groups: FaqGroup[] = [];
  const untitledGroup = () => {
    const last = groups.at(-1);
    if (last && last.titleHtml === null) return last;
    const group: FaqGroup = { titleHtml: null, introHtml: "", items: [] };
    groups.push(group);
    return group;
  };

  sections.forEach((section, index) => {
    if (!section.headingHtml) return;
    if (section.level === 2 && sections[index + 1]?.level === 3) {
      groups.push({ titleHtml: section.headingHtml, introHtml: section.bodyHtml, items: [] });
      return;
    }
    if (!hasContent(section.bodyHtml)) return;
    const group = section.level === 2 ? untitledGroup() : (groups.at(-1) ?? untitledGroup());
    group.items.push({ questionHtml: section.headingHtml, answerHtml: section.bodyHtml });
  });

  const filled = groups.filter((group) => group.items.length > 0);
  return filled.length > 0 ? { introHtml, groups: filled } : null;
}
