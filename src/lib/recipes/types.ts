// Shared by the server and the browser: no server imports.
import type { Quantity } from "./display.ts";

/** One ingredient line. It has a product, a label, or both. */
export interface RecipeLine extends Quantity {
  productId: string | null;
  productName: string | null;
  variantId: string | null;
  variantName: string | null;
  label: string | null;
  note: string | null;
}

/** A catalog product as the recipe editor needs it. */
export interface CatalogProduct {
  id: string;
  name: string;
  /** In the catalog's order. */
  variants: { id: string; name: string }[];
}

/** What the page of the recipe editor starts from. */
export interface EditorProps {
  recipe: {
    id: string;
    /** Null for a new recipe, which is not stored yet. */
    version: number | null;
    name: string;
    slug: string;
    draft: boolean;
    steps: string[];
    lines: RecipeLine[];
  };
  /** Alphabetical. */
  catalog: CatalogProduct[];
  /** The free unit words that recipes use. */
  unitWords: string[];
}
