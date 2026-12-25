/** Reads every QR code in one picture. jsQR alone gives a single code and is confused by several, so the codes are found first. */
export interface Pixels { data: Uint8ClampedArray; width: number; height: number }
export type QrDecoder = (data: Uint8ClampedArray, width: number, height: number, options: { inversionAttempts: "dontInvert" }) => { data: string } | null;

interface Corner { x: number; y: number; module: number; seen: number }

const MAX_SIDE = 2000;
const MAX_TRIES = 800;
/** A picture full of squares, such as a tiled floor, must not hold up the others. */
const MAX_MS = 8_000;
/** The page answers taps in between. */
const SLICE_MS = 30;
/** Pixels drawn for each module of a straightened code, and the white border around it in modules. */
const SCALE = 4;
const BORDER = 4;

function toGray({ data, width, height }: Pixels): Uint8Array {
  const gray = new Uint8Array(width * height);
  for (let i = 0; i < gray.length; i++) gray[i] = (data[i * 4] * 77 + data[i * 4 + 1] * 150 + data[i * 4 + 2] * 29) >> 8;
  return gray;
}

/** Each pixel against its surroundings, so a shadow across the picture does no harm: `even` has the light taken out, `dark` is black or white. */
function level(gray: Uint8Array, width: number, height: number): { even: Uint8ClampedArray; dark: Uint8Array } {
  const reach = Math.max(8, Math.round(Math.max(width, height) / 24));
  const sums = new Float64Array((width + 1) * (height + 1));
  for (let y = 0; y < height; y++) {
    let row = 0;
    for (let x = 0; x < width; x++) {
      row += gray[y * width + x];
      sums[(y + 1) * (width + 1) + x + 1] = sums[y * (width + 1) + x + 1] + row;
    }
  }
  const dark = new Uint8Array(width * height);
  const even = new Uint8ClampedArray(width * height);
  for (let y = 0; y < height; y++) {
    const top = Math.max(0, y - reach), bottom = Math.min(height, y + reach + 1);
    for (let x = 0; x < width; x++) {
      const left = Math.max(0, x - reach), right = Math.min(width, x + reach + 1);
      const sum = sums[bottom * (width + 1) + right] - sums[top * (width + 1) + right] - sums[bottom * (width + 1) + left] + sums[top * (width + 1) + left];
      const share = gray[y * width + x] * (bottom - top) * (right - left) / Math.max(sum, 1);
      dark[y * width + x] = share < 0.88 ? 1 : 0;
      even[y * width + x] = share * 220;
    }
  }
  return { even, dark };
}

/** Dark, light, dark, light, dark as 1:1:3:1:1. Returns the size of one module, or 0. */
function cornerModule(runs: readonly number[]): number {
  const unit = runs.reduce((sum, run) => sum + run, 0) / 7;
  const near = (run: number, times: number) => Math.abs(run - unit * times) <= Math.max(1, unit * 0.6 * Math.sqrt(times));
  return unit >= 1 && near(runs[0], 1) && near(runs[1], 1) && near(runs[2], 3) && near(runs[3], 1) && near(runs[4], 1) ? unit : 0;
}

function* findCorners(dark: Uint8Array, width: number, height: number): Generator<void, Corner[]> {
  const corners: Corner[] = [];
  const at = (x: number, y: number) => x >= 0 && y >= 0 && x < width && y < height ? dark[y * width + x] : 0;
  /** The same pattern crossed downwards through its middle. */
  const crossDown = (x: number, y: number, limit: number) => {
    const walk = (step: number) => {
      const runs = [0, 0, 0];
      let place = y + step;
      for (let part = 0; part < 3; part++) while (place >= 0 && place < height && at(x, place) === (part % 2 ? 0 : 1) && runs[part] <= limit) { runs[part]++; place += step; }
      return runs;
    };
    const up = walk(-1), down = walk(1);
    const unit = cornerModule([up[2], up[1], up[0] + 1 + down[0], down[1], down[2]]);
    return unit ? { y: y + (down[0] - up[0]) / 2, module: unit } : undefined;
  };
  for (let y = 0; y < height; y++) {
    if (y % 16 === 0) yield;
    const runs: number[] = [];
    let start = 0;
    for (let x = 1; x <= width; x++) {
      if (x < width && at(x, y) === at(start, y)) continue;
      runs.push(x - start);
      if (at(start, y) && runs.length >= 5) {
        const last = runs.slice(-5);
        const across = cornerModule(last);
        if (across) {
          const middle = x - last[4] - last[3] - last[2] / 2;
          const down = crossDown(Math.floor(middle), y, across * 6);
          if (down && Math.max(across, down.module) < 1.7 * Math.min(across, down.module)) {
            const unit = (across + down.module) / 2;
            const known = corners.find(corner => Math.hypot(corner.x - middle, corner.y - down.y) < unit * 3);
            if (known) {
              known.seen++;
              known.x += (middle - known.x) / known.seen;
              known.y += (down.y - known.y) / known.seen;
              known.module += (unit - known.module) / known.seen;
            } else corners.push({ x: middle, y: down.y, module: unit, seen: 1 });
          }
        }
      }
      start = x;
    }
  }
  return corners.filter(corner => corner.seen >= Math.min(3, corner.module));
}

