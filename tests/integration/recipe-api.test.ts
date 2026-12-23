import { applyD1Migrations } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import type { LineInput, RecipeInput } from "../../src/lib/recipes/rules";
import { createProduct } from "../../src/lib/server/catalog/products";
import {
  handleDeleteRecipe,
  handleSaveRecipe,
} from "../../src/lib/server/recipes/api";
import { getRecipeById } from "../../src/lib/server/recipes/recipes";

const NOW = Date.UTC(2026, 11, 23, 12, 0, 0);
const ID = "0b5e7f0a-1111-4222-8333-444455556666";
const LIMIT = 128 * 1024;

beforeEach(async () => {
  await applyD1Migrations(env.DB, env.TEST_MIGRATIONS);
  await env.DB.batch(
    ["recipes", "product_variants", "products"].map((table) =>
      env.DB.prepare(`DELETE FROM ${table}`),
    ),
  );
});

const line = (changes: Partial<LineInput> = {}): LineInput => ({
  quantity: null,
  unit: null,
  unitWord: null,
  productId: null,
  variantId: null,
  label: "Cumin",
  note: null,
  ...changes,
});

const body = (
  version: number | null,
  changes: Partial<RecipeInput> = {},
): Record<string, unknown> => ({
  version,
  name: "Soupe",
  slug: "soupe",
  draft: true,
  steps: ["Cuire."],
  lines: [line()],
  ...changes,
});

function save(
  content: unknown,
  { id = ID as string | undefined, type = "application/json" } = {},
) {
  const request = new Request(`https://recettes.example/api/recettes/${id}`, {
    method: "POST",
    headers: { "Content-Type": type },
    body: typeof content === "string" ? content : JSON.stringify(content),
  });
  return handleSaveRecipe(request, env.DB, id, NOW);
}

/** Saves a new recipe, which must work. Its version is NOW. */
async function given(id = ID, changes: Partial<RecipeInput> = {}) {
  expect((await save(body(null, changes), { id })).status).toBe(200);
}

const countRecipes = () =>
  env.DB.prepare("SELECT COUNT(*) AS n FROM recipes").first<number>("n");

