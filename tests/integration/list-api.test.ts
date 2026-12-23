import { applyD1Migrations } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import { nameKey } from "../../src/lib/normalize";
import {
  createProduct,
  getProduct,
  type Product,
} from "../../src/lib/server/catalog/products";
import { addVariant } from "../../src/lib/server/catalog/variants";
import {
  handleAddEntry,
  handleClearCart,
  handleCreateProduct,
  handleGetEntries,
  handleGetList,
  handleMove,
  handleSetInCart,
  listState,
} from "../../src/lib/server/list/api";
import {
  addEntry,
  listEntries,
  setInCart as putInCart,
} from "../../src/lib/server/list/entries";

const NOW = Date.UTC(2026, 11, 3, 12, 0, 0);
const JSON_TYPE = { "Content-Type": "application/json" };

beforeEach(async () => {
  await applyD1Migrations(env.DB, env.TEST_MIGRATIONS);
  await env.DB.batch([
    env.DB.prepare("DELETE FROM recipes"),
    env.DB.prepare("DELETE FROM list_entries"),
    env.DB.prepare("DELETE FROM product_variants"),
    env.DB.prepare("DELETE FROM products"),
  ]);
});

async function given(name: string, variants: string[] = []): Promise<Product> {
  const created = await createProduct(env.DB, name, NOW);
  if (!created.ok) throw new Error(`setup: couldn't create ${name}`);
  for (const variant of variants) {
    const added = await addVariant(env.DB, created.product.id, variant, NOW);
    if (!added.ok) throw new Error(`setup: couldn't add ${variant}`);
  }
  return (await getProduct(env.DB, created.product.id))!;
}

/** A recipe, a draft unless said otherwise. Returns its id. */
async function givenRecipe(name: string, draft = true): Promise<string> {
  const id = crypto.randomUUID();
  await env.DB.prepare(
    `INSERT INTO recipes (id, slug, name, name_key, draft, created_at, updated_at)
     VALUES (?1, ?1, ?2, ?3, ?4, ?5, ?5)`,
  )
    .bind(id, name, nameKey(name), draft ? 1 : 0, NOW)
    .run();
  return id;
}

function post(
  path: string,
  body: unknown,
  headers: HeadersInit = JSON_TYPE,
): Request {
  return new Request(`https://recettes.example${path}`, {
    method: "POST",
    headers,
    body: typeof body === "string" ? body : JSON.stringify(body),
  });
}

