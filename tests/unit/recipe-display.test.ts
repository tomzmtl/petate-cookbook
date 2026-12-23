import { describe, expect, it } from "vitest";
import {
  numberText,
  pluralWord,
  quantityText,
} from "../../src/lib/recipes/display";

/** A quantity with a fixed measure. */
const measured = (quantity: number, unit: string, factor: 1 | 2 = 1) =>
  quantityText({ quantity, unit, unitWord: null }, factor);

/** A quantity with a free word. */
const counted = (quantity: number, unitWord: string, factor: 1 | 2 = 1) =>
  quantityText({ quantity, unit: null, unitWord }, factor);

/** A quantity with no unit. */
const plain = (quantity: number, factor: 1 | 2 = 1) =>
  quantityText({ quantity, unit: null, unitWord: null }, factor);

describe("quantityText", () => {
  it.each([1, 2] as const)("gives null with no quantity, at ×%s", (factor) => {
    const line = { quantity: null, unit: null, unitWord: null };
    expect(quantityText(line, factor)).toBeNull();
  });

  it.each([
    [1.5, "kg", "1,5 kg"],
    [450, "ml", "450 ml"],
    [1500, "g", "1500 g"],
    [2, "l", "2 l"],
    [1 / 3, "kg", "0,33 kg"],
    [0.5, "l", "0,5 l"],
    [0.99, "g", "0,99 g"],
    [1.005, "kg", "1,01 kg"],
    [0.01, "g", "0,01 g"],
  ])("shows %s %s in decimals: %s", (quantity, unit, text) => {
    expect(measured(quantity, unit)).toBe(text);
  });

  it.each([
    [1 / 8, "⅛"],
    [1 / 4, "¼"],
    [1 / 3, "⅓"],
    [1 / 2, "½"],
    [2 / 3, "⅔"],
    [3 / 4, "¾"],
  ])("shows %s as the fraction %s", (value, fraction) => {
    expect(plain(value)).toBe(fraction);
    expect(plain(1 + value)).toBe(`1 ${fraction}`);
    // 0.01 away still matches, on both sides.
    expect(plain(value - 0.01)).toBe(fraction);
    expect(plain(value + 0.01)).toBe(fraction);
    expect(plain(12 + value + 0.01)).toBe(`12 ${fraction}`);
  });

  it.each([
    [1 / 8 - 0.02, "0,11"],
    [1 / 8 + 0.02, "0,15"],
    [1 / 4 - 0.02, "0,23"],
    [1 / 4 + 0.02, "0,27"],
    [1 / 3 - 0.02, "0,31"],
    [1 / 3 + 0.02, "0,35"],
    [1 / 2 - 0.02, "0,48"],
    [1 / 2 + 0.02, "0,52"],
    [2 / 3 - 0.02, "0,65"],
    [2 / 3 + 0.02, "0,69"],
    [3 / 4 - 0.02, "0,73"],
    [3 / 4 + 0.02, "0,77"],
    [1.98, "1,98"],
    [2.02, "2,02"],
  ])("shows %s, 0.02 from a match, as %s", (quantity, text) => {
    expect(plain(quantity)).toBe(text);
  });

  it.each([
    [2, "2"],
    [0.99, "1"],
    [1.01, "1"],
    [1.99, "2"],
  ])("shows %s as the whole number %s", (quantity, text) => {
    expect(plain(quantity)).toBe(text);
  });

  it("never shows 0", () => {
    expect(plain(0.01)).toBe("0,01");
  });

  it.each([
    [2, "lb", "2 lb"],
    [2.5, "oz", "2 ½ oz"],
    [3, "tsp", "3 c. à thé"],
    [1.5, "tbsp", "1 ½ c. à soupe"],
    [0.5, "cup", "½ tasse"],
    [1.5, "cup", "1 ½ tasse"],
    [1.75, "cup", "1 ¾ tasse"],
    [1.98, "cup", "1,98 tasse"],
    [1.995, "cup", "2 tasses"],
    [2, "cup", "2 tasses"],
    [2.5, "cup", "2 ½ tasses"],
  ])("shows %s %s as %s", (quantity, unit, text) => {
    expect(measured(quantity, unit)).toBe(text);
  });

  it.each([
    [1, "gousse", "1 gousse"],
    [1.5, "pincée", "1 ½ pincée"],
    [1.995, "branche", "2 branches"],
    [3, "gousse", "3 gousses"],
    [2, "gousse d’ail", "2 gousses d’ail"],
  ])("shows %s with the word %s as %s", (quantity, word, text) => {
    expect(counted(quantity, word)).toBe(text);
  });

  it.each([
    [2.5, "pint", "2 ½ pint"],
    // A name that every JavaScript object has is unknown too.
    [2, "constructor", "2 constructor"],
  ])("shows %s with the unknown code %s as it is", (quantity, code, text) => {
    expect(measured(quantity, code)).toBe(text);
  });

  it("doubles the stored number, then applies the same rules", () => {
    expect(measured(3, "tsp", 2)).toBe("6 c. à thé");
    expect(measured(750, "g", 2)).toBe("1500 g");
    expect(measured(0.75, "kg", 2)).toBe("1,5 kg");
    expect(measured(1, "cup", 2)).toBe("2 tasses");
    expect(measured(0.75, "cup", 2)).toBe("1 ½ tasse");
    expect(measured(1.25, "pint", 2)).toBe("2 ½ pint");
    expect(counted(1, "petite boîte", 2)).toBe("2 petites boîtes");
    expect(plain(1 / 3, 2)).toBe("⅔");
    expect(plain(0.5, 2)).toBe("1");
    expect(plain(0.01, 2)).toBe("0,02");
    // 0.135 alone shows ⅛, but its double is not ¼.
    expect(plain(0.135, 2)).toBe("0,27");
  });
});

