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
