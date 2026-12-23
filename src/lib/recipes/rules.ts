// The rules for a valid recipe (spec/SPEC-recipe-editor.md, "Rules for a valid
// recipe"). The editor, the API and the scripts share them. Node runs this file
// with no build, so its imports, and those of the files it imports, end in
// `.ts`, and it uses only the TypeScript syntax that Node can remove.
import { cleanName, MAX_NAME_LENGTH } from "../normalize.ts";
import { isSlug, MAX_SLUG_LENGTH } from "./slug.ts";
import { MEASURES } from "./units.ts";

/** In characters for the texts, and in rows for `lines` and `steps`. */
export const LIMITS = {
  name: MAX_NAME_LENGTH,
  slug: MAX_SLUG_LENGTH,
  unit: 80,
  item: 80,
  note: 200,
  step: 2000,
  lines: 100,
  steps: 100,
};
export const MIN_QUANTITY = 0.01;
export const MAX_QUANTITY = 99999;

export interface LineInput {
  quantity: number | null;
  /** The code of a measure. */
  unit: string | null;
  /** A free word in the singular. */
  unitWord: string | null;
  productId: string | null;
  variantId: string | null;
  label: string | null;
  note: string | null;
}

export interface RecipeInput {
  name: string;
  slug: string;
  draft: boolean;
  steps: string[];
  lines: LineInput[];
}

export interface Problem {
  field:
    | "name"
    | "slug"
    | "lines"
    | "steps"
    | "quantity"
    | "unit"
    | "item"
    | "variant"
    | "note"
    | "step";
  /** Of the line or the step. Null for the four fields of the recipe. */
  index: number | null;
  /** "gone": the product or variant does not exist. Only the server finds it. */
  reason: "missing" | "too-long" | "too-many" | "bad" | "gone";
}

type Reason = Problem["reason"];

/**
 * The input, if it has the correct shape, without other keys. Null if not (the
 * API answers 400).
 */
export function readRecipeInput(value: unknown): RecipeInput | null {
  if (!isRecord(value)) return null;
  const { name, slug, draft, steps, lines } = value;
  if (
    typeof name !== "string" ||
    typeof slug !== "string" ||
    typeof draft !== "boolean" ||
    !Array.isArray(steps) ||
    !steps.every((step) => typeof step === "string") ||
    !Array.isArray(lines)
  ) {
    return null;
  }

  const read = lines.map(readLine);
  if (!read.every((line) => line !== null)) return null;
  return { name, slug, draft, steps, lines: read };
}

function readLine(value: unknown): LineInput | null {
  if (!isRecord(value)) return null;
  const { quantity, unit, unitWord, productId, variantId, label, note } = value;
  if (
    (quantity !== null && typeof quantity !== "number") ||
    !isTextOrNull(unit) ||
    !isTextOrNull(unitWord) ||
    !isTextOrNull(productId) ||
    !isTextOrNull(variantId) ||
    !isTextOrNull(label) ||
    !isTextOrNull(note)
  ) {
    return null;
  }
  return { quantity, unit, unitWord, productId, variantId, label, note };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function isTextOrNull(value: unknown): value is string | null {
  return value === null || typeof value === "string";
}

/**
 * The recipe with clean texts, or all its problems, in the order of the page.
 * A field has at most one problem.
 */
export function checkRecipe(
  input: RecipeInput,
): { ok: true; recipe: RecipeInput } | { ok: false; problems: Problem[] } {
  const recipe: RecipeInput = {
    name: cleanName(input.name),
    // Not cleaned: a typed address is never repaired without a word.
    slug: input.slug,
    draft: input.draft,
    steps: input.steps.map(cleanName),
    lines: input.lines.map(cleanLine),
  };

  const problems: Problem[] = [];
  const check = (
    field: Problem["field"],
    index: number | null,
    reason: Reason | null,
  ) => {
    if (reason) problems.push({ field, index, reason });
  };

  check("name", null, requiredText(recipe.name, LIMITS.name));
  check("slug", null, slugProblem(recipe.slug));

  check("lines", null, countProblem(recipe.lines, LIMITS.lines, recipe.draft));
  recipe.lines.forEach((line, index) => {
    check("quantity", index, quantityProblem(line));
    check("unit", index, unitProblem(line));
    check("item", index, itemProblem(line));
    check(
      "variant",
      index,
      line.variantId !== null && line.productId === null ? "bad" : null,
    );
    check("note", index, tooLong(line.note, LIMITS.note));
  });

  check("steps", null, countProblem(recipe.steps, LIMITS.steps, recipe.draft));
  recipe.steps.forEach((step, index) => {
    check("step", index, requiredText(step, LIMITS.step));
  });

  return problems.length > 0 ? { ok: false, problems } : { ok: true, recipe };
}

/** An empty text becomes null, so it is never stored. */
function cleanLine(line: LineInput): LineInput {
  const clean = (text: string | null) =>
    text === null ? null : cleanName(text) || null;
  return {
    ...line,
    unit: clean(line.unit),
    unitWord: clean(line.unitWord),
    label: clean(line.label),
    note: clean(line.note),
  };
}

function requiredText(text: string, limit: number): Reason | null {
  return text === "" ? "missing" : tooLong(text, limit);
}

/** Counts characters as validateName does: an emoji is one. */
function tooLong(text: string | null, limit: number): Reason | null {
  return text !== null && [...text].length > limit ? "too-long" : null;
}

function slugProblem(slug: string): Reason | null {
  if (cleanName(slug) === "") return "missing";
  return tooLong(slug, LIMITS.slug) ?? (isSlug(slug) ? null : "bad");
}

/** A draft can have no line and no step. A published recipe needs both. */
function countProblem(
  rows: readonly unknown[],
  limit: number,
  draft: boolean,
): Reason | null {
  if (rows.length > limit) return "too-many";
  return rows.length === 0 && !draft ? "missing" : null;
}

function quantityProblem({
  quantity,
  unit,
  unitWord,
}: LineInput): Reason | null {
  if (quantity === null) return unit || unitWord ? "missing" : null;
  // Written so that NaN is refused too.
  return quantity >= MIN_QUANTITY && quantity <= MAX_QUANTITY ? null : "bad";
}

function unitProblem({ unit, unitWord }: LineInput): Reason | null {
  if (unit !== null) {
    const known = MEASURES.some(({ code }) => code === unit);
    if (!known || unitWord !== null) return "bad";
  }
  return tooLong(unitWord, LIMITS.unit);
}

function itemProblem({ productId, label }: LineInput): Reason | null {
  if (productId === null && label === null) return "missing";
  return tooLong(label, LIMITS.item);
}
