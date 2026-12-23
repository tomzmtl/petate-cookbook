// The search of an ingredient row, and the catalog that the editor keeps
// (spec/SPEC-recipe-editor.md, "Ingredient row"). Shared code: no server
// imports.
import { cleanName, compareNames, namesClash, uniqueKey } from "../normalize";
import { canCreate, matchesWords, queryWords, searchKeys } from "../search";
import type { CatalogProduct } from "./types";

const MAX_PRODUCTS = 10;

type Variant = CatalogProduct["variants"][number];

/** A product with what it is searched by. */
export interface SearchItem {
  product: CatalogProduct;
  keys: string[];
}

export type ItemChoice =
  | { kind: "product"; product: CatalogProduct }
  | { kind: "variant"; product: CatalogProduct; variant: Variant }
  /** "Créer le produit « … »". */
  | { kind: "create"; name: string };

/** To compute one time for each catalog, not on every keystroke. */
export function searchable(catalog: CatalogProduct[]): SearchItem[] {
  return catalog.map((product) => ({
    product,
    keys: searchKeys({
      name: product.name,
      variants: product.variants.map(({ name }) => name),
    }),
  }));
}

/** All choices in the order of the screen, which the arrow keys follow. */
export function itemChoices(query: string, items: SearchItem[]): ItemChoice[] {
  const words = queryWords(query);
  if (words.length === 0) return [];

  const choices: ItemChoice[] = [];
  let products = 0;
  for (const { product, keys } of items) {
    if (products === MAX_PRODUCTS) break;
    if (!matchesWords(words, keys)) continue;
    products++;
    choices.push({ kind: "product", product });
    for (const variant of product.variants) {
      choices.push({ kind: "variant", product, variant });
    }
  }

  const names = items.map(({ product }) => product.name);
  if (canCreate(query, names)) {
    choices.push({ kind: "create", name: cleanName(query) });
  }
  return choices;
}

/** Names a choice, also after the catalog changed. */
export function choiceKey(choice: ItemChoice): string {
  if (choice.kind === "create") return "create";
  return choice.kind === "variant" ? choice.variant.id : choice.product.id;
}

/**
 * The place of the choice that the owner selected, or null. A creation in
 * another row, or a deletion, moves the choices: Enter must still take the same
 * item, or none if it is gone.
 */
export function indexOfChoice(
  choices: ItemChoice[],
  selected: string | null,
): number | null {
  const index = choices.findIndex((choice) => choiceKey(choice) === selected);
  return index === -1 ? null : index;
}

/**
 * The product that a text names with no choice of the owner: the one with the
 * same spelling first; if there is none, the only one that a new product with
 * this name would duplicate. "pate" names neither "Pâte" nor "Pâté".
 */
export function exactProduct(
  text: string,
  catalog: CatalogProduct[],
): CatalogProduct | null {
  const key = uniqueKey(text);
  const same = catalog.find(({ name }) => uniqueKey(name) === key);
  if (same) return same;
  const clashes = catalog.filter(({ name }) => namesClash(text, name));
  return clashes.length === 1 ? clashes[0] : null;
}

/** Adds the product, or replaces the one with the same id. */
export function withProduct(
  catalog: CatalogProduct[],
  product: CatalogProduct,
): CatalogProduct[] {
  return [...withoutProduct(catalog, product.id), product].sort((a, b) =>
    compareNames(a.name, b.name),
  );
}

export function withoutProduct(
  catalog: CatalogProduct[],
  id: string,
): CatalogProduct[] {
  return catalog.filter((product) => product.id !== id);
}

/** Adds the variant at the end, or replaces the one with the same id. */
export function withVariant(
  catalog: CatalogProduct[],
  productId: string,
  variant: Variant,
): CatalogProduct[] {
  return catalog.map((product) => {
    if (product.id !== productId) return product;
    const { variants } = product;
    return {
      ...product,
      variants: variants.some(({ id }) => id === variant.id)
        ? variants.map((one) => (one.id === variant.id ? variant : one))
        : [...variants, variant],
    };
  });
}

export function withoutVariant(
  catalog: CatalogProduct[],
  id: string,
): CatalogProduct[] {
  return catalog.map((product) =>
    product.variants.some((variant) => variant.id === id)
      ? {
          ...product,
          variants: product.variants.filter((variant) => variant.id !== id),
        }
      : product,
  );
}
