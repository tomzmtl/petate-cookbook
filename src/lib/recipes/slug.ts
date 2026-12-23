// Shared by the server and, later, the browser: nothing here may import
// server-only code.

const MAX_SLUG_LENGTH = 80;
const SLUG = /^[a-z0-9]+(-[a-z0-9]+)*$/;

/**
 * Whether the text can be the address of a recipe (/recettes/<slug>):
 * small letters without accents and digits, with single hyphens between them.
 * The access rules use it too, so a wider form makes more addresses public.
 */
export function isSlug(text: string): boolean {
  return text.length <= MAX_SLUG_LENGTH && SLUG.test(text);
}
