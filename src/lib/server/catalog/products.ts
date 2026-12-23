import {
  cleanName,
  hasAccents,
  nameKey,
  uniqueKey,
  validateName,
} from "../../normalize";
import { isUniqueViolation } from "../db/errors";
import {
  deleteUnlessUsed,
  recipesUsing,
  type UsedByRecipes,
} from "../recipes/usage";
import { keyBetween, VARIANT_ORDER } from "./positions";

export interface Variant {
  id: string;
  name: string;
}

export interface Product {
  id: string;
  name: string;
  position: string;
  variants: Variant[];
}

export type CreateProductResult =
  | { ok: true; product: Product }
  | { ok: false; reason: "empty" | "too-long" }
  | { ok: false; reason: "duplicate"; existing: { id: string; name: string } };

export type RenameProductResult =
  | { ok: true }
  | { ok: false; reason: "not-found" }
  | { ok: false; reason: "empty" | "too-long" }
  | { ok: false; reason: "duplicate"; existing: { id: string; name: string } };

/** The key for a new product, given the current last one (null if none). */
type NextKey = (last: string | null) => string;

const afterLast: NextKey = (last) => keyBetween(last, null);

const CREATE_ATTEMPTS = 5;

/**
 * Adds a product at the end of the store order. Refuses a name that's empty,
 * too long, or a duplicate of an existing product's (see namesClash in
 * src/lib/normalize.ts: "creme" duplicates "Crème", "Pâté" doesn't duplicate
 * "Pâte"). If another request takes the same position first, the UNIQUE
 * constraint refuses ours and it tries again with a fresh key, up to
 * CREATE_ATTEMPTS times in all (several devices, or a parallel test run,
 * can each take the last key in turn). `nextKey` is a parameter so that
 * race can be tested.
 */
export async function createProduct(
  db: D1Database,
  name: string,
  now: number,
  nextKey: NextKey = afterLast,
): Promise<CreateProductResult> {
  const problem = validateName(name);
  if (problem) return { ok: false, reason: problem };
  const cleaned = cleanName(name);

  for (let attempt = 1; ; attempt++) {
    const existing = await findClash(db, cleaned);
    if (existing) return { ok: false, reason: "duplicate", existing };

    const last = await db
      .prepare("SELECT position FROM products ORDER BY position DESC LIMIT 1")
      .first<{ position: string }>();
    const product: Product = {
      id: crypto.randomUUID(),
      name: cleaned,
      position: nextKey(last?.position ?? null),
      variants: [],
    };
    try {
      await db
        .prepare(
          `INSERT INTO products
             (id, name, unique_key, name_key, position, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?)`,
        )
        .bind(
          product.id,
          product.name,
          uniqueKey(cleaned),
          nameKey(cleaned),
          product.position,
          now,
          now,
        )
        .run();
      return { ok: true, product };
    } catch (error) {
      // Lost a race: for the name, the next loop reports the duplicate; for
      // the position, it picks a key after the new last product.
      if (attempt < CREATE_ATTEMPTS && isUniqueViolation(error)) continue;
      throw error;
    }
  }
}

/** Every product with its variants, alphabetical by name key. */
export async function listProducts(db: D1Database): Promise<Product[]> {
  const [products, variants] = await db.batch<Record<string, unknown>>([
    db.prepare(
      "SELECT id, name, position FROM products ORDER BY name_key, unique_key, id",
    ),
    db.prepare(
      `SELECT id, product_id, name FROM product_variants
       ORDER BY product_id, ${VARIANT_ORDER}`,
    ),
  ]);

  const byProduct = new Map<string, Variant[]>();
  for (const row of variants.results) {
    const productId = row.product_id as string;
    const list = byProduct.get(productId) ?? [];
    list.push({ id: row.id as string, name: row.name as string });
    byProduct.set(productId, list);
  }
  return products.results.map((row) => ({
    id: row.id as string,
    name: row.name as string,
    position: row.position as string,
    variants: byProduct.get(row.id as string) ?? [],
  }));
}

/** One product with its variants, or null if there's none with this id. */
export async function getProduct(
  db: D1Database,
  id: string,
): Promise<Product | null> {
  const [products, variants] = await db.batch<Record<string, unknown>>([
    db.prepare("SELECT id, name, position FROM products WHERE id = ?").bind(id),
    db
      .prepare(
        `SELECT id, name FROM product_variants WHERE product_id = ?
         ORDER BY ${VARIANT_ORDER}`,
      )
      .bind(id),
  ]);
  const row = products.results[0];
  if (!row) return null;
  return {
    id: row.id as string,
    name: row.name as string,
    position: row.position as string,
    variants: variants.results.map((v) => ({
      id: v.id as string,
      name: v.name as string,
    })),
  };
}

/**
 * Renames a product, with the same rules as creation checked against every
 * other product, so a product can fix its own accents or capitals. Its place
 * in the store order doesn't change.
 */
