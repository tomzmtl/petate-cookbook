import { applyD1Migrations } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import { nameKey } from "../../src/lib/normalize";
import {
  createProduct,
  getProduct,
  listProducts,
} from "../../src/lib/server/catalog/products";
import {
  addVariant,
  deleteVariant,
  moveVariant,
  renameVariant,
} from "../../src/lib/server/catalog/variants";

const NOW = Date.UTC(2026, 11, 2, 12, 0, 0);
const LATER = NOW + 60_000;

beforeEach(async () => {
  await applyD1Migrations(env.DB, env.TEST_MIGRATIONS);
  await env.DB.batch([
    env.DB.prepare("DELETE FROM recipes"),
    env.DB.prepare("DELETE FROM product_variants"),
    env.DB.prepare("DELETE FROM products"),
  ]);
});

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

/** A product with these variants, added in order. */
async function given(name: string, variants: string[] = []) {
  const created = await createProduct(env.DB, name, NOW);
  if (!created.ok) throw new Error(`setup: couldn't create ${name}`);
  for (const variant of variants) {
    const added = await addVariant(env.DB, created.product.id, variant, NOW);
    if (!added.ok) throw new Error(`setup: couldn't add ${variant}`);
  }
  return (await getProduct(env.DB, created.product.id))!;
}

async function variantNames(productId: string) {
  return (await getProduct(env.DB, productId))!.variants.map((v) => v.name);
}

async function positions(productId: string) {
  const { results } = await env.DB.prepare(
    "SELECT position FROM product_variants WHERE product_id = ? ORDER BY position",
  )
    .bind(productId)
    .all<{ position: number }>();
  return results.map((row) => row.position);
}

describe("addVariant", () => {
  it("adds variants in order, numbered from 0", async () => {
    const olives = await given("Olives", ["vertes", "noires", "kalamata"]);

    expect(olives.variants.map((v) => v.name)).toEqual([
      "vertes",
      "noires",
      "kalamata",
    ]);
    expect(await positions(olives.id)).toEqual([0, 1, 2]);
  });

  it("stores the cleaned name and both keys", async () => {
    const olives = await given("Olives");

    const result = await addVariant(env.DB, olives.id, "  Dénoyautées ", NOW);

    expect(result.ok).toBe(true);
    const row = await env.DB.prepare(
      "SELECT name, unique_key, name_key, created_at FROM product_variants",
    ).first();
    expect(row).toEqual({
      name: "Dénoyautées",
      unique_key: "dénoyautées",
      name_key: "denoyautees",
      created_at: NOW,
    });
  });

  it("refuses a variant the product already has, by the product rule", async () => {
    const olives = await given("Olives", ["Pâte"]);

    expect(await addVariant(env.DB, olives.id, "pate", NOW)).toEqual({
      ok: false,
      reason: "duplicate",
      existing: { id: olives.variants[0].id, name: "Pâte" },
    });
    expect((await addVariant(env.DB, olives.id, "Pâté", NOW)).ok).toBe(true);
  });

  it("reports the first clashing variant by spelling, as for products", async () => {
    // "pate" clashes with both; neither is spelled the same, so the first by
    // unique key is reported ("pâte" before "pâté"), not the first in order.
    const pates = await given("Pâtes", ["Pâté", "Pâte"]);

    const result = await addVariant(env.DB, pates.id, "pate", NOW);

    expect(
      result.ok === false &&
        result.reason === "duplicate" &&
        result.existing.name,
    ).toBe("Pâte");
  });

  it("numbers each product's variants from 0", async () => {
    const olives = await given("Olives", ["vertes", "noires", "kalamata"]);
    const raisins = await given("Raisins", ["secs", "frais"]);

    expect(await positions(olives.id)).toEqual([0, 1, 2]);
    expect(await positions(raisins.id)).toEqual([0, 1]);
  });

  it("allows the same variant name on two products", async () => {
    await given("Olives", ["noires"]);
    const raisins = await given("Raisins");

    expect((await addVariant(env.DB, raisins.id, "noires", NOW)).ok).toBe(true);
  });

  it.each([
    ["  ", "empty"],
    ["a".repeat(81), "too-long"],
  ])("refuses %j as %s", async (name, reason) => {
    const olives = await given("Olives");

    expect(await addVariant(env.DB, olives.id, name, NOW)).toEqual({
      ok: false,
      reason,
    });
  });

  it("reports an unknown product", async () => {
    expect(await addVariant(env.DB, "inconnu", "vertes", NOW)).toEqual({
      ok: false,
      reason: "not-found",
    });
  });
});

