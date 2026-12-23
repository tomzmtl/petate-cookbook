import { applyD1Migrations } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import { nameKey } from "../../src/lib/normalize";
import {
  createProduct,
  deleteProduct,
  getProduct,
  moveProduct,
  type Product,
} from "../../src/lib/server/catalog/products";
import {
  addVariant,
  deleteVariant,
} from "../../src/lib/server/catalog/variants";
import {
  addEntry,
  clearCart,
  isOnList,
  listEntries,
  setInCart,
} from "../../src/lib/server/list/entries";

const NOW = Date.UTC(2026, 11, 3, 12, 0, 0);
const LATER = NOW + 60_000;
const EVEN_LATER = NOW + 120_000;

beforeEach(async () => {
  await applyD1Migrations(env.DB, env.TEST_MIGRATIONS);
  await env.DB.batch([
    env.DB.prepare("DELETE FROM recipes"),
    env.DB.prepare("DELETE FROM list_entries"),
    env.DB.prepare("DELETE FROM product_variants"),
    env.DB.prepare("DELETE FROM products"),
  ]);
});

/** A product with these variants, added in order. */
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

/** Adds the entry and returns its id, failing the test if it can't. */
async function added(
  productId: string,
  variantId: string | null = null,
  now = NOW,
): Promise<string> {
  const result = await addEntry(env.DB, productId, variantId, now);
  if (!result.ok) throw new Error("setup: couldn't add the entry");
  return result.entry.id;
}

/** The list as it reads on screen: "Olives · kalamata", with the cart state. */
async function shown() {
  return (await listEntries(env.DB)).map(
    (entry) =>
      (entry.variantName
        ? `${entry.productName} · ${entry.variantName}`
        : entry.productName) + (entry.inCart ? " (panier)" : ""),
  );
}

describe("addEntry", () => {
  it("adds a plain product to the list", async () => {
    const lait = await given("Lait");

    const result = await addEntry(env.DB, lait.id, null, NOW);

    expect(result).toEqual({
      ok: true,
      created: true,
      entry: {
        id: expect.any(String),
        productId: lait.id,
        productName: "Lait",
        variantId: null,
        variantName: null,
        inCart: false,
        position: lait.position,
        recipes: [],
      },
    });
    expect(await shown()).toEqual(["Lait"]);
  });

  it("adds a product with one of its variants", async () => {
    const olives = await given("Olives", ["vertes", "kalamata"]);

    await added(olives.id, olives.variants[1].id);

    expect(await shown()).toEqual(["Olives · kalamata"]);
  });

  it("never adds the same plain product twice", async () => {
    const lait = await given("Lait");
    const first = await added(lait.id);

    const again = await addEntry(env.DB, lait.id, null, LATER);

    expect(again).toMatchObject({ ok: true, created: false });
    expect(again.ok && again.entry.id).toBe(first);
    expect(await shown()).toEqual(["Lait"]);
  });

  it("never adds the same variant twice", async () => {
    const olives = await given("Olives", ["kalamata"]);
    await added(olives.id, olives.variants[0].id);

    const again = await addEntry(env.DB, olives.id, olives.variants[0].id, NOW);

    expect(again).toMatchObject({ ok: true, created: false });
    expect(await shown()).toEqual(["Olives · kalamata"]);
  });

  it("keeps the plain product and its variants as separate entries", async () => {
    const olives = await given("Olives", ["vertes", "kalamata"]);

    await added(olives.id);
    await added(olives.id, olives.variants[0].id);
    await added(olives.id, olives.variants[1].id);

    expect(await shown()).toEqual([
      "Olives",
      "Olives · vertes",
      "Olives · kalamata",
    ]);
  });

  it("takes an entry back out of the cart when it's added again", async () => {
    const lait = await given("Lait");
    const id = await added(lait.id);
    await setInCart(env.DB, id, true, LATER);

    const again = await addEntry(env.DB, lait.id, null, EVEN_LATER);

    expect(again).toMatchObject({
      ok: true,
      created: false,
      entry: { id, inCart: false },
    });
    expect(await shown()).toEqual(["Lait"]);
  });

  it("refuses an unknown product", async () => {
    const result = await addEntry(env.DB, crypto.randomUUID(), null, NOW);

    expect(result).toEqual({ ok: false, reason: "not-found" });
    expect(await shown()).toEqual([]);
  });

  it("refuses an unknown variant", async () => {
    const olives = await given("Olives", ["kalamata"]);

    const result = await addEntry(env.DB, olives.id, crypto.randomUUID(), NOW);

    expect(result).toEqual({ ok: false, reason: "not-found" });
  });

  it("refuses a variant that belongs to another product", async () => {
    const olives = await given("Olives", ["kalamata"]);
    const lait = await given("Lait");

    const result = await addEntry(env.DB, lait.id, olives.variants[0].id, NOW);

    expect(result).toEqual({ ok: false, reason: "not-found" });
    expect(await shown()).toEqual([]);
  });
});

