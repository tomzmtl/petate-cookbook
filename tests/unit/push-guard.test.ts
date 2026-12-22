import { describe, expect, it } from "vitest";
import { fingerprint } from "../../scripts/lib/db-state.mjs";
import {
  compareMigrations,
  compareWithLastPush,
  compareWithLastCheck,
  flagProblem,
  lastPushValue,
  parseFlags,
  parseLastPush,
  pushResult,
} from "../../scripts/lib/push-guard.mjs";

type Rows = Record<string, Record<string, string | number | null>[]>;

/** A schema with the columns of each table's first row, or only an id. */
function stateOf(rows: Rows) {
  const tables = Object.fromEntries(
    Object.entries(rows).map(([name, [first]]) => [
      name,
      {
        columns: Object.keys(first ?? { id: "" }),
        primaryKey: ["id"],
        references: [],
      },
    ]),
  );
  return { schema: { tables, migrations: [], meta: true }, rows };
}

const ROWS: Rows = {
  products: [
    { id: "p1", name: "Produit 1" },
    { id: "p2", name: "Produit 2" },
  ],
  list_entries: [{ id: "e1", product_id: "p1" }],
};

async function lastPushOf(rows: Rows) {
  const { schema } = stateOf(rows);
  return parseLastPush(
    lastPushValue({
      pushedAt: "2026-12-22T12:00:00.000Z",
      state: await fingerprint(schema, rows),
    }),
  );
}

describe("parseFlags", () => {
  it.each([
    [[], { apply: false, first: false, overwrite: false }],
    [["--check"], { apply: false, first: false, overwrite: false }],
    [["--apply"], { apply: true, first: false, overwrite: false }],
    [["--first", "--apply"], { apply: true, first: true, overwrite: false }],
    [
      ["--apply", "--overwrite-production"],
      { apply: true, first: false, overwrite: true },
    ],
  ])("reads %j", (args, flags) => {
    expect(parseFlags(args)).toEqual(flags);
  });

  it.each([
    [["--force"]],
    [["data"]],
    [["--check", "--apply"]],
    [["--first"]],
    [["--overwrite-production"]],
    [["--check", "--first"]],
    [["--apply", "--first", "--overwrite-production"]],
  ])("refuses %j", (args) => {
    expect(parseFlags(args)).toEqual({ error: expect.any(String) });
  });
});

describe("flagProblem", () => {
  const flags = { apply: true, first: false, overwrite: false };

  it("refuses --first after a push, and an overwrite before any", () => {
    expect(flagProblem({ ...flags, first: true }, true)).toContain("--first");
    expect(flagProblem({ ...flags, overwrite: true }, false)).toContain(
      "--overwrite-production",
    );
  });

  it("accepts the rest", () => {
    expect(flagProblem({ ...flags, first: true }, false)).toBeNull();
    expect(flagProblem({ ...flags, overwrite: true }, true)).toBeNull();
    expect(flagProblem(flags, true)).toBeNull();
    expect(flagProblem(flags, false)).toBeNull();
  });
});

describe("parseLastPush", () => {
  it("gives null when there was no push", () => {
    expect(parseLastPush(null)).toBeNull();
  });

  it.each([
    "",
    "null",
    "{}",
    "not JSON",
    '{"pushedAt":"hier","fingerprint":"a","tables":{}}',
    '{"pushedAt":"2026-12-22T12:00:00.000Z","fingerprint":"a","tables":{"products":{}}}',
  ])("throws for %j: that isn't a first push", (text) => {
    expect(() => parseLastPush(text)).toThrow(/last_push/);
  });
});

describe("compareWithLastPush", () => {
  async function compare(before: Rows, now: Rows) {
    const { schema, rows } = stateOf(now);
    return compareWithLastPush(await lastPushOf(before), schema, rows);
  }

  it("says first when there was no push", async () => {
    const { schema, rows } = stateOf(ROWS);

    expect(await compareWithLastPush(null, schema, rows)).toEqual({
      result: "first",
      changes: [],
    });
  });

  it("says unchanged for the same data", async () => {
    expect(await compare(ROWS, ROWS)).toEqual({
      result: "unchanged",
      changes: [],
    });
  });

  it("finds a changed value with equal counts", async () => {
    const now = {
      ...ROWS,
      products: [ROWS.products[0], { id: "p2", name: "Autre" }],
    };

    expect(await compare(ROWS, now)).toEqual({
      result: "changed",
      changes: [{ table: "products", before: 2, now: 2 }],
    });
  });

  it("finds each table with another count", async () => {
    const now = {
      products: [ROWS.products[0]],
      list_entries: [...ROWS.list_entries, { id: "e2", product_id: "p1" }],
    };

    expect(await compare(ROWS, now)).toEqual({
      result: "changed",
      changes: [
        { table: "list_entries", before: 1, now: 2 },
        { table: "products", before: 2, now: 1 },
      ],
    });
  });

  it("isn't disturbed by a new column or a new table with no rows", async () => {
    const now = {
      products: ROWS.products.map((row) => ({ ...row, note: null })),
      list_entries: ROWS.list_entries,
      recipes: [],
    };

    expect(await compare(ROWS, now)).toEqual({
      result: "unchanged",
      changes: [],
    });
  });

  it("counts a new table with rows as a change", async () => {
    const now = { ...ROWS, recipes: [{ id: "r1" }, { id: "r2" }], notes: [] };

    expect(await compare(ROWS, now)).toEqual({
      result: "changed",
      changes: [{ table: "recipes", before: null, now: 2 }],
    });
  });

  it("counts a missing table or column as a change", async () => {
    const now = { products: ROWS.products.map(({ id }) => ({ id })) };

    expect(await compare(ROWS, now)).toEqual({
      result: "changed",
      changes: [
        { table: "list_entries", before: 1, now: null },
        { table: "products", before: 2, now: 2 },
      ],
    });
  });

  it("counts a missing column as a change in an empty table too", async () => {
    const { schema } = stateOf(ROWS);
    const empty = { products: [], list_entries: [] };
    const lastPush = parseLastPush(
      lastPushValue({
        pushedAt: "2026-12-22T12:00:00.000Z",
        state: await fingerprint(schema, empty),
      }),
    );
    schema.tables.products.columns = ["id"];

    expect(await compareWithLastPush(lastPush, schema, empty)).toEqual({
      result: "changed",
      changes: [{ table: "products", before: 0, now: 0 }],
    });
  });
});

