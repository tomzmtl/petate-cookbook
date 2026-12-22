import { describe, expect, it } from "vitest";
import {
  copyStatements,
  fingerprint,
  readRows,
  readSchema,
  tableOrder,
} from "../../scripts/lib/db-state.mjs";

type Row = Record<string, string | number | null>;
type FakeTable = {
  /** [name, place in the primary key, or 0] */
  columns: [string, number][];
  references?: { table: string; from: string; to: string | null }[];
  rows?: Row[];
  blobs?: number;
};

/** A `run` that answers from `tables`, and keeps each command it got. */
function fakeRun(tables: Record<string, FakeTable>) {
  const commands: string[][] = [];
  const answer = (sql: string): Record<string, unknown>[] => {
    if (sql.includes("FROM sqlite_master")) {
      return Object.keys(tables).map((name) => ({ name }));
    }
    const pragma = sql.match(/FROM pragma_(\w+)\('(.+)'\)$/);
    if (pragma) {
      const table = tables[pragma[2].replaceAll("''", "'")];
      return pragma[1] === "table_info"
        ? table.columns.map(([name, pk]) => ({ name, pk }))
        : (table.references ?? []);
    }
    if (sql.includes("FROM d1_migrations")) return tables.d1_migrations.rows!;
    if (sql.includes("FROM meta")) return tables.meta.rows!;
    const table = tables[sql.match(/ FROM "(\w+)"/)![1]];
    return sql.startsWith("SELECT count(*)")
      ? [{ n: table.blobs ?? 0 }]
      : (table.rows ?? []);
  };
  const run = async (statements: string[]) => {
    commands.push(statements);
    return statements.map(answer);
  };
  return { run, commands };
}

const PRODUCTS: FakeTable = {
  columns: [
    ["id", 1],
    ["name", 0],
  ],
  rows: [
    { id: "p1", name: "Produit 1" },
    { id: "p2", name: "Produit 2" },
  ],
};
const VARIANTS: FakeTable = {
  columns: [
    ["id", 1],
    ["product_id", 0],
  ],
  references: [{ table: "products", from: "product_id", to: "id" }],
  rows: [{ id: "v1", product_id: "p1" }],
};
const MIGRATIONS: FakeTable = {
  columns: [["name", 0]],
  rows: [{ name: "0001_a.sql" }, { name: "0002_b.sql" }],
};
const META: FakeTable = { columns: [["key", 1]], rows: [] };

/** A schema where each table refers to the tables listed. */
function schemaOf(references: Record<string, string[]>) {
  return {
    tables: Object.fromEntries(
      Object.entries(references).map(([name, tables]) => [
        name,
        {
          columns: ["id"],
          primaryKey: ["id"],
          references: tables.map((table) => ({ table, from: "x", to: "id" })),
        },
      ]),
    ),
    migrations: [],
    meta: false,
  };
}

describe("readSchema", () => {
  it("gives the data tables, the migrations and whether meta exists", async () => {
    const { run } = fakeRun({
      products: PRODUCTS,
      product_variants: VARIANTS,
      d1_migrations: MIGRATIONS,
      meta: META,
    });

    expect(await readSchema(run)).toEqual({
      tables: {
        products: {
          columns: ["id", "name"],
          primaryKey: ["id"],
          references: [],
        },
        product_variants: {
          columns: ["id", "product_id"],
          primaryKey: ["id"],
          references: [{ table: "products", from: "product_id", to: "id" }],
        },
      },
      migrations: ["0001_a.sql", "0002_b.sql"],
      meta: true,
    });
  });

  it("leaves out only the tables of D1 and SQLite", async () => {
    const { run, commands } = fakeRun({
      _cf_KV: PRODUCTS,
      sqlite_sequence: PRODUCTS,
      // `_` is a wildcard in LIKE: these two are data.
      acfb: PRODUCTS,
      sqlitex: PRODUCTS,
      metadata: PRODUCTS,
    });

    const schema = await readSchema(run);

    expect(Object.keys(schema.tables)).toEqual(["acfb", "sqlitex", "metadata"]);
    expect(schema.migrations).toEqual([]);
    expect(schema.meta).toBe(false);
    expect(commands.flat().join()).not.toMatch(/_cf_KV|sqlite_sequence/);
  });

  it("gives a primary key in its own order", async () => {
    const { run } = fakeRun({
      links: {
        columns: [
          ["b", 2],
          ["note", 0],
          ["a", 1],
        ],
      },
    });

    expect((await readSchema(run)).tables.links.primaryKey).toEqual(["a", "b"]);
  });

  it("escapes a table's name", async () => {
    const { run } = fakeRun({ "l'autre": PRODUCTS });

    expect((await readSchema(run)).tables["l'autre"].columns).toEqual([
      "id",
      "name",
    ]);
  });
});