/** Draws the code upright on white, without its neighbours. */
function straighten(even: Uint8ClampedArray, width: number, height: number, origin: Corner, right: Corner, below: Corner, span: number): Pixels {
  const side = Math.round((span + 7 + 2 * BORDER) * SCALE);
  const data = new Uint8ClampedArray(side * side * 4).fill(255);
  const inner = 3.5 + BORDER / 2;
  for (let row = 0; row < side; row++) for (let column = 0; column < side; column++) {
    const u = (column + 0.5) / SCALE - 3.5 - BORDER, v = (row + 0.5) / SCALE - 3.5 - BORDER;
    if (u < -inner || v < -inner || u > span + inner || v > span + inner) continue;
    const x = origin.x + ((right.x - origin.x) * u + (below.x - origin.x) * v) / span - 0.5;
    const y = origin.y + ((right.y - origin.y) * u + (below.y - origin.y) * v) / span - 0.5;
    const x0 = Math.floor(x), y0 = Math.floor(y);
    if (x0 < 0 || y0 < 0 || x0 + 1 >= width || y0 + 1 >= height) continue;
    const fx = x - x0, fy = y - y0, at = y0 * width + x0;
    const value = (even[at] * (1 - fx) + even[at + 1] * fx) * (1 - fy) + (even[at + width] * (1 - fx) + even[at + width + 1] * fx) * fy;
    data.fill(value, (row * side + column) * 4, (row * side + column) * 4 + 3);
  }
  return { data, width: side, height: side };
}

/** Puts each label found into `codes`, and stops for breath at every `yield`. */
function* readSteps(picture: Pixels, decode: QrDecoder, codes: string[]): Generator<void, void> {
  const { width, height } = picture;
  const { even, dark } = level(toGray(picture), width, height);
  const corners = yield* findCorners(dark, width, height);
  const tries: { origin: Corner; right: Corner; below: Corner; span: number }[] = [];
  for (const origin of corners) {
    yield;
    const near = corners.map(corner => ({ corner, dx: corner.x - origin.x, dy: corner.y - origin.y, length: Math.hypot(corner.x - origin.x, corner.y - origin.y) }))
      .filter(({ corner, length }) => corner !== origin && Math.max(corner.module, origin.module) < 1.5 * Math.min(corner.module, origin.module)
        && length > 11 * origin.module && length < 60 * origin.module);
    for (const right of near) for (const below of near) {
      if (right.dx * below.dy - right.dy * below.dx <= 0) continue;
      if (Math.abs(right.dx * below.dx + right.dy * below.dy) > 0.3 * right.length * below.length) continue;
      if (Math.max(right.length, below.length) > 1.3 * Math.min(right.length, below.length)) continue;
      const length = (right.length + below.length) / 2;
      // Modules were measured level with the picture; on a tilted label that line is longer.
      const tilt = Math.max(Math.abs(right.dx), Math.abs(right.dy)) / right.length;
      tries.push({ origin, right: right.corner, below: below.corner, span: length / ((origin.module + right.corner.module + below.corner.module) / 3 * tilt) });
    }
  }
  tries.sort((a, b) => a.span - b.span);
  const used = new Set<Corner>();
  let tried = 0;
  for (const { origin, right, below, span } of tries) {
    if (used.has(origin) || used.has(right) || used.has(below)) continue;
    if (++tried > MAX_TRIES) break;
    yield;
    const upright = straighten(even, width, height, origin, right, below, span);
    const code = decode(upright.data, upright.width, upright.height, { inversionAttempts: "dontInvert" })?.data;
    if (!code) continue;
    codes.push(code);
    for (const corner of [origin, right, below]) used.add(corner);
  }
  if (codes.length) return;
  const whole = decode(picture.data, width, height, { inversionAttempts: "dontInvert" })?.data;
  if (whole) codes.push(whole);
}

/** One entry for each label in the picture, so two labels of the same goods give the same text twice. */
export function readQrCodes(picture: Pixels, decode: QrDecoder): string[] {
  const codes: string[] = [];
  for (const steps = readSteps(picture, decode, codes); !steps.next().done;);
  return codes;
}

/** The same in short slices with pauses; when the time is up it gives what was read so far. */
export async function readQrCodesInTime(picture: Pixels, decode: QrDecoder, maxMs = MAX_MS): Promise<{ codes: string[]; timedOut: boolean }> {
  const codes: string[] = [];
  const steps = readSteps(picture, decode, codes);
  const end = performance.now() + maxMs;
  for (let slice = performance.now(); !steps.next().done;) {
    const now = performance.now();
    if (now >= end) return { codes, timedOut: true };
    if (now - slice < SLICE_MS) continue;
    await new Promise(resolve => setTimeout(resolve, 0));
    slice = performance.now();
  }
  return { codes, timedOut: false };
}

export async function readQrFile(file: Blob): Promise<{ codes: string[]; timedOut: boolean }> {
  const [{ default: decode }, bitmap] = await Promise.all([import("jsqr"), createImageBitmap(file)]);
  try {
    const scale = Math.min(1, MAX_SIDE / Math.max(bitmap.width, bitmap.height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(bitmap.width * scale));
    canvas.height = Math.max(1, Math.round(bitmap.height * scale));
    const context = canvas.getContext("2d", { willReadFrequently: true });
    if (!context) throw new Error("canvas");
    context.fillStyle = "white";
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    return await readQrCodesInTime(context.getImageData(0, 0, canvas.width, canvas.height), decode);
  } finally {
    bitmap.close();
  }
}
