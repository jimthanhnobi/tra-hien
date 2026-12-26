/** Puts labels on paper: a label printer takes one per page, an A4 sheet as many as fit. */
import { LABEL_SIZES, type LabelContent, type LabelPen, type LabelSize } from "./qr-label";

export type LabelPaper = "roll" | "a4";
export const MAX_COPIES = 100;
/** More would make the print window heavy on an ordinary computer. */
export const MAX_PRINTED_LABELS = 2000;

const A4 = { width: 210, height: 297 };
const A4_MARGIN = 5; // most printers leave about 4 mm unprinted

export function labelsPerSheet(size: LabelSize): { columns: number; rows: number; count: number } {
  const { width, height } = LABEL_SIZES[size];
  const columns = Math.floor((A4.width - 2 * A4_MARGIN) / width);
  const rows = Math.floor((A4.height - 2 * A4_MARGIN) / height);
  return { columns, rows, count: columns * rows };
}

export interface LabelPrintJob {
  readonly labels: readonly { content: LabelContent; copies: number }[];
  readonly size: LabelSize;
  readonly paper: LabelPaper;
  /** Places already used at the start of the first A4 sheet. */
  readonly skip: number;
}

export function countLabels(labels: LabelPrintJob["labels"]): number {
  return labels.reduce((total, label) => total + label.copies, 0);
}

/** The labels of each page, in order; null is a place left empty. */
export function* labelPages({ labels, size, paper, skip }: LabelPrintJob): Generator<(LabelContent | null)[]> {
  const perPage = paper === "roll" ? 1 : labelsPerSheet(size).count;
  let page: (LabelContent | null)[] = paper === "roll" ? [] : Array.from({ length: Math.min(skip, perPage - 1) }, () => null);
  for (const { content, copies } of labels) {
    for (let copy = 0; copy < copies; copy++) {
      page.push(content);
      if (page.length < perPage) continue;
      yield page;
      page = [];
    }
  }
  if (page.some(Boolean)) yield page;
}

export function countPages(job: LabelPrintJob): number {
  const total = countLabels(job.labels);
  if (job.paper === "roll" || !total) return total;
  const perPage = labelsPerSheet(job.size).count;
  return Math.ceil((total + Math.min(job.skip, perPage - 1)) / perPage);
}

function sheetStyle(size: LabelSize, paper: LabelPaper): string {
  const { width, height } = LABEL_SIZES[size];
  const { columns, rows } = labelsPerSheet(size);
  const page = paper === "roll"
    ? `@page{size:${width}mm ${height}mm;margin:0}.sheet{width:${width}mm;height:${height}mm}`
    // A hair less than the page, so rounding never adds an empty one.
    : `@page{size:A4 portrait;margin:0}.sheet{box-sizing:border-box;width:${A4.width}mm;height:${A4.height - 0.5}mm;padding:${(A4.height - rows * height) / 2 - 0.25}mm ${(A4.width - columns * width) / 2}mm;display:grid;grid-template-columns:repeat(${columns},${width}mm);grid-auto-rows:${height}mm;align-content:start}.sheet>div{outline:.1mm dashed #9a9a9a;outline-offset:-.05mm}.sheet>.empty{outline:0}`;
  return page;
}

export type LabelPrintOutcome = "printed" | "cancelled" | "blocked";
export interface PrintOptions {
  signal?: AbortSignal;
  onProgress?: (done: number, total: number) => void;
}

export interface PrintPages {
  readonly title: string;
  /** Page size and what is on a page; the window's own look is added. */
  readonly style: string;
  /** SVG the pages point to, put into the window once. */
  readonly shared?: string;
  /** Drawn one by one. The HTML must already be escaped. */
  readonly pages: Iterable<{ html: string; items: number }>;
  readonly total: number;
  readonly unit: string;
}

const WINDOW_STYLE = "body{margin:0;font:15px/1.5 'Segoe UI',Roboto,Arial,sans-serif}.sheet{overflow:hidden;break-after:page;break-inside:avoid}.sheet:last-child{break-after:auto}.sheet svg{display:block}.bar{display:flex;flex-wrap:wrap;gap:12px;align-items:center;padding:12px 16px;border-bottom:1px solid #ccc}.bar button{font:inherit;padding:6px 16px}@media print{.bar{display:none}}";

