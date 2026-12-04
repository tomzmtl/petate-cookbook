import { applyD1Migrations } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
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
  entryKeys,
  listEntries,
  setInCart,
} from "../../src/lib/server/list/entries";

const NOW = Date.UTC(2026, 11, 3, 12, 0, 0);
const LATER = NOW + 60_000;
const EVEN_LATER = NOW + 120_000;

beforeEach(async () => {
  await applyD1Migrations(env.DB, env.TEST_MIGRATIONS);
  await env.DB.batch([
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

describe("entryKeys", () => {
  it("lists each (product, variant) pair on the list and its cart state", async () => {
    const olives = await given("Olives", ["kalamata"]);
    const lait = await given("Lait");
    await added(olives.id, olives.variants[0].id);
    const laitId = await added(lait.id);
    await setInCart(env.DB, laitId, true, NOW);

    const keys = await entryKeys(env.DB);

    expect(keys).toHaveLength(2);
    expect(keys).toEqual(
      expect.arrayContaining([
        {
          productId: olives.id,
          variantId: olives.variants[0].id,
          inCart: false,
        },
        { productId: lait.id, variantId: null, inCart: true },
      ]),
    );
  });
});
