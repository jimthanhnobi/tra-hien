/**
 * Remembers, for this tab only, that an order was sent and no answer has settled it yet. After a reload the
 * order itself is gone from memory, but the customer still has to be told it may exist. Holds no personal data.
 */
const KEY = "tp.checkout.unanswered-order";

function storage(): Storage | null {
  try {
    return typeof window === "undefined" ? null : window.sessionStorage;
  } catch {
    return null;
  }
}

/** Never throws: it runs before the order is sent, and crypto.randomUUID is missing in older browsers. */
export function markOrderSent(): string {
  const mark = `${Date.now()}-${Math.random()}`;
  try {
    storage()?.setItem(KEY, mark);
  } catch {
    // Storage is full or blocked: the order itself must still go through.
  }
  return mark;
}

/** With a mark, clears only that one: a late answer must not settle an order that was sent after it. */
export function clearOrderSent(mark?: string): void {
  try {
    if (mark === undefined || storage()?.getItem(KEY) === mark) storage()?.removeItem(KEY);
  } catch {
    // Nothing to clear when storage is blocked.
  }
}

export function hasUnansweredOrder(): boolean {
  try {
    return Boolean(storage()?.getItem(KEY));
  } catch {
    return false;
  }
}
