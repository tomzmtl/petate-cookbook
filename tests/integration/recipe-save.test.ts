import { applyD1Migrations } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import type { LineInput, RecipeInput } from "../../src/lib/recipes/rules";
import { nameKey } from "../../src/lib/normalize";
import {
  createProduct,
  deleteProduct,
} from "../../src/lib/server/catalog/products";
import { addVariant } from "../../src/lib/server/catalog/variants";
import { addEntry, listEntries } from "../../src/lib/server/list/entries";
import { getRecipeById } from "../../src/lib/server/recipes/recipes";
import { deleteRecipe, saveRecipe } from "../../src/lib/server/recipes/save";

const NOW = Date.UTC(2026, 11, 23, 12, 0, 0);
const ID = "recette-1";

beforeEach(async () => {
  await applyD1Migrations(env.DB, env.TEST_MIGRATIONS);
  await env.DB.batch(
    [
      "DELETE FROM recipes",
      "DELETE FROM list_entries",
      "DELETE FROM product_variants",
      "DELETE FROM products",
    ].map((sql) => env.DB.prepare(sql)),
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

const recipe = (changes: Partial<RecipeInput> = {}): RecipeInput => ({
  name: "Soupe",
  slug: "soupe",
  draft: true,
  steps: ["Cuire."],
  lines: [line()],
  ...changes,
});

async function givenProduct(name: string): Promise<string> {
  const created = await createProduct(env.DB, name, NOW);
  if (!created.ok) throw new Error(`setup: couldn't create ${name}`);
  return created.product.id;
}

async function givenVariant(productId: string, name: string): Promise<string> {
  const added = await addVariant(env.DB, productId, name, NOW);
  if (!added.ok) throw new Error(`setup: couldn't add ${name}`);
  return added.variant.id;
}

/** Creates a recipe, which must work. Its version is NOW. */
async function given(id: string, changes: Partial<RecipeInput> = {}) {
  const result = await saveRecipe(env.DB, id, null, recipe(changes), NOW);
  expect(result).toEqual({ ok: true, version: NOW });
}

/** Every row of the two tables, to show that nothing changed. */
async function rows() {
  const [recipes, lines] = await env.DB.batch<Record<string, unknown>>([
    env.DB.prepare("SELECT * FROM recipes ORDER BY id"),
    env.DB.prepare(
      "SELECT * FROM recipe_ingredients ORDER BY recipe_id, position, id",
    ),
  ]);
  return { recipes: recipes.results, lines: lines.results };
}

/** env.DB, with a function that runs before each batch, given its number. */
function dbWith(before: (batch: number, size: number) => Promise<void> | void) {
  let batches = 0;
  return {
    prepare: (sql: string) => env.DB.prepare(sql),
    batch: async (statements: D1PreparedStatement[]) => {
      await before(++batches, statements.length);
      return env.DB.batch(statements);
    },
  } as unknown as D1Database;
}

/** The first batch reads, the second writes: this runs between the two. */
const dbWithBetween = (between: () => Promise<unknown>) =>
  dbWith(async (batch) => {
    if (batch === 2) await between();
  });

const labelsOf = async (id: string) =>
  (await getRecipeById(env.DB, id))?.lines.map(({ label }) => label);

describe("saveRecipe: create", () => {
  it("writes the recipe with its lines, in order", async () => {
    const olives = await givenProduct("Olives");
    const vertes = await givenVariant(olives, "vertes");
    const input = recipe({
      name: "Pâté d’été",
      slug: "pate-d-ete",
      steps: ["Laver.", "Cuire."],
      lines: [
        line({ quantity: 3, unitWord: "gousse", label: "Ail", note: "haché" }),
        line({
          quantity: 0.5,
          unit: "cup",
          productId: olives,
          variantId: vertes,
          label: "Olives du marché",
        }),
        line({ productId: olives, label: null }),
      ],
    });

    const result = await saveRecipe(env.DB, ID, null, input, NOW);

    expect(result).toEqual({ ok: true, version: NOW });
    expect(await getRecipeById(env.DB, ID)).toMatchObject({
      ...input,
      id: ID,
      version: NOW,
    });
    const { recipes, lines } = await rows();
    expect(recipes).toEqual([
      {
        id: ID,
        slug: "pate-d-ete",
        name: "Pâté d’été",
        name_key: nameKey("Pâté d’été"),
        draft: 1,
        steps: '["Laver.","Cuire."]',
        created_at: NOW,
        updated_at: NOW,
      },
    ]);
    expect(lines.map(({ position }) => position)).toEqual([0, 1, 2]);
  });

  it("writes a draft with no line and no step", async () => {
    await given(ID, { lines: [], steps: [] });

    expect(await getRecipeById(env.DB, ID)).toMatchObject({
      lines: [],
      steps: [],
    });
  });

  it("stores each quantity exactly, as a real number", async () => {
    const quantities = [1 / 3, 2, 5.004, 99999, 0.01];
    await given(ID, {
      lines: quantities.map((quantity) => line({ quantity })),
    });

    const { results } = await env.DB.prepare(
      `SELECT quantity, typeof(quantity) AS type FROM recipe_ingredients
       ORDER BY position`,
    ).all();

    expect(results).toEqual(
      quantities.map((quantity) => ({ quantity, type: "real" })),
    );
  });

  it("writes 100 lines with as many statements as one line", async () => {
    const olives = await givenProduct("Olives");
    const lines = Array.from({ length: 100 }, (_, i) =>
      line({ quantity: i + 1, productId: olives, label: `Ligne ${i}` }),
    );
    const save = async (id: string, version: number | null, count: number) => {
      const sizes: number[] = [];
      const db = dbWith((_, size) => void sizes.push(size));
      const input = recipe({ slug: id, lines: lines.slice(0, count) });
      const result = await saveRecipe(db, id, version, input, NOW);
      expect(result.ok).toBe(true);
      return sizes;
    };

    const small = await save("petite", null, 1);
    expect(await save("grande", null, 100)).toEqual(small);
    expect(await save("grande", NOW, 100)).toEqual(
      await save("petite", NOW, 1),
    );

    const saved = await getRecipeById(env.DB, "grande");
    expect(saved?.lines.map(({ label }) => label)).toEqual(
      lines.map(({ label }) => label),
    );
  });
});

describe("saveRecipe: replace", () => {
  it("replaces every value and every line, and keeps the creation date", async () => {
    await given(ID, { lines: [line(), line({ label: "Sel" })] });

    const result = await saveRecipe(
      env.DB,
      ID,
      NOW,
      recipe({
        name: "Velouté",
        slug: "veloute",
        draft: false,
        steps: ["Mixer."],
        lines: [line({ label: "Poivre" })],
      }),
      NOW + 5,
    );

    expect(result).toEqual({ ok: true, version: NOW + 5 });
    const { recipes, lines } = await rows();
    expect(recipes).toEqual([
      {
        id: ID,
        slug: "veloute",
        name: "Velouté",
        name_key: "veloute",
        draft: 0,
        steps: '["Mixer."]',
        created_at: NOW,
        updated_at: NOW + 5,
      },
    ]);
    expect(lines.map(({ label }) => label)).toEqual(["Poivre"]);
  });

  it("touches no other recipe", async () => {
    await given(ID);
    await given("autre", { slug: "autre", lines: [line({ label: "Riz" })] });

    await saveRecipe(env.DB, ID, NOW, recipe({ lines: [] }), NOW);

    expect(await labelsOf(ID)).toEqual([]);
    expect(await labelsOf("autre")).toEqual(["Riz"]);
  });

  it("gives a higher version, also when the clock is behind", async () => {
    await given(ID);

    const same = await saveRecipe(env.DB, ID, NOW, recipe(), NOW);
    expect(same).toEqual({ ok: true, version: NOW + 1 });
    const behind = await saveRecipe(env.DB, ID, NOW + 1, recipe(), NOW - 9999);
    expect(behind).toEqual({ ok: true, version: NOW + 2 });
    expect((await getRecipeById(env.DB, ID))?.version).toBe(NOW + 2);
  });

  it("keeps the hint of the recipe on the shopping list", async () => {
    const riz = await givenProduct("Riz");
    await given(ID, { lines: [line({ productId: riz })] });
    await addEntry(env.DB, riz, null, NOW, ID);

    await saveRecipe(env.DB, ID, NOW, recipe({ name: "Risotto" }), NOW);

    const [entry] = await listEntries(env.DB);
    expect(entry.recipes).toEqual([
      expect.objectContaining({ id: ID, name: "Risotto" }),
    ]);
  });
});

describe("saveRecipe: refusals that change nothing", () => {
  it("refuses an old version, and a creation of an id that exists", async () => {
    await given(ID, { draft: false });
    const before = await rows();
    const conflict = {
      ok: false,
      reason: "conflict",
      version: NOW,
      draft: false,
      slug: "soupe",
    };

    for (const version of [NOW - 1, NOW + 1, 0, null]) {
      expect(
        await saveRecipe(
          env.DB,
          ID,
          version,
          recipe({ name: "Autre", slug: "autre" }),
          NOW,
        ),
      ).toEqual(conflict);
    }
    expect(await rows()).toEqual(before);
  });

  it("refuses to replace a recipe that does not exist", async () => {
    await given("autre");
    const before = await rows();

    expect(
      await saveRecipe(env.DB, ID, NOW, recipe({ slug: "libre" }), NOW),
    ).toEqual({ ok: false, reason: "not-found" });
    expect(await rows()).toEqual(before);
  });

  it("refuses the slug of another recipe, and names that recipe", async () => {
    await given("autre", { name: "Soupe à l’oignon" });
    await given(ID, { slug: "libre" });
    const before = await rows();
    const taken = {
      ok: false,
      reason: "slug-taken",
      name: "Soupe à l’oignon",
    };

    expect(await saveRecipe(env.DB, ID, NOW, recipe(), NOW)).toEqual(taken);
    expect(await saveRecipe(env.DB, "neuve", null, recipe(), NOW)).toEqual(
      taken,
    );
    expect(await rows()).toEqual(before);
  });

  it("names every line whose product or variant is gone", async () => {
    const olives = await givenProduct("Olives");
    const vertes = await givenVariant(olives, "vertes");
    const riz = await givenProduct("Riz");
    await given(ID);
    const before = await rows();
    const lines = [
      line({ productId: "parti" }),
      line({ productId: olives, variantId: vertes }),
      line({ productId: olives, variantId: "partie" }),
      line({ productId: "parti", variantId: "partie" }),
      line(),
      // A variant of another product.
      line({ productId: riz, variantId: vertes }),
      line({ productId: riz }),
    ];

    const invalid = {
      ok: false,
      reason: "invalid",
      problems: [
        { field: "item", index: 0, reason: "gone" },
        { field: "variant", index: 2, reason: "gone" },
        { field: "item", index: 3, reason: "gone" },
        { field: "variant", index: 5, reason: "gone" },
      ],
    };
    const input = recipe({ lines });
    expect(await saveRecipe(env.DB, ID, NOW, input, NOW)).toEqual(invalid);
    const created = { ...input, slug: "neuve" };
    expect(await saveRecipe(env.DB, "neuve", null, created, NOW)).toEqual(
      invalid,
    );
    expect(await rows()).toEqual(before);
  });

  it("names the lines in order above 10", async () => {
    const lines = Array.from({ length: 12 }, () => line({ productId: "x" }));

    const result = await saveRecipe(env.DB, ID, null, recipe({ lines }), NOW);

    if (result.ok || result.reason !== "invalid")
      throw new Error("not refused");
    expect(result.problems.map(({ index }) => index)).toEqual([
      0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11,
    ]);
  });

  it("looks at the version, then the slug, then the products", async () => {
    await given("autre", { slug: "prise" });
    await given(ID);
    const bad = recipe({
      slug: "prise",
      lines: [line({ productId: "parti" })],
    });
    const reasonOf = async (
      id: string,
      version: number,
      input: RecipeInput,
    ) => {
      const result = await saveRecipe(env.DB, id, version, input, NOW);
      return result.ok ? null : result.reason;
    };

    expect(await reasonOf(ID, NOW - 1, bad)).toBe("conflict");
    expect(await reasonOf("inconnue", NOW, bad)).toBe("not-found");
    expect(await reasonOf(ID, NOW, bad)).toBe("slug-taken");
    expect(await reasonOf(ID, NOW, { ...bad, slug: "soupe" })).toBe("invalid");
  });
});

describe("saveRecipe: another change at the same time", () => {
  const named = (name: string) =>
    recipe({
      name,
      lines: [line({ label: `${name} 1` }), line({ label: `${name} 2` })],
    });

  it.each([
    ["replacements", NOW],
    ["creations", null],
  ])("lets one of two %s win, complete", async (_, version) => {
    if (version !== null) await given(ID);

    const results = await Promise.all(
      ["Rouge", "Verte"].map((name) =>
        saveRecipe(env.DB, ID, version, named(name), NOW + 1),
      ),
    );

    expect(results.filter(({ ok }) => ok)).toHaveLength(1);
    expect(results.find(({ ok }) => !ok)).toMatchObject({ reason: "conflict" });
    const saved = await getRecipeById(env.DB, ID);
    const winner = results[0].ok ? "Rouge" : "Verte";
    expect(saved?.name).toBe(winner);
    expect(await labelsOf(ID)).toEqual([`${winner} 1`, `${winner} 2`]);
  });

  it.each([
    ["replaced", NOW],
    ["created", null],
  ])("checks the version in the write: %s meanwhile", async (_, version) => {
    if (version !== null) await given(ID);
    let other: Awaited<ReturnType<typeof rows>> | undefined;
    const db = dbWithBetween(async () => {
      await saveRecipe(env.DB, ID, version, named("Rouge"), NOW + 1);
      other = await rows();
    });

    const result = await saveRecipe(db, ID, version, named("Verte"), NOW + 1);

    expect(result).toEqual({
      ok: false,
      reason: "conflict",
      version: NOW + 1,
      draft: true,
      slug: "soupe",
    });
    expect(await labelsOf(ID)).toEqual(["Rouge 1", "Rouge 2"]);
    expect(await rows()).toEqual(other);
  });

  it("answers not-found when the recipe is deleted meanwhile", async () => {
    await given(ID);
    const db = dbWithBetween(() => deleteRecipe(env.DB, ID));

    const result = await saveRecipe(db, ID, NOW, named("Verte"), NOW);

    expect(result).toEqual({ ok: false, reason: "not-found" });
    expect(await rows()).toEqual({ recipes: [], lines: [] });
  });

  it.each([
    ["replacement", NOW],
    ["creation", null],
  ])("refuses a product deleted meanwhile, in a %s", async (_, version) => {
    if (version !== null) await given(ID);
    const before = await rows();
    const riz = await givenProduct("Riz");
    const db = dbWithBetween(() => deleteProduct(env.DB, riz));
    const input = recipe({ lines: [line(), line({ productId: riz })] });

    expect(await saveRecipe(db, ID, version, input, NOW)).toEqual({
      ok: false,
      reason: "invalid",
      problems: [{ field: "item", index: 1, reason: "gone" }],
    });
    expect(await rows()).toEqual(before);
  });

  it.each([
    ["replacement", NOW],
    ["creation", null],
  ])("refuses a slug taken meanwhile, in a %s", async (_, version) => {
    if (version !== null) await given(ID);
    let before: Awaited<ReturnType<typeof rows>> | undefined;
    const db = dbWithBetween(async () => {
      await given("autre", { name: "Première", slug: "prise" });
      before = await rows();
    });

    expect(
      await saveRecipe(db, ID, version, recipe({ slug: "prise" }), NOW),
    ).toEqual({ ok: false, reason: "slug-taken", name: "Première" });
    expect(await rows()).toEqual(before);
  });

  it("gives up after three attempts, with the error", async () => {
    let batches = 0;
    const db = dbWith((batch) => {
      batches = batch;
      if (batch % 2 === 0) throw new Error("UNIQUE constraint failed: x");
    });

    await expect(saveRecipe(db, ID, null, recipe(), NOW)).rejects.toThrow(
      "UNIQUE constraint failed: x",
    );
    expect(batches).toBe(6);
  });

  it("does not try again after another error", async () => {
    let batches = 0;
    const db = dbWith((batch) => {
      batches = batch;
      if (batch === 2) throw new Error("D1 is away");
    });

    await expect(saveRecipe(db, ID, null, recipe(), NOW)).rejects.toThrow(
      "D1 is away",
    );
    expect(batches).toBe(2);
  });
});

describe("deleteRecipe", () => {
  it("deletes the recipe with its lines, and no other one", async () => {
    await given(ID);
    await given("autre", { slug: "autre" });

    expect(await deleteRecipe(env.DB, ID)).toBe(true);

    const { recipes, lines } = await rows();
    expect(recipes.map(({ id }) => id)).toEqual(["autre"]);
    expect(lines.map(({ recipe_id }) => recipe_id)).toEqual(["autre"]);
  });

  it("says when there is no such recipe", async () => {
    await given(ID);

    expect(await deleteRecipe(env.DB, "inconnue")).toBe(false);
    expect(await deleteRecipe(env.DB, ID)).toBe(true);
    expect(await deleteRecipe(env.DB, ID)).toBe(false);
  });

  it("leaves the entry on the shopping list, without the hint", async () => {
    const riz = await givenProduct("Riz");
    await given(ID, { lines: [line({ productId: riz })] });
    await addEntry(env.DB, riz, null, NOW, ID);

    await deleteRecipe(env.DB, ID);

    expect(await listEntries(env.DB)).toEqual([
      expect.objectContaining({ productId: riz, recipes: [] }),
    ]);
  });
});
