// Name rules shared by the server and the browser (the inventaire's live
// filter imports this file), so nothing here may import server-only code.

export const MAX_NAME_LENGTH = 80;

export type NameProblem = "empty" | "too-long";

/** A name as stored: composed accents, trimmed, inner whitespace collapsed. */
export function cleanName(name: string): string {
  return name.normalize("NFC").replace(/\s+/g, " ").trim();
}

/**
 * The key that decides whether two names are the same, and what a search
 * matches: no accents, no capitals, ligatures spelled out, and the curly
 * apostrophe (what an iPhone types) the same as a straight one.
 * "Crème", "creme" and " CRÈME " all give "creme"; "Œufs" gives "oeufs".
 */
export function nameKey(name: string): string {
  return name
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/œ/g, "oe")
    .replace(/æ/g, "ae")
    .replace(/[‘’]/g, "'")
    .replace(/\s+/g, " ")
    .trim();
}

/** Why a name can't be stored, or null if it can. Length counts characters. */
export function validateName(name: string): NameProblem | null {
  const cleaned = cleanName(name);
  if (cleaned === "") return "empty";
  if ([...cleaned].length > MAX_NAME_LENGTH) return "too-long";
  return null;
}
