import { applyD1Migrations } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import {
  createProduct,
  listProducts,
} from "../../src/lib/server/catalog/products";

const NOW = Date.UTC(2026, 11, 2, 12, 0, 0);

beforeEach(async () => {
  await applyD1Migrations(env.DB, env.TEST_MIGRATIONS);
  await env.DB.batch([
    env.DB.prepare("DELETE FROM product_variants"),
    env.DB.prepare("DELETE FROM products"),
  ]);
});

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