describe("compareMigrations", () => {
  const FILES = ["0001_a.sql", "0002_b.sql"];

  it("is equal when the three sides are", () => {
    expect(compareMigrations(FILES, FILES, FILES)).toEqual({
      equal: true,
      problems: [],
    });
  });

  it("names what each side misses, and the command for it", () => {
    const { equal, problems } = compareMigrations(FILES, ["0001_a.sql"], []);

    expect(equal).toBe(false);
    expect(problems).toHaveLength(2);
    expect(problems[0]).toContain("0002_b.sql");
    expect(problems[0]).not.toContain("0001_a.sql");
    expect(problems[0]).toContain("npm run db:migrate:local");
    expect(problems[1]).toContain("0001_a.sql, 0002_b.sql");
    expect(problems[1]).toContain("npm run db:migrate:remote");
    expect(problems[1]).toContain("go");
  });

  it("names a migration that migrations/ doesn't have", () => {
    const { equal, problems } = compareMigrations(FILES, FILES, [
      ...FILES,
      "0003_c.sql",
    ]);

    expect(equal).toBe(false);
    expect(problems).toEqual([expect.stringContaining("0003_c.sql")]);
    expect(problems[0]).not.toContain("npm run");
  });

  it("is never equal without a local database", () => {
    const { equal, problems } = compareMigrations(FILES, null, FILES);

    expect(equal).toBe(false);
    expect(problems).toEqual([]);
  });
});

describe("compareWithLastCheck", () => {
  const now = { lastPush: "{}", fingerprint: "a", localFingerprint: "l" };

  it("says same for the data that the check read", () => {
    const text = JSON.stringify({ ...now, checkedAt: "x", tables: {} });

    expect(compareWithLastCheck(text, now)).toBe("same");
    expect(
      compareWithLastCheck(
        '{"lastPush":null,"fingerprint":"a","localFingerprint":"l"}',
        { ...now, lastPush: null },
      ),
    ).toBe("same");
  });

  it.each([
    ["other data", { ...now, fingerprint: "b" }],
    ["another last_push", { ...now, lastPush: "{ }" }],
    ["a last_push that is gone", { ...now, lastPush: null }],
  ])("says changed for %s", (_, other) => {
    expect(compareWithLastCheck(JSON.stringify(now), other)).toBe("changed");
  });

  it("says local changed when only the local data is different", () => {
    expect(
      compareWithLastCheck(JSON.stringify(now), {
        ...now,
        localFingerprint: "m",
      }),
    ).toBe("local changed");
  });

  it.each([
    null,
    "",
    "{",
    "null",
    "[]",
    "{}",
    '{"fingerprint":"a"}',
    // From before the check saved the local data.
    '{"lastPush":"{}","fingerprint":"a"}',
  ])("says missing for %j", (text) => {
    expect(compareWithLastCheck(text, now)).toBe("missing");
  });
});

describe("pushResult", () => {
  const before = { lastPush: "1", fingerprint: "old", pushed: "old" };
  const wanted = { lastPush: "2", fingerprint: "new" };

  it.each([
    ["complete", { lastPush: "2", fingerprint: "new", pushed: "new" }],
    // A table that only production has isn't in the pushed fingerprint.
    ["complete", { lastPush: "2", fingerprint: "more", pushed: "new" }],
    ["unchanged", before],
    ["partial", { lastPush: "1", fingerprint: "new", pushed: "new" }],
    ["partial", { lastPush: "2", fingerprint: "old", pushed: "old" }],
    ["partial", { lastPush: "1", fingerprint: "half", pushed: "half" }],
    ["not known", null],
  ])("says %s", (result, after) => {
    expect(pushResult({ before, wanted, after })).toBe(result);
  });
});
