import { describe, expect, it } from "vitest";
import {
  formatProblems,
  formatReport,
  importStatements,
  planImport,
} from "../../scripts/lib/catalog-import.mjs";
import {
  BOOL,
  L,
  N,
  NULL,
  PRODUCTS,
  S,
  STORE_ORDER,
  ZONES,
  product,
  scan,
  without,
  zone,
  type Item,
} from "../support/apisserie-fixture";

const NOW = Date.UTC(2026, 11, 22, 12, 0, 0);

function plan(products: Item[], zones: Item[] = []) {
  let ids = 0;
  return planImport(
    { products: scan(products), zones: scan(zones) },
    { now: NOW, newId: () => `id-${++ids}` },
  );
}

/** The rows and the report, failing the test if the import would stop. */
function planned(products: Item[], zones: Item[] = []) {
  const result = plan(products, zones);
  if (!result.ok) throw new Error(formatProblems(result.problems));
  return result;
}

/** The problems, one line each, failing the test if there are none. */
function problems(products: Item[], zones: Item[] = []) {
  const result = plan(products, zones);
  if (result.ok) throw new Error("no problem was found");
  return formatProblems(result.problems).trimEnd().split("\n");
}

function names(products: Item[], zones: Item[] = []) {
  return planned(products, zones).rows.products.map((row) => row.name);
}

describe("planImport: rows", () => {
  it("makes a product row with the id, the cleaned name and its keys", () => {
    const { rows } = planned([product("p1", " Éssai  d’Été ")]);

    expect(rows.products).toEqual([
      {
        id: "p1",
        name: "Éssai d’Été",
        unique_key: "éssai d'été",
        name_key: "essai d'ete",
        position: expect.any(String),
        created_at: NOW,
        updated_at: NOW,
        legacy_tags: null,
      },
    ]);
    expect(rows.variants).toEqual([]);
    expect(rows.entries).toEqual([]);
  });

  it("makes the tags into variants, in their order", () => {
    const { rows } = planned([product("p1", "Produit", { tags: L("b", "É") })]);

    expect(rows.variants).toEqual([
      {
        id: "id-1",
        product_id: "p1",
        name: "b",
        unique_key: "b",
        name_key: "b",
        position: 0,
        created_at: NOW,
        updated_at: NOW,
      },
      {
        id: "id-2",
        product_id: "p1",
        name: "É",
        unique_key: "é",
        name_key: "e",
        position: 1,
        created_at: NOW,
        updated_at: NOW,
      },
    ]);
  });

  it("puts each checked product on the list, with no variant, not in the cart", () => {
    const { rows, report } = planned([
      product("p1", "Produit A", { selected: BOOL(true), tags: L("a") }),
      product("p2", "Produit B"),
    ]);

    expect(rows.entries).toEqual([
      {
        id: "id-2",
        product_id: "p1",
        variant_id: null,
        in_cart: 0,
        created_at: NOW,
        checked_at: null,
      },
    ]);
    expect(report.checked).toEqual([{ id: "p1", name: "Produit A" }]);
  });

  it("makes random ids when it isn't given any", () => {
    const result = planImport(
      {
        products: scan([product("p1", "A", { tags: L("a", "b") })]),
        zones: scan([]),
      },
      { now: NOW },
    );

    if (!result.ok) throw new Error("setup");
    const ids = result.rows.variants.map((row) => row.id);
    expect(new Set(ids).size).toBe(2);
    expect(ids[0]).toMatch(/^[0-9a-f-]{36}$/);
  });

  it("takes a snapshot with no zone", () => {
    expect(planned([product("p1", "A")], []).rows.products).toHaveLength(1);
  });
});

