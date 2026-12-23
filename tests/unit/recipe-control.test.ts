import { describe, expect, it } from "vitest";
import { itemName } from "../../src/lib/list/name";
import type { ListEntry } from "../../src/lib/list/types";
import {
  controlName,
  controlState,
  controlText,
  type ControlState,
} from "../../src/lib/recipes/control";

const RECIPE = "recipe-1";

function entry(values: Partial<ListEntry> = {}): ListEntry {
  return {
    id: "entry-1",
    productId: "olives",
    productName: "Olives",
    variantId: null,
    variantName: null,
    inCart: false,
    position: "a0",
    recipes: [],
    ...values,
  };
}

const THIS = { id: RECIPE, name: "Salade grecque" };
const OTHER = { id: "recipe-2", name: "Pizza maison" };

describe("itemName", () => {
  it("gives the product with its variant", () => {
    expect(itemName("Olives", "kalamata")).toBe("Olives · kalamata");
  });

  it("gives the product alone without a variant", () => {
    expect(itemName("Olives", null)).toBe("Olives");
  });
});

describe("controlState", () => {
  it.each<[string, ListEntry[], ControlState]>([
    ["nothing on the list", [], "absent"],
    ["another product", [entry({ productId: "lait" })], "absent"],
    ["another variant", [entry({ variantId: "vertes" })], "absent"],
    ["only the plain product", [entry()], "absent"],
    ["the pair, added by hand", [entry({ variantId: "kalamata" })], "listed"],
    [
      "the pair, added by another recipe",
      [entry({ variantId: "kalamata", recipes: [OTHER] })],
      "listed",
    ],
    [
      "the pair, added by this recipe too",
      [entry({ variantId: "kalamata", recipes: [OTHER, THIS] })],
      "added",
    ],
    [
      "the pair in the cart",
      [entry({ variantId: "kalamata", inCart: true })],
      "cart",
    ],
    [
      "the pair in the cart, added by this recipe",
      [entry({ variantId: "kalamata", inCart: true, recipes: [THIS] })],
      "cart",
    ],
    [
      "the pair after another variant",
      [
        entry({ variantId: "vertes", recipes: [THIS] }),
        entry({ id: "entry-2", variantId: "kalamata" }),
      ],
      "listed",
    ],
  ])("with %s", (_, entries, state) => {
    expect(controlState(entries, "olives", "kalamata", RECIPE)).toBe(state);
  });

  it("does not take a variant for the plain product", () => {
    const entries = [entry({ variantId: "kalamata", recipes: [THIS] })];
    expect(controlState(entries, "olives", null, RECIPE)).toBe("absent");
  });

  it("finds the plain product", () => {
    expect(controlState([entry()], "olives", null, RECIPE)).toBe("listed");
  });
});

describe("the texts of a control", () => {
  it.each<[ControlState, string, string]>([
    ["absent", "Ajouter", "Ajouter Olives · kalamata à la liste"],
    [
      "listed",
      "✓ Sur la liste",
      "✓ Sur la liste : Olives · kalamata. Ajouter cette recette",
    ],
    ["added", "✓ Sur la liste", "✓ Sur la liste : Olives · kalamata"],
    [
      "cart",
      "Dans le panier",
      "Dans le panier : Olives · kalamata. Remettre sur la liste",
    ],
  ])("for %s", (state, text, name) => {
    expect(controlText(state)).toBe(text);
    expect(controlName(state, "Olives · kalamata")).toBe(name);
    // Voice control finds a button by the text that it shows.
    expect(name.startsWith(text)).toBe(true);
  });
});
