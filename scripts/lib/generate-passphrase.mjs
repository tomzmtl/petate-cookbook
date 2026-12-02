/**
 * The words of a list file: one per line, `#` comments and blank lines ignored.
 *
 * @param {string} text
 * @returns {string[]}
 */
export function parseWordList(text) {
  return text
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line !== "" && !line.startsWith("#"));
}

/**
 * `count` words picked independently and uniformly, joined by spaces. Draws
 * again while `accept` refuses the result. `randomInt(max)` must return a
 * uniform integer in [0, max) from a cryptographic source (node:crypto's
 * randomInt).
 *
 * @param {string[]} words
 * @param {number} count
 * @param {(max: number) => number} randomInt
 * @param {(passphrase: string) => boolean} [accept]
 * @returns {string}
 */
export function generatePassphrase(
  words,
  count,
  randomInt,
  accept = () => true,
) {
  for (;;) {
    const passphrase = Array.from(
      { length: count },
      () => words[randomInt(words.length)],
    ).join(" ");
    if (accept(passphrase)) return passphrase;
  }
}
