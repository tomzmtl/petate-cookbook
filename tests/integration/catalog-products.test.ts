import { applyD1Migrations } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import { nameKey } from "../../src/lib/normalize";
import {
  createProduct,
  deleteProduct,
  getProduct,
  listProducts,
  moveProduct,
  renameProduct,
} from "../../src/lib/server/catalog/products";

const NOW = Date.UTC(2026, 11, 2, 12, 0, 0);

beforeEach(async () => {
  await applyD1Migrations(env.DB, env.TEST_MIGRATIONS);
  await env.DB.batch([
    env.DB.prepare("DELETE FROM recipes"),
    env.DB.prepare("DELETE FROM product_variants"),
    env.DB.prepare("DELETE FROM products"),
  ]);
});

const LATER = NOW + 60_000;

/** Creates a product that the test needs to exist. */
async function given(name: string) {
  const result = await createProduct(env.DB, name, NOW);
  if (!result.ok) throw new Error(`setup: couldn't create ${name}`);
  return result.product;
}

/** A recipe with one line that uses the product, and maybe a variant. */
async function givenRecipe(
  name: string,
  productId: string,
  variantId: string | null = null,
) {
  const id = nameKey(name);
  await env.DB.batch([
    env.DB.prepare(
      `INSERT INTO recipes (id, slug, name, name_key, created_at, updated_at)
       VALUES (?1, ?1, ?2, ?1, ?3, ?3)`,
    ).bind(id, name, NOW),
    env.DB.prepare(
      `INSERT INTO recipe_ingredients (id, recipe_id, position, product_id, variant_id)
       VALUES (?1, ?1, 0, ?2, ?3)`,
    ).bind(id, productId, variantId),
  ]);
}

