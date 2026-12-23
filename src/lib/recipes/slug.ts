// Shared by the server and the browser: nothing here may import server-only
// code. Node scripts import it too, so its imports end in `.ts`.
import { nameKey } from "../normalize.ts";

export const MAX_SLUG_LENGTH = 80;
const SLUG = /^[a-z0-9]+(-[a-z0-9]+)*$/;

/**
 * Whether the text can be the address of a recipe (/recettes/<slug>):
 * small letters without accents and digits, with single hyphens between them.
 * The access rules use it too, so a wider form makes more addresses public.
 */
export function isSlug(text: string): boolean {
  return text.length <= MAX_SLUG_LENGTH && SLUG.test(text);
}

/**
 * The address that a recipe gets from its name (spec/SPEC-recipe-editor.md,
 * "Address"): "Œufs & crème" gives "oeufs-creme". Empty for a name with no
 * letter from a to z and no digit; if not, isSlug accepts it.
 */
export function slugFromName(name: string): string {
  return nameKey(name)
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, MAX_SLUG_LENGTH)
    .replace(/-$/, "");
}
