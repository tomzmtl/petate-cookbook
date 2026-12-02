const MIN_WORDS = 5;
const MIN_LENGTH = 25;
/** Longer submissions are refused at sign-in without being hashed. */
export const MAX_PASSPHRASE_LENGTH = 1024;

/**
 * The owner's passphrase must have at least 5 words and 25 characters.
 * Words are separated by spaces or hyphens; repeated separators and padding
 * don't count towards the length.
 */
export function isStrongPassphrase(passphrase: string): boolean {
  return passphraseProblem(passphrase) === null;
}

/**
 * Why a passphrase is refused, as counts only (never the text itself), or
 * null when it's strong enough.
 */
export function passphraseProblem(passphrase: string): string | null {
  const words = passphrase.split(/[\s-]+/).filter(Boolean);
  const length = words.join(" ").length;
  const problems: string[] = [];
  if (words.length < MIN_WORDS) {
    const found = words.length === 1 ? "1 word" : `${words.length} words`;
    problems.push(
      `${found} found, at least ${MIN_WORDS} needed (words are separated by spaces or hyphens).`,
    );
  }
  if (length < MIN_LENGTH) {
    problems.push(`${length} characters found, at least ${MIN_LENGTH} needed.`);
  }
  if (passphrase.length > MAX_PASSPHRASE_LENGTH) {
    problems.push(
      `${passphrase.length} characters found, at most ${MAX_PASSPHRASE_LENGTH} allowed.`,
    );
  }
  return problems.length === 0 ? null : problems.join(" ");
}