describe("renameVariant", () => {
  it("renames in place, keeping the order", async () => {
    const olives = await given("Olives", ["vertes", "noires"]);

    const result = await renameVariant(
      env.DB,
      olives.id,
      olives.variants[0].id,
      "Vertes farcies",
      LATER,
    );

    expect(result).toEqual({ ok: true });
    expect(await variantNames(olives.id)).toEqual(["Vertes farcies", "noires"]);
  });

  it("lets a variant fix its own accents and capitals", async () => {
    const creme = await given("Crème", ["epaisse"]);

    const result = await renameVariant(
      env.DB,
      creme.id,
      creme.variants[0].id,
      "Épaisse",
      LATER,
    );

    expect(result).toEqual({ ok: true });
  });

  // Pressing Enter in an unchanged variant field sends a rename to the same
  // name: the default button of each variant's form is Renommer.
  it.each([
    ["vertes", "vertes"],
    ["vertes", "Vertes"],
    ["épaisse", "ÉPAISSE"],
  ])("lets %j be renamed %j, not a duplicate of itself", async (from, to) => {
    const product = await given("Produit", [from, "autre"]);

    const result = await renameVariant(
      env.DB,
      product.id,
      product.variants[0].id,
      to,
      LATER,
    );

    expect(result).toEqual({ ok: true });
    expect(await variantNames(product.id)).toEqual([to, "autre"]);
  });

  it("refuses another variant's name on the same product", async () => {
    const olives = await given("Olives", ["vertes", "noires"]);

    expect(
      await renameVariant(
        env.DB,
        olives.id,
        olives.variants[1].id,
        "VERTES",
        LATER,
      ),
    ).toEqual({
      ok: false,
      reason: "duplicate",
      existing: { id: olives.variants[0].id, name: "vertes" },
    });
  });

  it("reports a variant of another product as not found", async () => {
    const olives = await given("Olives", ["vertes"]);
    const raisins = await given("Raisins");

    expect(
      await renameVariant(
        env.DB,
        raisins.id,
        olives.variants[0].id,
        "secs",
        LATER,
      ),
    ).toEqual({ ok: false, reason: "not-found" });
    expect(await variantNames(olives.id)).toEqual(["vertes"]);
  });
});