describe("addEntry from a recipe", () => {
  /** The names of the recipes of each entry, by the entry's name. */
  async function sources(): Promise<Record<string, string[]>> {
    const entries = await listEntries(env.DB);
    return Object.fromEntries(
      entries.map((e) => [e.productName, e.recipes.map((r) => r.name)]),
    );
  }

  async function sourceRows() {
    const { results } = await env.DB.prepare(
      "SELECT * FROM list_entry_sources",
    ).all();
    return results;
  }

  it("adds a new entry with the recipe as its source", async () => {
    const lait = await given("Lait");
    const crepes = await givenRecipe("Crêpes", false);

    const result = await addEntry(env.DB, lait.id, null, NOW, crepes);

    const recipes = [{ id: crepes, name: "Crêpes" }];
    expect(result).toMatchObject({
      ok: true,
      created: true,
      entry: { productName: "Lait", recipes },
    });
    expect((await listEntries(env.DB))[0].recipes).toEqual(recipes);
  });

  it("gives the source to the variant's entry, not to the plain one", async () => {
    const olives = await given("Olives", ["kalamata"]);
    const salade = await givenRecipe("Salade");
    await added(olives.id);

    await addEntry(env.DB, olives.id, olives.variants[0].id, NOW, salade);

    expect(
      (await listEntries(env.DB)).map((e) => [e.variantName, e.recipes]),
    ).toEqual([
      [null, []],
      ["kalamata", [{ id: salade, name: "Salade" }]],
    ]);
  });

  it("adds its name to an entry that was added by hand", async () => {
    const lait = await given("Lait");
    const id = await added(lait.id);
    const crepes = await givenRecipe("Crêpes");

    const result = await addEntry(env.DB, lait.id, null, LATER, crepes);

    expect(result).toMatchObject({ ok: true, created: false, entry: { id } });
    expect(await sources()).toEqual({ Lait: ["Crêpes"] });
  });

  it("takes an entry out of the cart, and adds its name", async () => {
    const lait = await given("Lait");
    await setInCart(env.DB, await added(lait.id), true, NOW);
    const crepes = await givenRecipe("Crêpes");

    await addEntry(env.DB, lait.id, null, LATER, crepes);

    expect(await shown()).toEqual(["Lait"]);
    expect(await sources()).toEqual({ Lait: ["Crêpes"] });
  });

  it("changes nothing the second time, the date included", async () => {
    const lait = await given("Lait");
    const crepes = await givenRecipe("Crêpes");
    await addEntry(env.DB, lait.id, null, NOW, crepes);
    const before = await sourceRows();

    const again = await addEntry(env.DB, lait.id, null, LATER, crepes);

    expect(again).toMatchObject({ ok: true, created: false });
    expect(before).toMatchObject([{ recipe_id: crepes, created_at: NOW }]);
    expect(await sourceRows()).toEqual(before);
  });

  it("gives the recipes in the order in which they came", async () => {
    const lait = await given("Lait");
    const tarte = await givenRecipe("Tarte");
    const crepes = await givenRecipe("Crêpes");

    await addEntry(env.DB, lait.id, null, NOW, tarte);
    const last = await addEntry(env.DB, lait.id, null, LATER, crepes);

    expect(await sources()).toEqual({ Lait: ["Tarte", "Crêpes"] });
    expect(last.ok && last.entry.recipes.map((r) => r.name)).toEqual([
      "Tarte",
      "Crêpes",
    ]);
  });

  it("gives recipes of the same moment in alphabetical order", async () => {
    const lait = await given("Lait");
    // By their bytes, "Éclairs" would come after "Tarte".
    for (const name of ["Tarte", "Éclairs", "Crêpes"]) {
      await addEntry(env.DB, lait.id, null, NOW, await givenRecipe(name));
    }

    expect(await sources()).toEqual({ Lait: ["Crêpes", "Éclairs", "Tarte"] });
  });

  it("refuses an unknown recipe, and changes nothing", async () => {
    const lait = await given("Lait");
    const pain = await given("Pain");
    const oeufs = await given("Œufs");
    await added(pain.id);
    await setInCart(env.DB, await added(oeufs.id), true, NOW);
    const before = await listEntries(env.DB);

    // A new pair, a pair on the list, and a pair in the cart.
    for (const product of [lait, pain, oeufs]) {
      expect(
        await addEntry(env.DB, product.id, null, LATER, crypto.randomUUID()),
        product.name,
      ).toEqual({ ok: false, reason: "not-found" });
    }

    expect(await listEntries(env.DB)).toEqual(before);
    expect(await sourceRows()).toEqual([]);
  });

  it("refuses an unknown product or another product's variant", async () => {
    const olives = await given("Olives", ["kalamata"]);
    const lait = await given("Lait");
    const crepes = await givenRecipe("Crêpes");

    for (const [productId, variantId] of [
      [crypto.randomUUID(), null],
      [lait.id, olives.variants[0].id],
    ] as const) {
      expect(await addEntry(env.DB, productId, variantId, NOW, crepes)).toEqual(
        { ok: false, reason: "not-found" },
      );
    }

    expect(await shown()).toEqual([]);
    expect(await sourceRows()).toEqual([]);
  });

  it("keeps the sources when the entry goes into the cart and comes out", async () => {
    const lait = await given("Lait");
    const crepes = await givenRecipe("Crêpes");
    await addEntry(env.DB, lait.id, null, NOW, crepes);
    const [{ id }] = await listEntries(env.DB);

    await setInCart(env.DB, id, true, NOW);
    expect(await sources()).toEqual({ Lait: ["Crêpes"] });
    await setInCart(env.DB, id, false, LATER);
    expect(await sources()).toEqual({ Lait: ["Crêpes"] });
    // By hand on /liste: no recipe is added, and none goes away.
    await setInCart(env.DB, id, true, LATER);
    await added(lait.id, null, EVEN_LATER);
    expect(await sources()).toEqual({ Lait: ["Crêpes"] });
  });

  it("forgets the sources when the entry leaves the list", async () => {
    const lait = await given("Lait");
    const pain = await given("Pain");
    const crepes = await givenRecipe("Crêpes");
    await addEntry(env.DB, lait.id, null, NOW, crepes);
    await addEntry(env.DB, pain.id, null, NOW, crepes);
    const laitId = (await listEntries(env.DB)).find(
      (e) => e.productId === lait.id,
    )!.id;

    await setInCart(env.DB, laitId, true, NOW);
    await clearCart(env.DB, [laitId]);
    expect(await sourceRows()).toHaveLength(1);
    await deleteProduct(env.DB, pain.id);
    expect(await sourceRows()).toEqual([]);

    await added(lait.id);
    expect(await sources()).toEqual({ Lait: [] });
  });
});

