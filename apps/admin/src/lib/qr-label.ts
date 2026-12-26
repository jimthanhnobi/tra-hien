/** Draws the printable stock label. The same picture is previewed, downloaded and printed. */
export type LabelSize = "small" | "medium" | "large";
export interface LabelContent {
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

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error("image"));
    image.src = src;
  });
}

export async function drawLabel(qrPng: string, logoUrl: string, size: LabelSize, content: LabelContent): Promise<string> {
  const { width, height } = LABEL_SIZES[size];
  const [qr, logo] = await Promise.all([loadImage(qrPng), loadImage(logoUrl).catch(() => null), document.fonts?.ready]);
  const canvas = document.createElement("canvas");
  canvas.width = width * DOTS_PER_MM;
  canvas.height = height * DOTS_PER_MM;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("canvas");
  const unit = (height / 30) * DOTS_PER_MM; // the 50 × 30 label is the reference drawing
  const family = getComputedStyle(document.body).fontFamily || "sans-serif";
  const font = (mm: number, weight: number) => { ctx.font = `${weight} ${mm * unit}px ${family}`; };

  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.strokeStyle = LINE;
  ctx.lineWidth = 0.2 * unit;
  ctx.beginPath();
  ctx.roundRect(1 * unit, 1 * unit, canvas.width - 2 * unit, canvas.height - 2 * unit, 1.6 * unit);
  ctx.stroke();

  // The code keeps its white margin and is never covered, so any phone reads it at once.
  const code = 22 * unit;
  ctx.imageSmoothingEnabled = false;
  ctx.drawImage(qr, 2 * unit, 2.2 * unit, code, code);
  ctx.imageSmoothingEnabled = true;
  ctx.textAlign = "center";
  ctx.fillStyle = SOFT_INK;
  font(1.7, 500);
  ctx.fillText("Quét để chỉnh kho", 2 * unit + code / 2, 26.4 * unit);

  const left = 25.6 * unit;
  const room = canvas.width - left - 2.6 * unit;
  ctx.textAlign = "left";
  ctx.fillStyle = INK;
  let top = 3 * unit;
  if (logo) ctx.drawImage(logo, left, top, 5 * unit, 5 * unit);
  font(2.1, 700);
  ctx.fillText("TÂM GIAO", left + (logo ? 5.8 * unit : 0), top + 3.3 * unit, room - 5.8 * unit);
  top += 6.2 * unit;
  ctx.strokeStyle = LINE;
  ctx.beginPath();
  ctx.moveTo(left, top);
  ctx.lineTo(left + room, top);
  ctx.stroke();

  top += 3 * unit;
  font(2.15, 600);
  for (const line of wrapText([content.name, content.variant].filter(Boolean).join(" · "), room, 3, (value) => ctx.measureText(value).width)) {
    ctx.fillText(line, left, top, room);
    top += 2.8 * unit;
  }

  ctx.fillStyle = SOFT_INK;
  font(1.75, 600);
  let bottom = 26.6 * unit;
  if (content.price) {
    ctx.fillStyle = INK;
    font(2.7, 700);
    ctx.fillText(content.price, left, bottom, room);
    bottom -= 3.4 * unit;
    ctx.fillStyle = SOFT_INK;
    font(1.75, 600);
  }
  ctx.fillText(content.sku, left, bottom, room);
  return canvas.toDataURL("image/png");
}