describe("deleteVariant", () => {
  /**
   * The database, where `action` happens directly before the batch that
   * deletes: another request at the same moment.
   */
  function racing(action: () => Promise<unknown>): D1Database {
    return new Proxy(env.DB, {
      get(target, property) {
        if (property === "batch") {
          return async (statements: D1PreparedStatement[]) => {
            await action();
            return target.batch(statements);
          };
        }
        const value = Reflect.get(target, property);
        return typeof value === "function" ? value.bind(target) : value;
      },
    });
  }

  it("refuses a variant that a recipe uses, and leaves the order as it was", async () => {
    const olives = await given("Olives", ["vertes", "noires", "kalamata"]);
    // Numbering with a gap, which a deletion would close.
    await env.DB.prepare(
      "UPDATE product_variants SET position = 7 WHERE id = ?",
    )
      .bind(olives.variants[2].id)
      .run();
    await givenRecipe("Salade", olives.id, olives.variants[1].id);

    expect(
      await deleteVariant(env.DB, olives.id, olives.variants[1].id),
    ).toEqual({
      ok: false,
      reason: "used-by-recipes",
      recipes: [{ name: "Salade", slug: "salade" }],
    });
    expect(await variantNames(olives.id)).toEqual([
      "vertes",
      "noires",
      "kalamata",
    ]);
    expect(await positions(olives.id)).toEqual([0, 1, 7]);
  });

  it("deletes a free variant of a product that a recipe uses", async () => {
    const olives = await given("Olives", ["vertes", "kalamata"]);
    await givenRecipe("Salade", olives.id, olives.variants[1].id);
    await givenRecipe("Marmite", olives.id);

    expect(
      await deleteVariant(env.DB, olives.id, olives.variants[0].id),
    ).toEqual({ ok: true });
    expect(await variantNames(olives.id)).toEqual(["kalamata"]);
  });

  it("refuses in the same way when a recipe starts to use it at the same moment", async () => {
    const olives = await given("Olives", ["vertes"]);
    const vertes = olives.variants[0].id;
    const db = racing(() => givenRecipe("Salade", olives.id, vertes));

    expect(await deleteVariant(db, olives.id, vertes)).toMatchObject({
      ok: false,
      reason: "used-by-recipes",
      recipes: [{ name: "Salade" }],
    });
  });

  it("removes it and closes the gap in the numbering", async () => {
    const olives = await given("Olives", ["vertes", "noires", "kalamata"]);

    expect(
      await deleteVariant(env.DB, olives.id, olives.variants[1].id),
    ).toEqual({ ok: true });

    expect(await variantNames(olives.id)).toEqual(["vertes", "kalamata"]);
    expect(await positions(olives.id)).toEqual([0, 1]);
  });

  it("survives a double-tap: two deletes at once leave the numbering intact", async () => {
    const olives = await given("Olives", ["a", "b", "c", "d"]);
    const b = olives.variants[1].id;

    await Promise.all([
      deleteVariant(env.DB, olives.id, b),
      deleteVariant(env.DB, olives.id, b),
    ]);

    expect(await variantNames(olives.id)).toEqual(["a", "c", "d"]);
    expect(await positions(olives.id)).toEqual([0, 1, 2]);
  });

  it("leaves other products' numbering alone", async () => {
    const olives = await given("Olives", ["vertes", "noires", "kalamata"]);
    const raisins = await given("Raisins", ["secs", "frais"]);

    await deleteVariant(env.DB, olives.id, olives.variants[0].id);

    expect(await positions(olives.id)).toEqual([0, 1]);
    expect(await positions(raisins.id)).toEqual([0, 1]);
  });

  it("renumbers tied variants in the order they're shown", async () => {
    // Three variants tied at 0, shown by id: a (vertes), m, z (noires).
    const olives = await given("Olives");
    const insert = env.DB.prepare(
      `INSERT INTO product_variants
         (id, product_id, name, unique_key, name_key, position, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, 0, ?, ?)`,
    );
    await env.DB.batch([
      insert.bind("z", olives.id, "noires", "noires", "noires", NOW, NOW),
      insert.bind("a", olives.id, "vertes", "vertes", "vertes", NOW, NOW),
      insert.bind("m", olives.id, "kalamata", "kalamata", "kalamata", NOW, NOW),
    ]);

    await deleteVariant(env.DB, olives.id, "m");

    expect(await variantNames(olives.id)).toEqual(["vertes", "noires"]);
    expect(await positions(olives.id)).toEqual([0, 1]);
  });

  it("puts a variant added after a deletion last", async () => {
    const olives = await given("Olives", ["vertes", "noires"]);
    await deleteVariant(env.DB, olives.id, olives.variants[0].id);

    await addVariant(env.DB, olives.id, "kalamata", NOW);

    expect(await variantNames(olives.id)).toEqual(["noires", "kalamata"]);
    expect(await positions(olives.id)).toEqual([0, 1]);
  });

  it("reports a variant of another product as not found", async () => {
    const olives = await given("Olives", ["vertes"]);
    const raisins = await given("Raisins");

    expect(
      await deleteVariant(env.DB, raisins.id, olives.variants[0].id),
    ).toEqual({ ok: false, reason: "not-found" });
    expect(await variantNames(olives.id)).toEqual(["vertes"]);
  });
});

