import { applyD1Migrations } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import { insertRow } from "../../scripts/lib/sql.mjs";
import { nameKey, uniqueKey } from "../../src/lib/normalize";
import {
  addEntry,
  listEntries,
  setInCart,
} from "../../src/lib/server/list/entries";
import {
  getRecipe,
  getRecipeById,
  listRecipes,
  listUnitWords,
} from "../../src/lib/server/recipes/recipes";
import { recipeView } from "../../src/lib/server/recipes/view";

type Row = Record<string, string | number | null>;

const PUBLIC = { drafts: false };
const OWNER = { drafts: true };
const NOW = Date.UTC(2026, 11, 22, 12, 0, 0);

beforeEach(async () => {
  await applyD1Migrations(env.DB, env.TEST_MIGRATIONS);
  await insert(
    "DELETE FROM recipes",
    "DELETE FROM list_entries",
    "DELETE FROM product_variants",
    "DELETE FROM products",
  );
});

async function insert(...statements: string[]) {
  await env.DB.batch(statements.map((sql) => env.DB.prepare(sql)));
}

const product = (id: string, name: string) =>
  insertRow("products", {
    id,
    name,
    unique_key: uniqueKey(name),
    name_key: nameKey(name),
    position: `a${id}`,
    created_at: NOW,
    updated_at: NOW,
  });

const variant = (id: string, productId: string, name: string) =>
  insertRow("product_variants", {
    id,
    product_id: productId,
    name,
    unique_key: uniqueKey(name),
    name_key: nameKey(name),
    position: 0,
    created_at: NOW,
    updated_at: NOW,
  });

/** A published recipe, unless `values` says otherwise. Its slug is its id. */
const recipe = (id: string, name: string, values: Row = {}) =>
  insertRow("recipes", {
    id,
    slug: id,
    name,
    name_key: nameKey(name),
    draft: 0,
    created_at: NOW,
    updated_at: NOW,
    ...values,
  });

const line = (id: string, recipeId: string, values: Row) =>
  insertRow("recipe_ingredients", {
    id,
    recipe_id: recipeId,
    position: 0,
    ...values,
  });

/** Two products, one with two variants, that the recipes below can use. */
const catalog = [
  product("prod-ail", "Ail fictif"),
  product("prod-olives", "Olives fictives"),
  variant("var-vertes", "prod-olives", "vertes"),
  variant("var-kalamata", "prod-olives", "kalamata"),
];

/** What the page shows of a recipe: to the public, or to the owner. */
async function viewOf(slug: string, reader: { drafts: boolean }) {
  const found = await getRecipe(env.DB, slug, reader);
  if (!found) throw new Error(`setup: no recipe ${slug}`);
  return recipeView(found, reader.drafts ? await listEntries(env.DB) : null);
}

/** The states of the controls of the recipe's lines, in order. */
async function statesOf(slug: string) {
  const view = await viewOf(slug, OWNER);
  return view.lines.map((shown) => shown.control?.state ?? null);
}

describe("listRecipes", () => {
  it("gives the public the published recipes only", async () => {
    await insert(
      recipe("tarte", "Tarte"),
      recipe("brouillon", "Brouillon secret", { draft: 1 }),
    );

    expect(await listRecipes(env.DB, PUBLIC)).toEqual([
      { slug: "tarte", name: "Tarte", draft: false },
    ]);
  });

  it("gives the owner the drafts too, in the same alphabetical order", async () => {
    await insert(
      recipe("tarte", "Tarte"),
      recipe("eclair", "Éclair", { draft: 1 }),
      recipe("crepes", "crêpes"),
    );

    expect(await listRecipes(env.DB, OWNER)).toEqual([
      { slug: "crepes", name: "crêpes", draft: false },
      { slug: "eclair", name: "Éclair", draft: true },
      { slug: "tarte", name: "Tarte", draft: false },
    ]);
  });

  it("orders recipes with one key by name, then by id", async () => {
    await insert(recipe("c", "Pâté"), recipe("b", "Pate"), recipe("a", "Pâté"));

    const slugs = (await listRecipes(env.DB, PUBLIC)).map(({ slug }) => slug);

    expect(slugs).toEqual(["b", "a", "c"]);
  });

  it("gives an empty list with no recipe", async () => {
    expect(await listRecipes(env.DB, OWNER)).toEqual([]);
  });
});

