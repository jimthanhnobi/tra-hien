/** Draws the printable product label as SVG: the same drawing is previewed, printed and turned into the PNG. */
import type { create } from "qrcode";

export type LabelSize = "small" | "medium" | "large";
export interface LabelContent {
  /** Address in the QR code, as the server wrote it. */
  readonly url: string;
  readonly name: string;
  readonly variant?: string | null;
  readonly sku: string;
  readonly price?: string | null;
}

export const LABEL_SIZES: Readonly<Record<LabelSize, { label: string; width: number; height: number }>> = {
  small: { label: "Nhỏ 50 × 30 mm", width: 50, height: 30 },
  medium: { label: "Vừa 70 × 40 mm", width: 70, height: 40 },
  large: { label: "To 100 × 60 mm", width: 100, height: 60 }
};

const DOTS_PER_MM = 16; // about 400 dpi: small text and the QR stay sharp on a label printer
const INK = "#1f1b16";
const SOFT_INK = "#6b6258";
const LINE = "#cbbf9f";
// Fonts every computer and phone has: a print window and an SVG picture cannot use the fonts of the page.
const FONT = "'Segoe UI', Roboto, 'Helvetica Neue', Arial, sans-serif";

/** Every label is drawn 30 units high; the 50 × 30 mm label is one unit per millimetre. */
const HEIGHT = 30;
export const QR_BOX = { x: 2, y: 2.2, size: 22 } as const;
/** White modules around the code, as the QR standard asks. */
export const QUIET_ZONE = 4;
const TEXT_X = 25.6;
const LOGO = { x: TEXT_X, y: 3, size: 5 } as const;
/** Hundreds of labels on one page point at a single logo picture (`logoSvg`) instead of repeating it. */
const SHARED_LOGO = "#tem-logo";

export type QrMatrix = ReturnType<typeof create>["modules"];
export type MeasureText = (text: string, size: number, weight: number) => number;

/** Splits text into at most `max` lines; the last one ends with an ellipsis when it does not fit. */
export function wrapText(text: string, width: number, max: number, measure: (value: string) => number): string[] {
  const words = text.trim().split(/\s+/).filter(Boolean);
  const lines: string[] = [];
  let line = "";
  for (let index = 0; index < words.length; index++) {
    const next = line ? `${line} ${words[index]}` : words[index]!;
    if (measure(next) <= width || !line) { line = next; continue; }
    if (lines.length === max - 1) {
      while (line && measure(`${line}…`) > width) line = line.slice(0, -1).trimEnd();
      return [...lines, `${line}…`];
    }
    lines.push(line);
    line = words[index]!;
  }
  return line ? [...lines, line] : lines;
}

/** The dark modules as one path, a run of neighbours at a time, one unit per module. */
export function qrPath({ size, data }: Pick<QrMatrix, "size" | "data">): string {
  let path = "";
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      if (!data[y * size + x]) continue;
      const start = x;
      while (x < size && data[y * size + x]) x++;
      path += `M${start} ${y}h${x - start}v1h${start - x}z`;
    }
  }
  return path;
}

