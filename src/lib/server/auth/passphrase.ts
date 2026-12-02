const MIN_WORDS = 5;
const MIN_LENGTH = 25;

/**
 * The owner's passphrase must have at least 5 words and 25 characters.
 * Words are separated by spaces or hyphens; repeated separators and padding
 * don't count towards the length.
 */
export function isStrongPassphrase(passphrase: string): boolean {
  const words = passphrase.split(/[\s-]+/).filter(Boolean);
  return words.length >= MIN_WORDS && words.join(" ").length >= MIN_LENGTH;
}
