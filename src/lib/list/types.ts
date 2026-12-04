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
}

/** A catalog product as the list's search needs it. */
export interface CatalogItem {
  id: string;
  name: string;
  variants: { id: string; name: string }[];
}

/** The whole list in display order, and the catalog, alphabetical. */
export interface ListState {
  entries: ListEntry[];
  catalog: CatalogItem[];
}