describe("planImport: values that mean none", () => {
  const Z = [zone("z1", "Rayon", 1)];

  it.each([
    ["absent", without(product("p1", "A"), "zoneId")],
    ["NULL", product("p1", "A", { zoneId: NULL })],
    ["empty", product("p1", "A", { zoneId: S("") })],
    ["blank", product("p1", "A", { zoneId: S("  ") })],
  ])("zoneId %s", (_, item) => {
    const { report } = planned([item], Z);

    expect(report.noZone).toEqual([{ id: "p1", name: "A" }]);
    expect(report.unknownZone).toEqual([]);
  });

  it.each([
    ["absent", without(product("p1", "A"), "tags")],
    ["NULL", product("p1", "A", { tags: NULL })],
    ["an empty list", product("p1", "A", { tags: L() })],
  ])("tags %s", (_, item) => {
    const { rows } = planned([item]);

    expect(rows.variants).toEqual([]);
    expect(rows.products[0].legacy_tags).toBeNull();
  });

  it.each([
    ["absent", without(product("p1", "A"), "selected")],
    ["NULL", product("p1", "A", { selected: NULL })],
  ])("selected %s", (_, item) => {
    expect(planned([item]).rows.entries).toEqual([]);
  });

  it.each([
    ["absent", without(zone("z0", "", 1), "name")],
    ["NULL", { ...zone("z0", "", 1), name: NULL }],
  ])("a zone's name %s sorts as an empty one", (_, unnamed) => {
    const products = [
      product("p1", "A", { zoneId: S("z1") }),
      product("p2", "B", { zoneId: S("z0") }),
    ];

    expect(names(products, [...Z, unnamed])).toEqual(["B", "A"]);
  });
});

describe("planImport: the other accepted types", () => {
  it("tags as a string set", () => {
    const { rows } = planned([
      product("p1", "A", { tags: { SS: ["a", "b"] } }),
    ]);

    expect(rows.variants.map((row) => row.name)).toEqual(["a", "b"]);
    expect(rows.products[0].legacy_tags).toBe('["a","b"]');
  });

  it("order as a string that reads as a number, compared as a number", () => {
    const products = [
      product("p1", "A", { zoneId: S("z10") }),
      product("p2", "B", { zoneId: S("z9") }),
    ];
    const zones = [
      { ...zone("z10", "Rayon", 0), order: S("10") },
      { ...zone("z9", "Rayon", 0), order: S("9") },
    ];

    expect(names(products, zones)).toEqual(["B", "A"]);
  });

  it("ignores the fields it doesn't use, whatever they hold", () => {
    const item = product("p1", "A", { discounted: S("?"), selection: NULL });

    expect(plan([item]).ok).toBe(true);
  });
});

describe("planImport: bad data stops it", () => {
  const LONG = "a".repeat(81);

  it.each([
    ["no name", without(product("p1", "A"), "name")],
    ["a NULL name", product("p1", "A", { name: NULL })],
    ["an empty name", product("p1", "")],
    ["a blank name", product("p1", " \u200b ")],
    ["a name over 80 characters", product("p1", LONG)],
    ["a name of another type", product("p1", "A", { name: N("1") })],
    ["a tag over 80 characters", product("p1", "A", { tags: L("b", LONG) })],
    ["a zoneId of another type", product("p1", "A", { zoneId: N("1") })],
    ["tags of another type", product("p1", "A", { tags: S("b") })],
    ["a number set of tags", product("p1", "A", { tags: { NS: ["1"] } })],
    [
      "a tag of another type",
      product("p1", "A", { tags: { L: [S("b"), N("1")] } }),
    ],
    ["a NULL tag", product("p1", "A", { tags: { L: [NULL] } })],
    ["selected of another type", product("p1", "A", { selected: S("true") })],
  ])("a product with %s", (_, item) => {
    const lines = problems([item, product("p2", "Bon")]);

    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatch(/^products p1: /);
  });

  it.each([
    ["no order", without(zone("z1", "Rayon", 1), "order")],
    ["a NULL order", { ...zone("z1", "Rayon", 1), order: NULL }],
    ["an empty order", { ...zone("z1", "Rayon", 1), order: S("") }],
    ["a blank order", { ...zone("z1", "Rayon", 1), order: S(" ") }],
    ["an order in words", { ...zone("z1", "Rayon", 1), order: S("un") }],
    ["an infinite order", { ...zone("z1", "Rayon", 1), order: S("Infinity") }],
    ["an order of another type", { ...zone("z1", "R", 1), order: BOOL(true) }],
    ["a name of another type", { ...zone("z1", "Rayon", 1), name: N("1") }],
  ])("a zone with %s", (_, item) => {
    const lines = problems(
      [product("p1", "Bon")],
      [item, zone("z2", "Bon", 2)],
    );

    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatch(/^zones z1: /);
  });

  it.each([
    ["absent", without(product("p1", "A"), "id")],
    ["empty", product("", "A")],
    ["NULL", product("p1", "A", { id: NULL })],
    ["a number", product("p1", "A", { id: N("1") })],
  ])("an id that is %s, named by its place in the file", (_, item) => {
    const lines = problems([product("p0", "Bon"), item]);

    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatch(/^products item 2: /);
  });

  it("two items of one table with one id, but not of two tables", () => {
    const lines = problems(
      [product("x", "A"), product("x", "B"), product("y", "C")],
      [zone("y", "Rayon", 1), zone("z", "Rayon", 1), zone("z", "Rayon", 2)],
    );

    expect(lines).toHaveLength(2);
    expect(lines[0]).toMatch(/^products x: /);
    expect(lines[1]).toMatch(/^zones z: /);
  });

  it("a snapshot with no product, beside the other problems", () => {
    expect(problems([], [zone("z1", "Rayon", 1)])).toEqual([
      expect.stringMatching(/^products file: .*no product/),
    ]);
    expect(problems([], [without(zone("z1", "Rayon", 1), "order")])).toEqual([
      expect.stringMatching(/^products file: /),
      expect.stringMatching(/^zones z1: /),
    ]);
  });

  it("a file that isn't a scan", () => {
    const result = planImport(
      { products: {}, zones: null } as unknown as Parameters<
        typeof planImport
      >[0],
      { now: NOW },
    );

    if (result.ok) throw new Error("no problem was found");
    expect(result.problems).toHaveLength(2);
  });

  it("reports every problem of both tables together", () => {
    const lines = problems(
      [
        product("p1", "", { selected: N("1"), tags: L(LONG, LONG) }),
        without(product("p2", ""), "id"),
      ],
      [{ id: S("z1") }],
    );

    // p1: name, selected and two tags; p2: id and name; z1: order.
    expect(lines).toHaveLength(7);
  });
});

