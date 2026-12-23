// What each change does to the list on screen, before the server answers
// (spec: a tap, add, move or empty updates the screen at once). The
// server's answer then replaces the guess. Entries are the whole list as
// shown: what's left to buy in store order, then the cart, newest first.
// Changes name entries by their (product, variant) pair, not their id: an
// entry added a moment ago has no id from the server yet. Shared by server
// and browser: no server imports.
import type { Move } from "./order";
import type { CatalogItem, ListEntry } from "./types";

/** One key per (product, variant) pair, "no variant" included. */
export function pairKey(productId: string, variantId: string | null): string {
  return `${productId} ${variantId ?? ""}`;
}

const keyOf = (entry: ListEntry) => pairKey(entry.productId, entry.variantId);

/**
 * Puts the pair in the cart (first, as the newest) or back in its store
 * place on the list. Nothing changes for a pair that isn't there.
 */
export function setPairInCart(
  entries: ListEntry[],
  key: string,
  inCart: boolean,
  catalog: CatalogItem[],
): ListEntry[] {
  const entry = entries.find((e) => keyOf(e) === key);
  if (!entry || entry.inCart === inCart) return entries;
  const others = entries.filter((e) => e !== entry);
  const moved = { ...entry, inCart };
  return inCart
    ? [...toBuy(others), moved, ...cart(others)]
    : [...inStoreOrder(toBuy(others), moved, catalog), ...cart(others)];
}

/**
 * Adds the pair in its store place, named from the catalog, or brings it
 * out of the cart. Nothing changes if it's already on the list, or if the
 * catalog doesn't know the product (the server will say).
 */
export function addPair(
  entries: ListEntry[],
  productId: string,
  variantId: string | null,
  catalog: CatalogItem[],
): ListEntry[] {
  const key = pairKey(productId, variantId);
  if (entries.some((e) => keyOf(e) === key)) {
    return setPairInCart(entries, key, false, catalog);
  }
  const product = catalog.find((p) => p.id === productId);
  const variant = product?.variants.find((v) => v.id === variantId);
  if (!product || (variantId !== null && !variant)) return entries;
  const added: ListEntry = {
    id: `nouveau:${key}`,
    productId,
    productName: product.name,
    variantId,
    variantName: variant?.name ?? null,
    inCart: false,
    position: product.position,
    recipes: [],
  };
  return [...inStoreOrder(toBuy(entries), added, catalog), ...cart(entries)];
}

/** Removes the given pairs that are in the cart. */
export function emptyCart(entries: ListEntry[], keys: string[]): ListEntry[] {
  const gone = new Set(keys);
  return entries.filter((e) => !(e.inCart && gone.has(keyOf(e))));
}

/**
 * Moves all of a product's entries right after `after`'s, or right before
 * `before`'s when `after` is null. Nothing changes if that neighbour isn't
 * on the list any more.
 */
export function moveProduct(entries: ListEntry[], move: Move): ListEntry[] {
  const list = toBuy(entries);
  const moving = list.filter((e) => e.productId === move.productId);
  const rest = list.filter((e) => e.productId !== move.productId);
  let at = -1;
  if (move.after !== null) {
    // Not findLastIndex: Safari has it only from version 15.4.
    const last = rest.map((e) => e.productId).lastIndexOf(move.after);
    at = last === -1 ? -1 : last + 1;
  } else if (move.before !== null) {
    at = rest.findIndex((e) => e.productId === move.before);
  }
  if (at === -1) return entries;
  return [...rest.slice(0, at), ...moving, ...rest.slice(at), ...cart(entries)];
}

/**
 * The catalog with each listed product's store position taken from the
 * list, which the server's answers keep up to date (after a drag, say), so
 * a new entry's guessed place matches. Returns the same catalog when
 * nothing changed.
 */
export function withPositions(
  catalog: CatalogItem[],
  entries: ListEntry[],
): CatalogItem[] {
  const positions = new Map(entries.map((e) => [e.productId, e.position]));
  let changed = false;
  const next = catalog.map((product) => {
    const position = positions.get(product.id);
    if (position === undefined || position === product.position) {
      return product;
    }
    changed = true;
    return { ...product, position };
  });
  return changed ? next : catalog;
}

const toBuy = (entries: ListEntry[]) => entries.filter((e) => !e.inCart);
const cart = (entries: ListEntry[]) => entries.filter((e) => e.inCart);

/**
 * The list with `entry` inserted where the server would put it: by store
 * position, then the plain product, then variants in the catalog's order.
 */
function inStoreOrder(
  list: ListEntry[],
  entry: ListEntry,
  catalog: CatalogItem[],
): ListEntry[] {
  const rank = storeRank(catalog);
  const at = list.findIndex((other) => compare(rank, entry, other) < 0);
  return at === -1
    ? [...list, entry]
    : [...list.slice(0, at), entry, ...list.slice(at)];
}

type Rank = (entry: ListEntry) => number;

function storeRank(catalog: CatalogItem[]): Rank {
  return (entry) => {
    if (entry.variantId === null) return -1;
    const product = catalog.find((p) => p.id === entry.productId);
    const index =
      product?.variants.findIndex((v) => v.id === entry.variantId) ?? -1;
    return index === -1 ? Number.MAX_SAFE_INTEGER : index;
  };
}

function compare(rank: Rank, a: ListEntry, b: ListEntry): number {
  // Keys compare as strings, like the database's COLLATE BINARY (they're
  // ASCII).
  if (a.position !== b.position) return a.position < b.position ? -1 : 1;
  return rank(a) - rank(b);
}