describe("deleting from the catalog", () => {
  it("takes a deleted product's entries off the list", async () => {
    const olives = await given("Olives", ["kalamata"]);
    const lait = await given("Lait");
    await added(olives.id);
    await added(olives.id, olives.variants[0].id);
    await added(lait.id);

    await deleteProduct(env.DB, olives.id);

    expect(await shown()).toEqual(["Lait"]);
  });

  it("takes only a deleted variant's entry off the list", async () => {
    const olives = await given("Olives", ["vertes", "kalamata"]);
    await added(olives.id);
    await added(olives.id, olives.variants[0].id);
    await added(olives.id, olives.variants[1].id);

    await deleteVariant(env.DB, olives.id, olives.variants[1].id);

    expect(await shown()).toEqual(["Olives", "Olives · vertes"]);
  });
});

describe("listEntries order", () => {
  it("follows the store order, then the plain entry, then variants in order", async () => {
    const pain = await given("Pain");
    const olives = await given("Olives", ["vertes", "noires", "kalamata"]);
    const lait = await given("Lait");
    // Store order: Lait, Pain, Olives (not the alphabet, not the add order).
    await moveProduct(env.DB, lait.id, { after: null, before: pain.id }, NOW);
    await added(olives.id, olives.variants[2].id);
    await added(pain.id);
    await added(olives.id, olives.variants[0].id);
    await added(olives.id);
    await added(lait.id);

    expect(await shown()).toEqual([
      "Lait",
      "Pain",
      "Olives",
      "Olives · vertes",
      "Olives · kalamata",
    ]);
  });

  it("puts the cart after the list, the most recently put in first", async () => {
    const lait = await given("Lait");
    const pain = await given("Pain");
    const oeufs = await given("Œufs");
    const laitId = await added(lait.id);
    const painId = await added(pain.id);
    await added(oeufs.id);

    await setInCart(env.DB, painId, true, NOW);
    await setInCart(env.DB, laitId, true, LATER);

    expect(await shown()).toEqual(["Œufs", "Lait (panier)", "Pain (panier)"]);
  });
});

