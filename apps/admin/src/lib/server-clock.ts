// Staff computers can run ahead of or behind the server, which refuses any future time (BR-PAY-01).
// The Date header has whole seconds, so `header - local clock` is never more than the real difference:
// the estimate stays at or just behind the server, never ahead of it.
const SAMPLE_LIFE_MS = 5 * 60_000;
let offset = 0;
let sampledAt: number | null = null;

export function noteServerDate(header: string | null, now = Date.now()) {
  const server = Date.parse(header ?? "");
  if (!Number.isFinite(server)) return;
  const sample = server - now;
  const age = sampledAt === null ? Infinity : now - sampledAt;
  // The largest recent sample is the closest one; a jump of the local clock makes the old ones worthless.
  if (age < 0 || age > SAMPLE_LIFE_MS || sample > offset || sample < offset - 2_000) {
    offset = sample;
    sampledAt = now;
  }
}

export const serverNow = () => Date.now() + offset;

export function resetServerClock() {
  offset = 0;
  sampledAt = null;
}
