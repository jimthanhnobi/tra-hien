/** Products ticked in the list. Kept by id with their codes, so page, filter and search may change underneath. */
import { MAX_LABEL_IDS } from "./products-api";

/** The server takes at most this many products for labels and for the Excel list. */
export const MAX_SELECTED = MAX_LABEL_IDS;

export interface PickedProduct {
  readonly id: string;
  readonly name: string;
  /** The variants for sale; when there is none, every variant. */
  readonly codes: readonly { readonly sku: string; readonly name?: string | null }[];
}
export type PickedProducts = ReadonlyMap<string, PickedProduct>;

/** Adds products up to the limit; `left` is how many did not fit. A product ticked before gets its newest name and codes. */
export function pickProducts(picked: PickedProducts, products: Iterable<PickedProduct>): { picked: PickedProducts; left: number } {
  const next = new Map(picked);
  let left = 0;
  for (const product of products) {
    if (next.has(product.id) || next.size < MAX_SELECTED) next.set(product.id, product);
    else left++;
  }
  return { picked: next, left };
}

/**
 * A tab or line break inside a name would move it to another cell or row, and Excel runs a cell that starts like a
 * formula (BR-FIN-08): the apostrophe makes it text, and the stock screens skip it when they match the name.
 */
const cell = (text: string) => text.replace(/\s+/g, " ").trim().replace(/^(?=[=+\-@])/, "'");

/** One line per variant, "code" or "code⇥name": Excel and the pasted list of the stock screens both read it (BR-INV-17). */
export function pickedText(products: Iterable<PickedProduct>, withNames: boolean): { text: string; lines: number } {
  const lines = [...products].flatMap(product => product.codes.map(code =>
    withNames ? `${cell(code.sku)}\t${cell([product.name, code.name].filter(Boolean).join(" - "))}` : cell(code.sku)));
  return { text: lines.join("\n"), lines: lines.length };
}
