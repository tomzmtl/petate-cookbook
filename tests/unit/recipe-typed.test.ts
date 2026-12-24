import { describe, expect, it } from "vitest";
import { numberText } from "../../src/lib/recipes/display";
import {
  pasteSteps,
  readQuantity,
  readUnit,
} from "../../src/lib/recipes/typed";
import { MEASURES } from "../../src/lib/recipes/units";

describe("readQuantity", () => {
  it.each(["", "   ", "\u00a0"])("reads %j as no quantity", (text) => {
    expect(readQuantity(text)).toBeNull();
  });

  it.each([
    ["2", 2],
    ["1,5", 1.5],
    ["1.5", 1.5],
    ["1/2", 1 / 2],
    ["1 1/2", 1.5],
    ["½", 1 / 2],
    ["1½", 1.5],
    ["1 ½", 1.5],
    ["  1   ½ ", 1.5],
    ["1\u00a01/2", 1.5],
    ["3/2", 1.5],
    ["1/3", 1 / 3],
    ["1 1/3", 1 + 1 / 3],
    ["⅛", 1 / 8],
    ["¼", 1 / 4],
    ["⅓", 1 / 3],
    ["⅔", 2 / 3],
    ["¾", 3 / 4],
    ["2⅔", 2 + 2 / 3],
    ["0,01", 0.01],
    ["99999", 99999],
  ])("reads %j as %s", (text, quantity) => {
    expect(readQuantity(text)).toBe(quantity);
  });

  it.each([
    "2 à 3",
    "-1",
    "0",
    "1/0",
    "0/0",
    "0/2",
    "1/",
    "/2",
    ",5",
    "1,",
    "1e3",
    "1 000",
    "1,5 1/2",
    "1,5½",
    "½ ½",
    "½ 1",
    "1/2/3",
    "1 2",
    "2 tasses",
    "deux",
    "Infinity",
    "0,009",
    "1/101",
    "100000",
    "99999,5",
    "99999 1/2",
  ])("refuses %j", (text) => {
    expect(readQuantity(text)).toBeUndefined();
  });

  it("reads each number as the recipe page shows it", () => {
    for (const quantity of [1 / 8, 1 / 3, 0.5, 1.5, 2 + 2 / 3, 12, 0.11]) {
      expect(readQuantity(numberText(quantity, null))).toBe(quantity);
    }
    expect(readQuantity(numberText(1.5, "kg"))).toBe(1.5);
  });
});

describe("readUnit", () => {
  it.each(["", "   "])("reads %j as no unit", (text) => {
    expect(readUnit(text)).toEqual({ unit: null, unitWord: null });
  });

  it.each([
    ["tasse", "cup"],
    ["tasses", "cup"],
    [" Tasses ", "cup"],
    ["cup", "cup"],
    ["c. à thé", "tsp"],
    ["c. a the", "tsp"],
    ["c.à thé", "tsp"],
    ["c. à table", "tbsp"],
    ["C À SOUPE", "tbsp"], // the other name of the same spoon
    ["TBSP", "tbsp"],
    ["KG", "kg"],
    ["g.", "g"],
    ["L", "l"],
  ])("reads %j as the measure %s", (text, unit) => {
    expect(readUnit(text)).toEqual({ unit, unitWord: null });
  });

  it("knows the code, the singular and the plural of each measure", () => {
    for (const { code, singular, plural } of MEASURES) {
      for (const text of [code, singular, plural]) {
        expect(readUnit(text)).toEqual({ unit: code, unitWord: null });
      }
    }
  });

  it.each([
    ["gousses", "gousses"], // a plural stays a plural
    ["pinch", "pinch"],
    ["  petite   boîte ", "petite boîte"],
    ["Pincée", "Pincée"],
    ["tasse à café", "tasse à café"],
    [".", "."],
  ])("reads %j as the free word %j", (text, unitWord) => {
    expect(readUnit(text)).toEqual({ unit: null, unitWord });
  });
});

describe("pasteSteps", () => {
  it("puts one line in at the caret", () => {
    expect(pasteSteps("Laver le riz.", 5, 5, " bien")).toEqual({
      steps: ["Laver bien le riz."],
      caret: 10,
    });
  });

  it("makes one step of each line, with the texts around the caret", () => {
    expect(pasteSteps("AvantAprès", 5, 5, "un\ndeux\ntrois")).toEqual({
      steps: ["Avantun", "deux", "troisAprès"],
      caret: 5,
    });
  });

  it("leaves out the lines that are blank", () => {
    expect(pasteSteps("", 0, 0, "\nun\n\n  \t\n\u00a0\ndeux\n")).toEqual({
      steps: ["un", "deux"],
      caret: 4,
    });
  });

  it.each(["\r\n", "\r", "\n", "\u2028", "\u2029"])(
    "splits at %j",
    (lineBreak) => {
      expect(pasteSteps("", 0, 0, `un${lineBreak}deux`)?.steps).toEqual([
        "un",
        "deux",
      ]);
    },
  );

  it("replaces the selected text", () => {
    expect(pasteSteps("Cuire longtemps ici", 6, 15, "un\ndeux")).toEqual({
      steps: ["Cuire un", "deux ici"],
      caret: 4,
    });
  });

  it("does not change the text of a line", () => {
    expect(pasteSteps("", 0, 0, "1. Laver\n 2.  Cuire ")?.steps).toEqual([
      "1. Laver",
      " 2.  Cuire ",
    ]);
  });

  it("keeps all the lines, also above the limit of a recipe", () => {
    const lines = Array.from({ length: 120 }, (_, i) => `Étape ${i}`);
    expect(pasteSteps("", 0, 0, lines.join("\n"))?.steps).toEqual(lines);
  });

  it.each(["", "\n", " \r\n\t"])("has nothing to paste in %j", (pasted) => {
    expect(pasteSteps("Laver", 0, 5, pasted)).toBeNull();
  });
});