async function addVariantRow(
  productId: string,
  id: string,
  name: string,
  position: number,
) {
  await env.DB.prepare(
    `INSERT INTO product_variants
       (id, product_id, name, unique_key, name_key, position, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
  )
    .bind(id, productId, name, name, name, position, NOW, NOW)
    .run();
}

async function rowFor(id: string) {
  return env.DB.prepare("SELECT * FROM products WHERE id = ?")
    .bind(id)
    .first<Record<string, unknown>>();
}

describe("createProduct", () => {
  it("stores the cleaned name, its key and the timestamps", async () => {
    const result = await createProduct(env.DB, "  Crème   sure ", NOW);

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.product.name).toBe("Crème sure");
    expect(await rowFor(result.product.id)).toMatchObject({
      name: "Crème sure",
      name_key: "creme sure",
      unique_key: "crème sure",
      created_at: NOW,
      updated_at: NOW,
    });
  });

  it("gives each product a UUID", async () => {
    const result = await createProduct(env.DB, "Olives", NOW);

    expect(result.ok && result.product.id).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/,
    );
  });

  it("puts a new product after every existing one in the store order", async () => {
    const first = await createProduct(env.DB, "Zucchini", NOW);
    const second = await createProduct(env.DB, "Ail", NOW);
    const third = await createProduct(env.DB, "Miel", NOW);

    const { results } = await env.DB.prepare(
      "SELECT id FROM products ORDER BY position",
    ).all<{ id: string }>();
    expect(results.map((row) => row.id)).toEqual(
      [first, second, third].map((r) => r.ok && r.product.id),
    );
  });

  it("refuses the same name in other capitals, pointing at the existing product", async () => {
    const existing = await createProduct(env.DB, "Crème", NOW);

    const result = await createProduct(env.DB, "CRÈME", NOW);

    expect(result).toEqual({
      ok: false,
      reason: "duplicate",
      existing: { id: existing.ok && existing.product.id, name: "Crème" },
    });
  });

  it("refuses a name typed without its accents", async () => {
    await createProduct(env.DB, "Crème", NOW);

    const result = await createProduct(env.DB, "creme", NOW);

    expect(result.ok === false && result.reason).toBe("duplicate");
  });

  it("creates a name that differs from an existing one by a typed accent", async () => {
    await createProduct(env.DB, "Pâte", NOW);

    const result = await createProduct(env.DB, "Pâté", NOW);

    expect(result.ok && result.product.name).toBe("Pâté");
  });

  it("points an unaccented duplicate at the closest of several accented names", async () => {
    // "Pate" first: created after "Pâté", it would itself be a duplicate.
    const pate = await createProduct(env.DB, "Pate", NOW);
    await createProduct(env.DB, "Pâté", NOW);
    await createProduct(env.DB, "Pâte", NOW);

    const result = await createProduct(env.DB, "PATE", NOW);

    expect(result).toEqual({
      ok: false,
      reason: "duplicate",
      existing: { id: pate.ok && pate.product.id, name: "Pate" },
    });
  });

  it("refuses an empty name", async () => {
    expect(await createProduct(env.DB, "   ", NOW)).toEqual({
      ok: false,
      reason: "empty",
    });
  });

  it("refuses a name over 80 characters", async () => {
    expect(await createProduct(env.DB, "a".repeat(81), NOW)).toEqual({
      ok: false,
      reason: "too-long",
    });
  });

  it("retries with a fresh key when another request took the same position", async () => {
    const first = await createProduct(env.DB, "Ail", NOW);
    const takenKey = first.ok ? first.product.position : "";
    // The first key offered is the one "Ail" already holds, as if another
    // request had inserted it between our read and our write.
    const offered: string[] = [];
    const clashingOnce = (after: string | null) => {
      const key = offered.length === 0 ? takenKey : `${after}V`;
      offered.push(key);
      return key;
    };

    const result = await createProduct(env.DB, "Miel", NOW, clashingOnce);

    expect(result.ok).toBe(true);
    expect(offered).toHaveLength(2);
    expect(result.ok && result.product.position > takenKey).toBe(true);
  });

  it("keeps retrying while several requests are adding products at once", async () => {
    const first = await createProduct(env.DB, "Ail", NOW);
    const takenKey = first.ok ? first.product.position : "";
    // Two lost races in a row (three devices, or a parallel test run).
    const offered: string[] = [];
    const clashingTwice = (after: string | null) => {
      const key = offered.length < 2 ? takenKey : `${after}V`;
      offered.push(key);
      return key;
    };

    const result = await createProduct(env.DB, "Miel", NOW, clashingTwice);

    expect(result.ok).toBe(true);
    expect(offered).toHaveLength(3);
  });
});

describe("listProducts", () => {
  it("returns nothing for an empty catalog", async () => {
    expect(await listProducts(env.DB)).toEqual([]);
  });

  it("sorts by name key, so accented and ligatured names sit with their letter", async () => {
    for (const name of ["Farine", "Œufs", "Eau", "Épices", "olives"]) {
      await createProduct(env.DB, name, NOW);
    }

    const names = (await listProducts(env.DB)).map((p) => p.name);

    expect(names).toEqual(["Eau", "Épices", "Farine", "Œufs", "olives"]);
  });

  it("keeps names that differ only by accents next to each other", async () => {
    for (const name of ["Pâté", "Poivre", "Pâte", "Pain"]) {
      await createProduct(env.DB, name, NOW);
    }

    const names = (await listProducts(env.DB)).map((p) => p.name);

    expect(names).toEqual(["Pain", "Pâte", "Pâté", "Poivre"]);
  });

  it("breaks a tie in name key by the accented spelling, not by id", async () => {
    // Ids in the opposite order, so sorting by id alone would put Pâté first.
    const insert = env.DB.prepare(
      `INSERT INTO products
         (id, name, unique_key, name_key, position, created_at, updated_at)
       VALUES (?, ?, ?, 'pate', ?, ?, ?)`,
    );
    await env.DB.batch([
      insert.bind("a", "Pâté", "pâté", "a0", NOW, NOW),
      insert.bind("z", "Pâte", "pâte", "a1", NOW, NOW),
    ]);

    const names = (await listProducts(env.DB)).map((p) => p.name);

    expect(names).toEqual(["Pâte", "Pâté"]);
  });

  it("includes each product's variants in their own order", async () => {
    const olives = await createProduct(env.DB, "Olives", NOW);
    const sel = await createProduct(env.DB, "Sel", NOW);
    if (!olives.ok || !sel.ok) throw new Error("setup failed");
    const insert = env.DB.prepare(
      `INSERT INTO product_variants
         (id, product_id, name, unique_key, name_key, position, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    );
    await env.DB.batch([
      insert.bind(
        "v3",
        olives.product.id,
        "kalamata",
        "kalamata",
        "kalamata",
        2,
        NOW,
        NOW,
      ),
      insert.bind(
        "v1",
        olives.product.id,
        "vertes",
        "vertes",
        "vertes",
        0,
        NOW,
        NOW,
      ),
      insert.bind(
        "v2",
        olives.product.id,
        "noires",
        "noires",
        "noires",
        1,
        NOW,
        NOW,
      ),
    ]);

    const products = await listProducts(env.DB);

    expect(products.find((p) => p.name === "Olives")?.variants).toEqual([
      { id: "v1", name: "vertes" },
      { id: "v2", name: "noires" },
      { id: "v3", name: "kalamata" },
    ]);
    expect(products.find((p) => p.name === "Sel")?.variants).toEqual([]);
  });
});

