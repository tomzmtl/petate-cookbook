// What the recipe page shows (spec/SPEC-recipes.md, "The recipe page"). The
// page writes only what is in this view, so what the public must not get (the
// ids, the state of the list, the product behind a label) is left out here.
import { itemName } from "../../list/name";
import type { ListEntry } from "../../list/types";
import { controlState, type ControlState } from "../../recipes/control";
import { quantityText } from "../../recipes/display";
import type { RecipeLine } from "../../recipes/types";
import type { Recipe } from "./recipes";

export interface LineControl {
  productId: string;
  variantId: string | null;
  /** The item as /liste names it, never the label. */
  name: string;
  state: ControlState;
}

export interface LineView {
  /** The texts at ×1 and at ×2. */
  quantity: { once: string; twice: string } | null;
  name: string;
  note: string | null;
  /** Null for the public, and for a line with no product. */
  control: LineControl | null;
}

export interface RecipeView {
  /** For the controls, so null for the public. */
  recipeId: string | null;
  name: string;
  draft: boolean;
  steps: string[];
  lines: LineView[];
  /** Whether ×2 has something to double. */
  hasQuantity: boolean;
}

/** `entries` is the shopping list, or null when the reader is the public. */
export function recipeView(
  recipe: Recipe,
  entries: readonly ListEntry[] | null,
): RecipeView {
  const lines = recipe.lines.map((line) => lineView(line, recipe.id, entries));
  return {
    recipeId: entries ? recipe.id : null,
    name: recipe.name,
    draft: recipe.draft,
    steps: recipe.steps,
    lines,
    hasQuantity: lines.some(({ quantity }) => quantity !== null),
  };
}

function lineView(
  line: RecipeLine,
  recipeId: string,
  entries: readonly ListEntry[] | null,
): LineView {
  const { productId, productName, variantId, variantName } = line;
  const item = productName === null ? "" : itemName(productName, variantName);
  const once = quantityText(line, 1);
  const twice = quantityText(line, 2);
  return {
    quantity: once === null || twice === null ? null : { once, twice },
    name: line.label || item,
    note: line.note,
    control:
      entries && productId !== null
        ? {
            productId,
            variantId,
            name: item,
            state: controlState(entries, productId, variantId, recipeId),
          }
        : null,
  };
}
