// The shapes the shopping list's API answers with and the page is hydrated
// with. Shared by server and browser: no server imports.

/** One thing to buy: a product, with one of its variants or none. */
export interface ListEntry {
  id: string;
  productId: string;
  productName: string;
  variantId: string | null;
  variantName: string | null;
  inCart: boolean;
  /**
   * The product's place in the store order (a key that sorts as a string),
   * so the phone can put an entry back in its place before the server says.
   */
  position: string;
  /**
   * The recipes that added it, the first one first. Empty when the owner
   * added it on /liste.
   */
  recipes: { id: string; name: string }[];
}

/** A catalog product as the list's search needs it. */
export interface CatalogItem {
  id: string;
  name: string;
  /** The store order key, as on ListEntry. */
  position: string;
  /** In the catalog's order. */
  variants: { id: string; name: string }[];
}

/** The whole list in display order, and the catalog, alphabetical. */
export interface ListState {
  entries: ListEntry[];
  catalog: CatalogItem[];
}
