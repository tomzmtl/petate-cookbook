// Search rules shared by the server and the browser: the inventaire page
// renders with them, and its live filter re-applies them on each keystroke,
// so the two can't disagree. No server-only imports here.
import { nameKey, namesClash, validateName } from "./normalize";

export interface Searchable {
  name: string;
  variants: string[];
}

/**
 * Whether every word of the query appears, ignoring accents and capitals, in
 * the product's name or in one of its variants. "olives kal" matches Olives
 * (variant kalamata). An empty query matches everything.
 */
export function matchesQuery(query: string, product: Searchable): boolean {
  const words = nameKey(query).split(" ").filter(Boolean);
  const keys = [product.name, ...product.variants].map(nameKey);
  return words.every((word) => keys.some((key) => key.includes(word)));
}

/**
 * Whether to offer "Créer « query »": the server would accept the query as a
 * name (see validateName) and no existing product would make it a duplicate
 * (see namesClash).
 */
export function canCreate(query: string, existingNames: string[]): boolean {
  if (validateName(query) !== null) return false;
  return !existingNames.some((name) => namesClash(query, name));
}