describe("planImport: exact duplicates", () => {
  it("merges them, a checked one first, then the most tags, then the smallest id", () => {
    const keeps = (...items: Item[]) => {
      const { rows } = planned(items);
      expect(rows.products).toHaveLength(1);
      return rows.products[0].id;
    };
    const tags = L("a", "b");

    expect(
      keeps(
        product("p1", "Produit", { tags }),
        product("p2", "PRODUIT", { selected: BOOL(true) }),
      ),
    ).toBe("p2");
    expect(
      keeps(product("p1", "Produit"), product("p2", "produit", { tags })),
    ).toBe("p2");
    expect(keeps(product("p2", "Produit"), product("p1", "produit "))).toBe(
      "p1",
    );
    // Raw tags count, so empty and repeated ones do too.
    expect(
      keeps(
        product("p1", "Produit", { tags: L("a") }),
        product("p2", "Produit", { tags: L("", "") }),
      ),
    ).toBe("p2");
  });

  it("joins the tags of three, in the order of the group", () => {
    const { rows, report } = planned([
      product("p3", "Produit", { tags: L("Étiquette 2", "étiquette 4") }),
      product("p1", "PRODUIT", { tags: L("étiquette 2", " étiquette 3") }),
      product("p2", "produit", {
        tags: L("étiquette 1"),
        selected: BOOL(true),
      }),
    ]);

    expect(rows.products).toHaveLength(1);
    expect(rows.products[0]).toMatchObject({
      id: "p2",
      name: "produit",
      legacy_tags:
        '["étiquette 1","étiquette 2"," étiquette 3","Étiquette 2","étiquette 4"]',
    });
    expect(rows.variants.map((row) => [row.name, row.position])).toEqual([
      ["étiquette 1", 0],
      ["étiquette 2", 1],
      ["étiquette 3", 2],
      ["étiquette 4", 3],
    ]);
    expect(rows.variants.every((row) => row.product_id === "p2")).toBe(true);
    expect(rows.entries.map((row) => row.product_id)).toEqual(["p2"]);
    expect(report.merges).toEqual([
      { id: "p2", name: "produit", ids: ["p2", "p1", "p3"] },
    ]);
  });

  it("takes the zone of the first one that has a known one", () => {
    const { rows, report } = planned(
      [
        product("p1", "Produit", { zoneId: S("perdue") }),
        product("p2", "Produit"),
        product("p3", "Produit", { zoneId: S("z1") }),
        product("p4", "Produit", { zoneId: S("z2") }),
        product("p5", "Autre", { zoneId: S("z2") }),
      ],
      [zone("z1", "Rayon", 1), zone("z2", "Rayon", 2)],
    );

    expect(rows.products.map((row) => row.id)).toEqual(["p1", "p5"]);
    expect(report.unknownZone).toEqual([]);
    expect(report.noZone).toEqual([]);
  });
});