export const escapeXml = (text: string) => text.replace(/[&<>"']/g, char => `&#${char.charCodeAt(0)};`).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, "");
const round = (value: number) => Number(value.toFixed(3));

export function labelSvg(qr: Pick<QrMatrix, "size" | "data">, size: LabelSize, content: LabelContent, logo: string | null, measure: MeasureText): string {
  const { width: mmWidth, height: mmHeight } = LABEL_SIZES[size];
  const width = round(mmWidth * HEIGHT / mmHeight);
  const room = width - TEXT_X - 2.6;
  const text = (value: string, x: number, y: number, fontSize: number, weight: number, fill: string, max: number, anchor = "") => {
    const length = measure(value, fontSize, weight);
    return `<text x="${x}" y="${round(y)}" font-size="${fontSize}" font-weight="${weight}" fill="${fill}"${anchor}${length > max ? ` textLength="${round(max)}" lengthAdjust="spacingAndGlyphs"` : ""}>${escapeXml(value)}</text>`;
  };
  const middle = QR_BOX.x + QR_BOX.size / 2;
  const scale = QR_BOX.size / (qr.size + 2 * QUIET_ZONE);
  const brandX = TEXT_X + (logo ? LOGO.size + 0.8 : 0);
  const parts = [
    `<rect width="${width}" height="${HEIGHT}" fill="#ffffff"/>`,
    `<rect x="1" y="1" width="${round(width - 2)}" height="${HEIGHT - 2}" rx="1.6" fill="none" stroke="${LINE}" stroke-width="0.2"/>`,
    // The code keeps its white margin and is never covered, so any phone reads it at once.
    `<path transform="translate(${QR_BOX.x} ${QR_BOX.y}) scale(${scale}) translate(${QUIET_ZONE} ${QUIET_ZONE})" d="${qrPath(qr)}" fill="#000000" shape-rendering="crispEdges"/>`,
    text("Quét để xem sản phẩm", middle, 26.4, 1.7, 500, SOFT_INK, QR_BOX.size, ' text-anchor="middle"'),
    logo === SHARED_LOGO ? `<use href="${SHARED_LOGO}" x="${LOGO.x}" y="${LOGO.y}"/>`
      : logo ? `<image x="${LOGO.x}" y="${LOGO.y}" width="${LOGO.size}" height="${LOGO.size}" href="${escapeXml(logo)}"/>` : "",
    text("TÂM GIAO", brandX, 6.3, 2.1, 700, INK, TEXT_X + room - brandX),
    `<path d="M${TEXT_X} 9.2h${round(room)}" stroke="${LINE}" stroke-width="0.2"/>`
  ];
  const name = [content.name, content.variant].filter(Boolean).join(" · ");
  wrapText(name, room, 3, value => measure(value, 2.15, 600)).forEach((line, index) => {
    parts.push(text(line, TEXT_X, 12.2 + index * 2.8, 2.15, 600, INK, room));
  });
  if (content.price) parts.push(text(content.price, TEXT_X, 26.6, 2.7, 700, INK, room));
  parts.push(text(content.sku, TEXT_X, content.price ? 23.2 : 26.6, 1.75, 600, SOFT_INK, room));
  return `<svg xmlns="http://www.w3.org/2000/svg" role="img" aria-label="${escapeXml(`Tem QR ${content.sku}`)}" width="${mmWidth}mm" height="${mmHeight}mm" viewBox="0 0 ${width} ${HEIGHT}" font-family="${FONT}">${parts.join("")}</svg>`;
}

export function svgDataUrl(svg: string): string {
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error("image"));
    image.src = src;
  });
}

function canvas(width: number, height: number) {
  const element = document.createElement("canvas");
  element.width = width;
  element.height = height;
  const context = element.getContext("2d");
  if (!context) throw new Error("canvas");
  return { element, context };
}

export interface LabelPen {
  /** The label as SVG, complete in itself. */
  svg(size: LabelSize, content: LabelContent): string;
  /** The label for a page that holds `logoSvg` once. */
  sheetSvg(size: LabelSize, content: LabelContent): string;
  readonly logoSvg: string;
  png(size: LabelSize, content: LabelContent): Promise<string>;
}

/** Loads the QR library and the logo once; drawing a label is then immediate. */
export async function createLabelPen(logoUrl: string): Promise<LabelPen> {
  const [{ default: qrcode }, logoImage] = await Promise.all([import("qrcode"), loadImage(logoUrl).catch(() => null)]);
  const { context } = canvas(1, 1);
  const measure: MeasureText = (value, size, weight) => {
    context.font = `${weight} 100px ${FONT}`;
    return context.measureText(value).width * size / 100;
  };
  let logo: string | null = null;
  if (logoImage) {
    const small = canvas(160, 160);
    small.context.drawImage(logoImage, 0, 0, 160, 160);
    logo = small.element.toDataURL("image/png");
  }
  const matrices = new Map<string, QrMatrix>();
  const matrix = (url: string) => {
    let found = matrices.get(url);
    if (!found) matrices.set(url, found = qrcode.create(url, { errorCorrectionLevel: "M" }).modules);
    return found;
  };
  const svg: LabelPen["svg"] = (size, content) => labelSvg(matrix(content.url), size, content, logo, measure);
  return {
    svg,
    sheetSvg: (size, content) => labelSvg(matrix(content.url), size, content, logo && SHARED_LOGO, measure),
    logoSvg: logo ? `<svg xmlns="http://www.w3.org/2000/svg" aria-hidden="true" width="0" height="0" style="position:absolute"><image id="${SHARED_LOGO.slice(1)}" width="${LOGO.size}" height="${LOGO.size}" href="${logo}"/></svg>` : "",
    async png(size, content) {
      const { width, height } = LABEL_SIZES[size];
      const picture = canvas(width * DOTS_PER_MM, height * DOTS_PER_MM);
      picture.context.drawImage(await loadImage(svgDataUrl(svg(size, content))), 0, 0, picture.element.width, picture.element.height);
      // Safari may leave out a picture inside an SVG picture, so the logo is drawn again on top.
      const unit = picture.element.height / HEIGHT;
      if (logoImage) picture.context.drawImage(logoImage, LOGO.x * unit, LOGO.y * unit, LOGO.size * unit, LOGO.size * unit);
      return picture.element.toDataURL("image/png");
    }
  };
}
