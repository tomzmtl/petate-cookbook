// The shopping list's entries (spec/SPEC-shopping-list.md): one per
// (product, variant) pair, enforced by the list_entries_pair index.
// `recipes` adds entries through addEntry. `catalog-import` doesn't: it
// inserts its entries in its SQL file, on an empty list.
import type { ListEntry } from "../../list/types";
import { VARIANT_ORDER } from "../catalog/positions";

export type AddEntryResult =
  | { ok: true; entry: ListEntry; created: boolean }
  | { ok: false; reason: "not-found" };

export type SetInCartResult = { ok: true } | { ok: false; reason: "not-found" };

// The entry with its names. `v.rank` is the variant's place in its product
// (VARIANT_ORDER, the same order the catalog shows). Only the variants of
// products on the list are ranked, so the work follows the list's size,
// not the catalog's (ranks are per product, so leaving others out is safe).
const ENTRY_COLUMNS = `
  e.id, e.product_id, p.name AS product_name,
  e.variant_id, v.name AS variant_name, e.in_cart, p.position
  FROM list_entries e
  JOIN products p ON p.id = e.product_id
  LEFT JOIN (
    SELECT id, name,
      ROW_NUMBER() OVER (PARTITION BY product_id ORDER BY ${VARIANT_ORDER}) AS rank
    FROM product_variants
    WHERE product_id IN (SELECT product_id FROM list_entries)
  ) v ON v.id = e.variant_id`;

// Matches the entry for the pair (?1 product, ?2 variant or null).
const SAME_PAIR =
  "product_id = ?1 AND COALESCE(variant_id, '') = COALESCE(?2, '')";

/**
 * The list as it's shown: first what's left to buy, in the store order
 * (each product's plain entry, then its variants in their order); then the
 * cart, the most recently put in first.
 */
export async function listEntries(db: D1Database): Promise<ListEntry[]> {
  const { results } = await db
    .prepare(
      `SELECT ${ENTRY_COLUMNS}
       ORDER BY
         e.in_cart,
         CASE WHEN e.in_cart = 1 THEN e.checked_at END DESC,
         p.position,
         e.variant_id IS NOT NULL,
         v.rank,
         e.id`,
    )
    .all<Record<string, unknown>>();
  return results.map(toEntry);
}

/**
 * Puts the pair on the list. If it's already there, nothing is added; if it
 * was in the cart, it comes back out. An unknown product, or a variant that
 * isn't one of this product's, gives "not-found". One batch, so a product or
 * variant deleted meanwhile can't half-succeed, and a pair added by another
 * request at the same moment is just "already there".
 */
export async function addEntry(
  db: D1Database,
  productId: string,
  variantId: string | null,
  now: number,
): Promise<AddEntryResult> {
  const [inserted, , found] = await db.batch<Record<string, unknown>>([
    db
      .prepare(
        `INSERT INTO list_entries (id, product_id, variant_id, created_at)
         SELECT ?3, p.id, ?2, ?4 FROM products p
         WHERE p.id = ?1
           AND (?2 IS NULL OR EXISTS (
             SELECT 1 FROM product_variants v
             WHERE v.id = ?2 AND v.product_id = p.id))
         ON CONFLICT DO NOTHING`,
      )
      .bind(productId, variantId, crypto.randomUUID(), now),
    db
      .prepare(
        `UPDATE list_entries SET in_cart = 0, checked_at = NULL
         WHERE ${SAME_PAIR} AND in_cart = 1`,
      )
      .bind(productId, variantId),
    db
      .prepare(
        `SELECT ${ENTRY_COLUMNS}
         WHERE e.id = (SELECT id FROM list_entries WHERE ${SAME_PAIR})`,
      )
      .bind(productId, variantId),
  ]);
  const row = found.results[0];
  if (!row) return { ok: false, reason: "not-found" };
  return { ok: true, entry: toEntry(row), created: inserted.meta.changes > 0 };
}

/**
 * Puts the entry in the cart or takes it out. Repeating a request changes
 * nothing, so a retry or a double tap can't reorder the cart.
 */
export async function setInCart(
  db: D1Database,
  id: string,
  inCart: boolean,
  now: number,
): Promise<SetInCartResult> {
  const [, exists] = await db.batch([
    inCart
      ? db
          .prepare(
            "UPDATE list_entries SET in_cart = 1, checked_at = ? WHERE id = ? AND in_cart = 0",
          )
          .bind(now, id)
      : db
          .prepare(
            "UPDATE list_entries SET in_cart = 0, checked_at = NULL WHERE id = ? AND in_cart = 1",
          )
          .bind(id),
    db.prepare("SELECT 1 FROM list_entries WHERE id = ?").bind(id),
  ]);
  return exists.results.length > 0
    ? { ok: true }
    : { ok: false, reason: "not-found" };
}

/**
 * Deletes the given entries that are in the cart, and only those: the phone
 * sends what it shows, so an entry another device took out of the cart, or
 * put in since, stays. Returns how many were deleted.
 */
export async function clearCart(
  db: D1Database,
  ids: readonly string[],
): Promise<number> {
  if (ids.length === 0) return 0;
  const result = await db
    .prepare(
      `DELETE FROM list_entries
       WHERE in_cart = 1 AND id IN (SELECT value FROM json_each(?))`,
    )
    .bind(JSON.stringify(ids))
    .run();
  return result.meta.changes;
}

/** Each pair on the list and whether it's in the cart (for recipe pages). */
export async function entryKeys(
  db: D1Database,
): Promise<{ productId: string; variantId: string | null; inCart: boolean }[]> {
  const { results } = await db
    .prepare("SELECT product_id, variant_id, in_cart FROM list_entries")
    .all<Record<string, unknown>>();
  return results.map((row) => ({
    productId: row.product_id as string,
    variantId: (row.variant_id as string | null) ?? null,
    inCart: row.in_cart === 1,
  }));
}

function toEntry(row: Record<string, unknown>): ListEntry {
  return {
    id: row.id as string,
    productId: row.product_id as string,
    productName: row.product_name as string,
    variantId: (row.variant_id as string | null) ?? null,
    variantName: (row.variant_name as string | null) ?? null,
    inCart: row.in_cart === 1,
    position: row.position as string,
  };
}
