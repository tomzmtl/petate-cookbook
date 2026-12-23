// A product's variants (Olives → vertes, noires, kalamata). Every operation
// takes the product's id too: a variant id that belongs to another product
// counts as not found. Positions are 0..n-1 within the product.
import {
  cleanName,
  nameKey,
  namesClash,
  type NameProblem,
  uniqueKey,
  validateName,
} from "../../normalize";
import { isUniqueViolation } from "../db/errors";
import {
  deleteUnlessUsed,
  recipesUsing,
  type UsedByRecipes,
} from "../recipes/usage";
import { VARIANT_ORDER } from "./positions";
import type { Variant } from "./products";

type NotFound = { ok: false; reason: "not-found" };
type Invalid = { ok: false; reason: NameProblem };
type Duplicate = { ok: false; reason: "duplicate"; existing: Variant };

export type AddVariantResult =
  { ok: true; variant: Variant } | NotFound | Invalid | Duplicate;
export type RenameVariantResult = { ok: true } | NotFound | Invalid | Duplicate;

/**
 * Adds a variant at the end of the product's list. Refuses a name the product
 * already has, by the same rule as product names (see namesClash): "pate"
 * duplicates "Pâte", "Pâté" doesn't. The same name on two products is fine.
 */
export async function addVariant(
  db: D1Database,
  productId: string,
  name: string,
  now: number,
): Promise<AddVariantResult> {
  const problem = validateName(name);
  if (problem) return { ok: false, reason: problem };
  const cleaned = cleanName(name);

  for (let attempt = 1; ; attempt++) {
    const siblings = await variantsOf(db, productId);
    if (!siblings) return { ok: false, reason: "not-found" };
    const existing = findClash(siblings, cleaned);
    if (existing) return { ok: false, reason: "duplicate", existing };

    const variant = { id: crypto.randomUUID(), name: cleaned };
    try {
      await db
        .prepare(
          `INSERT INTO product_variants
             (id, product_id, name, unique_key, name_key, position, created_at, updated_at)
           SELECT ?, ?, ?, ?, ?, COALESCE(MAX(position) + 1, 0), ?, ?
           FROM product_variants WHERE product_id = ?`,
        )
        .bind(
          variant.id,
          productId,
          cleaned,
          uniqueKey(cleaned),
          nameKey(cleaned),
          now,
          now,
          productId,
        )
        .run();
      return { ok: true, variant };
    } catch (error) {
      // Lost a race for the name: the next loop reports the duplicate.
      if (attempt < 2 && isUniqueViolation(error)) continue;
      throw error;
    }
  }
}

/** Renames a variant in place; it may fix its own accents or capitals. */
export async function renameVariant(
  db: D1Database,
  productId: string,
  variantId: string,
  name: string,
  now: number,
): Promise<RenameVariantResult> {
  const problem = validateName(name);
  if (problem) return { ok: false, reason: problem };
  const cleaned = cleanName(name);

  for (let attempt = 1; ; attempt++) {
    const siblings = await variantsOf(db, productId);
    if (!siblings?.some((v) => v.id === variantId)) {
      return { ok: false, reason: "not-found" };
    }
    const others = siblings.filter((v) => v.id !== variantId);
    const existing = findClash(others, cleaned);
    if (existing) return { ok: false, reason: "duplicate", existing };
    try {
      const result = await db
        .prepare(
          `UPDATE product_variants
           SET name = ?, unique_key = ?, name_key = ?, updated_at = ?
           WHERE id = ? AND product_id = ?`,
        )
        .bind(
          cleaned,
          uniqueKey(cleaned),
          nameKey(cleaned),
          now,
          variantId,
          productId,
        )
        .run();
      if (result.meta.changes === 0) return { ok: false, reason: "not-found" };
      return { ok: true };
    } catch (error) {
      if (attempt < 2 && isUniqueViolation(error)) continue;
      throw error;
    }
  }
}

/**
 * Deletes a variant and closes the gap it leaves in the numbering. Safe to
 * run twice at once (a double-tap): the renumbering doesn't depend on what
 * was read before the batch. Refused while a recipe uses the variant, and
 * then the batch leaves the numbering as it was too.
 */