/** Call it straight from a click, otherwise the browser blocks the window. Aborting or closing the window cancels. */
export function printLabels(pen: Pick<LabelPen, "sheetSvg" | "logoSvg">, job: LabelPrintJob, options?: PrintOptions): Promise<LabelPrintOutcome> {
  return printPages({
    title: "Tem QR Trà Tâm Giao",
    style: sheetStyle(job.size, job.paper),
    shared: pen.logoSvg,
    pages: labelHtml(pen, job),
    total: countLabels(job.labels),
    unit: "tem"
  }, options);
}

function* labelHtml(pen: Pick<LabelPen, "sheetSvg">, job: LabelPrintJob): Generator<{ html: string; items: number }> {
  const drawn = new Map<LabelContent, string>();
  for (const labels of labelPages(job)) {
    let items = 0;
    const html = labels.map(label => {
      if (!label) return '<div class="empty"></div>';
      let svg = drawn.get(label);
      if (!svg) drawn.set(label, svg = pen.sheetSvg(job.size, label));
      items++;
      return `<div>${svg}</div>`;
    }).join("");
    yield { html, items };
  }
}

/** Opens a print window and fills it page by page, giving the browser a turn in between so nothing freezes. */
export async function printPages({ title, style: pageStyle, shared = "", pages, total, unit }: PrintPages, { signal, onProgress }: PrintOptions = {}): Promise<LabelPrintOutcome> {
  const popup = window.open("", "_blank", "popup,width=760,height=720");
  if (!popup) return "blocked";
  popup.opener = null;
  const { document: page } = popup;
  page.documentElement.lang = "vi";
  page.title = title;
  const style = page.createElement("style");
  style.textContent = pageStyle + WINDOW_STYLE;
  page.head.append(style);
  const bar = page.createElement("div");
  bar.className = "bar";
  const status = page.createElement("span");
  status.setAttribute("role", "status");
  const button = page.createElement("button");
  button.type = "button";
  button.textContent = "Hủy";
  button.onclick = () => popup.close();
  bar.append(status, button);
  const sheets = page.createElement("main");
  const logo = page.createElement("div");
  logo.innerHTML = shared;
  page.body.replaceChildren(bar, logo, sheets);

  let done = 0;
  // A phone slows down the timers of the tab behind, a closed window has none: whichever comes first.
  const turn = () => new Promise<void>(resolve => { window.setTimeout(resolve, 0); if (!popup.closed) popup.setTimeout(resolve, 0); });
  const report = async () => {
    status.textContent = `Đang vẽ ${unit} ${done}/${total}…`;
    onProgress?.(done, total);
    await turn();
    return !popup.closed && !signal?.aborted;
  };

  try {
    let live = await report();
    let since = performance.now();
    for (const { html, items } of pages) {
      if (!live) break;
      const sheet = page.createElement("section");
      sheet.className = "sheet";
      sheet.innerHTML = html;
      done += items;
      sheets.append(sheet);
      if (performance.now() - since < 40) continue;
      live = await report();
      since = performance.now();
    }
    if (!live || !await report()) {
      popup.close();
      return "cancelled";
    }
    // Wait for the logo, but never hold the printing back for long.
    const picture = logo.querySelector("image") as (SVGImageElement & { decode?: () => Promise<void> }) | null;
    await Promise.race([picture?.decode?.().catch(() => {}), new Promise(resolve => window.setTimeout(resolve, 3000))]);
  } catch (error) {
    popup.close();
    throw error;
  }
  if (popup.closed) return "cancelled";
  status.textContent = `Đã vẽ xong ${total} ${unit}. Trong hộp in, để Tỷ lệ 100% và Lề: Không.`;
  button.textContent = "In lại";
  button.onclick = () => popup.print();
  popup.focus();
  popup.print();
  return "printed";
}
