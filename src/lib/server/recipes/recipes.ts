// Reading recipes (spec/SPEC-recipes.md). Each function asks if the reader may
// see drafts, and the SQL itself leaves them out if not: a draft must never
// reach the code of a public page.
import { isSlug } from "../../recipes/slug";
import type { Quantity } from "./display";

export interface Readable {
  /** True only for the signed-in owner. */
  drafts: boolean;
}

export interface RecipeSummary {
  slug: string;
  name: string;
  draft: boolean;
}

/** One ingredient line. It has a product, a label, or both. */
export interface RecipeLine extends Quantity {
  productId: string | null;
  productName: string | null;
  variantId: string | null;
  variantName: string | null;
  label: string | null;
  note: string | null;
}

export interface Recipe {
  id: string;
  name: string;
  draft: boolean;
  steps: string[];
  /** In the order of the recipe. */
  lines: RecipeLine[];
}

/** The recipes that the reader may see, in alphabetical order. */
export async function listRecipes(
  db: D1Database,
  { drafts }: Readable,
): Promise<RecipeSummary[]> {
  const { results } = await db
    .prepare(
      `SELECT slug, name, draft FROM recipes
       WHERE draft = 0 OR ?1 = 1
       ORDER BY name_key, name, id`,
    )
    .bind(drafts ? 1 : 0)
    .run<{ slug: string; name: string; draft: number }>();
  return results.map((row) => ({ ...row, draft: row.draft === 1 }));
}

/**
 * The recipe at this address with its lines, or null. A draft that the reader
 * may not see gives null too, exactly as an unknown address does.
 */
export async function getRecipe(
  db: D1Database,
  slug: string,
  { drafts }: Readable,
): Promise<Recipe | null> {
  if (!isSlug(slug)) return null;

  const visible = "r.slug = ?1 AND (r.draft = 0 OR ?2 = 1)";
  const [recipes, lines] = await db.batch<Record<string, unknown>>([
    db
      .prepare(
        `SELECT r.id, r.name, r.draft, r.steps FROM recipes r WHERE ${visible}`,
      )
      .bind(slug, drafts ? 1 : 0),
    db
      .prepare(
        `SELECT i.quantity, i.unit, i.unit_word, i.product_id,
           p.name AS product_name, i.variant_id, v.name AS variant_name,
           i.label, i.note
         FROM recipes r
         JOIN recipe_ingredients i ON i.recipe_id = r.id
         LEFT JOIN products p ON p.id = i.product_id
         LEFT JOIN product_variants v ON v.id = i.variant_id
         WHERE ${visible}
         ORDER BY i.position, i.id`,
      )
      .bind(slug, drafts ? 1 : 0),
  ]);

  const row = recipes.results[0];
  if (!row) return null;
  return {
    id: row.id as string,
    name: row.name as string,
    draft: row.draft === 1,
    steps: toSteps(row.steps as string),
    lines: lines.results.map(toLine),
  };
}

/** The database checks that this is a JSON array, but not what is in it. */
function toSteps(json: string): string[] {
  const steps = JSON.parse(json) as unknown[];
  return steps.filter((step) => typeof step === "string");
}

function toLine(row: Record<string, unknown>): RecipeLine {
  return {
    quantity: row.quantity as number | null,
    unit: row.unit as string | null,
    unitWord: row.unit_word as string | null,
    productId: row.product_id as string | null,
    productName: row.product_name as string | null,
    variantId: row.variant_id as string | null,
    variantName: row.variant_name as string | null,
    label: row.label as string | null,
    note: row.note as string | null,
  };
}
