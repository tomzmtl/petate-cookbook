// Name rules shared by the server and the browser (the inventaire's live
// filter imports this file), so nothing here may import server-only code.

export const MAX_NAME_LENGTH = 80;

export type NameProblem = "empty" | "too-long";

// Invisible format characters that come along with pasted text (zero-width
// space, byte-order mark, soft hyphen…), except the joiner that holds emoji
// sequences together. Left in, they'd make two names that look the same.
const INVISIBLE = /(?!\u200d)\p{Cf}/gu;

/**
 * A name as stored: composed accents, no invisible characters, trimmed,
 * inner whitespace collapsed.
 */
export function cleanName(name: string): string {
  return name
    .normalize("NFC")
    .replace(INVISIBLE, "")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * The key a name is unique by: no capitals, the curly apostrophe (what an
 * iPhone types) the same as a straight one, spacing collapsed, but accents
 * kept, so "Pâte" and "Pâté" are two names.
 */
export function uniqueKey(name: string): string {
  return name
    .normalize("NFC")
    .replace(INVISIBLE, "")
    .toLowerCase()
    .replace(/[‘’]/g, "'")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * The key searches match and lists sort by: uniqueKey without accents and
 * with ligatures spelled out. "Crème", "creme" and " CRÈME " all give
 * "creme"; "Œufs" gives "oeufs".
 */
export function nameKey(name: string): string {
  return uniqueKey(name)
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .replace(/œ/g, "oe")
    .replace(/æ/g, "ae");
}

/** Whether the text has an accent or a ligature, i.e. it was typed on purpose. */
export function hasAccents(name: string): boolean {
  return uniqueKey(name) !== nameKey(name);
}

/**
 * Whether a new name would duplicate an existing one: the same ignoring
 * capitals, or, when typed without accents, the same ignoring accents too.
 * A typed accent is deliberate ("Pâté" next to "Pâte"); a missing one may be
 * the phone keyboard ("creme" is "Crème").
 */
export function namesClash(typed: string, existing: string): boolean {
  if (uniqueKey(typed) === uniqueKey(existing)) return true;
  return !hasAccents(typed) && nameKey(typed) === nameKey(existing);
}

/** The catalog's order: by name without accents or capitals, as on the server. */
export function compareNames(a: string, b: string): number {
  const [ka, kb] = [nameKey(a), nameKey(b)];
  if (ka !== kb) return ka < kb ? -1 : 1;
  const [ua, ub] = [uniqueKey(a), uniqueKey(b)];
  return ua < ub ? -1 : ua > ub ? 1 : 0;
}

/** Why a name can't be stored, or null if it can. Length counts characters. */
export function validateName(name: string): NameProblem | null {
  const cleaned = cleanName(name);
  if (cleaned === "") return "empty";
  if ([...cleaned].length > MAX_NAME_LENGTH) return "too-long";
  return null;
}
