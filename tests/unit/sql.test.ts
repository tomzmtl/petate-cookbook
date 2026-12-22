import { describe, expect, it } from "vitest";
import { insertRow, sqlFile, sqlValue } from "../../scripts/lib/sql.mjs";

describe("sqlValue", () => {
  it.each([
    [null, "NULL"],
    [0, "0"],
    [-12, "-12"],
    [1.5, "1.5"],
    [1782000000000, "1782000000000"],
    ["", "''"],
    ["simple", "'simple'"],
    ["l'été d'ici", "'l''été d''ici'"],
    ["'); -- x", "'''); -- x'"],
    ['"a";b', "'\"a\";b'"],
    ["une\r\nligne", "'une\r\nligne'"],
    ["👩‍🍳 🫒", "'👩‍🍳 🫒'"],
    // Combining accents stay as they are: no normalising here.
    ["cre\u0300me", "'cre\u0300me'"],
  ])("writes %j", (value, sql) => {
    expect(sqlValue(value)).toBe(sql);
  });

  it.each([
    ["undefined", undefined],
    ["a boolean", true],
    ["a bigint", 1n],
    ["an array", [1]],
    ["an object", {}],
    ["NaN", NaN],
    ["Infinity", Infinity],
    ["an integer that isn't safe", 2 ** 53],
    ["a NUL character", "a\0b"],
  ])("refuses %s", (_, value) => {
    expect(() => sqlValue(value as string)).toThrow();
  });
});

describe("insertRow", () => {
  it("takes its columns from the row's keys, in their order", () => {
    expect(insertRow("products", { name: "l'un", id: "p1", n: null })).toBe(
      `INSERT INTO "products" ("name", "id", "n") VALUES ('l''un', 'p1', NULL)`,
    );
  });

  it("quotes names too", () => {
    expect(insertRow('a"b', { 'c"d': 1 })).toBe(
      `INSERT INTO "a""b" ("c""d") VALUES (1)`,
    );
  });
});

describe("sqlFile", () => {
  it("ends each statement with a semicolon and a line break", () => {
    expect(sqlFile(["DELETE FROM a", "DELETE FROM b"])).toBe(
      "DELETE FROM a;\nDELETE FROM b;\n",
    );
    expect(sqlFile([])).toBe("");
  });

  it("refuses a statement over 100,000 bytes, counted in UTF-8", () => {
    const statement = (value: string) => insertRow("essai", { a: value });
    const overhead = statement("").length;
    const longest = statement("a".repeat(100_000 - overhead));

    expect(sqlFile([longest])).toBe(`${longest};\n`);
    expect(() => sqlFile([statement("a".repeat(100_001 - overhead))])).toThrow(
      /essai/,
    );
    expect(() => sqlFile([statement("é".repeat(60_000))])).toThrow(/essai/);
  });

  it("refuses the text Wrangler changes, naming the table but not the value", () => {
    const statement = insertRow("essai", { a: "secret BEGIN TRANSACTION" });

    expect(() => sqlFile([statement])).toThrow(/essai/);
    expect(() => sqlFile([statement])).not.toThrow(/secret/);
  });
});
