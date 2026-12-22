import { applyD1Migrations } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { describe, expect, it } from "vitest";

const TABLES = ["products", "product_variants", "list_entries"] as const;

async function readAll() {
  const results = await env.DB.batch<Record<string, unknown>>(
    TABLES.map((table) => env.DB.prepare(`SELECT * FROM ${table}`)),
  );
  return results.map((result) => result.results);
}

describe("migration 0004 (products.legacy_tags)", () => {
  it("keeps the existing rows, with no legacy tags", async () => {
    await applyD1Migrations(env.DB, env.TEST_MIGRATIONS.slice(0, 3));
    await env.DB.batch([
      env.DB.prepare(
        `INSERT INTO products
           (id, name, unique_key, name_key, position, created_at, updated_at)
         VALUES ('p1', 'Produit É', 'produit é', 'produit e', 'a0', 1, 2)`,
      ),
      env.DB.prepare(
        `INSERT INTO product_variants
           (id, product_id, name, unique_key, name_key, position, created_at, updated_at)
         VALUES ('v1', 'p1', 'Variante', 'variante', 'variante', 0, 3, 4)`,
      ),
      env.DB.prepare(
        `INSERT INTO list_entries
           (id, product_id, variant_id, in_cart, created_at, checked_at)
         VALUES ('e1', 'p1', 'v1', 1, 5, 6)`,
      ),
    ]);
    const [products, variants, entries] = await readAll();
    expect([products, variants, entries].map((rows) => rows.length)).toEqual([
      1, 1, 1,
    ]);

    await applyD1Migrations(env.DB, env.TEST_MIGRATIONS);

    expect(await readAll()).toEqual([
      [{ ...products[0], legacy_tags: null }],
      variants,
      entries,
    ]);
  });
});
