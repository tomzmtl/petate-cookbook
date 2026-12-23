import { describe, expect, it } from "vitest";
import {
  cleanName,
  compareNames,
  MAX_NAME_LENGTH,
  nameKey,
  namesClash,
  uniqueKey,
  validateName,
} from "../../src/lib/normalize";

describe("nameKey", () => {
  it.each(["Crème", "creme", " CRÈME ", "crème"])(
    "gives the same key for %j",
    (name) => {
      expect(nameKey(name)).toBe("creme");
    },
  );

  it("treats a decomposed accent like a composed one", () => {
    // "e" followed by a combining grave accent, as some keyboards send it.
    expect(nameKey("Cre\u0300me")).toBe("creme");
  });

  it.each([
    ["Œufs", "oeufs"],
    ["œufs", "oeufs"],
    ["Cæsar", "caesar"],
    ["ÆBLE", "aeble"],
  ])("spells out the ligature in %j", (name, key) => {
    expect(nameKey(name)).toBe(key);
  });

  it("removes cedillas and other marks", () => {
    expect(nameKey("Façon Noël à l'ancienne")).toBe("facon noel a l'ancienne");
  });

  it("treats the iPhone's curly apostrophe like a straight one", () => {
    expect(nameKey("Pâte d’amande")).toBe(nameKey("pate d'amande"));
  });

  it("collapses runs of whitespace, non-breaking spaces included", () => {
    expect(nameKey("  Pâte \t de\u00a0\u202fcurry  ")).toBe("pate de curry");
  });

  it("gives an empty key for blank text", () => {
    expect(nameKey(" \t ")).toBe("");
  });
});

describe("cleanName", () => {
  it("trims and collapses whitespace but keeps capitals and accents", () => {
    expect(cleanName("  Pâte   de\u00a0Curry ")).toBe("Pâte de Curry");
  });

  it("stores accents in their composed form", () => {
    expect(cleanName("Cre\u0300me")).toBe("Crème");
  });

  it("keeps the apostrophe as typed", () => {
    expect(cleanName("Pâte d’amande")).toBe("Pâte d’amande");
  });
});

describe("validateName", () => {
  it("accepts a normal name", () => {
    expect(validateName("Olives")).toBeNull();
  });

  it("refuses an empty name", () => {
    expect(validateName("")).toBe("empty");
  });

  it("refuses a name made only of spaces", () => {
    expect(validateName("   ")).toBe("empty");
  });

  it("accepts exactly the maximum length", () => {
    expect(validateName("é".repeat(MAX_NAME_LENGTH))).toBeNull();
  });

  it("refuses one character over the maximum", () => {
    expect(validateName("é".repeat(MAX_NAME_LENGTH + 1))).toBe("too-long");
  });

  it("counts a character outside the basic plane (an emoji) as one", () => {
    // Each is two UTF-16 units, so .length would count 160.
    expect(validateName("\u{1F95A}".repeat(MAX_NAME_LENGTH))).toBeNull();
    expect(validateName("\u{1F95A}".repeat(MAX_NAME_LENGTH + 1))).toBe(
      "too-long",
    );
  });

  it("measures the length after cleaning", () => {
    expect(validateName(`  ${"a".repeat(MAX_NAME_LENGTH)}  `)).toBeNull();
  });

  it("counts a decomposed accent as one character", () => {
    expect(validateName("e\u0300".repeat(MAX_NAME_LENGTH))).toBeNull();
  });

  it("sets the maximum at 80 characters", () => {
    expect(MAX_NAME_LENGTH).toBe(80);
  });
});

describe("uniqueKey", () => {
  it("ignores capitals and spacing but keeps accents", () => {
    expect(uniqueKey("  PÂTÉ ")).toBe("pâté");
  });

  it("tells Pâte and Pâté apart", () => {
    expect(uniqueKey("Pâte")).not.toBe(uniqueKey("Pâté"));
  });

  it("treats a decomposed accent like a composed one", () => {
    expect(uniqueKey("Cre\u0300me")).toBe(uniqueKey("Crème"));
  });

  it("treats the iPhone's curly apostrophe like a straight one", () => {
    expect(uniqueKey("Pâte d’amande")).toBe(uniqueKey("pâte d'amande"));
  });
});

// A new name clashes with an existing one when they're the same ignoring
// capitals, or when it was typed without accents and they're the same
// ignoring accents too. A typed accent is deliberate; a missing one may be
// the phone keyboard.
describe("namesClash", () => {
  it.each([
    ["CRÈME", "Crème"],
    ["crème", "Crème"],
    ["creme", "Crème"],
    ["oeufs", "Œufs"],
    ["pate", "Pâte"],
    ["pate", "Pâté"],
    ["Pâte", "pâte"],
  ])("%j clashes with the existing %j", (typed, existing) => {
    expect(namesClash(typed, existing)).toBe(true);
  });

  it.each([
    ["Pâté", "Pâte"],
    ["Pâte", "Pâté"],
    ["Pâte", "Pate"],
    ["Olives", "Olive"],
  ])("%j doesn't clash with the existing %j", (typed, existing) => {
    expect(namesClash(typed, existing)).toBe(false);
  });
});

// Zero-width spaces, BOMs and soft hyphens come along with pasted text and
// would make two names that look the same.
describe("invisible characters", () => {
  it.each([
    ["a zero-width space", "Crè\u200bme"],
    ["a byte-order mark", "Cr\ufeffème"],
    ["a soft hyphen", "Crè\u00adme"],
  ])("are removed from the stored name: %s", (_, name) => {
    expect(cleanName(name)).toBe("Crème");
  });

  it("don't stop a pasted name from clashing with the real one", () => {
    expect(namesClash("creme\u200b", "Crème")).toBe(true);
    expect(namesClash("Crème\ufeff", "Crème")).toBe(true);
  });

  it("don't count as a name on their own", () => {
    expect(validateName("\u200b\u00ad")).toBe("empty");
  });

  it("keep the joiner inside an emoji sequence", () => {
    expect(cleanName("Sel 🧑\u200d🍳")).toBe("Sel 🧑\u200d🍳");
  });
});

describe("compareNames", () => {
  it("sorts without accents and capitals, then by the exact spelling", () => {
    const sorted = ["Zeste", "Pâté", "écorce", "pate", "Ail", "Pâte"];
    expect([...sorted].reverse().sort(compareNames)).toEqual([
      "Ail",
      "écorce",
      "pate",
      "Pâte",
      "Pâté",
      "Zeste",
    ]);
  });

  it("gives 0 for names that differ only by capitals or spaces", () => {
    expect(compareNames("Ail", " AIL ")).toBe(0);
  });
});
