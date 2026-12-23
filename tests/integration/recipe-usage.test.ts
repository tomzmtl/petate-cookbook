import { applyD1Migrations } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import { insertRow } from "../../scripts/lib/sql.mjs";
import { nameKey, uniqueKey } from "../../src/lib/normalize";
import { recipesUsing } from "../../src/lib/server/recipes/usage";

const NOW = Date.UTC(2026, 11, 22, 12, 0, 0);
const TIMES = { created_at: NOW, updated_at: NOW };

const names = (name: string) => ({
  name,
  unique_key: uniqueKey(name),
  name_key: nameKey(name),
});

const product = (id: string, name: string) =>
  insertRow("products", { id, ...names(name), position: `a${id}`, ...TIMES });

const variant = (id: string, name: string) =>
  insertRow("product_variants", {
    id,
    product_id: "olives",
    ...names(name),
    position: 0,
    ...TIMES,
  });

const recipe = (id: string, name: string, draft = 0) =>
  insertRow("recipes", {
    id,
    slug: `adresse-${id}`,
    name,
    name_key: nameKey(name),
    draft,
    ...TIMES,
  });

let lines = 0;
const line = (
  recipeId: string,
  productId: string | null,
  variantId: string | null = null,
) =>
  insertRow("recipe_ingredients", {
    id: `line-${++lines}`,
    recipe_id: recipeId,
    position: 0,
    product_id: productId,
    variant_id: variantId,
    label: "Quelque chose",
  });

async function insert(...statements: string[]) {
  await env.DB.batch(statements.map((sql) => env.DB.prepare(sql)));
}

beforeEach(async () => {
  await applyD1Migrations(env.DB, env.TEST_MIGRATIONS);
  await insert(
    "DELETE FROM recipes",
    "DELETE FROM product_variants",
    "DELETE FROM products",
    product("ail", "Ail fictif"),
    product("olives", "Olives fictives"),
    variant("vertes", "vertes"),
    variant("kalamata", "kalamata"),
  );
});

describe("recipesUsing", () => {
  it("gives nothing for a product that no recipe uses", async () => {
    await insert(recipe("r1", "Salade"), line("r1", "ail"), line("r1", null));

    expect(await recipesUsing(env.DB, "olives")).toEqual([]);
    expect(await recipesUsing(env.DB, "inconnu")).toEqual([]);
  });

  it("gives the name and the address, in alphabetical order", async () => {
    await insert(
      recipe("r1", "Tarte"),
      recipe("r2", "Épaule"),
      recipe("r3", "Fondue"),
      line("r1", "ail"),
      line("r2", "ail"),
      line("r3", "ail"),
    );

    expect(await recipesUsing(env.DB, "ail")).toEqual([
      { name: "Épaule", slug: "adresse-r2" },
      { name: "Fondue", slug: "adresse-r3" },
      { name: "Tarte", slug: "adresse-r1" },
    ]);
  });

  it("counts a draft", async () => {
    await insert(recipe("r1", "Essai", 1), line("r1", "ail"));

    expect(await recipesUsing(env.DB, "ail")).toHaveLength(1);
  });

  it("gives a recipe with two lines one time", async () => {
    await insert(
      recipe("r1", "Salade"),
      line("r1", "olives"),
      line("r1", "olives", "kalamata"),
    );

    expect(await recipesUsing(env.DB, "olives")).toHaveLength(1);
  });

  it("counts a line with a variant for its product and that variant only", async () => {
    await insert(recipe("r1", "Salade"), line("r1", "olives", "kalamata"));

    expect(await recipesUsing(env.DB, "olives")).toHaveLength(1);
    expect(await recipesUsing(env.DB, "olives", "kalamata")).toHaveLength(1);
    expect(await recipesUsing(env.DB, "olives", "vertes")).toEqual([]);
  });

  it("doesn't count a line without a variant for a variant", async () => {
    await insert(recipe("r1", "Salade"), line("r1", "olives"));

    expect(await recipesUsing(env.DB, "olives", "kalamata")).toEqual([]);
  });
});
