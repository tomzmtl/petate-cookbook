import { applyD1Migrations } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import {
  handleCreateProduct,
  handleCreateVariant,
} from "../../src/lib/server/catalog/api";
import {
  createProduct,
  deleteProduct,
  getProduct,
  listProducts,
} from "../../src/lib/server/catalog/products";
import { addVariant } from "../../src/lib/server/catalog/variants";
import { listEntries } from "../../src/lib/server/list/entries";

const NOW = Date.UTC(2026, 11, 23, 12, 0, 0);

beforeEach(async () => {
  await applyD1Migrations(env.DB, env.TEST_MIGRATIONS);
  await env.DB.batch(
    ["recipes", "list_entries", "product_variants", "products"].map((table) =>
      env.DB.prepare(`DELETE FROM ${table}`),
    ),
  );
});

async function given(name: string, variants: string[] = []): Promise<string> {
  const created = await createProduct(env.DB, name, NOW);
  if (!created.ok) throw new Error(`setup: couldn't create ${name}`);
  for (const variant of variants) {
    const added = await addVariant(env.DB, created.product.id, variant, NOW);
    if (!added.ok) throw new Error(`setup: couldn't add ${variant}`);
  }
  return created.product.id;
}

const post = (content: unknown, type = "application/json") =>
  new Request("https://recettes.example/api/produits", {
    method: "POST",
    headers: { "Content-Type": type },
    body: typeof content === "string" ? content : JSON.stringify(content),
  });

const REFUSED_NAMES: [string, string, string][] = [
  ["  ", "empty", "Le nom est vide."],
  ["a".repeat(81), "too-long", "Le nom dépasse 80 caractères."],
];

const BAD_BODIES: [string, unknown][] = [
  ["not JSON", "{"],
  ["null", "null"],
  ["a list", ["Riz"]],
  ["with no name", {}],
  ["with a name that is a number", { name: 1 }],
];

describe("POST /api/produits", () => {
  const create = (content: unknown, db = env.DB) =>
    handleCreateProduct(post(content), db, NOW);

  it("creates the product, and puts nothing on the shopping list", async () => {
    const response = await create({ name: "  Gingembre   confit " });

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      created: true,
      product: {
        id: expect.any(String),
        name: "Gingembre confit",
        variants: [],
      },
    });
    expect((await listProducts(env.DB)).map(({ name }) => name)).toEqual([
      "Gingembre confit",
    ]);
    expect(await listEntries(env.DB)).toEqual([]);
  });

  it("gives the existing product, with its variants, for a duplicate", async () => {
    const id = await given("Crème", ["35 %", "15 %"]);

    const response = await create({ name: "creme" });

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      created: false,
      product: {
        id,
        name: "Crème",
        variants: [
          { id: expect.any(String), name: "35 %" },
          { id: expect.any(String), name: "15 %" },
        ],
      },
    });
    expect(await listProducts(env.DB)).toHaveLength(1);
    expect(await listEntries(env.DB)).toEqual([]);
  });

  it("creates the product again if the existing one is gone since", async () => {
    const id = await given("Crème");
    // createProduct uses no batch: the first one reads the existing product.
    const db = {
      prepare: (sql: string) => env.DB.prepare(sql),
      batch: async (statements: D1PreparedStatement[]) => {
        await deleteProduct(env.DB, id);
        return env.DB.batch(statements);
      },
    } as unknown as D1Database;

    const response = await create({ name: "Crème" }, db);

    expect(response.status).toBe(200);
    const { created, product } = (await response.json()) as {
      created: boolean;
      product: { id: string };
    };
    expect(created).toBe(true);
    expect(product.id).not.toBe(id);
    expect(await getProduct(env.DB, product.id)).toMatchObject({
      name: "Crème",
    });
  });

  it.each(REFUSED_NAMES)(
    "answers 422 for the name %j",
    async (name, reason, message) => {
      const response = await create({ name });

      expect(response.status).toBe(422);
      expect(await response.json()).toEqual({ reason, message });
      expect(await listProducts(env.DB)).toEqual([]);
    },
  );

  it.each(BAD_BODIES)("answers 400 for a body %s", async (_, content) => {
    expect((await create(content)).status).toBe(400);
  });

  it("answers 400 for a body that is not sent as JSON", async () => {
    const request = post({ name: "Riz" }, "text/plain");

    expect((await handleCreateProduct(request, env.DB, NOW)).status).toBe(400);
  });

  it("answers 413 for a body over 16 KB", async () => {
    const response = await create({ name: "a".repeat(16 * 1024) });

    expect(response.status).toBe(413);
  });
});

describe("POST /api/produits/<id>/variantes", () => {
  const create = (productId: string | undefined, content: unknown) =>
    handleCreateVariant(post(content), env.DB, productId, NOW);

  const variantsOf = async (id: string) =>
    (await getProduct(env.DB, id))?.variants.map(({ name }) => name);

  it("creates the variant, and puts nothing on the shopping list", async () => {
    const olives = await given("Olives", ["vertes"]);

    const response = await create(olives, { name: " noires " });

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      created: true,
      variant: { id: expect.any(String), name: "noires" },
    });
    expect(await variantsOf(olives)).toEqual(["vertes", "noires"]);
    expect(await listEntries(env.DB)).toEqual([]);
  });

  it("gives the existing variant for a duplicate", async () => {
    const olives = await given("Olives", ["Séchées"]);
    const [existing] = (await getProduct(env.DB, olives))!.variants;

    const response = await create(olives, { name: "sechees" });

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      created: false,
      variant: existing,
    });
    expect(await variantsOf(olives)).toEqual(["Séchées"]);
  });

  it("creates the same name on two products as two variants", async () => {
    const ids = [];
    for (const product of [await given("Riz"), await given("Pain")]) {
      const response = await create(product, { name: "complet" });
      const answer = (await response.json()) as {
        created: boolean;
        variant: { id: string };
      };
      expect(answer.created).toBe(true);
      ids.push(answer.variant.id);
    }

    expect(new Set(ids).size).toBe(2);
  });

  it("answers 404 for a product that does not exist", async () => {
    const response = await create("parti", { name: "complet" });

    expect(response.status).toBe(404);
    expect(await response.json()).toEqual({ error: "not-found" });
  });

  it.each(REFUSED_NAMES)(
    "answers 422 for the name %j",
    async (name, reason, message) => {
      const olives = await given("Olives");

      const response = await create(olives, { name });

      expect(response.status).toBe(422);
      expect(await response.json()).toEqual({ reason, message });
      expect(await variantsOf(olives)).toEqual([]);
    },
  );

  it.each(BAD_BODIES)("answers 400 for a body %s", async (_, content) => {
    expect((await create(await given("Olives"), content)).status).toBe(400);
  });

  it.each(["", "a b", undefined])(
    "answers 400 for the bad product id %j",
    async (id) => {
      expect((await create(id, { name: "vertes" })).status).toBe(400);
    },
  );
});
