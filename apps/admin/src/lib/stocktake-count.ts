import { ApiError, isConcurrencyConflict } from "./api";
import type { InventoryApi, StocktakeView } from "./inventory-api";
import { isLostAnswer } from "./lost-answer";

type CountLine = StocktakeView["lines"][number];

/** Counts sent without hearing back, by variant: the server may hold any of `quantities`. */
export interface LostCount {
  before: CountLine | undefined;
  quantities: number[];
  /** Sent for pieces scanned one by one, which still wait on screen; a typed number replaces the count instead of adding to it. */
  scans: boolean;
}
export type LostCounts = Map<string, LostCount>;

export const countLine = (view: StocktakeView, variantId: string) =>
  view.lines.find((line) => line.variantId.toLowerCase() === variantId.toLowerCase());

/** The write answers with a finer time than later reads, so times are compared by the millisecond. */
export function sameCount(a: CountLine | undefined, b: CountLine | undefined): boolean {
  if (!a || !b) return a === b;
  return (
    Date.parse(a.countedAt) === Date.parse(b.countedAt) &&
    a.countedBy === b.countedBy &&
    Number(a.countedQty) === Number(b.countedQty) &&
    Number(a.systemQtyAtCount) === Number(b.systemQtyAtCount)
  );
}

/** The line changed since the lost request, to a number that request carried, by the same person: it was that request. */
const isOwnLost = (line: CountLine | undefined, lost: LostCount | undefined, userId: string) =>
  Boolean(line && lost && !sameCount(line, lost.before) && lost.quantities.includes(Number(line.countedQty)) && line.countedBy?.toLowerCase() === userId.toLowerCase());

/**
 * Every count moves the session's rowVersion, so people counting different goods would block each other.
 * A conflict is repeated on the latest version only while nobody else has counted this same variant since `seen`.
 * `latest` is a newer copy of the session, when other goods were saved after the staff member looked at `seen`.
 * When the answer is lost the session is read again: a count that did arrive is saved, not a conflict.
 */
export async function saveCount({ api, seen, latest = seen, variantId, countedQty, lost, userId, scans = false, onOwnLost }: {
  api: Pick<InventoryApi, "countStocktakeLine" | "getStocktake">;
  seen: StocktakeView;
  latest?: StocktakeView;
  variantId: string;
  countedQty: number;
  lost: LostCounts;
  userId: string;
  scans?: boolean;
  /** Told the number when a count without an answer is taken for our own: the server cannot tell two devices of one account apart. */
  onOwnLost?: (countedQty: number) => void;
}): Promise<StocktakeView> {
  const key = variantId.toLowerCase();
  let current = latest;
  for (let attempt = 0; ; attempt += 1) {
    const line = countLine(current, variantId);
    if (isOwnLost(line, lost.get(key), userId)) {
      onOwnLost?.(Number(line!.countedQty));
      if (Number(line!.countedQty) === countedQty) {
        lost.delete(key);
        return current;
      }
    } else if (!sameCount(line, countLine(seen, variantId))) throw new ApiError(409, { code: "concurrency_conflict" });
    try {
      const saved = await api.countStocktakeLine(seen.document.id, variantId, current.document.rowVersion, countedQty);
      lost.delete(key);
      return saved;
    } catch (error) {
      if (isLostAnswer(error)) {
        const known = lost.get(key);
        lost.set(key, { before: known ? known.before : line, quantities: [...(known?.quantities ?? []), countedQty], scans });
        const now = await api.getStocktake(seen.document.id).catch(() => undefined);
        const arrived = now && countLine(now, variantId);
        if (now && Number(arrived?.countedQty) === countedQty && isOwnLost(arrived, lost.get(key), userId)) {
          onOwnLost?.(countedQty);
          lost.delete(key);
          return now;
        }
        throw error;
      }
      if (attempt === 5 || !isConcurrencyConflict(error)) throw error;
      current = await api.getStocktake(seen.document.id);
      const now = countLine(current, variantId);
      if (current.document.status !== "counting" && !(Number(now?.countedQty) === countedQty && isOwnLost(now, lost.get(key), userId))) throw error;
    }
  }
}

/** Compares a fresh copy of the session with the counts that got no answer, and forgets those it settles. `added` is how many waiting scans it holds. */
export function settleLostCounts(lost: LostCounts, view: StocktakeView, userId: string): { recorded: { key: string; added: number }[]; overtaken: string[] } {
  const recorded: { key: string; added: number }[] = [];
  const overtaken: string[] = [];
  for (const [key, count] of [...lost]) {
    const line = countLine(view, key);
    if (sameCount(line, count.before)) continue;
    if (isOwnLost(line, count, userId)) recorded.push({ key, added: count.scans ? Number(line!.countedQty) - Number(count.before?.countedQty ?? 0) : 0 });
    else overtaken.push(key);
    lost.delete(key);
  }
  return { recorded, overtaken };
}
