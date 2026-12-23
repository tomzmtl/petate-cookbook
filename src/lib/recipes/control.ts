// The "add to list" control of an ingredient line (spec/SPEC-recipes.md, "Add
// to list"). Shared by the server, which makes the page, and the browser,
// which updates it: no server imports.
import type { ListEntry } from "../list/types";

/**
 * Where the product and variant of a line are: not on the list; on the list,
 * and this recipe is not a source ("listed") or is one ("added"); in the cart.
 */
export type ControlState = "absent" | "listed" | "added" | "cart";

export function controlState(
  entries: readonly ListEntry[],
  productId: string,
  variantId: string | null,
  recipeId: string,
): ControlState {
  const entry = entries.find(
    (one) => one.productId === productId && one.variantId === variantId,
  );
  if (!entry) return "absent";
  if (entry.inCart) return "cart";
  return entry.recipes.some(({ id }) => id === recipeId) ? "added" : "listed";
}

const TEXTS: Record<ControlState, string> = {
  absent: "Ajouter",
  listed: "✓ Sur la liste",
  added: "✓ Sur la liste",
  cart: "Dans le panier",
};

/** The text that the control shows. */
export function controlText(state: ControlState): string {
  return TEXTS[state];
}

/**
 * The accessible name of the control, for the item as /liste names it. It
 * starts with the text that the control shows, so voice control finds it.
 */
export function controlName(state: ControlState, name: string): string {
  const text = controlText(state);
  switch (state) {
    case "absent":
      return `${text} ${name} à la liste`;
    case "listed":
      return `${text} : ${name}. Ajouter cette recette`;
    case "added":
      return `${text} : ${name}`;
    case "cart":
      return `${text} : ${name}. Remettre sur la liste`;
  }
}
