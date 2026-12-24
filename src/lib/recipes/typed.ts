// Reads what the owner types or pastes in the recipe editor
// (spec/SPEC-recipe-editor.md, "Ingredient row" and "Steps"). Shared code: no
// server imports.
import { cleanName, nameKey } from "../normalize.ts";
import { MAX_QUANTITY, MIN_QUANTITY } from "./rules.ts";
import { MEASURES } from "./units.ts";

const DECIMAL = /^\d+(?:[.,]\d+)?$/;
const FRACTION = /^(?:(\d+) )?(\d+)\/(\d+)$/;
const FRACTION_CHARACTER = /^(?:(\d+) ?)?([⅛¼⅓½⅔¾])$/;

const CHARACTER_VALUES: Record<string, number> = {
  "⅛": 1 / 8,
  "¼": 1 / 4,
  "⅓": 1 / 3,
  "½": 1 / 2,
  "⅔": 2 / 3,
  "¾": 3 / 4,
};

/** null: an empty field. undefined: not a quantity. */
export function readQuantity(text: string): number | null | undefined {
  const cleaned = cleanName(text);
  if (cleaned === "") return null;
  const value = numberOf(cleaned);
  // NaN ("0/0") is in no range.
  return value >= MIN_QUANTITY && value <= MAX_QUANTITY ? value : undefined;
}

/** NaN for a text that has none of the accepted forms. */
function numberOf(text: string): number {
  if (DECIMAL.test(text)) return Number(text.replace(",", "."));

  const fraction = FRACTION.exec(text);
  if (fraction) {
    const [, whole = "0", top, bottom] = fraction;
    return Number(whole) + Number(top) / Number(bottom);
  }

  const character = FRACTION_CHARACTER.exec(text);
  if (character) {
    const [, whole = "0", part] = character;
    return Number(whole) + CHARACTER_VALUES[part];
  }
  return NaN;
}

/** An empty text gives two nulls. */
export function readUnit(text: string): {
  unit: string | null;
  unitWord: string | null;
} {
  const key = unitKey(text);
  const measure = MEASURES.find(({ code, singular, plural, alias = code }) =>
    [code, singular, plural, alias].some((one) => unitKey(one) === key),
  );
  if (measure) return { unit: measure.code, unitWord: null };
  return { unit: null, unitWord: cleanName(text) || null };
}

/** Ignores capitals, accents, points and spaces: "c.à thé" is "C. a the". */
function unitKey(text: string): string {
  return nameKey(text).replace(/[. ]/g, "");
}

/**
 * The steps that replace one step after a paste, and the caret in the last
 * one. Null: nothing to paste. `start` and `end` are the selection in `value`.
 */
export function pasteSteps(
  value: string,
  start: number,
  end: number,
  pasted: string,
): { steps: string[]; caret: number } | null {
  const steps = pasted
    .split(/\r\n|[\r\n\u2028\u2029]/)
    .filter((line) => line.trim() !== "");
  if (steps.length === 0) return null;

  steps[0] = value.slice(0, start) + steps[0];
  const last = steps.length - 1;
  const caret = steps[last].length;
  steps[last] += value.slice(end);
  return { steps, caret };
}
