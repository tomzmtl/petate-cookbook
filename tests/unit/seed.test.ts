import { describe, expect, it } from "vitest";
import { seedConflicts } from "../../scripts/lib/seed.mjs";

const AIL = {
  id: "ail",
  name: "Ail fictif",
  unique_key: "ail fictif",
  position: "b1",
};
const OLIVES = {
  id: "olives",
  name: "Olives fictives",
  unique_key: "olives fictives",
  position: "b2",
};
const KALAMATA = {
  id: "kalamata",
  product_id: "olives",
  name: "kalamata",
  unique_key: "kalamata",
};
const SALADE = { id: "salade", name: "Salade fictive", slug: "salade-fictive" };

/** The rows of the file. */
const SEED = {
  products: [AIL, OLIVES],
  variants: [KALAMATA],
  recipes: [SALADE],
};
const EMPTY = { products: [], variants: [], recipes: [] };

describe("seedConflicts", () => {
  it("finds nothing in an empty database", () => {
    expect(seedConflicts(SEED, EMPTY)).toEqual([]);
  });

  it("finds nothing in the rows of the file itself", () => {
    expect(seedConflicts(SEED, SEED)).toEqual([]);
  });

  it("finds nothing when the owner moved or renamed those rows", () => {
    const current = {
      products: [
        { ...AIL, name: "Ail", unique_key: "ail", position: "a5" },
        { ...OLIVES, position: "a6" },
      ],
      variants: [{ ...KALAMATA, name: "noires", unique_key: "noires" }],
      recipes: [{ ...SALADE, name: "Salade", slug: "salade" }],
    };

    expect(seedConflicts(SEED, current)).toEqual([]);
  });

  it("finds nothing in other rows that are not in the way", () => {
    const current = {
      products: [
        { id: "x", name: "Lait", unique_key: "lait", position: "a0" },
        OLIVES,
      ],
      variants: [
        // The same name, in a product that is not from the file.
        { ...KALAMATA, id: "y", product_id: "x" },
        { ...KALAMATA, id: "z", name: "vertes", unique_key: "vertes" },
      ],
      recipes: [{ id: "w", name: "Salade fictive", slug: "salade-2" }],
    };

    expect(seedConflicts(SEED, current)).toEqual([]);
  });

  it("names another product with the same name", () => {
    const other = { ...AIL, id: "x", name: "AIL fictif", position: "a0" };

    expect(seedConflicts(SEED, { ...EMPTY, products: [other] })).toEqual([
      'Another product already has the name "AIL fictif".',
    ]);
  });

  it("names a product of the file that has the name of another one", () => {
    const products = [
      { ...AIL, name: "Ail", unique_key: "ail" },
      { ...OLIVES, name: "Ail fictif", unique_key: "ail fictif" },
    ];

    expect(seedConflicts(SEED, { ...EMPTY, products })).toEqual([
      'Another product already has the name "Ail fictif".',
    ]);
  });

  it("names another product with the position of a new product", () => {
    const other = { id: "x", name: "Lait", unique_key: "lait", position: "b1" };

    expect(seedConflicts(SEED, { ...EMPTY, products: [other] })).toEqual([
      'The product "Lait" already has the place of "Ail fictif" in the store order.',
    ]);
  });

  it("ignores the position of a product that the database already has", () => {
    const products = [
      { ...AIL, position: "a0" },
      { id: "x", name: "Lait", unique_key: "lait", position: "b1" },
    ];

    expect(seedConflicts(SEED, { ...EMPTY, products })).toEqual([]);
  });

  it("names another variant with the same name in a product of the file", () => {
    const current = {
      ...EMPTY,
      products: [OLIVES],
      variants: [{ ...KALAMATA, id: "y", name: "Kalamata" }],
    };

    expect(seedConflicts(SEED, current)).toEqual([
      'Another variant of "Olives fictives" already has the name "Kalamata".',
    ]);
  });

  it("names another recipe with the same slug", () => {
    const other = { id: "x", name: "Ma salade", slug: "salade-fictive" };

    expect(seedConflicts(SEED, { ...EMPTY, recipes: [other] })).toEqual([
      'The recipe "Ma salade" already has the address "salade-fictive".',
    ]);
  });

  it("gives one sentence for each thing in the way", () => {
    const current = {
      products: [
        { ...AIL, id: "x", position: "a0" },
        { id: "y", name: "Lait", unique_key: "lait", position: "b2" },
      ],
      variants: [],
      recipes: [{ ...SALADE, id: "z" }],
    };

    expect(seedConflicts(SEED, current)).toHaveLength(3);
  });
});