describe("getProduct", () => {
  it("returns the product with its variants in order", async () => {
    const olives = await given("Olives");
    await addVariantRow(olives.id, "v2", "noires", 1);
    await addVariantRow(olives.id, "v1", "vertes", 0);

    expect(await getProduct(env.DB, olives.id)).toEqual({
      id: olives.id,
      name: "Olives",
      position: olives.position,
      variants: [
        { id: "v1", name: "vertes" },
        { id: "v2", name: "noires" },
      ],
    });
  });

  it("returns null for an unknown id", async () => {
    expect(await getProduct(env.DB, "inconnu")).toBeNull();
  });
});

describe("renameProduct", () => {
  it("stores the cleaned name, both keys and the time", async () => {
    const product = await given("Creme sure");

    const result = await renameProduct(
      env.DB,
      product.id,
      " Crème  fraîche ",
      LATER,
    );

    expect(result).toEqual({ ok: true });
    expect(await rowFor(product.id)).toMatchObject({
      name: "Crème fraîche",
      unique_key: "crème fraîche",
      name_key: "creme fraiche",
      created_at: NOW,
      updated_at: LATER,
    });
  });

  it("lets a product fix its own accents and capitals", async () => {
    const product = await given("creme");

    expect(await renameProduct(env.DB, product.id, "Crème", LATER)).toEqual({
      ok: true,
    });
  });

  // Pressing Enter in an unchanged field sends a rename to the same name.
  it.each([
    ["Crème", "Crème"],
    ["Crème", "CRÈME"],
    ["Lait", "lait"],
  ])("lets %j be renamed %j, not a duplicate of itself", async (from, to) => {
    const product = await given(from);

    expect(await renameProduct(env.DB, product.id, to, LATER)).toEqual({
      ok: true,
    });
    expect((await getProduct(env.DB, product.id))?.name).toBe(to);
  });

  it("keeps the store position", async () => {
    const product = await given("Ail");

    await renameProduct(env.DB, product.id, "Ail des ours", LATER);

    expect((await getProduct(env.DB, product.id))?.position).toBe(
      product.position,
    );
  });

  it("refuses another product's name, pointing at it", async () => {
    const creme = await given("Crème");
    const other = await given("Lait");

    expect(await renameProduct(env.DB, other.id, "creme", LATER)).toEqual({
      ok: false,
      reason: "duplicate",
      existing: { id: creme.id, name: "Crème" },
    });
    expect((await getProduct(env.DB, other.id))?.name).toBe("Lait");
  });

  it("allows a name that differs from another product's by a typed accent", async () => {
    await given("Pâte");
    const other = await given("Lait");

    expect(await renameProduct(env.DB, other.id, "Pâté", LATER)).toEqual({
      ok: true,
    });
  });

  it.each([
    ["  ", "empty"],
    ["a".repeat(81), "too-long"],
  ])("refuses %j as %s", async (name, reason) => {
    const product = await given("Lait");

    expect(await renameProduct(env.DB, product.id, name, LATER)).toEqual({
      ok: false,
      reason,
    });
  });

  it("reports an unknown id", async () => {
    expect(await renameProduct(env.DB, "inconnu", "Lait", LATER)).toEqual({
      ok: false,
      reason: "not-found",
    });
  });

  it("reports a name taken by another request meanwhile as a duplicate", async () => {
    const lait = await given("Lait");

    const result = await renameProduct(racingDb(), lait.id, "Crème", LATER);

    expect(result).toEqual({
      ok: false,
      reason: "duplicate",
      existing: { id: "rival", name: "Crème" },
    });
    expect((await getProduct(env.DB, lait.id))?.name).toBe("Lait");
  });

  // The real D1, wrapped so that another request inserts "Crème" between our
  // duplicate check and our UPDATE: the UNIQUE constraint then refuses our
  // write, and the retry must report the rival.
  function racingDb(): D1Database {
    let raced = false;
    return new Proxy(env.DB, {
      get(target, property) {
        if (property === "prepare") {
          return (sql: string) => {
            const statement = target.prepare(sql);
            if (raced || !sql.trimStart().startsWith("UPDATE products")) {
              return statement;
            }
            raced = true;
            return {
              bind: (...values: unknown[]) => ({
                run: async () => {
                  await target
                    .prepare(
                      `INSERT INTO products
                         (id, name, unique_key, name_key, position, created_at, updated_at)
                       VALUES ('rival', 'Crème', 'crème', 'creme', 'zz', 0, 0)`,
                    )
                    .run();
                  return statement.bind(...values).run();
                },
              }),
            };
          };
        }
        const value = Reflect.get(target, property);
        return typeof value === "function" ? value.bind(target) : value;
      },
    });
  }
});

