import { applyD1Migrations } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import {
  differences,
  formatCatalog,
  formatNewItems,
  formatRecipe,
  printable,
  READ_BACK,
  readRecipeFile,
  resolveRecipe,
  saveStatements,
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
    for (const recipe of [rest, { ...rest, slug: "" }]) {
      expectOne(resolveMistakes(recipe), "slug", "the name gives none");
    }
    expect(resolve({ ...rest, slug: "ragout" }).recipe.slug).toBe("ragout");
  });

  it.each(["", " "])("says that the name gives a slug for %j", (slug) => {
    const { slug: _, ...rest } = example({ name: "Ragoût doré" });
    const mistakes = resolveMistakes({ ...rest, slug });
    expectOne(mistakes, "slug", "is empty", "Remove the key", '"ragout-dore"');
    expect(mistakes[0]).not.toContain("gives none");
    expect(resolve(rest).recipe.slug).toBe("ragout-dore");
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

const NOW = Date.UTC(2026, 11, 24, 12, 0, 0);
const ID = "recette-1";
const NEW = { id: ID, now: NOW };
const EMPTY = { products: [], recipes: [] };

/** The rows of the statements, as [table, { column: SQL text }]. */
function rowsOf(statements: string[]) {
  return statements.map((statement) => {
    const parts = /^INSERT INTO "(\w+)" \((.*?)\) VALUES \((.*)\)$/s.exec(
      statement,
    );
    if (!parts) throw new Error(`not an INSERT of one row: ${statement}`);
    // No value of these tests has a comma and a space.
    const values = parts[3].split(", ");
    const columns = parts[2].split(", ").map((one) => one.slice(1, -1));
    return [
      parts[1],
      Object.fromEntries(columns.map((column, i) => [column, values[i]])),
    ] as const;
  });
}

function rowsIn(table: string, statements: string[]) {
  return rowsOf(statements)
    .filter(([name]) => name === table)
    .map(([, row]) => row);
}

describe("saveStatements", () => {
  it("writes the example of the spec", () => {
    const plan = resolve(example());
    const pois = plan.newProducts[0].id;
    const noix = plan.newVariants[0].id;
    const statements = saveStatements(plan, STATE, NEW);

    const lineIds = statements
      .slice(3)
      .map((one) => /VALUES \('([0-9a-f-]{36})'/.exec(one)?.[1]);
    expect(new Set(lineIds).size).toBe(3);
    expect(lineIds).not.toContain(undefined);

    const line =
      'INSERT INTO "recipe_ingredients" ("id", "recipe_id", "position", "quantity", "unit", "unit_word", "product_id", "variant_id", "label", "note") VALUES';
    expect(statements).toEqual([
      `INSERT INTO "products" ("id", "name", "unique_key", "name_key", "position", "created_at", "updated_at") VALUES ('${pois}', 'Pois cassés', 'pois cassés', 'pois casses', 'a4', ${NOW}, ${NOW})`,
      `INSERT INTO "product_variants" ("id", "product_id", "name", "unique_key", "name_key", "position", "created_at", "updated_at") VALUES ('${noix}', 'p-huile', 'noix', 'noix', 'noix', 1, ${NOW}, ${NOW})`,
      `INSERT INTO "recipes" ("id", "slug", "name", "name_key", "draft", "steps", "created_at", "updated_at") VALUES ('${ID}', 'soupe-aux-pois', 'Soupe aux pois', 'soupe aux pois', 1, '["Rincer les pois.","Cuire 1 h à feu doux."]', ${NOW}, ${NOW})`,
      `${line} ('${lineIds[0]}', '${ID}', 0, 1.5, 'cup', NULL, '${pois}', NULL, NULL, 'rincés')`,
      `${line} ('${lineIds[1]}', '${ID}', 1, 1, 'tbsp', NULL, 'p-huile', '${noix}', NULL, NULL)`,
      `${line} ('${lineIds[2]}', '${ID}', 2, NULL, NULL, NULL, NULL, NULL, 'Eau', NULL)`,
    ]);
  });

  it("puts two new products after the last one, in the order of `create`", () => {
    const lines = [{ product: "Thé" }, { product: "Cumin" }];
    const state = {
      // Not in the store order, which is byte by byte: "Zz" < "a0" < "a3".
      products: ["a3", "Zz", "a0"].map((position) => ({
        id: position,
        name: `Produit ${position}`,
        position,
        variants: [],
      })),
      recipes: [],
    };
    const plan = resolve(example({ create: lines, ingredients: lines }), state);
    const rows = rowsIn("products", saveStatements(plan, state, NEW));
    expect(rows.map((row) => [row.name, row.position])).toEqual([
      ["'Thé'", "'a4'"],
      ["'Cumin'", "'a5'"],
    ]);
  });

  it("starts the store order of an empty catalog", () => {
    const lines = [{ product: "Thé", variant: "vert" }, { product: "Cumin" }];
    const plan = resolve(example({ create: lines, ingredients: lines }), EMPTY);
    const statements = saveStatements(plan, EMPTY, NEW);
    expect(rowsIn("products", statements).map((row) => row.position)).toEqual([
      "'a0'",
      "'a1'",
    ]);
    expect(rowsIn("product_variants", statements)).toMatchObject([
      { product_id: `'${plan.newProducts[0].id}'`, position: "0" },
    ]);
  });

  it("puts two new variants after the highest position of their product", () => {
    const state = {
      products: [
        {
          id: "p-huile",
          name: "Huile",
          position: "a0",
          variants: [
            { id: "v1", name: "olive", position: 4 },
            { id: "v2", name: "colza", position: 2 },
          ],
        },
      ],
      recipes: [],
    };
    const lines = ["noix", "lin"].map((variant) => ({
      product: "Huile",
      variant,
    }));
    const plan = resolve(example({ create: lines, ingredients: lines }), state);
    const rows = rowsIn("product_variants", saveStatements(plan, state, NEW));
    expect(rows.map((row) => [row.name, row.position])).toEqual([
      ["'noix'", "5"],
      ["'lin'", "6"],
    ]);
  });

  it("writes one row, a draft, for a recipe with nothing in it", () => {
    const plan = resolve(example({ create: [], ingredients: [], steps: [] }));
    const rows = rowsOf(saveStatements(plan, STATE, NEW));
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject(["recipes", { draft: "1", steps: "'[]'" }]);
  });
});

describe("a save that is read back", () => {
  beforeEach(async () => {
    await applyD1Migrations(env.DB, env.TEST_MIGRATIONS);
    await run([
      "DELETE FROM recipes",
      "DELETE FROM product_variants",
      "DELETE FROM products",
    ]);
  });

  const run = async (statements: string[]) => {
    const results = await env.DB.batch<Record<string, unknown>>(
      statements.map((sql) => env.DB.prepare(sql)),
    );
    return results.map((result) => result.results);
  };

  /** All kinds of values, and an apostrophe. */
  const full = () =>
    example({
      name: "Soupe d'hiver; -- l’autre",
      slug: "soupe-hiver",
      create: [
        { product: "Pois cassés" },
        { product: "Huile", variant: "noix" },
      ],
      ingredients: [
        { quantity: "⅓", unit: "tasse", product: "Pois cassés", note: "secs" },
        { quantity: 2, unit: "gousse", product: "Huile", variant: "noix" },
        { text: "Eau" },
      ],
    });

  /** The plan of a saved recipe, after these changes of the database. */
  async function saved(...changes: string[]) {
    const plan = resolve(full(), EMPTY);
    await run([...saveStatements(plan, EMPTY, NEW), ...changes]);
    return plan;
  }

  const ofLine = (position: number, change: string) =>
    `UPDATE recipe_ingredients SET ${change} WHERE position = ${position}`;

  it("is equal", async () => {
    const plan = await saved();
    expect(differences(plan, await run(READ_BACK(ID)))).toEqual([]);
  });

  it("is equal with other ids for the new products", async () => {
    await saved();
    const later = resolve(full(), EMPTY);
    expect(differences(later, await run(READ_BACK(ID)))).toEqual([]);
  });

  it("only reads, and only the recipe with this id", async () => {
    const plan = await saved();
    const statements = READ_BACK("l'autre");
    for (const statement of statements) expect(statement).toMatch(/^SELECT /);
    expect(await run(statements)).toEqual([[], []]);
    expect(differences(plan, [[], []])).not.toEqual([]);
  });

  it.each([
    ["name", "UPDATE recipes SET name = 'Autre'"],
    ["name_key", "UPDATE recipes SET name_key = 'autre'"],
    ["slug", "UPDATE recipes SET slug = 'autre'"],
    ["draft", "UPDATE recipes SET draft = 0"],
    ["steps", "UPDATE recipes SET steps = '[]'"],
    ["ingredients", "DELETE FROM recipe_ingredients WHERE position = 1"],
    ["ingredients[3].position", ofLine(2, "position = 7")],
    ["ingredients[1].quantity", ofLine(0, "quantity = 0.33")],
    ["ingredients[1].unit", ofLine(0, "unit = 'g'")],
    ["ingredients[1].unit", ofLine(0, "unit = NULL, unit_word = 'tasse'")],
    ["ingredients[2].unit", ofLine(1, "unit_word = 'gousses'")],
    [
      "ingredients[2].product",
      "UPDATE products SET name = 'Gras' WHERE name = 'Huile'",
    ],
    ["ingredients[2].variant", "UPDATE product_variants SET name = 'lin'"],
    ["ingredients[2].variant", ofLine(1, "variant_id = NULL")],
    ["ingredients[3].text", ofLine(2, "label = 'eau'")],
    ["ingredients[1].note", ofLine(0, "note = NULL")],
  ])("names the field that is different: %s (%s)", async (field, change) => {
    const plan = await saved(change);
    expect(differences(plan, await run(READ_BACK(ID)))).toEqual([field]);
  });

  it("names each field that is different", async () => {
    const plan = await saved(
      "UPDATE recipes SET name = 'Autre', steps = '[]'",
      ofLine(2, "note = 'froide'"),
    );
    expect(differences(plan, await run(READ_BACK(ID)))).toEqual([
      "name",
      "steps",
      "ingredients[3].note",
    ]);
  });
});

describe("formatRecipe", () => {
  it("prints the example of the spec", () => {
    expect(formatRecipe(resolve(example()))).toBe(`Soupe aux pois
/recettes/soupe-aux-pois (draft)

Ingredients
1. 1 ½ tasse | Pois cassés | rincés (new product)
2. 1 c. à soupe | Huile · noix (new variant)
3. Eau (plain text)

Steps
1. Rincer les pois.
2. Cuire 1 h à feu doux.

To create
- Product: Pois cassés
- Variant: Huile · noix`);
  });

  it("says when there is nothing", () => {
    const plan = resolve(example({ create: [], ingredients: [], steps: [] }));
    expect(formatRecipe(plan)).toBe(`Soupe aux pois
/recettes/soupe-aux-pois (draft)

Ingredients: none

Steps: none

To create: nothing`);
  });

  it("marks a new variant of a new product as both", () => {
    const lines = [{ product: "Thé", variant: "vert" }, { product: "Crème" }];
    const text = formatRecipe(
      resolve(example({ create: lines, ingredients: lines })),
    );
    expect(text).toContain("1. Thé · vert (new product, new variant)\n");
    expect(text).toContain("2. Crème\n");
    expect(text).toContain("- Product: Thé\n- Variant: Thé · vert");
  });

  it("prints no control character of the database", () => {
    const state = {
      products: [
        { id: "p", name: "Sel\u001b[31m", position: "a0", variants: [] },
      ],
      recipes: [],
    };
    const lines = [{ product: "x" }];
    const plan = resolve(example({ create: lines, ingredients: lines }), state);
    plan.names = [{ product: state.products[0].name, variant: null }];
    const text = formatRecipe(plan);
    expect(text).toContain("Sel\\u001b[31m");
    expect(text).not.toContain("\u001b");
  });
});

describe("formatNewItems", () => {
  it("names the new products and variants under its title", () => {
    expect(formatNewItems("Created", resolve(example()))).toBe(
      "Created\n- Product: Pois cassés\n- Variant: Huile · noix",
    );
  });

  it("says when nothing is new", () => {
    const plan = resolve(example({ create: [], ingredients: [] }));
    expect(formatNewItems("Created", plan)).toBe("Created: nothing");
  });
});

describe("formatCatalog", () => {
  const catalog = {
    place: "sandbox",
    where: "the sandbox (.wrangler/state)",
    state: STATE,
    unitWords: ["gousse", "pincée"],
  };

  it("prints JSON with the names, and no ids", () => {
    expect(JSON.parse(formatCatalog(catalog))).toEqual({
      place: "sandbox",
      where: "the sandbox (.wrangler/state)",
      products: [
        { name: "Huile", variants: ["olive"] },
        { name: "Crème", variants: [] },
        { name: "Pâte", variants: [] },
        { name: "Bouquet d’herbes", variants: [] },
      ],
      recipes: [{ name: "Crêpes dorées", slug: "crepes-dorees" }],
      unitWords: ["gousse", "pincée"],
    });
  });

  it("has one line for each product and each recipe", () => {
    const lines = formatCatalog(catalog).split("\n");
    expect(lines).toContain('{"name":"Huile","variants":["olive"]},');
    expect(lines).toContain('{"name":"Crêpes dorées","slug":"crepes-dorees"}');
  });

  it("is JSON for an empty database", () => {
    const text = formatCatalog({ ...catalog, state: EMPTY, unitWords: [] });
    expect(JSON.parse(text)).toMatchObject({
      products: [],
      recipes: [],
      unitWords: [],
    });
  });

  it("prints no control character, and keeps the values", () => {
    const name = 'a\u001b\u009b\u202e"\n';
    const text = formatCatalog({
      ...catalog,
      state: {
        products: [
          {
            id: "p",
            name,
            position: "a0",
            variants: [{ id: "v", name, position: 0 }],
          },
        ],
        recipes: [{ id: "r", name, slug: "a" }],
      },
      unitWords: [name],
    });
    expect(text.replaceAll("\n", "")).not.toMatch(/[\p{Cc}\p{Cf}]/u);
    expect(JSON.parse(text)).toMatchObject({
      products: [{ name, variants: [name] }],
      recipes: [{ name }],
      unitWords: [name],
    });
  });
});
