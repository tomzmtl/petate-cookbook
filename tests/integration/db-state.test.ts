import { applyD1Migrations } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  copyStatements,
  fingerprint,
  readRows,
  readSchema,
} from "../../scripts/lib/db-state.mjs";
import {
  compareWithLastPush,
  lastPushStatement,
  lastPushValue,
  parseLastPush,
} from "../../scripts/lib/push-guard.mjs";
import { insertRow } from "../../scripts/lib/sql.mjs";

async function run(statements: string[]) {
  const results = await env.DB.batch<Record<string, unknown>>(
    statements.map((sql) => env.DB.prepare(sql)),
  );
  return results.map((result) => result.results);
}

async function readState() {
  const schema = await readSchema(run);
  const { rows, lastPush } = await readRows(run, schema);
  return { schema, rows, lastPush, state: await fingerprint(schema, rows) };
}

function product(id: string, name: string, legacyTags: string | null = null) {
  return insertRow("products", {
    id,
    name,
    unique_key: name.toLowerCase(),
    name_key: name.toLowerCase(),
    position: `a${id}`,
    created_at: 1,
    updated_at: 2,
    legacy_tags: legacyTags,
  });
}

function variant(id: string, productId: string, name: string) {
  return insertRow("product_variants", {
    id,
    product_id: productId,
    name,
    unique_key: name,
    name_key: name,
    position: 0,
    created_at: 1,
    updated_at: 2,
  });
}

function entry(id: string, productId: string, variantId: string | null) {
  return insertRow("list_entries", {
    id,
    product_id: productId,
    variant_id: variantId,
    in_cart: variantId ? 1 : 0,
    created_at: 1,
    checked_at: variantId ? 3 : null,
  });
}

function ingredient(
  id: string,
  position: number,
  values: Record<string, string | number | null>,
) {
  return insertRow("recipe_ingredients", {
    id,
    recipe_id: "r1",
    position,
    ...values,
  });
}

const HARD_TEXT = "l'un \"deux\"; '); -- x\r\nligne\n👩‍🍳 🫒 cre\u0300me";

const EXTRA_TABLES = ["essai_recipes", "essai_photos", "essai_new"];
const dropExtraTables = () =>
  run(EXTRA_TABLES.map((table) => `DROP TABLE IF EXISTS ${table}`));

describe("a database with no tables", () => {
  // Runs first: `npm run dev` makes such a database when there is none.
  it("reads as empty", async () => {
    const { schema, rows, lastPush, state } = await readState();

    expect(schema).toEqual({ tables: {}, migrations: [], meta: false });
    expect(rows).toEqual({});
    expect(lastPush).toBeNull();
    expect(state.tables).toEqual({});
    expect(copyStatements(schema, rows)).toEqual([]);
  });
});

