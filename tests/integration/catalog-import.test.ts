import { applyD1Migrations } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import {
  importStatements,
  planImport,
} from "../../scripts/lib/catalog-import.mjs";
import {
  getProduct,
  listProducts,
  moveProduct,
} from "../../src/lib/server/catalog/products";
import { listEntries } from "../../src/lib/server/list/entries";
import {
  PRODUCTS,
  STORE_ORDER,
  ZONES,
  product,
  scan,
} from "../support/apisserie-fixture";

const NOW = Date.UTC(2026, 11, 22, 12, 0, 0);

async function importSnapshot(products = PRODUCTS, { replace = false } = {}) {
  const plan = planImport({ products, zones: ZONES }, { now: NOW });
  if (!plan.ok) throw new Error("setup: the fixture has problems");
  await env.DB.batch(
    importStatements(plan.rows, { replace }).map((sql) => env.DB.prepare(sql)),
  );
}

/** The products' ids in the store order: by position, byte by byte. */
async function storeOrder() {
  const products = await listProducts(env.DB);
  return products
    .sort((a, b) => (a.position < b.position ? -1 : 1))
    .map((p) => p.id);
}

async function count(table: string) {
  return env.DB.prepare(`SELECT count(*) AS n FROM ${table}`).first<number>(
    "n",
  );
}

beforeEach(async () => {
  await applyD1Migrations(env.DB, env.TEST_MIGRATIONS);
  await env.DB.prepare("DELETE FROM products").run();
  await importSnapshot();
});

describe("an imported catalog, read by the app", () => {
  it("is in the store order", async () => {
    expect(await storeOrder()).toEqual(STORE_ORDER);
  });

  it("has the tags as variants, in their order", async () => {
    const found = await getProduct(env.DB, "p-entree-2");

    expect(found?.name).toBe("Produit été");
    expect(found?.variants.map((v) => v.name)).toEqual([
      "étiquette 1",
      "l'autre",
      "🫒 étiquette 2",
    ]);
  });

  it("has the checked products on the list, in the store order", async () => {
    const entries = await listEntries(env.DB);

    expect(entries.map((e) => [e.productId, e.variantId, e.inCart])).toEqual([
      ["p-entree-2", null, false],
      ["p-b2", null, false],
      ["p-sans-zone", null, false],
    ]);
  });

  it("lets the app move a product between two others", async () => {
    const moved = await moveProduct(
      env.DB,
      "p-perdu",
      { after: "p-entree-1", before: "p-entree-2" },
      NOW + 1,
    );

    expect(moved).toEqual({ ok: true });
    expect((await storeOrder()).slice(0, 3)).toEqual([
      "p-entree-1",
      "p-perdu",
      "p-entree-2",
    ]);
  });

  it("keeps the source tags as they were", async () => {
    const tags = (id: string) =>
      env.DB.prepare("SELECT legacy_tags FROM products WHERE id = ?")
        .bind(id)
        .first<string | null>("legacy_tags");

    expect(JSON.parse((await tags("p-entree-2"))!)).toEqual([
      "étiquette 1",
      "l'autre ",
      "",
      "Étiquette 1",
      "🫒 étiquette 2",
    ]);
    expect(await tags("p-fond")).toBeNull();
  });
});

describe("a second import", () => {
  it("replaces everything, leaving no old variant or entry", async () => {
    await importSnapshot(scan([product("p-neuf", "Produit neuf")]), {
      replace: true,
    });

    expect(await storeOrder()).toEqual(["p-neuf"]);
    expect(await count("product_variants")).toBe(0);
    expect(await count("list_entries")).toBe(0);
  });

  it("can replace the catalog with the same one", async () => {
    await importSnapshot(PRODUCTS, { replace: true });

    expect(await storeOrder()).toEqual(STORE_ORDER);
    expect(await listEntries(env.DB)).toHaveLength(3);
  });
});
