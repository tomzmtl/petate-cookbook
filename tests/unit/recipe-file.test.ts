import { describe, expect, it } from "vitest";
import {
  printable,
  readRecipeFile,
  resolveRecipe,
} from "../../scripts/lib/recipe-file.mjs";

type Json = Record<string, unknown>;

/** The example of spec/SPEC-recipe-skill.md, "The recipe file". */
const example = (changes: Json = {}): Json => ({
  name: "Soupe aux pois",
  slug: "soupe-aux-pois",
  create: [{ product: "Pois cassés" }, { product: "Huile", variant: "noix" }],
  ingredients: [
    {
      quantity: "1 1/2",
      unit: "tasse",
      product: "Pois cassés",
      note: "rincés",
    },
    { quantity: 1, unit: "c. à soupe", product: "Huile", variant: "noix" },
    { text: "Eau" },
  ],
  steps: ["Rincer les pois.", "Cuire 1 h à feu doux."],
  ...changes,
});

/** A recipe with these ingredients, and nothing to create. */
const withLines = (...ingredients: unknown[]) =>
  example({ create: [], ingredients });

const STATE = {
  products: [
    {
      id: "p-huile",
      name: "Huile",
      position: "a0",
      variants: [{ id: "v-olive", name: "olive", position: 0 }],
    },
    { id: "p-creme", name: "Crème", position: "a1", variants: [] },
    { id: "p-pate", name: "Pâte", position: "a2", variants: [] },
    { id: "p-herbes", name: "Bouquet d’herbes", position: "a3", variants: [] },
  ],
  recipes: [{ id: "r1", name: "Crêpes dorées", slug: "crepes-dorees" }],
};

function read(value: unknown) {
  const result = readRecipeFile(value);
  if (!result.ok) throw new Error(result.mistakes.join("\n"));
  return result.file;
}

function readMistakes(value: unknown): string[] {
  const result = readRecipeFile(value);
  if (result.ok) throw new Error("no mistake was found");
  return result.mistakes;
}

function resolve(value: unknown, state = STATE) {
  const result = resolveRecipe(read(value), state);
  if (!result.ok) throw new Error(result.mistakes.join("\n"));
  return result.plan;
}

function resolveMistakes(value: unknown, state = STATE): string[] {
  const result = resolveRecipe(read(value), state);
  if (result.ok) throw new Error("no mistake was found");
  return result.mistakes;
}

/** Exactly one mistake, which starts with its place. */
function expectOne(mistakes: string[], place: string, ...words: string[]) {
  expect(mistakes).toHaveLength(1);
  expect(mistakes[0].startsWith(`${place}: `), mistakes[0]).toBe(true);
  for (const word of words) expect(mistakes[0]).toContain(word);
}