describe("POST /api/liste/entrees", () => {
  const add = (body: unknown, headers?: HeadersInit) =>
    handleAddEntry(post("/api/liste/entrees", body, headers), env.DB, NOW);

  it("adds a plain product and answers with the whole list", async () => {
    const lait = await given("Lait");

    const response = await add({ productId: lait.id, variantId: null });

    expect(response.status).toBe(200);
    expect(response.headers.get("Content-Type")).toMatch(/^application\/json/);
    expect(await response.json()).toEqual({
      entries: await listEntries(env.DB),
    });
    expect((await listEntries(env.DB)).map((e) => e.productName)).toEqual([
      "Lait",
    ]);
  });

  it("adds a variant", async () => {
    const olives = await given("Olives", ["kalamata"]);

    const response = await add({
      productId: olives.id,
      variantId: olives.variants[0].id,
    });

    expect(response.status).toBe(200);
    const { entries } = (await response.json()) as {
      entries: { variantName: string }[];
    };
    expect(entries.map((e) => e.variantName)).toEqual(["kalamata"]);
  });

  it("answers 400 when variantId is missing (null means the plain product)", async () => {
    const lait = await given("Lait");

    const response = await add({ productId: lait.id });

    expect(response.status).toBe(400);
    expect(await listEntries(env.DB)).toEqual([]);
  });

  it("adds nothing when the pair is already on the list", async () => {
    const lait = await given("Lait");
    await add({ productId: lait.id, variantId: null });

    const response = await add({ productId: lait.id, variantId: null });

    expect(response.status).toBe(200);
    expect(await listEntries(env.DB)).toHaveLength(1);
  });

  it("adds the recipe that asks for it, and names it in the answer", async () => {
    const lait = await given("Lait");
    const crepes = await givenRecipe("Crêpes");

    const response = await add({
      productId: lait.id,
      variantId: null,
      recipeId: crepes,
    });

    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({
      entries: [
        { productName: "Lait", recipes: [{ id: crepes, name: "Crêpes" }] },
      ],
    });
  });

  it("answers 404 for an unknown recipe, and adds nothing", async () => {
    const lait = await given("Lait");

    const response = await add({
      productId: lait.id,
      variantId: null,
      recipeId: crypto.randomUUID(),
    });

    expect(response.status).toBe(404);
    expect(await listEntries(env.DB)).toEqual([]);
  });

  // A real product, so that only the recipeId can be what is refused.
  it.each([
    ["null", null],
    ["a number", 42],
    ["an empty text", ""],
    ["a text with spaces", "a b"],
    ["a text that is too long", "a".repeat(65)],
    ["a list", ["abc"]],
  ])("answers 400 for %s as recipeId", async (_, recipeId) => {
    const lait = await given("Lait");

    const response = await add({
      productId: lait.id,
      variantId: null,
      recipeId,
    });

    expect(response.status).toBe(400);
    expect(await listEntries(env.DB)).toEqual([]);
  });

  it("answers 404 for an unknown product", async () => {
    const response = await add({
      productId: crypto.randomUUID(),
      variantId: null,
    });

    expect(response.status).toBe(404);
  });

  it("answers 404 for another product's variant", async () => {
    const olives = await given("Olives", ["kalamata"]);
    const lait = await given("Lait");

    const response = await add({
      productId: lait.id,
      variantId: olives.variants[0].id,
    });

    expect(response.status).toBe(404);
    expect(await listEntries(env.DB)).toEqual([]);
  });

  it.each([
    ["not JSON", "{productId"],
    ["an array", [1, 2]],
    ["null", null],
    ["no productId", { variantId: null }],
    ["a number as productId", { productId: 42 }],
    ["an empty productId", { productId: "" }],
    ["a productId with spaces", { productId: "a b" }],
    ["a productId too long", { productId: "a".repeat(65) }],
    ["a number as variantId", { productId: "abc", variantId: 3 }],
  ])("answers 400 for %s", async (_, body) => {
    const response = await add(body);

    expect(response.status).toBe(400);
  });

  it("answers 400 to a body that isn't sent as JSON", async () => {
    const lait = await given("Lait");

    const response = await add(
      { productId: lait.id },
      { "Content-Type": "application/x-www-form-urlencoded" },
    );

    expect(response.status).toBe(400);
  });

  it.each(["application/jsonp", "application/json-patch+json", "text/json"])(
    "answers 400 to a body sent as %s",
    async (type) => {
      const lait = await given("Lait");

      const response = await add(
        { productId: lait.id },
        { "Content-Type": type },
      );

      expect(response.status).toBe(400);
    },
  );

  it("accepts JSON with a charset", async () => {
    const lait = await given("Lait");

    const response = await add(
      { productId: lait.id, variantId: null },
      { "Content-Type": "Application/JSON; charset=utf-8" },
    );

    expect(response.status).toBe(200);
  });

  it("answers 413 to a body over 16 KB", async () => {
    const response = await add({
      productId: "abc",
      padding: "x".repeat(16 * 1024),
    });

    expect(response.status).toBe(413);
  });
});

describe("POST /api/liste/produits", () => {
  const create = (body: unknown) =>
    handleCreateProduct(post("/api/liste/produits", body), env.DB, NOW);

  it("creates the product, adds it, and answers with the list and the product", async () => {
    const response = await create({ name: "  Gingembre   confit " });

    expect(response.status).toBe(200);
    const body = (await response.json()) as {
      entries: { productId: string; productName: string }[];
      product: { id: string; name: string; position: string; variants: [] };
    };
    expect(body.product).toEqual({
      id: expect.any(String),
      name: "Gingembre confit",
      position: expect.any(String),
      variants: [],
    });
    expect(body.entries).toEqual(await listEntries(env.DB));
    expect(body.entries.map((e) => e.productId)).toEqual([body.product.id]);
  });

  it("refuses a name that clashes with an existing product, naming it", async () => {
    const creme = await given("Crème");

    const response = await create({ name: "creme" });

    expect(response.status).toBe(422);
    expect(await response.json()).toEqual({
      reason: "duplicate",
      message: "« Crème » existe déjà.",
      existing: { id: creme.id, name: "Crème" },
    });
    expect(await listEntries(env.DB)).toEqual([]);
  });

  it.each([
    ["empty", "   ", "Le nom est vide."],
    ["too-long", "x".repeat(81), "Le nom dépasse 80 caractères."],
  ])("refuses a name that's %s", async (reason, name, message) => {
    const response = await create({ name });

    expect(response.status).toBe(422);
    expect(await response.json()).toEqual({ reason, message });
  });

  it.each([
    ["no name", {}],
    ["a number as name", { name: 3 }],
    ["an array", ["Lait"]],
  ])("answers 400 for %s", async (_, body) => {
    const response = await create(body);

    expect(response.status).toBe(400);
  });
});