describe("planImport: near duplicates", () => {
  it.each([
    ["Modele d'essai", "Modèle d'essai"],
    ["Modèle d'essai", "Modele d'essai"],
  ])("keeps %s and %s apart, and reports them", (first, second) => {
    const { rows, report } = planned([
      product("p1", first),
      product("p2", second),
    ]);

    expect(rows.products).toHaveLength(2);
    expect(report.nearDuplicates).toEqual([
      [
        { id: "p1", name: first },
        { id: "p2", name: second },
      ],
    ]);
  });

  it("doesn't report two names that both have accents", () => {
    const { report } = planned([
      product("p1", "Essaï"),
      product("p2", "Éssai"),
    ]);

    expect(report.nearDuplicates).toEqual([]);
  });

  it("looks after the merge, so a merged product isn't reported twice", () => {
    const { report } = planned([
      product("p1", "Essai"),
      product("p2", "ESSAI"),
      product("p3", "Éssai"),
    ]);

    expect(report.nearDuplicates).toHaveLength(1);
  });

  it("keeps the near duplicates among one product's tags", () => {
    const { rows, report } = planned([
      product("p1", "Produit", { tags: L("étiquette", "etiquette") }),
      product("p2", "Autre", { tags: L("etiquette") }),
    ]);

    expect(rows.variants).toHaveLength(3);
    expect(report.nearDuplicateTags).toEqual([
      {
        product: { id: "p1", name: "Produit" },
        names: ["étiquette", "etiquette"],
      },
    ]);
  });
});

describe("planImport: tags", () => {
  it("cleans, drops and reports, and keeps the source as it was", () => {
    const raw = [
      "Étiquette 1 ",
      "",
      " ",
      "étiquette 2",
      "ÉTIQUETTE 1",
      "étiquette 2",
    ];
    const { rows, report } = planned([product("p1", "A", { tags: L(...raw) })]);

    expect(rows.variants.map((row) => [row.name, row.position])).toEqual([
      ["Étiquette 1", 0],
      ["étiquette 2", 1],
    ]);
    expect(JSON.parse(rows.products[0].legacy_tags!)).toEqual(raw);
    const product1 = { id: "p1", name: "A" };
    expect(report.trimmedTags).toEqual([
      { product: product1, from: "Étiquette 1 ", to: "Étiquette 1" },
    ]);
    expect(report.emptyTags).toEqual([
      { product: product1, tag: "" },
      { product: product1, tag: " " },
    ]);
    expect(report.duplicateTags).toEqual([
      { product: product1, tag: "ÉTIQUETTE 1", kept: "Étiquette 1" },
      { product: product1, tag: "étiquette 2", kept: "étiquette 2" },
    ]);
  });

  it("keeps the source of a product with only empty tags", () => {
    const { rows } = planned([product("p1", "A", { tags: L("") })]);

    expect(rows.variants).toEqual([]);
    expect(rows.products[0].legacy_tags).toBe('[""]');
  });
});

