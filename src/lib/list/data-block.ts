// The page data the shopping list is hydrated with travels in a
// <script type="application/json"> block: the browser never runs it, so the
// CSP has nothing to allow. Everything that goes into that block goes through
// writeDataBlock (spec boundary): a product name is typed by hand and must
// never be able to close the block. Shared by server and browser.

const ESCAPES: Record<string, string> = {
  "<": "\\u003c",
  ">": "\\u003e",
  "&": "\\u0026",
  "\u2028": "\\u2028",
  "\u2029": "\\u2029",
};

/**
 * JSON for the data block. `<`, `>` and `&` are written as \u escapes, so
 * no `</script>` or `<!--` can appear in it, and so are U+2028 and U+2029.
 * JSON.parse reads the escapes back as the original characters.
 */
export function writeDataBlock(value: unknown): string {
  return JSON.stringify(value).replace(
    /[<>&\u2028\u2029]/g,
    (character) => ESCAPES[character],
  );
}

/** The value a data block holds (its text content). */
export function readDataBlock<T>(text: string): T {
  return JSON.parse(text) as T;
}