describe("POST /api/liste/entrees/<id>", () => {
  const setInCart = (id: string, body: unknown) =>
    handleSetInCart(post(`/api/liste/entrees/${id}`, body), env.DB, id, NOW);

  async function entryFor(name: string): Promise<string> {
    const product = await given(name);
    const added = await addEntry(env.DB, product.id, null, NOW);
    if (!added.ok) throw new Error("setup: couldn't add the entry");
    return added.entry.id;
  }

  it("puts the entry in the cart and answers with the list", async () => {
    const id = await entryFor("Lait");

    const response = await setInCart(id, { inCart: true });

    expect(response.status).toBe(200);
    const { entries } = (await response.json()) as {
      entries: { id: string; inCart: boolean }[];
    };
    expect(entries).toEqual(await listEntries(env.DB));
    expect(entries.map((e) => [e.id, e.inCart])).toEqual([[id, true]]);
  });

  it("takes it back out of the cart", async () => {
    const id = await entryFor("Lait");
    await setInCart(id, { inCart: true });

    const response = await setInCart(id, { inCart: false });

    expect(response.status).toBe(200);
    expect((await listEntries(env.DB))[0].inCart).toBe(false);
  });

  it("answers 404 for an entry that's gone (emptied on another device)", async () => {
    const response = await setInCart(crypto.randomUUID(), { inCart: true });

    expect(response.status).toBe(404);
  });

  it.each([
    ["no inCart", "x", {}],
    ["inCart as a string", "x", { inCart: "true" }],
    ["a malformed id", "a b", { inCart: true }],
  ])("answers 400 for %s", async (_, id, body) => {
    const response = await setInCart(id, body);

    expect(response.status).toBe(400);
  });
});

describe("POST /api/liste/vider", () => {
  const empty = (body: unknown) =>
    handleClearCart(post("/api/liste/vider", body), env.DB);

  async function entryFor(name: string, inCart: boolean): Promise<string> {
    const product = await given(name);
    const added = await addEntry(env.DB, product.id, null, NOW);
    if (!added.ok) throw new Error("setup: couldn't add the entry");
    if (inCart) await putInCart(env.DB, added.entry.id, true, NOW);
    return added.entry.id;
  }

  it("deletes the cart entries it's given and answers with the list", async () => {
    const lait = await entryFor("Lait", true);
    const pain = await entryFor("Pain", true);
    await entryFor("Œufs", false);

    const response = await empty({ ids: [lait, pain] });

    expect(response.status).toBe(200);
    const { entries } = (await response.json()) as {
      entries: { productName: string }[];
    };
    expect(entries).toEqual(await listEntries(env.DB));
    expect(entries.map((e) => e.productName)).toEqual(["Œufs"]);
  });

  it("leaves an entry that isn't in the cart, even if it's given", async () => {
    const oeufs = await entryFor("Œufs", false);

    const response = await empty({ ids: [oeufs, crypto.randomUUID()] });

    expect(response.status).toBe(200);
    expect(await listEntries(env.DB)).toHaveLength(1);
  });

  it.each([
    ["no ids", {}],
    ["ids that aren't a list", { ids: "abc" }],
    ["a malformed id", { ids: ["a b"] }],
    ["a number as id", { ids: [1] }],
  ])("answers 400 for %s", async (_, body) => {
    const response = await empty(body);

    expect(response.status).toBe(400);
  });
});

