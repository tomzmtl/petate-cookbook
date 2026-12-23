import { describe, expect, it } from "vitest";
import {
  choiceKey,
  exactProduct,
  indexOfChoice,
  itemChoices,
  searchable,
  withoutProduct,
  withoutVariant,
  withProduct,
  withVariant,
} from "../../src/lib/recipes/item-choices";
import type { CatalogProduct } from "../../src/lib/recipes/types";

const product = (name: string, variants: string[] = []): CatalogProduct => ({
  id: `id-${name}`,
  name,
  variants: variants.map((one) => ({ id: `id-${name}-${one}`, name: one })),
});
const names = (catalog: CatalogProduct[]) => catalog.map(({ name }) => name);

const olives = product("Olives", ["vertes", "kalamata"]);
const catalog = [product("Crème"), product("Huile d’olive"), olives];

/** The choices as short texts, in order. */
function shown(query: string, from = catalog) {
  return itemChoices(query, searchable(from)).map((choice) => {
    if (choice.kind === "create") return `+ ${choice.name}`;
    if (choice.kind === "product") return choice.product.name;
    return `${choice.product.name} · ${choice.variant.name}`;
  });
}

describe("itemChoices", () => {
  it("gives each product, then its variants, then the creation", () => {
    expect(shown("olive")).toEqual([
      "Huile d’olive",
      "Olives",
      "Olives · vertes",
      "Olives · kalamata",
      "+ olive",
    ]);
  });

  it("finds a product by its variant, and shows all its variants", () => {
    expect(shown("olives KAL")).toEqual([
      "Olives",
      "Olives · vertes",
      "Olives · kalamata",
      "+ olives KAL",
    ]);
  });

  it("offers no creation of a name that exists", () => {
    expect(shown("creme")).toEqual(["Crème"]);
  });

  it("offers the creation with the clean name", () => {
    expect(shown("  Riz   rond ")).toEqual(["+ Riz rond"]);
  });

  it.each(["", "   ", "\u200b"])("gives no choice for %j", (query) => {
    expect(shown(query)).toEqual([]);
  });

  it("offers no creation of a name that is too long", () => {
    expect(shown("a".repeat(81))).toEqual([]);
  });

  it("gives at most 10 products, and still the creation", () => {
    const many = Array.from({ length: 12 }, (_, i) =>
      product(`Riz ${i}`, ["blanc"]),
    );

    const choices = itemChoices("riz", searchable(many));

    expect(choices.filter(({ kind }) => kind === "product")).toHaveLength(10);
    expect(choices.filter(({ kind }) => kind === "variant")).toHaveLength(10);
    expect(choices.at(-1)).toEqual({ kind: "create", name: "riz" });
  });
});

describe("the selected choice", () => {
  const choices = (from: CatalogProduct[], query = "olive") =>
    itemChoices(query, searchable(from));
  const before = choices(catalog);

  it("is found by its key, and nothing is selected at first", () => {
    before.forEach((choice, index) =>
      expect(indexOfChoice(before, choiceKey(choice))).toBe(index),
    );
    expect(indexOfChoice(before, null)).toBeNull();
  });

  it("stays the same item when another product comes before it", () => {
    const after = choices(withProduct(catalog, product("Ail en olive")));

    for (const choice of before) {
      const index = indexOfChoice(after, choiceKey(choice));
      expect(after[index!]).toEqual(choice);
    }
  });

  it("goes away with its item", () => {
    const [, , vertes] = before;
    const noVariant = choices(withoutVariant(catalog, "id-Olives-vertes"));
    expect(indexOfChoice(noVariant, choiceKey(vertes))).toBeNull();
    const noProduct = choices(withoutProduct(catalog, olives.id));
    expect(indexOfChoice(noProduct, choiceKey(vertes))).toBeNull();
  });
});

describe("exactProduct", () => {
  it.each([
    ["Pate", ["Pâte", "Pate"], "Pate"], // the same spelling wins
    ["pate", ["Pâte", "Pate"], "Pate"],
    ["creme", ["Crème"], "Crème"],
    ["  CRÈME ", ["Crème"], "Crème"],
    ["Huile d'olive", ["Huile d’olive"], "Huile d’olive"],
    ["Pâte", ["Pâte", "Pâté"], "Pâte"],
    ["pate", ["Pâte", "Pâté"], null], // two products match
    ["pâte", ["Pate"], null], // a typed accent is on purpose
    ["Crèm", ["Crème"], null],
    ["", ["Crème"], null],
  ])("%j with the products %j gives %j", (text, existing, found) => {
    const from = existing.map((name) => product(name));
    expect(exactProduct(text, from)?.name ?? null).toBe(found);
  });
});

describe("the changes of the catalog", () => {
  it("adds a product in the order of the names", () => {
    const next = withProduct(catalog, product("Épices"));

    expect(names(next)).toEqual(["Crème", "Épices", "Huile d’olive", "Olives"]);
    expect(names(catalog)).toHaveLength(3);
  });

  it("replaces the product with the same id", () => {
    const renamed = { ...olives, name: "Ail" };

    expect(withProduct(catalog, renamed)).toEqual([
      renamed,
      catalog[0],
      catalog[1],
    ]);
  });

  it("adds a variant at the end of its product, or replaces it", () => {
    const noires = { id: "v-noires", name: "noires" };
    const added = withVariant(catalog, olives.id, noires);
    expect(added[2].variants.map(({ name }) => name)).toEqual([
      "vertes",
      "kalamata",
      "noires",
    ]);
    expect(added[0]).toBe(catalog[0]);

    const again = withVariant(added, olives.id, { ...noires, name: "Noires" });
    expect(again[2].variants.map(({ name }) => name)).toEqual([
      "vertes",
      "kalamata",
      "Noires",
    ]);
  });

  it("removes a product, or a variant, by its id", () => {
    expect(names(withoutProduct(catalog, olives.id))).toEqual([
      "Crème",
      "Huile d’olive",
    ]);
    const [, , left] = withoutVariant(catalog, "id-Olives-vertes");
    expect(left.variants.map(({ name }) => name)).toEqual(["kalamata"]);
    expect(withoutProduct(catalog, "inconnu")).toEqual(catalog);
    expect(withoutVariant(catalog, "inconnue")).toEqual(catalog);
  });
});
