// The recipe editor's JSON API (spec/SPEC-recipe-editor.md, "The API"). Each
// route in src/pages/api/recettes/ only calls one of these handlers, so they
// are tested against local D1 without Astro. Access (401 signed out, 403 from
// another site) is decided before, in auth/guard.ts.
import { checkRecipe, readRecipeInput } from "../../recipes/rules";
import { isId, isIdOrNull, isObject, json, readJson } from "../json";
import { deleteRecipe, saveRecipe } from "./save";

const MAX_RECIPE_BYTES = 128 * 1024;

/**
 * POST /api/recettes/<id> `{ version, name, slug, draft, steps, lines }`:
 * saves the full recipe. `version` is the one that the page read, or null to
 * create the recipe. The shape and the rules come first, then the version,
 * the slug and the products.
 */
export async function handleSaveRecipe(
  request: Request,
  db: D1Database,
  id: string | undefined,
  now: number,
): Promise<Response> {
  if (!isId(id)) return json(400, { error: "bad-request" });
  const read = await readJson(request, MAX_RECIPE_BYTES);
  if ("status" in read) return json(read.status, { error: read.status });
  const body = read.body;
  if (!isObject(body) || !isVersionOrNull(body.version)) {
    return json(400, { error: "bad-request" });
  }
  const input = readRecipeInput(body);
  if (
    !input?.lines.every(
      (line) => isIdOrNull(line.productId) && isIdOrNull(line.variantId),
    )
  ) {
    return json(400, { error: "bad-request" });
  }

  const checked = checkRecipe(input);
  if (!checked.ok) return json(422, { problems: checked.problems });

  const result = await saveRecipe(db, id, body.version, checked.recipe, now);
  if (result.ok) return json(200, { version: result.version });
  switch (result.reason) {
    case "not-found":
      return json(404, { error: "not-found" });
    case "invalid":
      return json(422, { problems: result.problems });
    case "conflict":
    case "slug-taken": {
      const { ok: _, ...refusal } = result;
      return json(409, refusal);
    }
  }
}

/** Absent isn't allowed: the page says if it creates the recipe. */
function isVersionOrNull(value: unknown): value is number | null {
  return value === null || (Number.isSafeInteger(value) && Number(value) >= 0);
}

/**
 * POST /api/recettes/<id>/supprimer, with no body: deletes the recipe,
 * whatever its version. 404 when it is already gone.
 */
export async function handleDeleteRecipe(
  db: D1Database,
  id: string | undefined,
): Promise<Response> {
  if (!isId(id)) return json(400, { error: "bad-request" });
  const deleted = await deleteRecipe(db, id);
  return deleted ? json(200, {}) : json(404, { error: "not-found" });
}