describe("numberText", () => {
  it.each([
    [1.5, null, "1 ½"],
    [1.5, "kg", "1,5"],
    [5.004, null, "5"],
    [1 / 3, null, "⅓"],
    [1.25, "pinch", "1 ¼"], // an unknown code
  ])("shows %s with the unit %s as %s", (quantity, unit, text) => {
    expect(numberText(quantity, unit)).toBe(text);
  });
});

describe("pluralWord", () => {
  it.each([
    ["gousse", "gousses"],
    ["petite boîte", "petites boîtes"],
    // The endings that do not take -s.
    ["ananas", "ananas"],
    ["noix", "noix"],
    ["nez", "nez"],
    ["morceau", "morceaux"],
    ["tuyau", "tuyaux"],
    ["feu", "feux"],
    ["bocal", "bocaux"],
    // Nothing changes from the first linking word.
    ["tranche de pain", "tranches de pain"],
    ["botte du jardin", "bottes du jardin"],
    ["herbe des bois", "herbes des bois"],
    ["cuillère à café", "cuillères à café"],
    ["tarte au citron", "tartes au citron"],
    ["tarte aux noix fraîche", "tartes aux noix fraîche"],
    ["feuille en poudre", "feuilles en poudre"],
    ["gousse d’ail", "gousses d’ail"],
    ["gousse d'ail rose", "gousses d'ail rose"],
    // Nor from the first parenthesis.
    ["boîte (petite)", "boîtes (petite)"],
    ["boîte(s)", "boîtes(s)"],
    ["grande boîte (400 ml) ronde", "grandes boîtes (400 ml) ronde"],
    // Capitals stay, and do not change the rules.
    ["Petit Bocal", "Petits Bocaux"],
    ["NOIX", "NOIX"],
    ["Tranche DE pain", "Tranches DE pain"],
    ["Gousse D’ail", "Gousses D’ail"],
    // A word that only starts like a linking word is a plain word.
    ["dent", "dents"],
  ])("makes %s plural: %s", (word, plural) => {
    expect(pluralWord(word)).toBe(plural);
  });
});