describe("getRecipe", () => {
  it("gives the recipe with its lines and the names of their products", async () => {
    await insert(
      ...catalog,
      recipe("salade", "Salade", { steps: '["Couper.","Mêler."]' }),
      line("l1", "salade", {
        position: 0,
        quantity: 3,
        unit_word: "gousse",
        product_id: "prod-ail",
        note: "émincé",
      }),
      line("l2", "salade", {
        position: 1,
        quantity: 0.5,
        unit: "cup",
        product_id: "prod-olives",
        variant_id: "var-kalamata",
        label: "Olives noires",
      }),
      line("l3", "salade", { position: 2, label: "Cumin" }),
    );

    expect(await getRecipe(env.DB, "salade", PUBLIC)).toEqual({
      id: "salade",
      name: "Salade",
      draft: false,
      steps: ["Couper.", "Mêler."],
      lines: [
        {
          quantity: 3,
          unit: null,
          unitWord: "gousse",
          productId: "prod-ail",
          productName: "Ail fictif",
          variantId: null,
          variantName: null,
          label: null,
          note: "émincé",
        },
        {
          quantity: 0.5,
          unit: "cup",
          unitWord: null,
          productId: "prod-olives",
          productName: "Olives fictives",
          variantId: "var-kalamata",
          variantName: "kalamata",
          label: "Olives noires",
          note: null,
        },
        {
          quantity: null,
          unit: null,
          unitWord: null,
          productId: null,
          productName: null,
          variantId: null,
          variantName: null,
          label: "Cumin",
          note: null,
        },
      ],
    });
  });

  it("gives a draft to the owner, and nothing to the public", async () => {
    await insert(
      recipe("secret", "Secret", { draft: 1 }),
      line("l1", "secret", { label: "Cumin" }),
    );

    expect(await getRecipe(env.DB, "secret", PUBLIC)).toBeNull();
    expect(await getRecipe(env.DB, "secret", OWNER)).toMatchObject({
      name: "Secret",
      draft: true,
      lines: [{ label: "Cumin" }],
    });
  });

  it("gives only the lines of this recipe, by position, then by id", async () => {
    await insert(
      recipe("salade", "Salade"),
      recipe("tarte", "Tarte"),
      line("a", "salade", { position: 2, label: "quatrième" }),
      line("c", "salade", { position: 1, label: "troisième" }),
      line("b", "salade", { position: 1, label: "deuxième" }),
      line("d", "salade", { position: 0, label: "premier" }),
      line("e", "tarte", { position: 0, label: "ailleurs" }),
    );

    const found = await getRecipe(env.DB, "salade", PUBLIC);

    expect(found?.lines.map(({ label }) => label)).toEqual([
      "premier",
      "deuxième",
      "troisième",
      "quatrième",
    ]);
  });

  it("gives a recipe with no lines and no steps", async () => {
    await insert(recipe("vide", "Vide"));

    expect(await getRecipe(env.DB, "vide", PUBLIC)).toMatchObject({
      steps: [],
      lines: [],
    });
  });

  it("leaves out a step that is not a text", async () => {
    await insert(
      recipe("salade", "Salade", {
        steps: '["Couper.",1,null,["x"],"Mêler."]',
      }),
    );

    const found = await getRecipe(env.DB, "salade", PUBLIC);

    expect(found?.steps).toEqual(["Couper.", "Mêler."]);
  });

  it("gives null for an unknown slug, and for a text that is not a slug", async () => {
    // The database does not check the form of a slug.
    await insert(recipe("r1", "Mauvaise adresse", { slug: "Mauvaise" }));

    expect(await getRecipe(env.DB, "inconnue", OWNER)).toBeNull();
    expect(await getRecipe(env.DB, "Mauvaise", OWNER)).toBeNull();
  });
});

describe("getRecipeById", () => {
  it("gives a draft too, with its slug, its version and its lines", async () => {
    await insert(
      ...catalog,
      recipe("id-salade", "Salade", {
        slug: "salade",
        draft: 1,
        steps: '["Couper."]',
        updated_at: NOW + 7,
      }),
      line("l1", "id-salade", {
        position: 1,
        product_id: "prod-olives",
        variant_id: "var-vertes",
      }),
      line("l2", "id-salade", { position: 0, label: "Cumin" }),
    );

    const found = await getRecipeById(env.DB, "id-salade");

    expect(found).toEqual({
      ...(await getRecipe(env.DB, "salade", OWNER)),
      slug: "salade",
      version: NOW + 7,
    });
    expect(found?.lines).toMatchObject([
      { label: "Cumin" },
      { productName: "Olives fictives", variantName: "vertes" },
    ]);
  });

  it("gives null for an unknown id, and for a slug", async () => {
    await insert(recipe("id-salade", "Salade", { slug: "salade" }));

    expect(await getRecipeById(env.DB, "inconnue")).toBeNull();
    expect(await getRecipeById(env.DB, "salade")).toBeNull();
  });

  it("leaves the slug and the version out of the public reading", async () => {
    await insert(recipe("tarte", "Tarte"));

    const found = await getRecipe(env.DB, "tarte", PUBLIC);

    expect(Object.keys(found!).sort()).toEqual([
      "draft",
      "id",
      "lines",
      "name",
      "steps",
    ]);
  });
});

