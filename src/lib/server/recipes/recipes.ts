// Reading recipes (spec/SPEC-recipes.md). Each function for a public page asks
// if the reader may see drafts, and the SQL itself leaves them out if not: a
// draft must never reach the code of a public page. getRecipeById and
// listUnitWords are for the editor (spec/SPEC-recipe-editor.md), so for the
// signed-in owner only.
import { nameKey } from "../../normalize";
import { isSlug } from "../../recipes/slug";
import { readUnit } from "../../recipes/typed";
import type { RecipeLine } from "../../recipes/types";

export interface Readable {
  /** True only for the signed-in owner. */
  drafts: boolean;
}

export interface RecipeSummary {
  slug: string;
  name: string;
  draft: boolean;
}

export interface Recipe {
  id: string;
  name: string;
  draft: boolean;
  steps: string[];
  /** In the order of the recipe. */
  lines: RecipeLine[];
}

/** What the editor starts from. */
export interface EditableRecipe extends Recipe {
  slug: string;
  /** `updated_at`: a save replaces only the version that it read. */
  version: number;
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

  const row = await readRecipe(db, "r.slug = ? AND (r.draft = 0 OR ? = 1)", [
    slug,
    drafts ? 1 : 0,
  ]);
  if (!row) return null;
  const { id, name, draft, steps, lines } = row;
  return { id, name, draft, steps, lines };
}

/**
 * The recipe with this id, for the editor, or null. Only for the signed-in
 * owner: it gives drafts too.
 */
export async function getRecipeById(
  db: D1Database,
  id: string,
): Promise<EditableRecipe | null> {
  return readRecipe(db, "r.id = ?", [id]);
}

/** The one recipe `r` that the condition finds, with its lines in order. */
async function readRecipe(
  db: D1Database,
  condition: string,
  values: (string | number)[],
): Promise<EditableRecipe | null> {
  const [recipes, lines] = await db.batch<Record<string, unknown>>([
    db
      .prepare(
        `SELECT r.id, r.slug, r.name, r.draft, r.steps, r.updated_at
         FROM recipes r WHERE ${condition}`,
      )
      .bind(...values),
    db
      .prepare(
        `SELECT i.quantity, i.unit, i.unit_word, i.product_id,
           p.name AS product_name, i.variant_id, v.name AS variant_name,
           i.label, i.note
         FROM recipes r
         JOIN recipe_ingredients i ON i.recipe_id = r.id
         LEFT JOIN products p ON p.id = i.product_id
         LEFT JOIN product_variants v ON v.id = i.variant_id
         WHERE ${condition}
         ORDER BY i.position, i.id`,
      )
      .bind(...values),
  ]);

  const row = recipes.results[0];
  if (!row) return null;
  return {
    id: row.id as string,
    slug: row.slug as string,
    name: row.name as string,
    draft: row.draft === 1,
    steps: toSteps(row.steps as string),
    lines: lines.results.map(toLine),
    version: row.updated_at as number,
  };
}

/**
 * The free unit words that recipes use, each one time, for the suggestions of
 * the editor. A word that the editor reads as a measure is left out.
 */
export async function listUnitWords(db: D1Database): Promise<string[]> {
  const { results } = await db
    .prepare(
      `SELECT DISTINCT unit_word FROM recipe_ingredients
       WHERE unit_word IS NOT NULL ORDER BY unit_word`,
    )
    .run<{ unit_word: string }>();
  return results
    .map((row) => ({ word: row.unit_word, key: nameKey(row.unit_word) }))
    .filter(({ word }) => readUnit(word).unit === null)
    .sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0))
    .map(({ word }) => word);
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
