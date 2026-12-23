// Writing recipes (spec/SPEC-recipe-editor.md, "Save" and "Delete"). A save is
// all or nothing, and never replaces a version that the page did not read.
import { nameKey } from "../../normalize";
import type { LineInput, Problem, RecipeInput } from "../../recipes/rules";
import { isForeignKeyViolation, isUniqueViolation } from "../db/errors";

type Refusal =
  | {
      ok: false;
      reason: "conflict";
      /** What is stored now. */
      version: number;
      draft: boolean;
      slug: string;
    }
  | { ok: false; reason: "not-found" }
  /** `name` is the recipe that has the slug. */
  | { ok: false; reason: "slug-taken"; name: string }
  /** Products or variants that do not exist. */
  | { ok: false; reason: "invalid"; problems: Problem[] };

export type SaveResult = { ok: true; version: number } | Refusal;

const ATTEMPTS = 3;

/**
 * Creates the recipe (`version` null), or replaces the version that the page
 * read. `recipe` has passed checkRecipe. The number of queries does not depend
 * on the number of lines.
 *
 * The first read finds the usual refusals. The write checks everything again:
 * if another request changed something since the read, nothing is written, and
 * a new read finds the cause.
 */
export async function saveRecipe(
  db: D1Database,
  id: string,
  version: number | null,
  recipe: RecipeInput,
  now: number,
): Promise<SaveResult> {
  for (let attempt = 1; ; attempt++) {
    const refusal = await findRefusal(db, id, version, recipe);
    if (refusal) return refusal;

    try {
      if (version === null) {
        await create(db, id, recipe, now);
        return { ok: true, version: now };
      }
      const next = Math.max(now, version + 1);
      if (await replace(db, id, version, recipe, next)) {
        return { ok: true, version: next };
      }
      if (attempt === ATTEMPTS) throw new Error("The recipe keeps changing");
    } catch (error) {
      const lostRace = isUniqueViolation(error) || isForeignKeyViolation(error);
      if (!lostRace || attempt === ATTEMPTS) throw error;
    }
  }
}

/** Why the save can't be done, in the order of the spec, or null. */
async function findRefusal(
  db: D1Database,
  id: string,
  version: number | null,
  recipe: RecipeInput,
): Promise<Refusal | null> {
  const [stored, others, gone] = await db.batch<Record<string, unknown>>([
    db
      .prepare("SELECT updated_at, draft, slug FROM recipes WHERE id = ?")
      .bind(id),
    db
      .prepare("SELECT name FROM recipes WHERE slug = ? AND id != ?")
      .bind(recipe.slug, id),
    // A variant of another product counts as gone.
    db
      .prepare(
        `SELECT l.line, p.id IS NULL AS no_product
         FROM (
           SELECT key AS line,
             json_extract(value, '$.productId') AS product_id,
             json_extract(value, '$.variantId') AS variant_id
           FROM json_each(?)
         ) l
         LEFT JOIN products p ON p.id = l.product_id
         LEFT JOIN product_variants v
           ON v.id = l.variant_id AND v.product_id = l.product_id
         WHERE (l.product_id IS NOT NULL AND p.id IS NULL)
            OR (l.variant_id IS NOT NULL AND v.id IS NULL)
         ORDER BY l.line`,
      )
      .bind(JSON.stringify(recipe.lines)),
  ]);

  const row = stored.results[0];
  if (row && row.updated_at !== version) {
    return {
      ok: false,
      reason: "conflict",
      version: row.updated_at as number,
      draft: row.draft === 1,
      slug: row.slug as string,
    };
  }
  if (!row && version !== null) return { ok: false, reason: "not-found" };

  const other = others.results[0];
  if (other) {
    return { ok: false, reason: "slug-taken", name: other.name as string };
  }

  if (gone.results.length > 0) {
    const problems = gone.results.map((line): Problem => ({
      field: line.no_product === 1 ? "item" : "variant",
      index: line.line as number,
      reason: "gone",
    }));
    return { ok: false, reason: "invalid", problems };
  }
  return null;
}

/** Fails with a UNIQUE error if the id or the slug was taken meanwhile. */
async function create(
  db: D1Database,
  id: string,
  recipe: RecipeInput,
  now: number,
): Promise<void> {
  await db.batch([
    db
      .prepare(
        `INSERT INTO recipes
           (id, slug, name, name_key, draft, steps, created_at, updated_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?7)`,
      )
      .bind(
        id,
        recipe.slug,
        recipe.name,
        nameKey(recipe.name),
        recipe.draft ? 1 : 0,
        JSON.stringify(recipe.steps),
        now,
      ),
    insertLines(db, id, now, recipe.lines),
  ]);
}

/**
 * False, with nothing written, if the recipe no longer has the old version:
 * each statement has that condition. The update comes last, because it changes
 * the version. The row of `recipes` is never deleted: the hints on the shopping
 * list would go away with it.
 */
async function replace(
  db: D1Database,
  id: string,
  version: number,
  recipe: RecipeInput,
  next: number,
): Promise<boolean> {
  const results = await db.batch([
    db
      .prepare(
        `DELETE FROM recipe_ingredients
         WHERE recipe_id = ?1 AND EXISTS (
           SELECT 1 FROM recipes WHERE id = ?1 AND updated_at = ?2
         )`,
      )
      .bind(id, version),
    insertLines(db, id, version, recipe.lines),
    db
      .prepare(
        `UPDATE recipes
         SET slug = ?, name = ?, name_key = ?, draft = ?, steps = ?,
           updated_at = ?
         WHERE id = ? AND updated_at = ?`,
      )
      .bind(
        recipe.slug,
        recipe.name,
        nameKey(recipe.name),
        recipe.draft ? 1 : 0,
        JSON.stringify(recipe.steps),
        next,
        id,
        version,
      ),
  ]);
  return results[2].meta.changes > 0;
}

/** All lines in one statement, if the recipe has this version at that point. */
function insertLines(
  db: D1Database,
  recipeId: string,
  version: number,
  lines: LineInput[],
): D1PreparedStatement {
  const rows = lines.map((line) => ({ ...line, id: crypto.randomUUID() }));
  return db
    .prepare(
      `INSERT INTO recipe_ingredients
         (id, recipe_id, position, quantity, unit, unit_word, product_id,
          variant_id, label, note)
       SELECT json_extract(value, '$.id'), ?1, key,
         json_extract(value, '$.quantity'),
         json_extract(value, '$.unit'),
         json_extract(value, '$.unitWord'),
         json_extract(value, '$.productId'),
         json_extract(value, '$.variantId'),
         json_extract(value, '$.label'),
         json_extract(value, '$.note')
       FROM json_each(?3)
       WHERE EXISTS (
         SELECT 1 FROM recipes WHERE id = ?1 AND updated_at = ?2
       )`,
    )
    .bind(recipeId, version, JSON.stringify(rows));
}

/**
 * Deletes the recipe, with its lines and its hints on the shopping list (ON
 * DELETE CASCADE); the entries of the list stay. False if there is no such
 * recipe. It does not check the version.
 */
export async function deleteRecipe(
  db: D1Database,
  id: string,
): Promise<boolean> {
  const result = await db
    .prepare("DELETE FROM recipes WHERE id = ?")
    .bind(id)
    .run();
  return result.meta.changes > 0;
}
