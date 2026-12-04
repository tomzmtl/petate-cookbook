// Search rules shared by the server and the browser: the inventaire page
// renders with them, and its live filter re-applies them on each keystroke,
// so the two can't disagree. No server-only imports here.
import { nameKey, namesClash, validateName } from "./normalize";

export interface Searchable {
  name: string;
  variants: string[];
}

/**
 * The most of a query the inventaire reads, in characters. Bounds the work
 * one request can cause, and what the page repeats in each row's link. The
 * field's maxlength counts UTF-16 units, so an emoji counts twice there: the
 * browser stops sooner than the server, never later.
 */
export const MAX_QUERY_LENGTH = 200;

/** The query cut to MAX_QUERY_LENGTH characters (code points). */
export function limitQuery(query: string): string {
  // Never more code points than UTF-16 units: a short query is left as is.
  if (query.length <= MAX_QUERY_LENGTH) return query;
  const characters = [...query];
  return characters.length <= MAX_QUERY_LENGTH
    ? query
    : characters.slice(0, MAX_QUERY_LENGTH).join("");
}

/** The query's words, without accents or capitals: computed once per query. */
export function queryWords(query: string): string[] {
  return nameKey(query).split(" ").filter(Boolean);
}

/** What a product is searched by: computed once per product. */
export function searchKeys(product: Searchable): string[] {
  return [product.name, ...product.variants].map(nameKey);
}

/** Whether every word appears in one of the keys. No words match anything. */
export function matchesWords(words: string[], keys: string[]): boolean {
  return words.every((word) => keys.some((key) => key.includes(word)));
}

/**
 * Whether every word of the query appears, ignoring accents and capitals, in
 * the product's name or in one of its variants. "olives kal" matches Olives
 * (variant kalamata). An empty query matches everything. To match many
 * products, use queryWords and searchKeys once each, then matchesWords.
 */
export function matchesQuery(query: string, product: Searchable): boolean {
  return matchesWords(queryWords(query), searchKeys(product));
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
