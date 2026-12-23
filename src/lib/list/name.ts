// Shared by the server and the browser: no server imports.

/** How the list names a thing to buy: "Olives · kalamata", or "Olives". */
export function itemName(
  productName: string,
  variantName: string | null,
): string {
  return variantName ? `${productName} · ${variantName}` : productName;
}