describe("POST /api/recettes/<id>", () => {
  it("creates the recipe, with clean texts", async () => {
    const response = await save(
      body(null, { name: " Soupe  verte ", lines: [line({ note: " " })] }),
    );

    expect(response.status).toBe(200);
    expect(response.headers.get("Content-Type")).toMatch(/^application\/json/);
    expect(await response.json()).toEqual({ version: NOW });
    expect(await getRecipeById(env.DB, ID)).toMatchObject({
      name: "Soupe verte",
      slug: "soupe",
      draft: true,
      steps: ["Cuire."],
      lines: [{ label: "Cumin", note: null }],
      version: NOW,
    });
  });

  it("replaces the version that the page read", async () => {
    await given();

    const response = await save(body(NOW, { name: "Velouté", draft: false }));

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ version: NOW + 1 });
    expect(await getRecipeById(env.DB, ID)).toMatchObject({
      name: "Velouté",
      draft: false,
    });
  });

  it.each([
    ["an old version", NOW - 1],
    ["a creation of an id that exists", null],
  ])("answers 409 for %s, with what is stored", async (_, version) => {
    await given(ID, { draft: false });

    const response = await save(
      body(version, { name: "Autre", slug: "autre" }),
    );

    expect(response.status).toBe(409);
    expect(await response.json()).toEqual({
      reason: "conflict",
      version: NOW,
      draft: false,
      slug: "soupe",
    });
    expect((await getRecipeById(env.DB, ID))?.name).toBe("Soupe");
  });

  it("answers 404 for a version of a recipe that does not exist", async () => {
    const response = await save(body(NOW));

    expect(response.status).toBe(404);
    expect(await response.json()).toEqual({ error: "not-found" });
    expect(await countRecipes()).toBe(0);
  });

  it("answers 409 for the slug of another recipe, and names it", async () => {
    await given("autre", { name: "Soupe à l’oignon" });

    const response = await save(body(null));

    expect(response.status).toBe(409);
    expect(await response.json()).toEqual({
      reason: "slug-taken",
      name: "Soupe à l’oignon",
    });
    expect(await countRecipes()).toBe(1);
  });

  it("answers 422 with all the problems when the rules are not respected", async () => {
    const response = await save(
      body(null, { name: "", lines: [line(), line({ unit: "cup" })] }),
    );

    expect(response.status).toBe(422);
    expect(await response.json()).toEqual({
      problems: [
        { field: "name", index: null, reason: "missing" },
        { field: "quantity", index: 1, reason: "missing" },
      ],
    });
    expect(await countRecipes()).toBe(0);
  });

  it("answers 422 for a product or a variant that does not exist", async () => {
    const created = await createProduct(env.DB, "Riz", NOW);
    if (!created.ok) throw new Error("setup: couldn't create the product");
    const productId = created.product.id;

    const response = await save(
      body(null, {
        lines: [
          line({ productId }),
          line({ productId: "parti" }),
          line({ productId, variantId: "partie" }),
        ],
      }),
    );

    expect(response.status).toBe(422);
    expect(await response.json()).toEqual({
      problems: [
        { field: "item", index: 1, reason: "gone" },
        { field: "variant", index: 2, reason: "gone" },
      ],
    });
  });

  it("checks the shape, then the rules, then the version", async () => {
    await given();
    const badQuantity = { lines: [line({ quantity: 0 })] };

    const rules = await save(body(NOW - 1, badQuantity));
    expect(rules.status).toBe(422);

    const shape = await save({ ...body(NOW - 1, badQuantity), draft: 1 });
    expect(shape.status).toBe(400);
  });

  it.each([
    ["not an object", [body(null)]],
    ["null", "null"],
    ["not JSON", "{"],
    ["with no version", { ...body(null), version: undefined }],
    ["with a version as text", { ...body(null), version: String(NOW) }],
    ["with a negative version", body(-1)],
    ["with a version that is not whole", body(1.5)],
    ["with a missing name", { ...body(null), name: undefined }],
    ["with a step that is not a text", { ...body(null), steps: [1] }],
    ["with a line that is not an object", { ...body(null), lines: ["x"] }],
  ])("answers 400 for a body %s", async (_, content) => {
    const response = await save(content);

    expect(response.status).toBe(400);
    expect(await countRecipes()).toBe(0);
  });

  it("answers 400 for a body that is not sent as JSON", async () => {
    const response = await save(body(null), { type: "text/plain" });

    expect(response.status).toBe(400);
  });

  // What is not an id has the wrong shape. An id that is unknown gives 422.
  it.each(["", " ", "a b", "é", "a".repeat(65)])(
    "answers 400 for %j as the id of a product or a variant",
    async (bad) => {
      const lines = [
        line({ productId: bad }),
        line({ productId: "parti", variantId: bad }),
      ];
      for (const one of lines) {
        const response = await save(body(null, { lines: [line(), one] }));
        expect(response.status).toBe(400);
      }
    },
  );

  it.each(["", "a b", "a/b", "a".repeat(65), undefined])(
    "answers 400 for the bad recipe id %j",
    async (id) => {
      const request = new Request("https://recettes.example/api/recettes/x", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body(null)),
      });

      const response = await handleSaveRecipe(request, env.DB, id, NOW);

      expect(response.status).toBe(400);
      expect(await countRecipes()).toBe(0);
    },
  );

  it("accepts a body of 128 KB, and answers 413 for one byte more", async () => {
    // Spaces after the value: still JSON, and only the size changes.
    const exact = JSON.stringify(body(null)).padEnd(LIMIT, " ");
    expect(new TextEncoder().encode(exact)).toHaveLength(LIMIT);

    expect((await save(`${exact} `)).status).toBe(413);
    expect(await countRecipes()).toBe(0);
    expect((await save(exact)).status).toBe(200);
  });
});

describe("POST /api/recettes/<id>/supprimer", () => {
  it("deletes the recipe, then answers 404", async () => {
    await given();

    const first = await handleDeleteRecipe(env.DB, ID);
    expect(first.status).toBe(200);
    expect(await first.json()).toEqual({});
    expect(await countRecipes()).toBe(0);

    expect((await handleDeleteRecipe(env.DB, ID)).status).toBe(404);
  });

  it("answers 404 for an unknown id, and deletes nothing", async () => {
    await given();

    const response = await handleDeleteRecipe(env.DB, "inconnue");

    expect(response.status).toBe(404);
    expect(await response.json()).toEqual({ error: "not-found" });
    expect(await countRecipes()).toBe(1);
  });

  it.each(["", "a b", undefined])(
    "answers 400 for the bad id %j",
    async (id) => {
      expect((await handleDeleteRecipe(env.DB, id)).status).toBe(400);
    },
  );
});
