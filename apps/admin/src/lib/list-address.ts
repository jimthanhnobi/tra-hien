"use client";

import { useCallback, useMemo, useState } from "react";
import { useSearchParams } from "next/navigation";
import { contactStatusLabels, customerGroups, customerSortOptions, isValidVnDate } from "./customers-forms";
import { isUuid } from "./inventory-forms";
import { orderStatuses, salesChannels } from "./orders-forms";
import { productIdPattern } from "./products-api";

/**
 * Filters and page number of a list live in the page address, so F5, Back and a copied link show the same list.
 * Only the keys named here are read or written. A customer's name, phone, e-mail or a search that may hold them
 * must never be added: addresses end up in history and logs (NFR-04).
 */
type Rules<K extends string> = Readonly<Record<K, (value: string) => boolean>>;
export type ListAddress<K extends string> = Partial<Record<K, string>>;

const oneOf = (values: Iterable<string>) => {
  const allowed = new Set(values);
  return (value: string) => allowed.has(value);
};
const isPage = (value: string) => /^[1-9]\d{0,5}$/.test(value);
const isPageSize = oneOf(["10", "20", "50", "100"]);
const isId = (value: string) => productIdPattern.test(value);

export const productsAddress = {
  q: value => value.trim() === value && value.length > 0 && value.length <= 200,
  status: oneOf(["active", "draft", "archived"]),
  stock: oneOf(["in", "low", "out"]),
  category: isId,
  type: isId,
  material: isId,
  artisan: isId,
  page: isPage,
  pageSize: isPageSize
} satisfies Rules<string>;

export const ordersAddress = {
  status: oneOf(Object.keys(orderStatuses)),
  paymentStatus: oneOf(["unpaid", "partially_paid", "paid", "partially_refunded", "refunded"]),
  channel: oneOf(Object.keys(salesChannels)),
  origin: oneOf(["admin", "web"]),
  flag: oneOf(["needs_refund", "overpaid", "expiring"]),
  from: isValidVnDate,
  to: isValidVnDate,
  sort: oneOf(["placedAt:desc", "placedAt:asc", "totalVnd:desc", "totalVnd:asc", "deliveredAt:desc", "deliveredAt:asc"]),
  page: isPage,
  pageSize: isPageSize
} satisfies Rules<string>;

export const customersAddress = {
  group: oneOf(customerGroups),
  contactStatus: oneOf(Object.keys(contactStatusLabels)),
  tag: isId,
  minLtv: value => /^\d{1,16}$/.test(value),
  deliveredFrom: isValidVnDate,
  deliveredTo: isValidVnDate,
  sort: oneOf(customerSortOptions),
  page: isPage,
  pageSize: isPageSize
} satisfies Rules<string>;

export const stockAddress = { productId: isUuid } satisfies Rules<string>;

export function readListAddress<K extends string>(search: string, rules: Rules<K>): ListAddress<K> {
  const params = new URLSearchParams(search);
  const values: ListAddress<K> = {};
  for (const key of Object.keys(rules) as K[]) {
    const value = params.get(key);
    if (value !== null && rules[key](value)) values[key] = value;
  }
  return values;
}

export function writeListAddress<K extends string>(values: ListAddress<K>, rules: Rules<K>): string {
  const params = new URLSearchParams();
  for (const key of Object.keys(rules) as K[]) {
    const value = values[key];
    if (value && rules[key](value) && !(key === "page" && value === "1")) params.set(key, value);
  }
  return params.toString();
}

export function useListAddress<K extends string>(rules: Rules<K>) {
  const search = useSearchParams().toString();
  const values = useMemo(() => readListAddress(search, rules), [search, rules]);
  /** Changing a filter goes back to page 1 unless the change names a page. */
  const change = useCallback((next: ListAddress<K> | ((current: ListAddress<K>) => ListAddress<K>)) => {
    const { pathname, search: live, hash } = window.location;
    // The live address, not the rendered one, so that two changes in a row both count.
    const current = readListAddress(live, rules);
    const query = writeListAddress(
      typeof next === "function" ? next(current) : { ...current, page: undefined, ...next },
      rules
    );
    if (query === writeListAddress(current, rules)) return;
    window.history.replaceState(null, "", pathname + (query ? `?${query}` : "") + hash);
  }, [rules]);
  return [values, change] as const;
}

export interface AddressDraft { text: string; seen: string; sent: readonly string[] }

/** The address moved: keep what is being typed when the move is our own, take the new value when it is not. */
export function followAddress(draft: AddressDraft, value: string): AddressDraft {
  if (value === draft.seen) return draft;
  const own = draft.sent.indexOf(value);
  return own >= 0
    ? { ...draft, seen: value, sent: draft.sent.slice(own + 1) }
    : { text: value, seen: value, sent: [] };
}

/** Text box whose settled value is in the address. `settled` is the last value sent there. */
export function useAddressDraft(value: string) {
  const [draft, setDraft] = useState<AddressDraft>({ text: value, seen: value, sent: [] });
  const current = followAddress(draft, value);
  if (current !== draft) setDraft(current);
  const type = useCallback((text: string) => setDraft(previous => ({ ...previous, text })), []);
  const settle = useCallback((next: string) => setDraft(previous =>
    next === (previous.sent.at(-1) ?? previous.seen) ? previous : { ...previous, sent: [...previous.sent, next] }), []);
  return { text: current.text, settled: current.sent.at(-1) ?? current.seen, type, settle };
}