export async function deleteVariant(
  db: D1Database,
  productId: string,
  variantId: string,
): Promise<{ ok: true } | NotFound | UsedByRecipes> {
  const row = await db
    .prepare(
      "SELECT position FROM product_variants WHERE id = ? AND product_id = ?",
    )
    .bind(variantId, productId)
    .first<{ position: number }>();
  if (!row) return { ok: false, reason: "not-found" };
  return deleteUnlessUsed(
    async () => {
      await db.batch([
        db
          .prepare(
            "DELETE FROM product_variants WHERE id = ? AND product_id = ?",
          )
          .bind(variantId, productId),
        renumber(db, productId),
      ]);
      return { ok: true };
    },
    () => recipesUsing(db, productId, variantId),
  );
}

/**
 * Swaps a variant with the one shown above it ("up") or below it ("down"),
 * and numbers the list 0..n-1 in one batch, so numbering with gaps or ties
 * (written by an import, say) still moves by one place. The first can't go
 * up nor the last down: those leave it in place.
 */
export async function moveVariant(
  db: D1Database,
  productId: string,
  variantId: string,
  direction: "up" | "down",
  now: number,
): Promise<{ ok: true } | NotFound> {
  const { results: order } = await db
    .prepare(
      `SELECT id, position FROM product_variants WHERE product_id = ?
       ORDER BY ${VARIANT_ORDER}`,
    )
    .bind(productId)
    .all<{ id: string; position: number }>();
  const index = order.findIndex((v) => v.id === variantId);
  if (index === -1) return { ok: false, reason: "not-found" };
  const other = index + (direction === "up" ? -1 : 1);
  if (other < 0 || other >= order.length) return { ok: true };

  [order[index], order[other]] = [order[other], order[index]];
  // Every row is written, unchanged ones included: if another tab deleted a
  // variant since the read, positions written only for the changed rows
  // could tie with stale ones and come out in the wrong order. Only rows
  // whose position changes get a new updated_at.
  const setPosition = db.prepare(
    `UPDATE product_variants
     SET updated_at = CASE WHEN position = ? THEN updated_at ELSE ? END,
         position = ?
     WHERE id = ? AND product_id = ?`,
  );
  await db.batch([
    ...order.map((v, position) =>
      setPosition.bind(position, now, position, v.id, productId),
    ),
    // A variant added or deleted since the read leaves a gap or a tie.
    renumber(db, productId),
  ]);
  return { ok: true };
}

/**
 * Numbers the product's variants 0..n-1 in their current order, ties broken
 * by id. Run in the same batch as every delete and move, so a gap or a tie
 * left by concurrent requests is repaired by the next change.
 */
function renumber(db: D1Database, productId: string): D1PreparedStatement {
  return db
    .prepare(
      `UPDATE product_variants SET position = ranked.rank
       FROM (
         SELECT id, ROW_NUMBER() OVER (ORDER BY ${VARIANT_ORDER}) - 1 AS rank
         FROM product_variants WHERE product_id = ?
       ) AS ranked
       WHERE product_variants.id = ranked.id
         AND product_variants.position != ranked.rank`,
    )
    .bind(productId);
}

/** The product's variants in order, or null if the product doesn't exist. */
async function variantsOf(
  db: D1Database,
  productId: string,
): Promise<Variant[] | null> {
  const [product, variants] = await db.batch<Record<string, unknown>>([
    db.prepare("SELECT id FROM products WHERE id = ?").bind(productId),
    db
      .prepare(
        `SELECT id, name FROM product_variants WHERE product_id = ?
         ORDER BY ${VARIANT_ORDER}`,
      )
      .bind(productId),
  ]);
  if (product.results.length === 0) return null;
  return variants.results.map((row) => ({
    id: row.id as string,
    name: row.name as string,
  }));
}

/**
 * The variant a name would duplicate, if any: the same spelling first, then
 * the first by unique key, the same rule as for products (findClash there).
 */
function findClash(variants: Variant[], name: string): Variant | undefined {
  const key = uniqueKey(name);
  const clashes = variants.filter((v) => namesClash(name, v.name));
  const sameSpelling = clashes.find((v) => uniqueKey(v.name) === key);
  const byKey = (a: Variant, b: Variant) =>
    uniqueKey(a.name) < uniqueKey(b.name) ? -1 : 1;
  return sameSpelling ?? clashes.sort(byKey)[0];
}
