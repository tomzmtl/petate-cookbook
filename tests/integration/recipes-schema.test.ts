import { applyD1Migrations } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import { insertRow } from "../../scripts/lib/sql.mjs";

type Row = Record<string, string | number | null>;

async function run(...statements: string[]) {
  const results = await env.DB.batch<Row>(
    statements.map((sql) => env.DB.prepare(sql)),
  );
  return results.map((result) => result.results);
}

const readCatalogAndList = () =>
  run(
    "SELECT * FROM products ORDER BY id",
    "SELECT * FROM product_variants ORDER BY id",
    "SELECT * FROM list_entries ORDER BY id",
  );

async function ids(table: string, column = "id") {
  const [rows] = await run(`SELECT ${column} FROM ${table} ORDER BY ${column}`);
  return rows.map((row) => row[column]);
}

function product(id: string) {
  return insertRow("products", {
    id,
    name: `Produit ${id}`,
    unique_key: `produit ${id}`,
    name_key: `produit ${id}`,
    position: `a${id}`,
    created_at: 1,
    updated_at: 2,
  });
}

function variant(id: string, productId: string) {
  return insertRow("product_variants", {
    id,
    product_id: productId,
    name: `Variante ${id}`,
    unique_key: `variante ${id}`,
    name_key: `variante ${id}`,
    position: 0,
    created_at: 3,
    updated_at: 4,
  });
}

function entry(id: string, productId: string, variantId: string | null) {
  return insertRow("list_entries", {
    id,
    product_id: productId,
    variant_id: variantId,
    in_cart: 0,
    created_at: 5,
    checked_at: null,
  });
}

function recipe(id: string, values: Row = {}) {
  return insertRow("recipes", {
    id,
    slug: `recette-${id}`,
    name: `Recette ${id}`,
    name_key: `recette ${id}`,
    created_at: 6,
    updated_at: 7,
    ...values,
  });
}

function line(id: string, values: Row) {
  return insertRow("recipe_ingredients", {
    id,
    recipe_id: "r1",
    position: 0,
    ...values,
  });
}

function source(entryId: string, recipeId: string) {
  return insertRow("list_entry_sources", {
    list_entry_id: entryId,
    recipe_id: recipeId,
    created_at: 8,
  });
}

describe("migration 0005 (recipes)", () => {
  // Runs first: the other tests need all the migrations.
  it("keeps the existing rows", async () => {
    await applyD1Migrations(env.DB, env.TEST_MIGRATIONS.slice(0, 4));
    await run(product("p1"), variant("v1", "p1"), entry("e1", "p1", "v1"));
    const before = await readCatalogAndList();
    expect(before.map((rows) => rows.length)).toEqual([1, 1, 1]);

    await applyD1Migrations(env.DB, env.TEST_MIGRATIONS);

    expect(await readCatalogAndList()).toEqual(before);
    expect(await ids("recipes")).toEqual([]);
  });
});