describe("readRows", () => {
  it("gives the rows of each table and no last push", async () => {
    const { run } = fakeRun({
      products: PRODUCTS,
      product_variants: VARIANTS,
      meta: META,
    });

    expect(await readRows(run, await readSchema(run))).toEqual({
      rows: { products: PRODUCTS.rows, product_variants: VARIANTS.rows },
      lastPush: null,
    });
  });

  it("gives the text of the last push", async () => {
    const { run } = fakeRun({ meta: { ...META, rows: [{ value: "{}" }] } });

    expect(await readRows(run, await readSchema(run))).toEqual({
      rows: {},
      lastPush: "{}",
    });
  });

  it("sorts by the primary key, or by all columns without one", async () => {
    const { run, commands } = fakeRun({
      links: {
        columns: [
          ["b", 2],
          ["a", 1],
        ],
      },
      notes: {
        columns: [
          ["y", 0],
          ["x", 0],
        ],
      },
    });

    await readRows(run, await readSchema(run));

    expect(commands.at(-1)).toEqual(
      expect.arrayContaining([
        'SELECT "b", "a" FROM "links" ORDER BY "a", "b"',
        'SELECT "y", "x" FROM "notes" ORDER BY "y", "x"',
      ]),
    );
  });

  it("refuses a BLOB, and names its table", async () => {
    const { run } = fakeRun({
      products: PRODUCTS,
      photos: { columns: [["id", 1]], blobs: 1 },
    });

    await expect(readRows(run, await readSchema(run))).rejects.toThrow(
      /photos/,
    );
  });
});

describe("what is sent to the database", () => {
  it("is only SELECT, in two commands for the schema and one for the rows", async () => {
    const { run, commands } = fakeRun({
      products: PRODUCTS,
      product_variants: VARIANTS,
      d1_migrations: MIGRATIONS,
      meta: META,
    });

    await readRows(run, await readSchema(run));

    expect(commands).toHaveLength(3);
    for (const sql of commands.flat()) {
      expect(sql).toMatch(/^SELECT /);
      expect(sql).not.toContain(";");
    }
  });

  it.each([
    ["no table at all", {}],
    ["only a table of D1", { _cf_METADATA: PRODUCTS }],
  ])("is one command for a database with %s", async (_, tables) => {
    const { run, commands } = fakeRun(tables);

    const schema = await readSchema(run);

    expect(schema).toEqual({ tables: {}, migrations: [], meta: false });
    expect(await readRows(run, schema)).toEqual({ rows: {}, lastPush: null });
    expect(commands).toHaveLength(1);
  });
});

describe("tableOrder", () => {
  it("puts parents first, over three levels", () => {
    expect(
      tableOrder(
        schemaOf({
          entries: ["products", "variants"],
          variants: ["products"],
          products: [],
        }),
      ),
    ).toEqual(["products", "variants", "entries"]);
  });

  it("keeps a table that refers to one that isn't data", () => {
    expect(tableOrder(schemaOf({ notes: ["meta"] }))).toEqual(["notes"]);
  });

  it("refuses a cycle, and names its tables", () => {
    expect(() =>
      tableOrder(schemaOf({ start: ["a"], a: ["b"], b: ["c"], c: ["a"] })),
    ).toThrow(/a → b → c → a/);
  });

  it("refuses a table that refers to itself", () => {
    expect(() => tableOrder(schemaOf({ a: ["a"] }))).toThrow(/a → a/);
  });
});

