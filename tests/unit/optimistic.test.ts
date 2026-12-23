import { describe, expect, it } from "vitest";
import {
  addPair,
  emptyCart,
  moveProduct,
  pairKey,
  setPairInCart,
  withPositions,
} from "../../src/lib/list/optimistic";
import type { CatalogItem, ListEntry } from "../../src/lib/list/types";

// A small catalog in store order: Lait (a), Olives (b), Pain (c).
const CATALOG: CatalogItem[] = [
  { id: "lait", name: "Lait", position: "a", variants: [] },
  {
    id: "olives",
    name: "Olives",
    position: "b",
    variants: [
      { id: "vertes", name: "vertes" },
      { id: "kalamata", name: "kalamata" },
    ],
  },
  { id: "pain", name: "Pain", position: "c", variants: [] },
];

function entry(
  productId: string,
  variantId: string | null = null,
  inCart = false,
): ListEntry {
  const product = CATALOG.find((p) => p.id === productId)!;
  return {
    id: `${productId}-${variantId ?? "plain"}`,
    productId,
    productName: product.name,
    variantId,
    variantName: product.variants.find((v) => v.id === variantId)?.name ?? null,
    inCart,
    position: product.position,
    recipes: [],
  };
}

/** The list as read on screen, cart entries marked. */
const shown = (entries: ListEntry[]) =>
  entries.map(
    (e) =>
      (e.variantName ? `${e.productName} · ${e.variantName}` : e.productName) +
      (e.inCart ? " (panier)" : ""),
  );

describe("setPairInCart", () => {
  it("puts the entry first in the cart", () => {
    const entries = [entry("lait"), entry("pain"), entry("olives", null, true)];

    const next = setPairInCart(entries, pairKey("lait", null), true, CATALOG);

    expect(shown(next)).toEqual(["Pain", "Lait (panier)", "Olives (panier)"]);
  });

  it("puts it back in its store place when it leaves the cart", () => {
    const entries = [
      entry("lait"),
      entry("pain"),
      entry("olives", "kalamata", true),
    ];

    const next = setPairInCart(
      entries,
      pairKey("olives", "kalamata"),
      false,
      CATALOG,
    );

    expect(shown(next)).toEqual(["Lait", "Olives · kalamata", "Pain"]);
  });

  it("puts a variant after the plain product and after earlier variants", () => {
    const entries = [
      entry("olives"),
      entry("olives", "kalamata"),
      entry("olives", "vertes", true),
    ];

    const next = setPairInCart(
      entries,
      pairKey("olives", "vertes"),
      false,
      CATALOG,
    );

    expect(shown(next)).toEqual([
      "Olives",
      "Olives · vertes",
      "Olives · kalamata",
    ]);
  });

  it("keeps the recipes of an entry, into the cart and out of it", () => {
    const recipes = [{ id: "r1", name: "Crêpes" }];
    const entries = [{ ...entry("lait"), recipes }, entry("pain")];
    const key = pairKey("lait", null);

    const inCart = setPairInCart(entries, key, true, CATALOG);
    const out = setPairInCart(inCart, key, false, CATALOG);

    expect(inCart.map((e) => e.recipes)).toEqual([[], recipes]);
    expect(out.map((e) => e.recipes)).toEqual([recipes, []]);
  });

  it("changes nothing for a pair that isn't there", () => {
    const entries = [entry("lait")];

    expect(
      setPairInCart(entries, pairKey("pain", null), true, CATALOG),
    ).toEqual(entries);
  });
});

describe("addPair", () => {
  it("adds a new pair in its store place, named from the catalog", () => {
    const entries = [entry("lait"), entry("pain")];

    const next = addPair(entries, "olives", "vertes", CATALOG);

    expect(shown(next)).toEqual(["Lait", "Olives · vertes", "Pain"]);
    expect(next[1]).toMatchObject({
      productId: "olives",
      variantId: "vertes",
      inCart: false,
      position: "b",
      recipes: [],
    });
  });

  it("brings a pair that's in the cart back out", () => {
    const entries = [entry("lait"), entry("pain", null, true)];

    expect(shown(addPair(entries, "pain", null, CATALOG))).toEqual([
      "Lait",
      "Pain",
    ]);
  });

  it("changes nothing for a pair already on the list", () => {
    const entries = [entry("lait")];

    expect(addPair(entries, "lait", null, CATALOG)).toEqual(entries);
  });

  it("changes nothing for a product the catalog doesn't know", () => {
    const entries = [entry("lait")];

    expect(addPair(entries, "inconnu", null, CATALOG)).toEqual(entries);
  });
});

describe("emptyCart", () => {
  it("removes the given pairs that are in the cart, and only those", () => {
    const entries = [
      entry("lait"),
      entry("pain", null, true),
      entry("olives", null, true),
    ];

    const next = emptyCart(entries, [
      pairKey("pain", null),
      pairKey("lait", null),
    ]);

    expect(shown(next)).toEqual(["Lait", "Olives (panier)"]);
  });
});

describe("moveProduct", () => {
  const list = [
    entry("lait"),
    entry("olives"),
    entry("olives", "vertes"),
    entry("pain"),
  ];

  it("moves all of a product's entries right after another product", () => {
    const next = moveProduct(list, {
      productId: "lait",
      after: "pain",
      before: null,
    });

    expect(shown(next)).toEqual(["Olives", "Olives · vertes", "Pain", "Lait"]);
  });

  it("moves them right before a product when there's none above", () => {
    const next = moveProduct(list, {
      productId: "pain",
      after: null,
      before: "lait",
    });

    expect(shown(next)).toEqual(["Pain", "Lait", "Olives", "Olives · vertes"]);
  });

  it("leaves the cart where it is", () => {
    const entries = [entry("lait"), entry("pain"), entry("olives", null, true)];

    const next = moveProduct(entries, {
      productId: "lait",
      after: "pain",
      before: null,
    });

    expect(shown(next)).toEqual(["Pain", "Lait", "Olives (panier)"]);
  });

  it("changes nothing when a neighbour isn't on the list any more", () => {
    expect(
      moveProduct(list, { productId: "lait", after: "inconnu", before: null }),
    ).toEqual(list);
  });

  // Safari has it only from version 15.4; the kitchen iPad can have an older 15.
  it("works without Array.prototype.findLastIndex", () => {
    const original = Object.getOwnPropertyDescriptor(
      Array.prototype,
      "findLastIndex",
    )!;
    Object.defineProperty(Array.prototype, "findLastIndex", {
      value: undefined,
      configurable: true,
    });
    try {
      const next = moveProduct(list, {
        productId: "lait",
        after: "olives",
        before: null,
      });

      expect(shown(next)).toEqual([
        "Olives",
        "Olives · vertes",
        "Lait",
        "Pain",
      ]);
    } finally {
      Object.defineProperty(Array.prototype, "findLastIndex", original);
    }
  });
});

describe("withPositions", () => {
  it("takes each listed product's store position from the list", () => {
    // Olives was dragged to the top: the server's answer says "0".
    const entries = [{ ...entry("olives"), position: "0" }, entry("pain")];

    const next = withPositions(CATALOG, entries);

    expect(next.map((p) => [p.id, p.position])).toEqual([
      ["lait", "a"],
      ["olives", "0"],
      ["pain", "c"],
    ]);
  });

  it("returns the same catalog when nothing moved", () => {
    expect(withPositions(CATALOG, [entry("lait")])).toBe(CATALOG);
  });
});