describe("the tables for recipes", () => {
  // p1 has the variant v1, p2 has v2. The recipe r1 has no lines.
  beforeEach(async () => {
    await applyD1Migrations(env.DB, env.TEST_MIGRATIONS);
    await run(
      "DELETE FROM recipes",
      "DELETE FROM products",
      product("p1"),
      product("p2"),
      variant("v1", "p1"),
      variant("v2", "p2"),
      recipe("r1"),
    );
  });

  it("make a recipe a draft with no steps by default", async () => {
    const [rows] = await run("SELECT draft, steps FROM recipes");

    expect(rows).toEqual([{ draft: 1, steps: "[]" }]);
  });

  it.each<[string, Row, RegExp]>([
    ["a draft that is not 0 or 1", { draft: 2 }, /CHECK.*draft/],
    ["steps that are not JSON", { steps: "Mélanger" }, /CHECK.*steps/],
    ["steps that are not an array", { steps: '{"a":1}' }, /CHECK.*steps/],
    ["a slug that exists", { slug: "recette-r1" }, /UNIQUE.*recipes\.slug/],
  ])("refuse %s", async (_, values, message) => {
    await expect(run(recipe("r2", values))).rejects.toThrow(message);
    expect(await ids("recipes")).toEqual(["r1"]);
  });

  it.each<[string, Row]>([
    ["only a label", { label: "Sel" }],
    ["only a product", { product_id: "p1" }],
    ["a variant of its product", { product_id: "p1", variant_id: "v1" }],
    ["the smallest quantity", { label: "Sel", quantity: 0.01 }],
    ["a whole quantity and a unit", { label: "Sel", quantity: 2, unit: "g" }],
    ["a word as unit", { label: "Ail", quantity: 3, unit_word: "gousse" }],
  ])("accept a line with %s", async (_, values) => {
    await run(line("i1", values));

    expect(await ids("recipe_ingredients")).toEqual(["i1"]);
  });

  it.each<[string, Row, RegExp]>([
    ["the quantity 0", { label: "Sel", quantity: 0 }, /CHECK.*quantity/],
    ["a text as quantity", { label: "Sel", quantity: "x" }, /CHECK.*quantity/],
    ["no product and no label", { note: "émincé" }, /CHECK.*label/],
    [
      "a variant and no product",
      { label: "Sel", variant_id: "v1" },
      /CHECK.*variant_id/,
    ],
    [
      "a variant of another product",
      { product_id: "p1", variant_id: "v2" },
      /FOREIGN KEY constraint/,
    ],
    [
      "two units",
      { label: "Sel", quantity: 1, unit: "g", unit_word: "pincée" },
      /CHECK.*unit IS NULL OR unit_word IS NULL/,
    ],
    [
      "a unit and no quantity",
      { label: "Sel", unit: "g" },
      /CHECK.*quantity IS NOT NULL/,
    ],
    [
      "a word as unit and no quantity",
      { label: "Sel", unit_word: "pincée" },
      /CHECK.*quantity IS NOT NULL/,
    ],
  ])("refuse a line with %s", async (_, values, message) => {
    await expect(run(line("i1", values))).rejects.toThrow(message);
    expect(await ids("recipe_ingredients")).toEqual([]);
  });

  it("remove the lines and sources of a deleted recipe only", async () => {
    await run(
      recipe("r2"),
      line("i1", { product_id: "p1" }),
      line("i2", { recipe_id: "r2", product_id: "p1" }),
      entry("e1", "p1", null),
      source("e1", "r1"),
      source("e1", "r2"),
    );

    await run("DELETE FROM recipes WHERE id = 'r1'");

    expect(await ids("recipe_ingredients")).toEqual(["i2"]);
    expect(await ids("list_entry_sources", "recipe_id")).toEqual(["r2"]);
    expect(await ids("list_entries")).toEqual(["e1"]);
  });

  it("keep a used product or variant from being deleted", async () => {
    await run(
      line("i1", { product_id: "p1" }),
      line("i2", { product_id: "p2", variant_id: "v2" }),
    );

    for (const statement of [
      "DELETE FROM products WHERE id = 'p1'",
      "DELETE FROM products WHERE id = 'p2'",
      "DELETE FROM product_variants WHERE id = 'v2'",
    ]) {
      await expect(run(statement), statement).rejects.toThrow(
        /FOREIGN KEY constraint/,
      );
    }
    // The line with p1 names no variant, so v1 is not in use.
    await run("DELETE FROM product_variants WHERE id = 'v1'");

    expect(await ids("products")).toEqual(["p1", "p2"]);
    expect(await ids("product_variants")).toEqual(["v2"]);
  });

  it.each([
    ["a list entry", "DELETE FROM list_entries WHERE id = 'e1'"],
    ["an unused product on the list", "DELETE FROM products WHERE id = 'p1'"],
  ])("remove the sources with %s", async (_, statement) => {
    await run(
      entry("e1", "p1", "v1"),
      entry("e2", "p2", null),
      source("e1", "r1"),
      source("e2", "r1"),
    );

    await run(statement);

    expect(await ids("list_entry_sources", "list_entry_id")).toEqual(["e2"]);
    expect(await ids("recipes")).toEqual(["r1"]);
  });
});