describe("copyStatements", () => {
  it("deletes children first, then inserts parents first", async () => {
    // `recipes` stands for a table with an ON DELETE RESTRICT reference.
    const { run } = fakeRun({
      recipes: { ...VARIANTS, rows: [{ id: "r1", product_id: "p2" }] },
      products: PRODUCTS,
    });
    const schema = await readSchema(run);
    const { rows } = await readRows(run, schema);

    expect(copyStatements(schema, rows)).toEqual([
      'DELETE FROM "recipes"',
      'DELETE FROM "products"',
      `INSERT INTO "products" ("id", "name") VALUES ('p1', 'Produit 1')`,
      `INSERT INTO "products" ("id", "name") VALUES ('p2', 'Produit 2')`,
      `INSERT INTO "recipes" ("id", "product_id") VALUES ('r1', 'p2')`,
    ]);
  });
});

describe("fingerprint", () => {
  async function stateOf(tables: Record<string, FakeTable>) {
    const { run } = fakeRun(tables);
    const schema = await readSchema(run);
    const { rows } = await readRows(run, schema);
    return { schema, rows };
  }
  async function fingerprintOf(
    tables: Record<string, FakeTable>,
    shape?: Record<string, { columns: string[] }>,
  ) {
    const { schema, rows } = await stateOf(tables);
    return fingerprint(schema, rows, shape);
  }

  it("gives the columns, the count and a SHA-256 for each table", async () => {
    const result = await fingerprintOf({
      products: PRODUCTS,
      product_variants: VARIANTS,
    });

    const sha256 = expect.stringMatching(/^[0-9a-f]{64}$/);
    expect(result).toEqual({
      tables: {
        products: { columns: ["id", "name"], count: 2, fingerprint: sha256 },
        product_variants: {
          columns: ["id", "product_id"],
          count: 1,
          fingerprint: sha256,
        },
      },
      fingerprint: sha256,
    });
  });

  it("doesn't depend on the order of the columns or of the tables", async () => {
    const turned: FakeTable = {
      columns: PRODUCTS.columns.toReversed(),
      rows: PRODUCTS.rows!.map(({ id, name }) => ({ name, id })),
    };

    expect(
      await fingerprintOf({ product_variants: VARIANTS, products: turned }),
    ).toEqual(
      await fingerprintOf({ products: PRODUCTS, product_variants: VARIANTS }),
    );
  });

  it("changes with one value, at equal counts", async () => {
    const before = await fingerprintOf({
      products: PRODUCTS,
      product_variants: VARIANTS,
    });
    const after = await fingerprintOf({
      products: {
        ...PRODUCTS,
        rows: [PRODUCTS.rows![0], { id: "p2", name: "Produit 2 " }],
      },
      product_variants: VARIANTS,
    });

    expect(after.fingerprint).not.toBe(before.fingerprint);
    expect(after.tables.products.count).toBe(2);
    expect(after.tables.products.fingerprint).not.toBe(
      before.tables.products.fingerprint,
    );
    expect(after.tables.product_variants).toEqual(
      before.tables.product_variants,
    );
  });

  it("tells NULL, an empty text, a number and its text apart", async () => {
    const all = await Promise.all(
      [null, "", 1, "1"].map((name) =>
        fingerprintOf({ products: { ...PRODUCTS, rows: [{ id: "p", name }] } }),
      ),
    );

    expect(new Set(all.map((state) => state.fingerprint)).size).toBe(4);
  });

  it("ignores a table and a column that the shape doesn't have", async () => {
    const before = await fingerprintOf({ products: PRODUCTS });
    const grown = {
      products: {
        columns: [...PRODUCTS.columns, ["note", 0]] as [string, number][],
        rows: PRODUCTS.rows!.map((row) => ({ ...row, note: null })),
      },
      product_variants: VARIANTS,
    };

    expect(await fingerprintOf(grown, before.tables)).toEqual(before);
    expect(await fingerprintOf(grown)).not.toEqual(before);
  });

  it("leaves out what the shape has and the database doesn't", async () => {
    const result = await fingerprintOf(
      { products: PRODUCTS },
      { products: { columns: ["gone", "name"] }, gone: { columns: ["id"] } },
    );

    expect(Object.keys(result.tables)).toEqual(["products"]);
    expect(result.tables.products.columns).toEqual(["name"]);
  });
});
