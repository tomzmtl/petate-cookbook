// How a cook reads a quantity (spec/SPEC-recipes.md, "Display of an
// ingredient line"). The rules exist only here: the ×2 button exchanges two
// texts that the server made.
import { MEASURES, type Measure } from "./units.ts";

export interface Quantity {
  quantity: number | null;
  /** The code of a fixed measure, or null. */
  unit: string | null;
  /** A free word in the singular, or null. */
  unitWord: string | null;
}

const FRACTIONS = [
  { value: 0, text: "" },
  { value: 1 / 8, text: "⅛" },
  { value: 1 / 4, text: "¼" },
  { value: 1 / 3, text: "⅓" },
  { value: 1 / 2, text: "½" },
  { value: 2 / 3, text: "⅔" },
  { value: 3 / 4, text: "¾" },
];

// "At most 0.01", with room for floating point: 0.135 - 0.125 is a little
// more than 0.01. No two matches are close enough for a number to have both.
const TOLERANCE = 0.01 + 1e-9;

/** The number that a line shows. The plural follows `value`. */
interface ShownNumber {
  value: number;
  text: string;
}

/** The number of a line without its unit, as the recipe page shows it. */
export function numberText(quantity: number, unit: string | null): string {
  return shownNumber(quantity, measureOf(unit)).text;
}

/**
 * The number with its unit: "3 gousses", "1 ½ tasse", "2". With factor 2, the
 * stored number is doubled first. Null for a line with no quantity.
 */
export function quantityText(
  { quantity, unit, unitWord }: Quantity,
  factor: 1 | 2,
): string | null {
  if (quantity === null) return null;
  const measure = measureOf(unit);
  const shown = shownNumber(quantity * factor, measure);
  // As in French, the plural starts at 2: "1 ½ tasse".
  const plural = shown.value >= 2;

  let word: string | null;
  if (measure) word = plural ? measure.plural : measure.singular;
  else if (unitWord) word = plural ? pluralWord(unitWord) : unitWord;
  else word = unit; // an unknown code, as it is, or no unit

  return word ? `${shown.text} ${word}` : shown.text;
}

/** Undefined for no unit, and for an unknown code. */
function measureOf(unit: string | null): Measure | undefined {
  return MEASURES.find(({ code }) => code === unit);
}

function shownNumber(
  amount: number,
  measure: Measure | undefined,
): ShownNumber {
  if (measure?.decimals) return decimal(amount);
  return fraction(amount) ?? decimal(amount);
}

/** At most two decimals, with a comma: "1,5", "1500". */
function decimal(amount: number): ShownNumber {
  // The small addition rounds 1.005 up: floating point holds a little less.
  const value = Math.round(amount * 100 + 1e-6) / 100;
  return { value, text: String(value).replace(".", ",") };
}

/** "½", "1 ½" or "2", or null if the amount is not close to one of them. */
function fraction(amount: number): ShownNumber | null {
  const below = Math.floor(amount);
  for (const whole of [below, below + 1]) {
    for (const { value: part, text } of FRACTIONS) {
      const value = whole + part;
      // 0 is never a match: a line must not show "0".
      if (value === 0 || Math.abs(amount - value) > TOLERANCE) continue;
      const texts = [whole > 0 ? String(whole) : "", text];
      return { value, text: texts.filter(Boolean).join(" ") };
    }
  }
  return null;
}

const LINKING_WORD = /^(?:(?:de|du|des|à|au|aux|en)$|d['’])/i;

/**
 * The plural of a free word, by simple rules: "petite boîte" gives "petites
 * boîtes". Nothing changes from the first linking word ("gousse d’ail") or
 * parenthesis ("boîte(s)"). An unusual word can get a wrong plural.
 */
export function pluralWord(word: string): string {
  const parenthesis = word.indexOf("(");
  const end = parenthesis === -1 ? word.length : parenthesis;

  const words = word.slice(0, end).split(" ");
  const linking = words.findIndex((one) => LINKING_WORD.test(one));
  const changed = linking === -1 ? words.length : linking;
  return (
    words
      .map((one, index) => (index < changed ? pluralOfOne(one) : one))
      .join(" ") + word.slice(end)
  );
}

function pluralOfOne(word: string): string {
  if (word === "" || /[sxz]$/i.test(word)) return word;
  if (/(?:au|eu)$/i.test(word)) return `${word}x`;
  if (/al$/i.test(word)) return `${word.slice(0, -1)}ux`;
  return `${word}s`;
}