describe("deleteProduct", () => {
  /**
   * The database, where `action` happens directly before each statement that
   * contains `sql` runs: another request at the same moment.
   */
  function racing(sql: string, action: () => Promise<unknown>): D1Database {
    return new Proxy(env.DB, {
      get(target, property) {
        if (property === "prepare") {
          return (text: string) => {
            const statement = target.prepare(text);
            if (!text.includes(sql)) return statement;
            return {
              bind: (...values: unknown[]) => ({
                run: async () => {
                  await action();
                  return statement.bind(...values).run();
                },
              }),
            };
          };
        }
        const value = Reflect.get(target, property);
        return typeof value === "function" ? value.bind(target) : value;
      },
    });
  }

  it("removes the product and its variants", async () => {
    const olives = await given("Olives");
    const sel = await given("Sel");
    await addVariantRow(olives.id, "v1", "vertes", 0);
    await addVariantRow(sel.id, "v2", "fin", 0);

    expect(await deleteProduct(env.DB, olives.id)).toEqual({ ok: true });

    expect(await getProduct(env.DB, olives.id)).toBeNull();
    const variants = await env.DB.prepare(
      "SELECT id FROM product_variants",
    ).all<{ id: string }>();
    expect(variants.results.map((v) => v.id)).toEqual(["v2"]);
  });

  it("reports an unknown id", async () => {
    expect(await deleteProduct(env.DB, "inconnu")).toEqual({
      ok: false,
      reason: "not-found",
    });
  });

  it("refuses a product that recipes use, and names them", async () => {
    const ail = await given("Ail");
    await givenRecipe("Salade", ail.id);
    await givenRecipe("Marmite", ail.id);

    expect(await deleteProduct(env.DB, ail.id)).toEqual({
      ok: false,
      reason: "used-by-recipes",
      recipes: [
        { name: "Marmite", slug: "marmite" },
        { name: "Salade", slug: "salade" },
      ],
    });
    expect(await getProduct(env.DB, ail.id)).not.toBeNull();
  });

  it("refuses a product used through a variant, and keeps its variants", async () => {
    const olives = await given("Olives");
    await addVariantRow(olives.id, "v1", "vertes", 0);
    await addVariantRow(olives.id, "v2", "kalamata", 1);
    await givenRecipe("Salade", olives.id, "v2");

    expect(await deleteProduct(env.DB, olives.id)).toMatchObject({
      reason: "used-by-recipes",
      recipes: [{ name: "Salade" }],
    });
    expect((await getProduct(env.DB, olives.id))!.variants).toHaveLength(2);
  });

  it("refuses in the same way when a recipe starts to use it at the same moment", async () => {
    const ail = await given("Ail");
    const db = racing("DELETE FROM products", () =>
      givenRecipe("Salade", ail.id),
    );

    expect(await deleteProduct(db, ail.id)).toMatchObject({
      ok: false,
      reason: "used-by-recipes",
      recipes: [{ name: "Salade" }],
    });
  });

  it("tries again when the recipe goes away at the same moment", async () => {
    const ail = await given("Ail");
    await givenRecipe("Salade", ail.id);
    const db = racing("FROM recipes", () =>
      env.DB.prepare("DELETE FROM recipes").run(),
    );

    expect(await deleteProduct(db, ail.id)).toEqual({ ok: true });
    expect(await getProduct(env.DB, ail.id)).toBeNull();
  });

  it("fails loudly when the database refuses and no recipe is the reason", async () => {
    const ail = await given("Ail");
    let recipes = 0;
    // Each deletion finds a new recipe, which is gone when it's looked up.
    const db = racing("FROM products", () =>
      givenRecipe(`Salade ${++recipes}`, ail.id),
    );
    const failing = new Proxy(db, {
      get(target, property) {
        const value = Reflect.get(target, property);
        if (property !== "prepare") return value;
        return (sql: string) => {
          if (!sql.includes("FROM recipes")) return value(sql);
          return {
            bind: () => env.DB.prepare("SELECT 1 FROM recipes WHERE id = ''"),
          };
        };
      },
    });

    await expect(deleteProduct(failing, ail.id)).rejects.toThrow(
      "FOREIGN KEY constraint",
    );
    expect(recipes).toBe(2);
  });
});

