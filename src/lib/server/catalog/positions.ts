// The only place that knows how store-order keys are made, so the library
// stays on the server. Keys sort byte by byte, matching the column's
// COLLATE BINARY.
import { generateKeyBetween } from "fractional-indexing";

/**
 * A key strictly between `lower` and `upper`. Either may be null for an open
 * end: (last, null) is after the last product, (null, null) the very first.
 */
export function keyBetween(lower: string | null, upper: string | null): string {
  return generateKeyBetween(lower, upper);
}
