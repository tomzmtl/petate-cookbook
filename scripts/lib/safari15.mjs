// What Safari 15, on the kitchen iPad, can't read in the built files.

import { transformSync } from "esbuild";

/**
 * The `@media` rules with a range such as `(width>=1000px)`: Safari 15 ignores
 * such a rule and all it contains. `text` is CSS, or a script that holds CSS
 * in a string, so a rule ends at a quote too.
 *
 * @param {string} text
 * @returns {string[]} the rules, without their content
 */
export function newMediaQueries(text) {
  const rules = text.match(/@media\b[^{};"'`]*(?=\{)/gi) ?? [];
  return rules.filter((rule) => /[<>]/.test(rule)).map((rule) => rule.trim());
}

/**
 * Whether a script has syntax that Safari 15 doesn't know: esbuild then writes
 * it in another way for Safari 15 than for the newest browsers, or can't write
 * it at all. `\p{…}` in a regular expression is permitted: Safari has it since
 * 11.1, but esbuild doesn't know that.
 *
 * @param {string} code
 * @returns {boolean}
 */
export function hasNewSyntax(code) {
  /** @param {import("esbuild").TransformOptions} options */
  const write = (options) =>
    transformSync(code, {
      minify: true,
      legalComments: "none",
      logLevel: "silent",
      ...options,
    }).code;
  try {
    const forSafari15 = write({
      target: "safari15",
      supported: { "regexp-unicode-property-escapes": true },
    });
    return forSafari15 !== write({ target: "esnext" });
  } catch {
    return true;
  }
}
