/**
 * What the store knows about the API, shared by the proxy and the pages through globalThis.
 * The two signals stay apart: a healthy redirect lookup says nothing about a page whose own read just failed.
 */
const SUSPECT_MS = 30_000;
const LOOKUP_FAILURES_TO_SUSPECT = 2;
const STATE_SYMBOL = Symbol.for("teapremium.store.upstreamOutage");

export const OUTAGE_RETRY_AFTER_SECONDS = 120;

type OutageState = {
  pageFailedAt: number;
  lookupFailures: number;
  lookupFailedAt: number;
};

type GlobalWithOutage = typeof globalThis & { [STATE_SYMBOL]?: OutageState };

function getState(): OutageState {
  return ((globalThis as GlobalWithOutage)[STATE_SYMBOL] ??= {
    pageFailedAt: -Infinity,
    lookupFailures: 0,
    lookupFailedAt: -Infinity
  });
}

/** True when the API gave no usable answer, as opposed to a real 404 or a rejected filter. */
export function isUpstreamOutageStatus(status: number): boolean {
  return status >= 500 || status === 408 || status === 429;
}

/** A page could not be rendered because a read it needs failed. Expires on its own. */
export function markPageOutage(now = Date.now()): void {
  getState().pageFailedAt = now;
}

export function recordRedirectLookup(answered: boolean, now = Date.now()): void {
  const state = getState();
  state.lookupFailures = answered ? 0 : state.lookupFailures + 1;
  if (!answered) state.lookupFailedAt = now;
}

/** Worth checking a page before serving it. One slow lookup is not enough. */
export function isOutageSuspected(now = Date.now()): boolean {
  const state = getState();
  return (
    now - state.pageFailedAt < SUSPECT_MS ||
    (state.lookupFailures >= LOOKUP_FAILURES_TO_SUSPECT && now - state.lookupFailedAt < SUSPECT_MS)
  );
}

export function resetOutageState(): void {
  (globalThis as GlobalWithOutage)[STATE_SYMBOL] = undefined;
}

export function outageResponse(body: BodyInit | null, contentType: string): Response {
  return new Response(body, {
    status: 503,
    headers: {
      "Content-Type": contentType,
      "Cache-Control": "no-store",
      "Retry-After": String(OUTAGE_RETRY_AFTER_SECONDS)
    }
  });
}
