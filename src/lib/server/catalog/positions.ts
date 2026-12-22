// How things are ordered. Products: the only place that knows how
// store-order keys are made, so the library stays on the server; keys sort
// byte by byte, matching the column's COLLATE BINARY. Variants: integer
// positions within their product.
import { generateKeyBetween, generateNKeysBetween } from "fractional-indexing";

/**
 * A key strictly between `lower` and `upper`. Either may be null for an open
 * end: (last, null) is after the last product, (null, null) the very first.
 */
export function keyBetween(lower: string | null, upper: string | null): string {
  return generateKeyBetween(lower, upper);
}

/** `count` keys in ascending order, for filling an empty catalog at once. */
export function keysInOrder(count: number): string[] {
  return generateNKeysBetween(null, null, count);
}

/**
 * The order a product's variants are shown in, ties broken by id. Display,
 * moves and renumbering all use it, so they can't disagree.
 */
export const VARIANT_ORDER = "position, id";