describe("a database with the migrations", () => {
  beforeEach(async () => {
    await applyD1Migrations(env.DB, env.TEST_MIGRATIONS);
    await run([
      "DELETE FROM recipes",
      "DELETE FROM products",
      "DELETE FROM meta WHERE key = 'last_push'",
      product("p1", "Produit un", HARD_TEXT),
      product("p2", HARD_TEXT),
      product("p3", "Produit trois"),
      variant("v1", "p1", "étiquette 1"),
      variant("v2", "p2", HARD_TEXT),
      entry("e1", "p1", "v1"),
      entry("e2", "p3", null),
    ]);
  });
  afterEach(dropExtraTables);

  it("gives the tables of the app and their migrations", async () => {
    const { schema, state } = await readState();

    expect(Object.keys(schema.tables).sort()).toEqual([
      "list_entries",
      "list_entry_sources",
      "product_variants",
      "products",
      "recipe_ingredients",
      "recipes",
    ]);
    expect(schema.tables.products.primaryKey).toEqual(["id"]);
    expect(schema.tables.products.columns).toContain("legacy_tags");
    expect(
      schema.tables.list_entries.references.map((r) => r.table).sort(),
    ).toEqual(["product_variants", "products"]);
    expect(schema.migrations).toEqual(env.TEST_MIGRATIONS.map((m) => m.name));
    expect(schema.meta).toBe(true);
    expect(state.tables.products.count).toBe(3);
  });

  it("gives the last push", async () => {
    expect((await readState()).lastPush).toBeNull();

    await run([insertRow("meta", { key: "last_push", value: '{"a":1}' })]);

    expect((await readState()).lastPush).toBe('{"a":1}');
  });

  it("copies the data over other data, and leaves meta alone", async () => {
    const source = await readState();
    const statements = copyStatements(source.schema, source.rows);

    await run([
      "DELETE FROM products WHERE id = 'p1'",
      "UPDATE products SET name = 'Autre' WHERE id = 'p2'",
      product("p9", "Produit neuf"),
      variant("v9", "p9", "neuve"),
      entry("e9", "p9", "v9"),
      insertRow("meta", { key: "last_push", value: "{}" }),
    ]);
    expect((await readState()).state.fingerprint).not.toBe(
      source.state.fingerprint,
    );
    await run(statements);

    const copy = await readState();
    expect(copy.rows).toEqual(source.rows);
    expect(copy.state).toEqual(source.state);
    expect(copy.lastPush).toBe("{}");
    expect(copy.rows.products.find((p) => p.id === "p2")?.name).toBe(HARD_TEXT);
  });

  it("copies a recipe with its lines and its source", async () => {
    await run([
      insertRow("recipes", {
        id: "r1",
        slug: "recette-un",
        name: HARD_TEXT,
        name_key: "recette un",
        draft: 0,
        steps: JSON.stringify([HARD_TEXT, "Servir"]),
        created_at: 1,
        updated_at: 2,
      }),
      ingredient("i1", 0, { product_id: "p1", variant_id: "v1", quantity: 2 }),
      ingredient("i2", 1, { product_id: "p3", quantity: 1 / 3, unit: "cup" }),
      ingredient("i3", 2, { label: HARD_TEXT, note: "au goût" }),
      insertRow("list_entry_sources", {
        list_entry_id: "e1",
        recipe_id: "r1",
        created_at: 4,
      }),
    ]);
    const source = await readState();
    expect(source.rows.recipe_ingredients.map((row) => row.quantity)).toEqual([
      2,
      1 / 3,
      null,
    ]);
    expect(source.rows.list_entry_sources).toHaveLength(1);
    const statements = copyStatements(source.schema, source.rows);

    await run([
      "UPDATE recipes SET name = 'Autre', draft = 1",
      "UPDATE recipe_ingredients SET quantity = 0.33 WHERE id = 'i2'",
      "DELETE FROM recipe_ingredients WHERE id = 'i3'",
      "DELETE FROM list_entry_sources",
    ]);
    expect((await readState()).state.fingerprint).not.toBe(
      source.state.fingerprint,
    );
    await run(statements);

    const copy = await readState();
    expect(copy.rows).toEqual(source.rows);
    expect(copy.state).toEqual(source.state);
  });

  it("copies a table that keeps its products from being deleted", async () => {
    await run([
      `CREATE TABLE essai_recipes (
         id INTEGER PRIMARY KEY,
         product_id TEXT NOT NULL REFERENCES products(id) ON DELETE RESTRICT,
         weight REAL
       )`,
      insertRow("essai_recipes", { id: 1, product_id: "p2", weight: 1.5 }),
    ]);
    const source = await readState();
    const statements = copyStatements(source.schema, source.rows);

    await run([
      "UPDATE essai_recipes SET product_id = 'p3'",
      "UPDATE products SET name = 'Autre' WHERE id = 'p1'",
    ]);
    await expect(run(["DELETE FROM products"])).rejects.toThrow(/FOREIGN KEY/);
    await run(statements);

    expect((await readState()).state).toEqual(source.state);
  });

  it("runs a push file, whose last_push then guards the data", async () => {
    const source = await readState();
    const push = [
      ...copyStatements(source.schema, source.rows),
      lastPushStatement(
        lastPushValue({
          pushedAt: "2026-12-22T12:00:00.000Z",
          state: source.state,
        }),
      ),
    ];
    const guard = async () => {
      const { schema, rows, lastPush } = await readState();
      return compareWithLastPush(parseLastPush(lastPush), schema, rows);
    };
    await run([
      "DELETE FROM products",
      product("p9", "Produit neuf"),
      insertRow("meta", { key: "last_push", value: "an earlier one" }),
    ]);

    await run(push);

    expect((await readState()).state).toEqual(source.state);
    expect((await guard()).result).toBe("unchanged");

    // What a later migration can do.
    await run([
      "ALTER TABLE list_entries ADD COLUMN essai TEXT DEFAULT 'x'",
      "CREATE TABLE essai_new (id TEXT PRIMARY KEY)",
    ]);
    try {
      expect((await guard()).result).toBe("unchanged");

      await run(["UPDATE list_entries SET in_cart = 0"]);
      expect(await guard()).toEqual({
        result: "changed",
        changes: [{ table: "list_entries", before: 2, now: 2 }],
      });

      await run(["INSERT INTO essai_new VALUES ('a')"]);
      expect((await guard()).changes).toContainEqual({
        table: "essai_new",
        before: null,
        now: 1,
      });
    } finally {
      await run(["ALTER TABLE list_entries DROP COLUMN essai"]);
    }
  });

  it("refuses a BLOB", async () => {
    await run([
      "CREATE TABLE essai_photos (id TEXT PRIMARY KEY, content)",
      "INSERT INTO essai_photos VALUES ('a', 'texte'), ('b', x'0102')",
    ]);

    await expect(readState()).rejects.toThrow(/essai_photos/);
  });
});