describe("planImport: store order", () => {
  it("sorts by the zone's order, then its name, then its id", () => {
    const zones = [
      zone("z4", "Rayon B", 3),
      zone("z3", "Rayon B", 3),
      zone("z2", "Rayon Â", 3),
      zone("z1", "Rayon Z", 20),
      zone("z5", "Rayon Z", 1),
    ];
    // The names run against the zones, so only the zones can explain it.
    const products = [
      product("p1", "A", { zoneId: S("z1") }),
      product("p2", "B", { zoneId: S("z4") }),
      product("p3", "C", { zoneId: S("z3") }),
      product("p4", "D", { zoneId: S("z2") }),
      product("p5", "E", { zoneId: S("z5") }),
    ];

    expect(names(products, zones)).toEqual(["E", "D", "C", "B", "A"]);
  });

  it("keeps two zones with the same order and name apart", () => {
    const zones = [zone("z2", "Rayon", 1), zone("z1", "Rayon", 1)];
    const products = [
      product("p1", "A", { zoneId: S("z2") }),
      product("p2", "B", { zoneId: S("z1") }),
      product("p3", "C", { zoneId: S("z2") }),
      product("p4", "D", { zoneId: S("z1") }),
    ];

    expect(names(products, zones)).toEqual(["B", "D", "A", "C"]);
  });

  it("sorts a zone's products by name key, then id, by code unit", () => {
    // A locale would put "a-b" after "aa", and "É" is "e" here.
    const products = [
      product("p1", "Zeste"),
      product("p2", "aa"),
      product("p3", "a-b"),
      product("p4", "Éa"),
      product("p6", "Pâ"),
      product("p5", "Pà"),
    ];

    expect(planned(products).rows.products.map((row) => row.id)).toEqual([
      "p3",
      "p2",
      "p4",
      "p5",
      "p6",
      "p1",
    ]);
  });

  it("puts no zone and an unknown zone last, together, and reports them", () => {
    const { rows, report } = planned(
      [
        product("p1", "A"),
        product("p2", "B", { zoneId: S("perdue") }),
        product("p3", "C"),
        product("p4", "Z", { zoneId: S("z1") }),
      ],
      [zone("z1", "Rayon", 99)],
    );

    expect(rows.products.map((row) => row.name)).toEqual(["Z", "A", "B", "C"]);
    expect(report.noZone.map((p) => p.id)).toEqual(["p1", "p3"]);
    expect(report.unknownZone).toEqual([
      { id: "p2", name: "B", zoneId: "perdue" },
    ]);
  });

  it("gives strictly increasing keys", () => {
    const { rows } = planned(
      Array.from({ length: 200 }, (_, i) => product(`p${i}`, `Produit ${i}`)),
    );
    const keys = rows.products.map((row) => row.position);

    for (let i = 1; i < keys.length; i++) {
      expect(keys[i] > keys[i - 1]).toBe(true);
    }
  });

  it("orders the whole fixture", () => {
    const { rows } = planned(PRODUCTS.Items, ZONES.Items);

    expect(rows.products.map((row) => row.id)).toEqual(STORE_ORDER);
  });
});

describe("importStatements", () => {
  const { rows } = planned(PRODUCTS.Items, ZONES.Items);
  const tables = (statements: string[]) => [
    ...new Set(statements.map((s) => s.match(/^INSERT INTO "(\w+)"/)?.[1])),
  ];

  it("inserts each row on its own, products first and entries last", () => {
    const statements = importStatements(rows);

    expect(statements).toHaveLength(
      rows.products.length + rows.variants.length + rows.entries.length,
    );
    expect(tables(statements)).toEqual([
      "products",
      "product_variants",
      "list_entries",
    ]);
  });

  it("deletes the products first, only to replace them", () => {
    const [first, ...rest] = importStatements(rows, { replace: true });

    expect(first).toBe("DELETE FROM products");
    expect(rest).toEqual(importStatements(rows));
  });
});

describe("formatReport", () => {
  it("has every part, with the names", () => {
    const { report } = planned(
      [
        product("p1", "Produit double", { selected: BOOL(true) }),
        product("p2", "Produit DOUBLE"),
        product("p3", "Modele d'essai", { tags: L("cru ", "", "CRU", "crû") }),
        product("p4", "Modèle d'essai", { zoneId: S("zone-perdue") }),
      ],
      [],
    );
    const text = formatReport(report);

    expect(report.counts).toEqual({ products: 3, variants: 2, entries: 1 });
    expect(text).toMatch(/3 products, 2 variants, 1 list entries/);
    for (const part of [
      /merged.*\(1\)/i,
      /near-duplicate products.*\(1\)/i,
      /near-duplicate tags.*\(1\)/i,
      /cleaned tags.*\(1\)/i,
      /empty tags.*\(1\)/i,
      /duplicate tags dropped.*\(1\)/i,
      /no zone.*\(2\)/i,
      /unknown zone.*\(1\)/i,
      /checked.*\(1\)/i,
    ]) {
      expect(text).toMatch(part);
    }
    for (const word of ["p1, p2", "Produit double", "crû", "zone-perdue"]) {
      expect(text).toContain(word);
    }
  });
});