describe("readRecipeFile", () => {
  it("reads the example of the spec", () => {
    expect(read(example())).toEqual({
      name: "Soupe aux pois",
      slug: "soupe-aux-pois",
      create: [
        { product: "Pois cassés", variant: null },
        { product: "Huile", variant: "noix" },
      ],
      ingredients: [
        {
          quantity: 1.5,
          unit: "cup",
          unitWord: null,
          product: "Pois cassés",
          variant: null,
          text: null,
          note: "rincés",
        },
        {
          quantity: 1,
          unit: "tbsp",
          unitWord: null,
          product: "Huile",
          variant: "noix",
          text: null,
          note: null,
        },
        {
          quantity: null,
          unit: null,
          unitWord: null,
          product: null,
          variant: null,
          text: "Eau",
          note: null,
        },
      ],
      steps: ["Rincer les pois.", "Cuire 1 h à feu doux."],
    });
  });

  it("makes the slug from the name, and accepts no `create`", () => {
    const { slug, create, ...rest } = example({ name: "Œufs & crème" });
    expect(read(rest)).toMatchObject({ slug: "oeufs-creme", create: [] });
  });

  it("accepts empty ingredients and steps", () => {
    expect(read(example({ ingredients: [], steps: [] }))).toMatchObject({
      ingredients: [],
      steps: [],
    });
  });

  it.each([null, "Soupe", 3, [example()]])("refuses %j as a file", (value) => {
    expectOne(readMistakes(value), "file", "object");
  });

  it.each(["name", "ingredients", "steps"])("requires %s", (key) => {
    const value = example();
    delete value[key];
    expectOne(readMistakes(value), key, "required");
  });

  it.each<[string, Json]>([
    ["name", { name: 1 }],
    ["name", { name: null }],
    ["slug", { slug: null }],
    ["create", { create: {} }],
    ["create", { create: null }],
    ["create[1]", { create: ["Huile"] }],
    ["create[1].product", { create: [{ product: 1 }] }],
    ["create[1].product", { create: [{}] }],
    [
      "create[2].variant",
      { create: [{ product: "Sel" }, { product: "Huile", variant: null }] },
    ],
    ["ingredients", { ingredients: "Eau" }],
    ["ingredients[1]", { ingredients: [null] }],
    ["ingredients[1]", { ingredients: [["Eau"]] }],
    ["ingredients[1].quantity", withLines({ text: "Eau", quantity: true })],
    ["ingredients[1].unit", withLines({ text: "Eau", unit: 1 })],
    ["ingredients[1].product", withLines({ product: null })],
    ["ingredients[1].variant", withLines({ product: "Huile", variant: 1 })],
    ["ingredients[1].text", withLines({ text: 1 })],
    [
      "ingredients[2].note",
      withLines({ text: "Eau" }, { text: "Sel", note: [] }),
    ],
    ["steps", { steps: "Cuire." }],
    ["steps[2]", { steps: ["Cuire.", 2] }],
  ])("refuses a wrong type in %s", (place, changes) => {
    expectOne(readMistakes(example(changes)), place);
  });

  it("refuses an unknown key at each level", () => {
    expect(
      readMistakes(
        example({
          portions: 4,
          create: [{ product: "Huile", name: "noix" }],
          ingredients: [{ text: "Eau" }, { text: "Sel", qty: 1 }],
        }),
      ),
    ).toEqual([
      'file: the key "portions" is not known',
      'create[1]: the key "name" is not known',
      'ingredients[2]: the key "qty" is not known',
    ]);
  });

  it("refuses the key __proto__", () => {
    const value = JSON.parse(
      '{"name":"Soupe","ingredients":[],"steps":[],"__proto__":{}}',
    );
    expectOne(readMistakes(value), "file", "__proto__");
  });

  it.each([
    ["1 1/2", 1.5],
    ["1,5", 1.5],
    ["½", 0.5],
    [2.25, 2.25],
    ["", null],
  ])("reads the quantity %j", (quantity, expected) => {
    const file = read(withLines({ text: "Sel", quantity }));
    expect(file.ingredients[0].quantity).toBe(expected);
  });

  it("refuses a text that is not a quantity", () => {
    const value = withLines(
      { text: "Eau" },
      { text: "Sel", quantity: "beaucoup" },
    );
    expectOne(readMistakes(value), "ingredients[2].quantity", '"beaucoup"');
  });

  it("reads a unit as a measure or as a free word", () => {
    const { ingredients } = read(
      withLines(
        { text: "Sel", quantity: 1, unit: "C. à thé" },
        { text: "Sel", quantity: 1, unit: "pincée" },
      ),
    );
    expect(ingredients[0]).toMatchObject({ unit: "tsp", unitWord: null });
    expect(ingredients[1]).toMatchObject({ unit: null, unitWord: "pincée" });
  });

  it("reads null as an absent key in an ingredient", () => {
    const empty = { quantity: null, unit: null, variant: null, note: null };
    expect(read(withLines({ product: "Huile", ...empty }))).toEqual(
      read(withLines({ product: "Huile" })),
    );
    expect(read(withLines({ text: "Eau", ...empty }))).toEqual(
      read(withLines({ text: "Eau" })),
    );
  });

  it("refuses product and text together, and neither", () => {
    expectOne(
      readMistakes(withLines({ product: "Huile", text: "Huile" })),
      "ingredients[1]",
      "product",
      "text",
    );
    expectOne(
      readMistakes(withLines({ quantity: 1 })),
      "ingredients[1]",
      "product",
      "text",
    );
  });

  it("refuses a variant with no product", () => {
    expectOne(
      readMistakes(withLines({ text: "Huile", variant: "olive" })),
      "ingredients[1].variant",
      "product",
    );
  });

  it.each([
    ["ESC", "\u001b[31m"],
    ["NUL", "\u0000"],
    ["U+009B", "\u009b31m"],
    ["a lone surrogate", "\ud83c"],
  ])("refuses %s in each text", (_, bad) => {
    const mistakes = readMistakes({
      name: bad,
      slug: bad,
      create: [{ product: bad, variant: bad }],
      ingredients: [
        { product: bad, variant: bad, quantity: bad, unit: bad, note: bad },
        { text: bad },
      ],
      steps: [bad],
    });
    expect(mistakes.map((one) => one.split(": ")[0])).toEqual([
      "name",
      "slug",
      "create[1].product",
      "create[1].variant",
      "ingredients[1].quantity",
      "ingredients[1].unit",
      "ingredients[1].product",
      "ingredients[1].variant",
      "ingredients[1].note",
      "ingredients[2].text",
      "steps[1]",
    ]);
    expect(mistakes.join("")).not.toContain(bad);
  });

  it("accepts a tab and a line break, which become a space", () => {
    const plan = resolve(example({ steps: ["Rincer\tles\r\npois."] }));
    expect(plan.recipe.steps).toEqual(["Rincer les pois."]);
  });

  it("prints no control character of an unknown key", () => {
    const [mistake] = readMistakes(example({ "a\u001b\u009b\u202e": 1 }));
    expect(mistake).toContain("a\\u001b\\u009b\\u202e");
  });

  it("gives all the mistakes of a file", () => {
    const mistakes = readMistakes({
      slug: 1,
      ingredients: [{ quantity: "beaucoup" }, { text: "Sel", unit: 2 }],
      steps: [3],
    });
    expect(mistakes.map((one) => one.split(": ")[0])).toEqual([
      "name",
      "slug",
      "ingredients[1].quantity",
      "ingredients[1]",
      "ingredients[2].unit",
      "steps[1]",
    ]);
  });
});