describe("listUnitWords", () => {
  it("gives each free word once, sorted without accents, and no measure", async () => {
    const words = ["pincée", "gousse", "Écorce", "gousse", "tasses", "c.a the"];
    await insert(
      recipe("salade", "Salade", { draft: 1 }),
      ...words.map((word, i) =>
        line(`l${i}`, "salade", {
          position: i,
          quantity: 1,
          unit_word: word,
          label: "x",
        }),
      ),
      line("m", "salade", { quantity: 1, unit: "cup", label: "x" }),
      line("n", "salade", { label: "x" }),
    );

    expect(await listUnitWords(env.DB)).toEqual(["Écorce", "gousse", "pincée"]);
  });

  it("gives an empty list with no recipe", async () => {
    expect(await listUnitWords(env.DB)).toEqual([]);
  });
});

describe("recipeView", () => {
  it("shows the public nothing about the products behind the lines", async () => {
    await insert(
      ...catalog,
      recipe("id-salade", "Salade", { slug: "salade", steps: '["Couper."]' }),
      line("l1", "id-salade", {
        quantity: 1.5,
        unit: "cup",
        product_id: "prod-olives",
        variant_id: "var-kalamata",
        label: "Olives noires",
        note: "dénoyautées",
      }),
    );

    const view = await viewOf("salade", PUBLIC);

    expect(view).toEqual({
      recipeId: null,
      name: "Salade",
      draft: false,
      steps: ["Couper."],
      hasQuantity: true,
      lines: [
        {
          quantity: { once: "1 ½ tasse", twice: "3 tasses" },
          name: "Olives noires",
          note: "dénoyautées",
          control: null,
        },
      ],
    });
    expect(JSON.stringify(view)).not.toMatch(
      /id-salade|prod-olives|var-kalamata|Olives fictives|"kalamata"/,
    );
  });

  it("names a line by its label, or by its product with the variant", async () => {
    await insert(
      ...catalog,
      recipe("salade", "Salade"),
      line("l1", "salade", { position: 0, label: "Cumin" }),
      line("l2", "salade", { position: 1, product_id: "prod-ail" }),
      line("l3", "salade", {
        position: 2,
        product_id: "prod-olives",
        variant_id: "var-vertes",
      }),
      line("l4", "salade", {
        position: 3,
        product_id: "prod-olives",
        variant_id: "var-vertes",
        label: "Olives du marché",
      }),
    );

    const view = await viewOf("salade", OWNER);

    expect(view.recipeId).toBe("salade");
    expect(view.lines.map(({ name }) => name)).toEqual([
      "Cumin",
      "Ail fictif",
      "Olives fictives · vertes",
      "Olives du marché",
    ]);
    // The control names what /liste will show, never the label.
    expect(view.lines.map(({ control }) => control)).toEqual([
      null,
      {
        productId: "prod-ail",
        variantId: null,
        name: "Ail fictif",
        state: "absent",
      },
      {
        productId: "prod-olives",
        variantId: "var-vertes",
        name: "Olives fictives · vertes",
        state: "absent",
      },
      {
        productId: "prod-olives",
        variantId: "var-vertes",
        name: "Olives fictives · vertes",
        state: "absent",
      },
    ]);
  });

  it("says whether a line has a quantity", async () => {
    await insert(
      recipe("sans", "Sans"),
      line("l1", "sans", { label: "Poivre" }),
      recipe("vide", "Vide"),
    );

    const view = await viewOf("sans", PUBLIC);
    expect(view.hasQuantity).toBe(false);
    expect(view.lines[0].quantity).toBeNull();
    expect(await viewOf("vide", OWNER)).toMatchObject({
      hasQuantity: false,
      lines: [],
      steps: [],
    });
  });

  it("follows the list: another variant, another recipe, this one, the cart", async () => {
    await insert(
      ...catalog,
      recipe("salade", "Salade"),
      recipe("pizza", "Pizza"),
      line("l1", "salade", {
        position: 0,
        product_id: "prod-olives",
        variant_id: "var-kalamata",
      }),
      line("l2", "salade", { position: 1, product_id: "prod-ail" }),
      // The same pair as the first line.
      line("l3", "salade", {
        position: 2,
        product_id: "prod-olives",
        variant_id: "var-kalamata",
        label: "Olives noires",
      }),
    );
    const add = async (variantId: string, recipeId: string | null) => {
      const result = await addEntry(
        env.DB,
        "prod-olives",
        variantId,
        NOW,
        recipeId,
      );
      if (!result.ok) throw new Error("setup: couldn't add the entry");
      return result.entry.id;
    };

    await add("var-vertes", "salade");
    expect(await statesOf("salade")).toEqual(["absent", "absent", "absent"]);

    await add("var-kalamata", "pizza");
    expect(await statesOf("salade")).toEqual(["listed", "absent", "listed"]);

    const id = await add("var-kalamata", "salade");
    expect(await statesOf("salade")).toEqual(["added", "absent", "added"]);

    await setInCart(env.DB, id, true, NOW);
    expect(await statesOf("salade")).toEqual(["cart", "absent", "cart"]);
  });
});
