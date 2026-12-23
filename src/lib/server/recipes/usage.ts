// Which recipes use a product or a variant (spec/SPEC-recipes.md, "Deletion in
// the catalog"). The database refuses to delete one that is in use, and this
// says why.
import { isForeignKeyViolation } from "../db/errors";

export interface RecipeLink {
  name: string;
  slug: string;
}

export interface UsedByRecipes {
  ok: false;
  reason: "used-by-recipes";
  /** At least one. */
  recipes: RecipeLink[];
}

/**
 * The recipes that use the product, or only those that use this variant of
 * it, in alphabetical order. Drafts count: this is for the owner only.
 */
export async function recipesUsing(
  db: D1Database,
  productId: string,
  variantId?: string,
): Promise<RecipeLink[]> {
  const { results } = await db
    .prepare(
      `SELECT name, slug FROM recipes
       WHERE id IN (
         SELECT recipe_id FROM recipe_ingredients
         WHERE product_id = ?1 AND (?2 IS NULL OR variant_id = ?2)
       )
       ORDER BY name_key, name, id`,
    )
    .bind(productId, variantId ?? null)
    .run<RecipeLink>();
  return results;
}

/**
 * Runs a deletion of the product or variant, and names the recipes if the
 * database refuses it. Nothing is checked before, so a recipe that starts to
 * use it at the same moment gives the same answer.
 */
export async function deleteUnlessUsed<T>(
  remove: () => Promise<T>,
  recipes: () => Promise<RecipeLink[]>,
): Promise<T | UsedByRecipes> {
  for (let attempt = 1; ; attempt++) {
    try {
      return await remove();
    } catch (error) {
      if (!isForeignKeyViolation(error)) throw error;
      const using = await recipes();
      if (using.length > 0) {
        return { ok: false, reason: "used-by-recipes", recipes: using };
      }
      // The recipe went away since: the next loop can delete.
      if (attempt >= 2) throw error;
    }
  }
}