describe("resolveRecipe", () => {
  it("resolves the example of the spec", () => {
    const plan = resolve(example());
    const [pois] = plan.newProducts;
    const [noix] = plan.newVariants;

    expect(plan).toEqual({
      recipe: {
        name: "Soupe aux pois",
        slug: "soupe-aux-pois",
        draft: true,
        steps: ["Rincer les pois.", "Cuire 1 h à feu doux."],
        lines: [
          {
            quantity: 1.5,
            unit: "cup",
            unitWord: null,
            productId: pois.id,
            variantId: null,
            label: null,
            note: "rincés",
          },
          {
            quantity: 1,
            unit: "tbsp",
            unitWord: null,
            productId: "p-huile",
            variantId: noix.id,
            label: null,
            note: null,
          },
          {
            quantity: null,
            unit: null,
            unitWord: null,
            productId: null,
            variantId: null,
            label: "Eau",
            note: null,
          },
        ],
      },
      newProducts: [{ id: expect.any(String), name: "Pois cassés" }],
      newVariants: [
        { id: expect.any(String), productId: "p-huile", name: "noix" },
      ],
      names: [
        { product: "Pois cassés", variant: null },
        { product: "Huile", variant: "noix" },
        null,
      ],
    });
    expect(pois.id).not.toBe(noix.id);
  });

  it("finds a name with other capitals and another apostrophe", () => {
    const plan = resolve(
      withLines(
        { product: "HUILE", variant: "Olive" },
        { product: "bouquet d'herbes" },
      ),
    );
    expect(plan.recipe.lines).toMatchObject([
      { productId: "p-huile", variantId: "v-olive", label: null },
      { productId: "p-herbes", variantId: null, label: null },
    ]);
    expect(plan.names).toEqual([
      { product: "Huile", variant: "olive" },
      { product: "Bouquet d’herbes", variant: null },
    ]);
  });

  it("refuses an unknown product, and an unknown variant", () => {
    const mistakes = resolveMistakes(
      withLines(
        { product: "Safran", variant: "moulu" },
        { product: "Huile", variant: "colza" },
        { product: "" },
      ),
    );
    expect(mistakes).toHaveLength(3);
    expect(mistakes[0]).toMatch(/^ingredients\[1\]\.product: .*"Safran"/);
    expect(mistakes[1]).toMatch(
      /^ingredients\[2\]\.variant: .*"Huile".*"colza"/,
    );
    expect(mistakes[2]).toMatch(/^ingredients\[3\]\.product: /);
  });

  it("uses an item of `create` that exists already", () => {
    const plan = resolve(
      example({
        create: [{ product: "huile", variant: "OLIVE" }, { product: "crème" }],
        ingredients: [
          { product: "Huile", variant: "olive" },
          { product: "Crème" },
        ],
      }),
    );
    expect(plan.newProducts).toEqual([]);
    expect(plan.newVariants).toEqual([]);
    expect(plan.recipe.lines).toMatchObject([
      { productId: "p-huile", variantId: "v-olive" },
      { productId: "p-creme", variantId: null },
    ]);
  });

  it("refuses a new name that clashes, with no second mistake", () => {
    const mistakes = resolveMistakes(
      example({
        create: [
          { product: "creme" },
          { product: "Thé", variant: "fumé" },
          { product: "Thé", variant: "fume" },
        ],
        ingredients: [
          { product: "creme" },
          { product: "Thé", variant: "fumé" },
          { product: "Thé", variant: "fume" },
        ],
      }),
    );
    expect(mistakes).toHaveLength(2);
    expect(mistakes[0]).toMatch(/^create\[1\]\.product: .*"creme".*"Crème"/);
    expect(mistakes[1]).toMatch(/^create\[3\]\.variant: .*"fume".*"fumé"/);
  });

  it("refuses a new product that clashes with an earlier item", () => {
    const lines = [{ product: "Thé" }, { product: "the" }];
    expectOne(
      resolveMistakes(example({ create: lines, ingredients: lines })),
      "create[2].product",
      '"Thé"',
    );
  });

  it('accepts "Pâté" beside "Pâte"', () => {
    const lines = [{ product: "Pâté" }];
    const plan = resolve(example({ create: lines, ingredients: lines }));
    expect(plan.newProducts).toMatchObject([{ name: "Pâté" }]);
  });

  it("refuses an empty name and a long name in `create`", () => {
    const lines = [
      { product: " " },
      { product: "a".repeat(81) },
      { product: "Huile", variant: "" },
    ];
    const mistakes = resolveMistakes(
      example({ create: lines, ingredients: lines }),
    );
    expect(mistakes).toHaveLength(3);
    expect(mistakes[0]).toMatch(/^create\[1\]\.product: .*empty/);
    expect(mistakes[1]).toMatch(/^create\[2\]\.product: .*80/);
    expect(mistakes[2]).toMatch(/^create\[3\]\.variant: .*empty/);
  });

  it("refuses an item of `create` that no line uses", () => {
    const mistakes = resolveMistakes(
      example({
        create: [
          { product: "Safran" },
          { product: "Crème" },
          { product: "Huile", variant: "noix" },
        ],
        ingredients: [{ product: "Huile" }],
      }),
    );
    expect(mistakes).toHaveLength(3);
    mistakes.forEach((mistake, index) => {
      expect(mistake).toMatch(
        new RegExp(`^create\\[${index + 1}\\]: .*no ingredient`),
      );
    });
  });

  it("counts a line with a variant as a use of its product", () => {
    const plan = resolve(
      example({
        create: [{ product: "Thé" }, { product: "Thé", variant: "vert" }],
        ingredients: [{ product: "Thé", variant: "vert" }],
      }),
    );
    expect(plan.newProducts).toHaveLength(1);
    expect(plan.newVariants).toHaveLength(1);
  });

  it("makes one product for two of its variants, and for an item given two times", () => {
    const plan = resolve(
      example({
        create: [
          { product: " Thé ", variant: "vert" },
          { product: "thé", variant: "noir" },
          { product: "Thé", variant: "Noir" },
        ],
        ingredients: [
          { product: "Thé", variant: "noir" },
          { product: "Thé", variant: "vert" },
        ],
      }),
    );
    const [tea] = plan.newProducts;
    expect(plan.newProducts).toEqual([{ id: tea.id, name: "Thé" }]);
    expect(plan.newVariants).toMatchObject([
      { productId: tea.id, name: "vert" },
      { productId: tea.id, name: "noir" },
    ]);
    expect(plan.recipe.lines.map((line) => line.variantId)).toEqual([
      plan.newVariants[1].id,
      plan.newVariants[0].id,
    ]);
  });

  it("does not change the state", () => {
    const before = structuredClone(STATE);
    resolve(example());
    expect(STATE).toEqual(before);
  });

  it.each([
    ["the same slug", { name: "Autre", slug: "crepes-dorees" }],
    ["the same name", { name: "CREPES dorees", slug: "autre" }],
    ["both", { name: "Crêpes dorées", slug: "crepes-dorees" }],
  ])("refuses a recipe that exists: %s", (_, changes) => {
    const mistakes = resolveMistakes(example(changes));
    expect(mistakes).toHaveLength(1);
    expect(mistakes[0]).toContain('"Crêpes dorées"');
    expect(mistakes[0]).toContain("/recettes/crepes-dorees");
  });

  it("asks for a slug when the name gives none", () => {
    const { slug, ...rest } = example({ name: "🍲" });
    expectOne(resolveMistakes(rest), "slug");
    expect(resolve({ ...rest, slug: "ragout" }).recipe.slug).toBe("ragout");
  });

  it("accepts empty ingredients and steps", () => {
    const plan = resolve(example({ create: [], ingredients: [], steps: [] }));
    expect(plan.recipe).toMatchObject({ lines: [], steps: [] });
  });

  it("writes a text for each problem of checkRecipe", () => {
    const long = "a".repeat(2001);
    const mistakes = resolveMistakes({
      name: " ",
      slug: "Pas Bon",
      ingredients: [
        { text: "Sel", unit: "pincée" },
        { text: "Sel", quantity: 0 },
        { text: "Sel", quantity: 1, unit: long },
        { text: "" },
        { text: long },
        { text: "Sel", note: long },
      ],
      steps: ["", long],
    });
    expect(mistakes.map((one) => one.split(": ")[0])).toEqual([
      "name",
      "slug",
      "ingredients[1].quantity",
      "ingredients[2].quantity",
      "ingredients[3].unit",
      "ingredients[4].text",
      "ingredients[5].text",
      "ingredients[6].note",
      "steps[1]",
      "steps[2]",
    ]);
    expect(mistakes[2]).toContain("unit");
    expect(mistakes[3]).toContain("0.01");
    expect(mistakes[7]).toContain("200");
    expect(mistakes[9]).toContain("2000");
  });

  it("refuses too many ingredients and steps", () => {
    const mistakes = resolveMistakes(
      example({
        create: [],
        ingredients: Array(101).fill({ text: "Sel" }),
        steps: Array(101).fill("Cuire."),
      }),
    );
    expect(mistakes).toHaveLength(2);
    expect(mistakes[0]).toMatch(/^ingredients: .*100/);
    expect(mistakes[1]).toMatch(/^steps: .*100/);
  });

  it("gives the mistakes of all its checks together", () => {
    const mistakes = resolveMistakes({
      name: "Crêpes dorées",
      create: [{ product: "Safran" }],
      ingredients: [{ product: "Cumin" }, { text: "Sel", quantity: -1 }],
      steps: [],
    });
    expect(mistakes).toHaveLength(4);
  });

  it("prints no control character of the database", () => {
    const [mistake] = resolveMistakes(example(), {
      products: STATE.products,
      recipes: [{ id: "r", name: "a\u009b\u202e", slug: "soupe-aux-pois" }],
    });
    expect(mistake).toContain("a\\u009b\\u202e");
  });
});

describe("printable", () => {
  it("writes the control and format characters as codes", () => {
    expect(printable("a\u001b[31m\u009b\u202e\n\u2028\u2029\u00ad")).toBe(
      "a\\u001b[31m\\u009b\\u202e\\u000a\\u2028\\u2029\\u00ad",
    );
    // A format character of two units.
    expect(printable("\u{e0001}")).toBe("\\udb40\\udc01");
  });

  it("keeps the other texts, and the joiner of an emoji", () => {
    const text = "Crème d’été · 1 ½ 👩‍🍳";
    expect(printable(text)).toBe(text);
  });

  it("keeps the value of a JSON text", () => {
    const value = "a\u001b\u0085\u202e\u{e0001}\n";
    const text = printable(JSON.stringify(value));
    expect(text).not.toMatch(/[\p{Cc}\p{Cf}]/u);
    expect(JSON.parse(text)).toBe(value);
  });
});