describe("moveVariant", () => {
  it("moves a variant up, swapping it with the one above", async () => {
    const olives = await given("Olives", ["vertes", "noires", "kalamata"]);

    expect(
      await moveVariant(env.DB, olives.id, olives.variants[2].id, "up", LATER),
    ).toEqual({ ok: true });

    expect(await variantNames(olives.id)).toEqual([
      "vertes",
      "kalamata",
      "noires",
    ]);
    expect(await positions(olives.id)).toEqual([0, 1, 2]);
  });

  it("moves a variant down", async () => {
    const olives = await given("Olives", ["vertes", "noires", "kalamata"]);

    await moveVariant(env.DB, olives.id, olives.variants[0].id, "down", LATER);

    expect(await variantNames(olives.id)).toEqual([
      "noires",
      "vertes",
      "kalamata",
    ]);
  });

  it("leaves the first variant in place when moved up, and the last when moved down", async () => {
    const olives = await given("Olives", ["vertes", "noires"]);

    expect(
      await moveVariant(env.DB, olives.id, olives.variants[0].id, "up", LATER),
    ).toEqual({ ok: true });
    expect(
      await moveVariant(
        env.DB,
        olives.id,
        olives.variants[1].id,
        "down",
        LATER,
      ),
    ).toEqual({ ok: true });

    expect(await variantNames(olives.id)).toEqual(["vertes", "noires"]);
    expect(await positions(olives.id)).toEqual([0, 1]);
  });

  it("keeps the intended order when another tab deletes a variant meanwhile", async () => {
    // a, b, c, d at 0..3; ids chosen so that a tie between b and d would be
    // broken in d's favour. The move reads the list, then another tab
    // deletes a (renumbering b, c, d to 0..2), then the move writes.
    const olives = await given("Olives");
    const insert = env.DB.prepare(
      `INSERT INTO product_variants
         (id, product_id, name, unique_key, name_key, position, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    );
    await env.DB.batch(
      [
        ["v-a", "a"],
        ["v-z", "b"],
        ["v-c", "c"],
        ["v-b", "d"],
      ].map(([id, name], position) =>
        insert.bind(id, olives.id, name, name, name, position, NOW, NOW),
      ),
    );
    let raced = false;
    const racingDb = new Proxy(env.DB, {
      get(target, property) {
        if (property === "batch" && !raced) {
          return async (statements: D1PreparedStatement[]) => {
            raced = true;
            await deleteVariant(env.DB, olives.id, "v-a");
            return target.batch(statements);
          };
        }
        const value = Reflect.get(target, property);
        return typeof value === "function" ? value.bind(target) : value;
      },
    });

    await moveVariant(racingDb, olives.id, "v-c", "up", LATER);

    expect(await variantNames(olives.id)).toEqual(["c", "b", "d"]);
    expect(await positions(olives.id)).toEqual([0, 1, 2]);
  });

  it("marks only the variants it moves as updated", async () => {
    const olives = await given("Olives", ["vertes", "noires", "kalamata"]);

    await moveVariant(env.DB, olives.id, olives.variants[2].id, "up", LATER);

    const { results } = await env.DB.prepare(
      "SELECT name, updated_at FROM product_variants WHERE product_id = ? ORDER BY position",
    )
      .bind(olives.id)
      .all<{ name: string; updated_at: number }>();
    expect(results).toEqual([
      { name: "vertes", updated_at: NOW },
      { name: "kalamata", updated_at: LATER },
      { name: "noires", updated_at: LATER },
    ]);
  });

  it("survives a double-tap: two moves at once move it once", async () => {
    const olives = await given("Olives", ["a", "b", "c"]);
    const c = olives.variants[2].id;

    await Promise.all([
      moveVariant(env.DB, olives.id, c, "up", LATER),
      moveVariant(env.DB, olives.id, c, "up", LATER),
    ]);

    expect(await positions(olives.id)).toEqual([0, 1, 2]);
    expect(await variantNames(olives.id)).toContain("c");
  });

  // Numbering written by something other than this module (catalog-import,
  // say) may have gaps or ties: a move still swaps with the variant shown
  // next to it.
  it.each([
    ["a gap", [0, 3, 7]],
    ["a tie", [0, 1, 1]],
  ])(
    "swaps with the variant shown next to it across %s",
    async (_, numbering) => {
      const olives = await given("Olives", ["a", "b", "c"]);
      for (const [i, variant] of olives.variants.entries()) {
        await env.DB.prepare(
          "UPDATE product_variants SET position = ? WHERE id = ?",
        )
          .bind(numbering[i], variant.id)
          .run();
      }
      const shown = (await getProduct(env.DB, olives.id))!.variants;
      const names = shown.map((v) => v.name);

      await moveVariant(env.DB, olives.id, shown[1].id, "down", LATER);
      const movedDown = await variantNames(olives.id);
      await moveVariant(env.DB, olives.id, shown[1].id, "up", LATER);

      expect(movedDown).toEqual([names[0], names[2], names[1]]);
      expect(await variantNames(olives.id)).toEqual(names);
      expect(await positions(olives.id)).toEqual([0, 1, 2]);
    },
  );

  it("shows tied variants in the order a move sees them", async () => {
    // Ids chosen against both the insertion order and the names, so a tie
    // broken by id is the only way to get this order.
    const olives = await given("Olives");
    const insert = env.DB.prepare(
      `INSERT INTO product_variants
         (id, product_id, name, unique_key, name_key, position, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, 0, ?, ?)`,
    );
    await env.DB.batch([
      insert.bind("z", olives.id, "noires", "noires", "noires", NOW, NOW),
      insert.bind("a", olives.id, "vertes", "vertes", "vertes", NOW, NOW),
    ]);

    expect(await variantNames(olives.id)).toEqual(["vertes", "noires"]);
    const listed = (await listProducts(env.DB)).find((p) => p.id === olives.id);
    expect(listed?.variants.map((v) => v.name)).toEqual(["vertes", "noires"]);
  });

  it("repairs numbering that has a gap or a tie", async () => {
    const olives = await given("Olives", ["a", "b", "c", "d"]);
    await env.DB.prepare(
      "UPDATE product_variants SET position = 5 WHERE id IN (?, ?)",
    )
      .bind(olives.variants[2].id, olives.variants[3].id)
      .run();

    await moveVariant(env.DB, olives.id, olives.variants[1].id, "up", LATER);

    expect(await positions(olives.id)).toEqual([0, 1, 2, 3]);
    expect((await variantNames(olives.id)).slice(0, 2)).toEqual(["b", "a"]);
  });

  it("moves within the product only, when every product has the same numbering", async () => {
    const products = [
      await given("Olives", ["vertes", "noires"]),
      await given("Raisins", ["secs", "frais"]),
      await given("Tomates", ["cerises", "séchées"]),
    ];

    for (const product of products) {
      await moveVariant(
        env.DB,
        product.id,
        product.variants[1].id,
        "up",
        LATER,
      );
    }

    expect(await variantNames(products[0].id)).toEqual(["noires", "vertes"]);
    expect(await variantNames(products[1].id)).toEqual(["frais", "secs"]);
    expect(await variantNames(products[2].id)).toEqual(["séchées", "cerises"]);
    for (const product of products) {
      expect(await positions(product.id)).toEqual([0, 1]);
    }
  });

  it("leaves other products' numbering alone", async () => {
    const olives = await given("Olives", ["vertes", "noires", "kalamata"]);
    const raisins = await given("Raisins", ["secs", "frais"]);

    await moveVariant(env.DB, olives.id, olives.variants[2].id, "up", LATER);

    expect(await positions(raisins.id)).toEqual([0, 1]);
    expect(await variantNames(raisins.id)).toEqual(["secs", "frais"]);
  });

  it("reports a variant of another product as not found", async () => {
    const olives = await given("Olives", ["vertes", "noires"]);
    const raisins = await given("Raisins");

    expect(
      await moveVariant(env.DB, raisins.id, olives.variants[1].id, "up", LATER),
    ).toEqual({ ok: false, reason: "not-found" });
    expect(await variantNames(olives.id)).toEqual(["vertes", "noires"]);
  });
});

// Another request adds "Kalamata" between our duplicate check and our write.
// The real D1, wrapped so that the rival's insert lands right after the
// first batch (the read the duplicate check is based on): the UNIQUE
// constraint then refuses our write, and the retry must report the rival.
describe("a name taken by another request meanwhile", () => {
  function racingDb(productId: string): D1Database {
    let raced = false;
    return new Proxy(env.DB, {
      get(target, property) {
        if (property === "batch") {
          return async (statements: D1PreparedStatement[]) => {
            const results = await target.batch(statements);
            if (!raced) {
              raced = true;
              await target
                .prepare(
                  `INSERT INTO product_variants
                     (id, product_id, name, unique_key, name_key, position, created_at, updated_at)
                   VALUES ('rival', ?, 'Kalamata', 'kalamata', 'kalamata', 99, 0, 0)`,
                )
                .bind(productId)
                .run();
            }
            return results;
          };
        }
        const value = Reflect.get(target, property);
        return typeof value === "function" ? value.bind(target) : value;
      },
    });
  }

  it("is reported as a duplicate when adding, not as an error", async () => {
    const olives = await given("Olives");

    expect(
      await addVariant(racingDb(olives.id), olives.id, "kalamata", NOW),
    ).toEqual({
      ok: false,
      reason: "duplicate",
      existing: { id: "rival", name: "Kalamata" },
    });
  });

  it("is reported as a duplicate when renaming, not as an error", async () => {
    const olives = await given("Olives", ["noires"]);

    expect(
      await renameVariant(
        racingDb(olives.id),
        olives.id,
        olives.variants[0].id,
        "kalamata",
        LATER,
      ),
    ).toEqual({
      ok: false,
      reason: "duplicate",
      existing: { id: "rival", name: "Kalamata" },
    });
  });
});