export async function renameProduct(
  db: D1Database,
  id: string,
  name: string,
  now: number,
): Promise<RenameProductResult> {
  const problem = validateName(name);
  if (problem) return { ok: false, reason: problem };
  const cleaned = cleanName(name);

  for (let attempt = 1; ; attempt++) {
    const existing = await findClash(db, cleaned, id);
    if (existing) return { ok: false, reason: "duplicate", existing };
    try {
      const result = await db
        .prepare(
          `UPDATE products
           SET name = ?, unique_key = ?, name_key = ?, updated_at = ?
           WHERE id = ?`,
        )
        .bind(cleaned, uniqueKey(cleaned), nameKey(cleaned), now, id)
        .run();
      if (result.meta.changes === 0) return { ok: false, reason: "not-found" };
      return { ok: true };
    } catch (error) {
      // Another request took the name meanwhile: the next loop reports it.
      if (attempt < 2 && isUniqueViolation(error)) continue;
      throw error;
    }
  }
}

/**
 * Deletes a product; its variants go with it (ON DELETE CASCADE). Refused
 * while a recipe uses the product or one of its variants.
 */
export async function deleteProduct(
  db: D1Database,
  id: string,
): Promise<{ ok: true } | { ok: false; reason: "not-found" } | UsedByRecipes> {
  return deleteUnlessUsed(
    async () => {
      const result = await db
        .prepare("DELETE FROM products WHERE id = ?")
        .bind(id)
        .run();
      return result.meta.changes === 0
        ? { ok: false, reason: "not-found" }
        : { ok: true };
    },
    () => recipesUsing(db, id),
  );
}

/**
 * Moves a product in the store order, for the shopping list's drag-to-reorder:
 * it goes right after `after`, or right before `before` when `after` is null.
 * The key is made between two products that are next to each other in the
 * store order, so it can't land on another product's key, even when products
 * that aren't on the list sit between the two neighbours. Only the moved row
 * changes. If another request takes the key first, it tries once more.
 */
export async function moveProduct(
  db: D1Database,
  id: string,
  neighbours: { after: string | null; before: string | null },
  now: number,
): Promise<
  { ok: true } | { ok: false; reason: "not-found" | "invalid-neighbours" }
> {
  const { after, before } = neighbours;
  if (after === id || before === id || (after === null && before === null)) {
    return { ok: false, reason: "invalid-neighbours" };
  }

  for (let attempt = 1; ; attempt++) {
    const [self, afterRow, beforeRow] = await Promise.all(
      [id, after, before].map((key) =>
        key === null ? null : positionOf(db, key),
      ),
    );
    if (self === null) return { ok: false, reason: "not-found" };
    if (
      (after !== null && afterRow === null) ||
      (before !== null && beforeRow === null) ||
      (afterRow !== null && beforeRow !== null && afterRow >= beforeRow)
    ) {
      return { ok: false, reason: "invalid-neighbours" };
    }

    const [lower, upper] =
      afterRow !== null
        ? [afterRow, await adjacentPosition(db, afterRow, id, "next")]
        : [await adjacentPosition(db, beforeRow!, id, "previous"), beforeRow];
    try {
      await db
        .prepare(
          "UPDATE products SET position = ?, updated_at = ? WHERE id = ?",
        )
        .bind(keyBetween(lower, upper), now, id)
        .run();
      return { ok: true };
    } catch (error) {
      if (attempt < 2 && isUniqueViolation(error)) continue;
      throw error;
    }
  }
}

async function positionOf(db: D1Database, id: string): Promise<string | null> {
  const row = await db
    .prepare("SELECT position FROM products WHERE id = ?")
    .bind(id)
    .first<{ position: string }>();
  return row?.position ?? null;
}

/**
 * The position just after (or before) `position` in the store order, leaving
 * out the product being moved; null at the end (or the start).
 */
async function adjacentPosition(
  db: D1Database,
  position: string,
  exceptId: string,
  side: "next" | "previous",
): Promise<string | null> {
  const sql =
    side === "next"
      ? "SELECT position FROM products WHERE position > ? AND id != ? ORDER BY position LIMIT 1"
      : "SELECT position FROM products WHERE position < ? AND id != ? ORDER BY position DESC LIMIT 1";
  const row = await db
    .prepare(sql)
    .bind(position, exceptId)
    .first<{ position: string }>();
  return row?.position ?? null;
}

/**
 * The existing product a new name would duplicate, if any, leaving out
 * `exceptId` (the product being renamed). Typed with an
 * accent, only the same name ignoring capitals counts; typed without, any
 * name that's the same ignoring accents does, the exact one first.
 */
async function findClash(
  db: D1Database,
  name: string,
  exceptId: string | null = null,
): Promise<{ id: string; name: string } | null> {
  const exact = uniqueKey(name);
  const query = hasAccents(name)
    ? db
        .prepare(
          "SELECT id, name FROM products WHERE unique_key = ? AND id IS NOT ?",
        )
        .bind(exact, exceptId)
    : db
        .prepare(
          `SELECT id, name FROM products WHERE name_key = ? AND id IS NOT ?
           ORDER BY unique_key = ? DESC, unique_key LIMIT 1`,
        )
        .bind(nameKey(name), exceptId, exact);
  return query.first<{ id: string; name: string }>();
}