describe("setInCart", () => {
  it("puts an entry in the cart and takes it back out", async () => {
    const lait = await given("Lait");
    const id = await added(lait.id);

    expect(await setInCart(env.DB, id, true, LATER)).toEqual({ ok: true });
    expect(await shown()).toEqual(["Lait (panier)"]);

    expect(await setInCart(env.DB, id, false, EVEN_LATER)).toEqual({
      ok: true,
    });
    expect(await shown()).toEqual(["Lait"]);
  });

  it("keeps the first time it went in when put in again (a retry, a double tap)", async () => {
    const lait = await given("Lait");
    const pain = await given("Pain");
    const laitId = await added(lait.id);
    const painId = await added(pain.id);
    await setInCart(env.DB, laitId, true, NOW);
    await setInCart(env.DB, painId, true, LATER);

    expect(await setInCart(env.DB, laitId, true, EVEN_LATER)).toEqual({
      ok: true,
    });

    // Pain went in last, so it stays first: the repeat didn't reorder.
    expect(await shown()).toEqual(["Pain (panier)", "Lait (panier)"]);
  });

  it("does no harm when taken out twice", async () => {
    const lait = await given("Lait");
    const id = await added(lait.id);
    await setInCart(env.DB, id, true, NOW);

    expect(await setInCart(env.DB, id, false, LATER)).toEqual({ ok: true });
    expect(await setInCart(env.DB, id, false, EVEN_LATER)).toEqual({
      ok: true,
    });

    expect(await shown()).toEqual(["Lait"]);
  });

  it("refuses an unknown entry", async () => {
    expect(await setInCart(env.DB, crypto.randomUUID(), true, NOW)).toEqual({
      ok: false,
      reason: "not-found",
    });
  });
});

describe("clearCart", () => {
  it("deletes the given entries that are in the cart", async () => {
    const lait = await given("Lait");
    const pain = await given("Pain");
    const laitId = await added(lait.id);
    const painId = await added(pain.id);
    await setInCart(env.DB, laitId, true, NOW);
    await setInCart(env.DB, painId, true, NOW);

    expect(await clearCart(env.DB, [laitId, painId])).toBe(2);

    expect(await shown()).toEqual([]);
  });

  it("spares an entry that isn't in the cart (another device took it out)", async () => {
    const lait = await given("Lait");
    const pain = await given("Pain");
    const laitId = await added(lait.id);
    const painId = await added(pain.id);
    await setInCart(env.DB, laitId, true, NOW);

    expect(await clearCart(env.DB, [laitId, painId])).toBe(1);

    expect(await shown()).toEqual(["Pain"]);
  });

  it("spares a cart entry it wasn't given (another device put it in)", async () => {
    const lait = await given("Lait");
    const pain = await given("Pain");
    const laitId = await added(lait.id);
    const painId = await added(pain.id);
    await setInCart(env.DB, laitId, true, NOW);
    await setInCart(env.DB, painId, true, LATER);

    await clearCart(env.DB, [laitId]);

    expect(await shown()).toEqual(["Pain (panier)"]);
  });

  it("ignores unknown ids and an empty list", async () => {
    expect(await clearCart(env.DB, [crypto.randomUUID()])).toBe(0);
    expect(await clearCart(env.DB, [])).toBe(0);
  });
});

describe("isOnList", () => {
  it("is true for a product to buy, and false for the others", async () => {
    const lait = await given("Lait");
    const pain = await given("Pain", ["complet"]);
    await added(lait.id);

    expect(await isOnList(env.DB, lait.id)).toBe(true);
    expect(await isOnList(env.DB, pain.id)).toBe(false);
  });

  it("counts one of its variants", async () => {
    const olives = await given("Olives", ["vertes", "kalamata"]);
    await added(olives.id, olives.variants[1].id);

    expect(await isOnList(env.DB, olives.id)).toBe(true);
  });

  it("counts an entry in the cart", async () => {
    const lait = await given("Lait");
    await setInCart(env.DB, await added(lait.id), true, NOW);

    expect(await isOnList(env.DB, lait.id)).toBe(true);
  });
});
