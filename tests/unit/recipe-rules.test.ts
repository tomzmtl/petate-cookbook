import { describe, expect, it } from "vitest";
import {
  checkRecipe,
  LIMITS,
  MAX_QUANTITY,
  MIN_QUANTITY,
  readRecipeInput,
  type LineInput,
  type Problem,
  type RecipeInput,
} from "../../src/lib/recipes/rules";
import { MEASURES } from "../../src/lib/recipes/units";

const line = (changes: Partial<LineInput> = {}): LineInput => ({
  quantity: null,
  unit: null,
  unitWord: null,
  productId: "p1",
  variantId: null,
  label: null,
  note: null,
  ...changes,
});

const recipe = (changes: Partial<RecipeInput> = {}): RecipeInput => ({
  name: "Soupe",
  slug: "soupe",
  draft: false,
  steps: ["Cuire."],
  lines: [line()],
  ...changes,
});

/** The problems of a recipe, or none if it is valid. */
function problems(changes: Partial<RecipeInput>): Problem[] {
  const result = checkRecipe(recipe(changes));
  return result.ok ? [] : result.problems;
}

const lineProblems = (changes: Partial<LineInput>) =>
  problems({ lines: [line(changes)] });

/** The recipe with clean texts. Fails if it has a problem. */
function checked(changes: Partial<RecipeInput>): RecipeInput {
  const result = checkRecipe(recipe(changes));
  if (!result.ok) throw new Error(JSON.stringify(result.problems));
  return result.recipe;
}

// Two UTF-16 units, and one character.
const EGG = "\u{1F95A}";

describe("checkRecipe", () => {
  it("accepts a correct recipe as it is", () => {
    const input = recipe({
      lines: [
        line({ quantity: 1.5, unit: "cup", variantId: "v1", note: "haché" }),
        line({
          quantity: 2,
          unitWord: "gousse",
          productId: null,
          label: "Ail",
        }),
      ],
    });
    expect(checkRecipe(input)).toEqual({ ok: true, recipe: input });
  });

  it("accepts a line with a product and a label", () => {
    expect(lineProblems({ label: "Sauce tomate" })).toEqual([]);
  });

  it("accepts a draft with no line and no step", () => {
    expect(problems({ draft: true, lines: [], steps: [] })).toEqual([]);
  });

  it("asks for a line and a step in a published recipe", () => {
    expect(problems({ lines: [], steps: [] })).toEqual([
      { field: "lines", index: null, reason: "missing" },
      { field: "steps", index: null, reason: "missing" },
    ]);
  });

  it.each([true, false])("needs a name and a slug (draft: %s)", (draft) => {
    expect(problems({ draft, name: " \u200b ", slug: " " })).toEqual([
      { field: "name", index: null, reason: "missing" },
      { field: "slug", index: null, reason: "missing" },
    ]);
  });

  it.each(["Soupe", "soupe-", "sou--pe", " soupe", "pâté", EGG.repeat(80)])(
    "refuses the slug %j",
    (slug) => {
      expect(problems({ slug })).toEqual([
        { field: "slug", index: null, reason: "bad" },
      ]);
    },
  );

  it("refuses an empty step, at its index", () => {
    expect(problems({ steps: ["Laver.", " \n ", "Cuire."] })).toEqual([
      { field: "step", index: 1, reason: "missing" },
    ]);
  });

  it.each([null, "", " \u200b"])(
    "refuses a line with no product and the label %j",
    (label) => {
      expect(
        problems({ lines: [line(), line({ productId: null, label })] }),
      ).toEqual([{ field: "item", index: 1, reason: "missing" }]);
    },
  );

  it.each([0, -1, 0.009, 99999.5, NaN, Infinity])(
    "refuses the quantity %s",
    (quantity) => {
      expect(lineProblems({ quantity, unit: "cup" })).toEqual([
        { field: "quantity", index: 0, reason: "bad" },
      ]);
    },
  );

  it.each([MIN_QUANTITY, MAX_QUANTITY])("accepts the quantity %s", (value) => {
    expect(lineProblems({ quantity: value })).toEqual([]);
  });

  it.each([{ unit: "cup" }, { unitWord: "gousse" }])(
    "asks for a quantity with %j",
    (unit) => {
      expect(lineProblems(unit)).toEqual([
        { field: "quantity", index: 0, reason: "missing" },
      ]);
    },
  );

  it("accepts each measure", () => {
    for (const { code } of MEASURES) {
      expect(lineProblems({ quantity: 1, unit: code })).toEqual([]);
    }
  });

  it.each([
    { unit: "cup", unitWord: "gousse" },
    { unit: "pinch" },
    { unit: "constructor" },
    { unit: "tasse" },
  ])("refuses the unit %j", (unit) => {
    expect(lineProblems({ quantity: 1, ...unit })).toEqual([
      { field: "unit", index: 0, reason: "bad" },
    ]);
  });

  it("refuses a variant with no product", () => {
    expect(
      lineProblems({ productId: null, label: "Ail", variantId: "v1" }),
    ).toEqual([{ field: "variant", index: 0, reason: "bad" }]);
  });

  it("has the limits of the spec", () => {
    expect(LIMITS).toEqual({
      name: 80,
      slug: 80,
      unit: 80,
      item: 80,
      note: 200,
      step: 2000,
      lines: 100,
      steps: 100,
    });
    expect([MIN_QUANTITY, MAX_QUANTITY]).toEqual([0.01, 99999]);
  });

  it.each<[Problem["field"], number, (text: string) => Partial<RecipeInput>]>([
    ["name", LIMITS.name, (name) => ({ name })],
    [
      "unit",
      LIMITS.unit,
      (unitWord) => ({ lines: [line({ quantity: 1, unitWord })] }),
    ],
    [
      "item",
      LIMITS.item,
      (label) => ({ lines: [line({ productId: null, label })] }),
    ],
    ["note", LIMITS.note, (note) => ({ lines: [line({ note })] })],
    ["step", LIMITS.step, (step) => ({ steps: [step] })],
  ])("counts the characters of the field %s: at most %s", (field, max, put) => {
    // Cleaned first, and an emoji is one character.
    expect(problems(put(`  ${EGG.repeat(max)}  `))).toEqual([]);
    expect(problems(put(EGG.repeat(max + 1)))).toEqual([
      { field, index: field === "name" ? null : 0, reason: "too-long" },
    ]);
  });

  it("accepts a slug of 80 characters and no more", () => {
    expect(problems({ slug: "a".repeat(80) })).toEqual([]);
    for (const slug of ["a".repeat(81), "É".repeat(81)]) {
      expect(problems({ slug })).toEqual([
        { field: "slug", index: null, reason: "too-long" },
      ]);
    }
  });

  it("accepts 100 lines and 100 steps, and no more", () => {
    const many = (count: number) => ({
      lines: Array.from({ length: count }, () => line()),
      steps: Array.from({ length: count }, () => "Cuire."),
    });
    expect(problems(many(100))).toEqual([]);
    expect(problems(many(101))).toEqual([
      { field: "lines", index: null, reason: "too-many" },
      { field: "steps", index: null, reason: "too-many" },
    ]);
  });

  it("gives all the problems in the order of the page, one for each field", () => {
    const long = "a".repeat(2001);
    expect(
      problems({
        name: "",
        slug: "É",
        lines: [
          line({ unit: "cup", unitWord: long, label: long, note: long }),
          line({ quantity: 0, unit: "x", productId: null, variantId: "v" }),
        ],
        steps: ["", long],
      }),
    ).toEqual([
      { field: "name", index: null, reason: "missing" },
      { field: "slug", index: null, reason: "bad" },
      { field: "quantity", index: 0, reason: "missing" },
      { field: "unit", index: 0, reason: "bad" },
      { field: "item", index: 0, reason: "too-long" },
      { field: "note", index: 0, reason: "too-long" },
      { field: "quantity", index: 1, reason: "bad" },
      { field: "unit", index: 1, reason: "bad" },
      { field: "item", index: 1, reason: "missing" },
      { field: "variant", index: 1, reason: "bad" },
      { field: "step", index: 0, reason: "missing" },
      { field: "step", index: 1, reason: "too-long" },
    ]);
  });

  it("cleans the texts", () => {
    const { name, lines, steps } = checked({
      name: "  Soupe \u200b  rapide ",
      lines: [
        line({
          quantity: 1,
          unitWord: " petite  boîte ",
          label: " Pois\u00a0chiches ",
          note: " rincés\n",
        }),
      ],
      steps: [" Laver.\nCuire.\r\nServir. "],
    });
    expect(name).toBe("Soupe rapide");
    expect(lines).toEqual([
      line({
        quantity: 1,
        unitWord: "petite boîte",
        label: "Pois chiches",
        note: "rincés",
      }),
    ]);
    // A step is one paragraph.
    expect(steps).toEqual(["Laver. Cuire. Servir."]);
  });

  it("turns an empty text of a line into null, before the checks", () => {
    const empty = { unit: "", unitWord: " ", label: "", note: "\u200b" };
    expect(checked({ lines: [line(empty)] }).lines).toEqual([line()]);
    expect(
      checked({ lines: [line({ ...empty, quantity: 1, unit: "cup" })] }).lines,
    ).toEqual([line({ quantity: 1, unit: "cup" })]);
  });

  it("does not change its input", () => {
    const input = recipe({ name: " Soupe ", lines: [line({ note: "" })] });
    const before = structuredClone(input);
    checkRecipe(input);
    expect(input).toEqual(before);
  });
});