describe("moveProduct", () => {
  /** Products created in this store order; returns their ids by name. */
  async function storeOrder(...names: string[]) {
    const ids: Record<string, string> = {};
    for (const name of names) ids[name] = (await given(name)).id;
    return ids;
  }

  async function namesInStoreOrder() {
    const { results } = await env.DB.prepare(
      "SELECT name FROM products ORDER BY position",
    ).all<{ name: string }>();
    return results.map((row) => row.name);
  }

  it("puts a product between two neighbours", async () => {
    const ids = await storeOrder("A", "B", "C", "D");

    const result = await moveProduct(
      env.DB,
      ids.D,
      { after: ids.A, before: ids.B },
      LATER,
    );

    expect(result).toEqual({ ok: true });
    expect(await namesInStoreOrder()).toEqual(["A", "D", "B", "C"]);
  });

  it("puts it right after `after` when the neighbours aren't adjacent", async () => {
    // On the shopping list only A and D are shown; B and C aren't on it.
    const ids = await storeOrder("A", "B", "C", "D", "E");

    await moveProduct(env.DB, ids.E, { after: ids.A, before: ids.D }, LATER);

    expect(await namesInStoreOrder()).toEqual(["A", "E", "B", "C", "D"]);
  });

  it("moves to the end with only `after`", async () => {
    const ids = await storeOrder("A", "B", "C");

    await moveProduct(env.DB, ids.A, { after: ids.C, before: null }, LATER);

    expect(await namesInStoreOrder()).toEqual(["B", "C", "A"]);
  });

  it("moves to the start with only `before`", async () => {
    const ids = await storeOrder("A", "B", "C");

    await moveProduct(env.DB, ids.C, { after: null, before: ids.A }, LATER);

    expect(await namesInStoreOrder()).toEqual(["C", "A", "B"]);
  });

  it("puts it right before `before` when only that is given", async () => {
    const ids = await storeOrder("A", "B", "C", "D");

    await moveProduct(env.DB, ids.D, { after: null, before: ids.C }, LATER);

    expect(await namesInStoreOrder()).toEqual(["A", "B", "D", "C"]);
  });

  it("changes only the moved row", async () => {
    const ids = await storeOrder("A", "B", "C", "D");
    const before = await env.DB.prepare(
      "SELECT * FROM products ORDER BY id",
    ).all<Record<string, unknown>>();

    await moveProduct(env.DB, ids.D, { after: ids.A, before: ids.B }, LATER);

    const after = await env.DB.prepare(
      "SELECT * FROM products ORDER BY id",
    ).all<Record<string, unknown>>();
    const changed = after.results.filter(
      (row, i) => JSON.stringify(row) !== JSON.stringify(before.results[i]),
    );
    expect(changed.map((row) => row.id)).toEqual([ids.D]);
    expect(changed[0].updated_at).toBe(LATER);
  });

  it("keeps finding room when moved into the same slot again and again", async () => {
    const ids = await storeOrder("A", "B", "C", "D");

    for (let i = 0; i < 30; i++) {
      const mover = i % 2 === 0 ? ids.C : ids.D;
      const result = await moveProduct(
        env.DB,
        mover,
        { after: ids.A, before: ids.B },
        LATER,
      );
      expect(result).toEqual({ ok: true });
    }

    const order = await namesInStoreOrder();
    expect(order[0]).toBe("A");
    expect(order[3]).toBe("B");
  });

  it("gives two products moved into the same slot at once each their own key", async () => {
    // Two tabs dragging at the same moment compute the same key; the UNIQUE
    // constraint refuses one, which retries next to the other.
    const ids = await storeOrder("A", "B", "C", "D");

    const results = await Promise.all([
      moveProduct(env.DB, ids.C, { after: ids.A, before: ids.B }, LATER),
      moveProduct(env.DB, ids.D, { after: ids.A, before: ids.B }, LATER),
    ]);

    expect(results).toEqual([{ ok: true }, { ok: true }]);
    const order = await namesInStoreOrder();
    expect(order[0]).toBe("A");
    expect(order.slice(1, 3).sort()).toEqual(["C", "D"]);
    expect(order[3]).toBe("B");
  });

  it("reports an unknown product", async () => {
    const ids = await storeOrder("A", "B");

    expect(
      await moveProduct(
        env.DB,
        "inconnu",
        { after: ids.A, before: ids.B },
        LATER,
      ),
    ).toEqual({ ok: false, reason: "not-found" });
  });

  it.each([
    ["no neighbour at all", () => ({ after: null, before: null })],
    ["an unknown `after`", () => ({ after: "inconnu", before: null })],
    // A product deleted in another tab, say.
    ["an unknown `before`", () => ({ after: null, before: "inconnu" })],
    [
      "the same product on both sides",
      (ids: Record<string, string>) => ({ after: ids.A, before: ids.A }),
    ],
    [
      "neighbours in the wrong order",
      (ids: Record<string, string>) => ({ after: ids.B, before: ids.A }),
    ],
    [
      "itself as `after`",
      (ids: Record<string, string>) => ({ after: ids.C, before: null }),
    ],
    [
      "itself as `before`",
      (ids: Record<string, string>) => ({ after: null, before: ids.C }),
    ],
  ])("refuses %s", async (_, neighbours) => {
    const ids = await storeOrder("A", "B", "C");

    expect(await moveProduct(env.DB, ids.C, neighbours(ids), LATER)).toEqual({
      ok: false,
      reason: "invalid-neighbours",
    });
    expect(await namesInStoreOrder()).toEqual(["A", "B", "C"]);
  });
});