describe("POST /api/liste/deplacer", () => {
  const move = (body: unknown) =>
    handleMove(post("/api/liste/deplacer", body), env.DB, NOW);

  async function positions(): Promise<Record<string, string>> {
    const { results } = await env.DB.prepare(
      "SELECT name, position FROM products",
    ).all<{ name: string; position: string }>();
    return Object.fromEntries(results.map((r) => [r.name, r.position]));
  }

  async function storeOrder(): Promise<string[]> {
    const { results } = await env.DB.prepare(
      "SELECT name FROM products ORDER BY position",
    ).all<{ name: string }>();
    return results.map((r) => r.name);
  }

  it("moves the product in the store order, changing only its own row", async () => {
    const lait = await given("Lait");
    const pain = await given("Pain");
    const oeufs = await given("Œufs");
    for (const product of [lait, pain, oeufs]) {
      await addEntry(env.DB, product.id, null, NOW);
    }
    const before = await positions();

    const response = await move({
      productId: oeufs.id,
      after: lait.id,
      before: pain.id,
    });

    expect(response.status).toBe(200);
    expect(await storeOrder()).toEqual(["Lait", "Œufs", "Pain"]);
    const after = await positions();
    expect(after.Lait).toBe(before.Lait);
    expect(after.Pain).toBe(before.Pain);
    const { entries } = (await response.json()) as {
      entries: { productName: string }[];
    };
    expect(entries.map((e) => e.productName)).toEqual(["Lait", "Œufs", "Pain"]);
  });

  it("answers 409 when the phone's view is out of date (neighbours in the wrong order)", async () => {
    const lait = await given("Lait");
    const pain = await given("Pain");
    const oeufs = await given("Œufs");

    const response = await move({
      productId: oeufs.id,
      after: pain.id,
      before: lait.id,
    });

    expect(response.status).toBe(409);
    expect(await storeOrder()).toEqual(["Lait", "Pain", "Œufs"]);
  });

  it("answers 404 for a product that's gone", async () => {
    const lait = await given("Lait");

    const response = await move({
      productId: crypto.randomUUID(),
      after: lait.id,
      before: null,
    });

    expect(response.status).toBe(404);
  });

  it.each([
    ["no productId", { after: null, before: null }],
    ["a malformed neighbour", { productId: "abc", after: "a b", before: null }],
    ["a missing neighbour field", { productId: "abc", after: null }],
  ])("answers 400 for %s", async (_, body) => {
    const response = await move(body);

    expect(response.status).toBe(400);
  });
});

describe("GET /api/liste", () => {
  it("answers with the list and the catalog, as the page starts from", async () => {
    const olives = await given("Olives", ["kalamata"]);
    await given("Lait");
    await addEntry(env.DB, olives.id, olives.variants[0].id, NOW);

    const response = await handleGetList(env.DB);

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual(await listState(env.DB));
    const { catalog, entries } = await listState(env.DB);
    expect(catalog.map((p) => p.name)).toEqual(["Lait", "Olives"]);
    expect(entries.map((e) => e.variantName)).toEqual(["kalamata"]);
  });
});

describe("GET /api/liste/entrees", () => {
  it("answers with the list, and without the catalog", async () => {
    const lait = await given("Lait");
    await addEntry(env.DB, lait.id, null, NOW, await givenRecipe("Crêpes"));

    const response = await handleGetEntries(env.DB);

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      entries: await listEntries(env.DB),
    });
  });
});

describe("the recipes of an entry", () => {
  it("are in every answer with entries", async () => {
    const lait = await given("Lait");
    const pain = await given("Pain");
    const crepes = await givenRecipe("Crêpes");
    await addEntry(env.DB, lait.id, null, NOW, crepes);
    const [{ id }] = await listEntries(env.DB);

    const answers: [string, () => Promise<Response>][] = [
      ["the list", () => handleGetList(env.DB)],
      ["the entries", () => handleGetEntries(env.DB)],
      [
        "an addition",
        () =>
          handleAddEntry(
            post("", { productId: pain.id, variantId: null }),
            env.DB,
            NOW,
          ),
      ],
      [
        "a new product",
        () => handleCreateProduct(post("", { name: "Œufs" }), env.DB, NOW),
      ],
      [
        "a move",
        () =>
          handleMove(
            post("", { productId: pain.id, after: null, before: lait.id }),
            env.DB,
            NOW,
          ),
      ],
      [
        "the cart",
        () => handleSetInCart(post("", { inCart: true }), env.DB, id, NOW),
      ],
      ["an emptied cart", () => handleClearCart(post("", { ids: [] }), env.DB)],
    ];
    for (const [name, answer] of answers) {
      const { entries } = (await (await answer()).json()) as {
        entries: { id: string; recipes: unknown }[];
      };
      expect(entries.find((e) => e.id === id)?.recipes, name).toEqual([
        { id: crepes, name: "Crêpes" },
      ]);
    }
  });
});