describe("readRecipeInput", () => {
  it("gives the input without other keys", () => {
    const input = recipe({ lines: [line({ quantity: 2, note: "" })] });
    expect(
      readRecipeInput({
        ...input,
        version: 3,
        lines: input.lines.map((one) => ({ ...one, position: 7 })),
      }),
    ).toEqual(input);
  });

  it("leaves the rules to checkRecipe", () => {
    const input = recipe({ name: "", slug: "É", lines: [], steps: [""] });
    expect(readRecipeInput(input)).toEqual(input);
  });

  it.each([
    ["null", null],
    ["a text", "soupe"],
    ["a list", []],
    ["a step that is a number", recipe({ steps: [1] as never })],
    ["steps that are not a list", recipe({ steps: "Cuire." as never })],
    ["a draft that is a number", recipe({ draft: 1 as never })],
    ["a name that is null", recipe({ name: null as never })],
    ["a slug that is a number", recipe({ slug: 1 as never })],
    ["lines that are not a list", recipe({ lines: {} as never })],
    ["a line that is null", recipe({ lines: [null as never] })],
    [
      "a quantity as text",
      recipe({ lines: [line({ quantity: "2" as never })] }),
    ],
    [
      "a note that is a number",
      recipe({ lines: [line({ note: 1 as never })] }),
    ],
  ])("refuses %s", (_, value) => {
    expect(readRecipeInput(value)).toBeNull();
  });

  it("refuses a missing key, of the recipe or of a line", () => {
    for (const key of Object.keys(recipe())) {
      expect(readRecipeInput({ ...recipe(), [key]: undefined })).toBeNull();
    }
    for (const key of Object.keys(line())) {
      const lines = [{ ...line(), [key]: undefined }];
      expect(readRecipeInput({ ...recipe(), lines })).toBeNull();
    }
  });
});
