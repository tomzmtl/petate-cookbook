import { describe, expect, it } from "vitest";
import {
  cleanName,
  MAX_NAME_LENGTH,
  nameKey,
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
