import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { dirname, join, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { pathToFileURL } from "node:url";
import { afterAll, describe, expect, it } from "vitest";
import { makeScriptRepo, type ScriptRepo } from "../support/script-repo";
import {
  BOOKMARK,
  COUNT_FILE,
  LOCAL_FILE,
  PLAN_FILE,
  REMOTE_FILE,
} from "../support/fake-wrangler.mjs";

// Runs the real script with a fake Wrangler on two SQLite files, and a fake
// Astro. Nothing here can reach Cloudflare. All data is made up.
const NO_SERVER = '{"message":"No dev server is running.","level":"info"}';
const SERVER =
  '{"message":"Dev server running at http://localhost:4399/ (pid 1)"}';
const MIGRATIONS = readdirSync("migrations")
  .filter((name) => name.endsWith(".sql"))
  .sort();
const LAST_CHECK = "data/push/last-check.json";
const LAST_PUSH = "data/last-push.json";

// Many short processes for each test: slow beside the other test files.
const OPTIONS = { concurrent: true, timeout: 30_000 };

// The calls to production, in order: 1-3 read it, 4 export, 5 bookmark,
// 6-8 read it again, 9 the file, 10-12 read the result.
const EXPORT = 4;
const BOOKMARK_CALL = 5;
const SECOND_READ = 6;
const LAST_READ = 8;
const FILE = 9;
const VERIFY = 10;
const PUSH_FILES = /^\d{4}-\d{2}-\d{2}-\d{6}/;
const CHANGE = "UPDATE products SET name = 'Changé' WHERE id = 'p1'";

type Side = "local" | "remote";
const repos: ScriptRepo[] = [];
afterAll(() => repos.forEach((repo) => repo.remove()));

/** A repo of its own for each test, so that the tests run side by side. */
function setUp() {
  const repo = makeScriptRepo();
  repos.push(repo);
  repo.copy("migrations");
  repo.git("add", "migrations");
  repo.git("commit", "-q", "-m", "Migrations");
  fakeAstro(NO_SERVER);
  const fake = pathToFileURL(resolve("tests/support/fake-wrangler.mjs")).href;
  repo.fake(
    "wrangler",
    `import(${JSON.stringify(fake)}).then((fake) => fake.main(args));`,
  );

  function fakeAstro(status: string) {
    repo.fake("astro", `console.log(${JSON.stringify(status)});`);
  }

  const at = {
    local: () => join(repo.dir, "data/d1", LOCAL_FILE),
    remote: () => join(repo.dir, REMOTE_FILE),
  };

  function sql(side: Side, text: string) {
    mkdirSync(dirname(at[side]()), { recursive: true });
    const db = new DatabaseSync(at[side]());
    db.exec(text);
    db.close();
  }

  /** Makes a database with these migrations applied, as Wrangler does. */
  function migrate(side: Side, names = MIGRATIONS) {
    sql(
      side,
      `CREATE TABLE IF NOT EXISTS d1_migrations (
         id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT UNIQUE,
         applied_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP NOT NULL
       );
       CREATE TABLE IF NOT EXISTS _cf_METADATA (key INTEGER PRIMARY KEY, value BLOB);`,
    );
    for (const name of names) {
      sql(side, readFileSync(join("migrations", name), "utf8"));
      sql(side, `INSERT INTO d1_migrations (name) VALUES ('${name}')`);
    }
  }

  function addProducts(side: Side, ...ids: string[]) {
    for (const id of ids) {
      sql(
        side,
        `INSERT INTO products (id, name, unique_key, name_key, position, created_at, updated_at)
         VALUES ('${id}', 'Produit ${id}', '${id}', '${id}', 'a${id}', 1, 2)`,
      );
    }
  }

  /** Writes in production's meta what a push of its present data would. */
  async function recordPush(pushedAt = "2026-12-20T08:00:00.000Z") {
    const lib = (name: string) =>
      pathToFileURL(resolve("scripts/lib", name)).href;
    const { status, output } = await repo.evaluate(
      `import { DatabaseSync } from "node:sqlite";
       import { fingerprint, readRows, readSchema } from "${lib("db-state.mjs")}";
       import { lastPushValue } from "${lib("push-guard.mjs")}";
       const db = new DatabaseSync(${JSON.stringify(at.remote())});
       const run = (all) => all.map((one) => db.prepare(one).all());
       const schema = await readSchema(run);
       const { rows } = await readRows(run, schema);
       const state = await fingerprint(schema, rows);
       db.prepare("INSERT INTO meta (key, value) VALUES ('last_push', ?)")
         .run(lastPushValue({ pushedAt: ${JSON.stringify(pushedAt)}, state }));`,
    );
    expect(status, output).toBe(0);
  }

  /** What goes wrong from now on, with the next call to production as 1. */
  function plan(content: object) {
    rmSync(join(repo.dir, COUNT_FILE), { force: true });
    writeFileSync(join(repo.dir, PLAN_FILE), JSON.stringify(content));
  }

  const check = (...args: string[]) => repo.run("db-push.mjs", args);
  const has = (file: string) => existsSync(join(repo.dir, file));
  const json = (file: string) =>
    JSON.parse(readFileSync(join(repo.dir, file), "utf8"));

  /** The checks of every test: production only gets SELECTs. */
  function expectOnlyReads() {
    for (const { args } of repo.calls("wrangler")) {
      expect(args.slice(0, 3)).toEqual(["d1", "execute", "DB"]);
      expect(args).toContain("--json");
      expect(args).not.toContain("--file");
      for (const statement of args[args.indexOf("--command") + 1].split("; ")) {
        expect(statement).toMatch(/^SELECT /);
      }
    }
  }

  const localCalls = () =>
    repo.calls("wrangler").filter(({ args }) => args.includes("--local"));

  /** Both sides migrated, with 2 local products and 1 in production. */
  function makeSides() {
    migrate("local");
    migrate("remote");
    addProducts("local", "p1", "p2");
    addProducts("remote", "p1");
  }

  const apply = (...args: string[]) =>
    repo.run("db-push.mjs", ["--apply", ...args]);

  /** Both sides, and the check that the owner saw. */
  async function makeChecked({ pushed = false } = {}) {
    makeSides();
    if (pushed) await recordPush();
    const { status, output } = await check();
    expect(status, output).toBe(0);
  }

  function remoteRows(text: string) {
    const db = new DatabaseSync(at.remote());
    try {
      return db.prepare(text).all();
    } finally {
      db.close();
    }
  }
  const remoteProducts = () =>
    remoteRows("SELECT id FROM products ORDER BY id").map(({ id }) => id);
  const remoteLastPush = () =>
    remoteRows("SELECT value FROM meta WHERE key = 'last_push'")[0]?.value;

  /** The names of the calls that aren't a read, in order. */
  const otherCalls = () =>
    repo
      .calls("wrangler")
      .filter(({ args }) => !args.includes("--command"))
      .map(({ args }) => (args.includes("--file") ? "file" : args[1]));

  /** The files of a push, without the time in front. */
  const pushFiles = () =>
    (has("data/push") ? readdirSync(join(repo.dir, "data/push")) : [])
      .filter((name) => PUSH_FILES.test(name))
      .map((name) => name.replace(PUSH_FILES, ""))
      .sort();

  function expectRefused(result: { status: number | null; output: string }) {
    expect(result.status, result.output).toBe(1);
    expect(otherCalls()).toEqual([]);
    expect(pushFiles()).toEqual([]);
    expect(has(LAST_PUSH)).toBe(false);
  }

  /** Never by itself, and never without the owner. */
  function expectRestoreOffered(output: string) {
    expect(output).toContain(
      `npx wrangler d1 time-travel restore DB --bookmark=${BOOKMARK}`,
    );
    expect(output).toMatch(/restore .*owner's go/i);
    for (const { args } of repo.calls("wrangler")) {
      expect(args).not.toContain("restore");
    }
    expect(has(LAST_PUSH)).toBe(false);
  }

  return {
    repo,
    fakeAstro,
    sql,
    migrate,
    addProducts,
    recordPush,
    plan,
    check,
    has,
    json,
    expectOnlyReads,
    localCalls,
    makeSides,
    apply,
    makeChecked,
    remoteProducts,
    remoteLastPush,
    otherCalls,
    pushFiles,
    expectRefused,
    expectRestoreOffered,
  };
}

describe("db-push.mjs --check", OPTIONS, () => {
  it("is what npm run db:push runs", () => {
    const { scripts } = JSON.parse(readFileSync("package.json", "utf8"));

    expect(scripts["db:push"]).toBe("node scripts/db-push.mjs");
  });

  it("before the first push, shows the counts and names --first", async () => {
    const { repo, check, has, json, expectOnlyReads, makeSides } = setUp();
    makeSides();

    const result = await check();

    expect(result.status, result.output).toBe(0);
    expect(result.output).toContain("--apply --first");
    expect(result.output).toMatch(/products: 1 now, 2 after/);
    expect(result.output).toMatch(/list_entries: 0 now, 0 after/);
    const saved = json(LAST_CHECK);
    expect(Date.parse(saved.checkedAt)).toBeGreaterThan(Date.now() - 60_000);
    expect(saved.lastPush).toBeNull();
    expect(saved.fingerprint).toMatch(/^[0-9a-f]{64}$/);
    expect(saved.tables.products.count).toBe(1);
    expect(Object.keys(saved.tables)).toEqual([
      "list_entries",
      "list_entry_sources",
      "product_variants",
      "products",
      "recipe_ingredients",
      "recipes",
    ]);
    expect(readdirSync(join(repo.dir, "data/push"))).toEqual([
      "last-check.json",
    ]);
    expect(has(LAST_PUSH)).toBe(false);
    expectOnlyReads();
  });

  it("accepts --check, and works on another branch", async () => {
    const { repo, check, makeSides } = setUp();
    makeSides();
    repo.git("switch", "-q", "-c", "autre");

    const result = await check("--check");

    expect(result.status, result.output).toBe(0);
  });

  it("after a push, with new local data, names --apply alone", async () => {
    const { recordPush, check, has, json, expectOnlyReads, makeSides } =
      setUp();
    makeSides();
    await recordPush();

    const result = await check();

    expect(result.status, result.output).toBe(0);
    expect(result.output).toContain("npm run db:push -- --apply");
    expect(result.output).not.toMatch(/--first|--overwrite/);
    expect(JSON.parse(json(LAST_CHECK).lastPush).pushedAt).toBe(
      "2026-12-20T08:00:00.000Z",
    );
    expect(has(LAST_PUSH)).toBe(false);
    expectOnlyReads();
  });

  it("refuses when somebody changed production, and names the tables", async () => {
    const { addProducts, recordPush, check, json, expectOnlyReads, makeSides } =
      setUp();
    makeSides();
    await recordPush();
    addProducts("remote", "p8", "p9");

    const result = await check();

    expect(result.status).toBe(1);
    expect(result.output).toMatch(/products: 1 at the last push, 3 now/);
    expect(result.output).toContain("--overwrite-production");
    expect(result.output).not.toMatch(/product_variants: \d+ at the last/);
    expect(json(LAST_CHECK).tables.products.count).toBe(3);
    expectOnlyReads();
  });

  it("refuses when a table that is newer than the last push has rows", async () => {
    const { repo, sql, recordPush, check, makeSides } = setUp();
    makeSides();
    await recordPush();
    const file = "9999_essai.sql";
    writeFileSync(join(repo.dir, "migrations", file), "SELECT 1;");
    for (const side of ["local", "remote"] as const) {
      sql(
        side,
        `CREATE TABLE essai (id TEXT PRIMARY KEY);
         INSERT INTO d1_migrations (name) VALUES ('${file}')`,
      );
    }
    expect((await check()).status).toBe(0);
    sql("remote", "INSERT INTO essai VALUES ('x'), ('y')");

    const result = await check();

    expect(result.status).toBe(1);
    expect(result.output).toMatch(/essai: not there at the last push, 2 now/);
    expect(result.output).toContain("--overwrite-production");
  });

  it("says when there is nothing to push, and writes the time of the check", async () => {
    const {
      migrate,
      addProducts,
      recordPush,
      check,
      has,
      json,
      expectOnlyReads,
    } = setUp();
    for (const side of ["local", "remote"] as const) {
      migrate(side);
      addProducts(side, "p1");
    }
    await recordPush();

    const result = await check();

    expect(result.status, result.output).toBe(0);
    expect(result.output).toContain("Nothing to push");
    expect(json(LAST_PUSH)).toEqual({
      pushedAt: "2026-12-20T08:00:00.000Z",
      checkedEqualAt: expect.any(String),
    });
    expect(Date.parse(json(LAST_PUSH).checkedEqualAt)).toBeGreaterThan(
      Date.now() - 60_000,
    );
    expect(has(LAST_CHECK)).toBe(true);
    expectOnlyReads();
  });

  it("needs a first push although the data is equal", async () => {
    const { migrate, addProducts, check, has } = setUp();
    for (const side of ["local", "remote"] as const) {
      migrate(side);
      addProducts(side, "p1");
    }

    const result = await check();

    expect(result.status, result.output).toBe(0);
    expect(result.output).toContain("--first");
    expect(has(LAST_PUSH)).toBe(false);
  });

  it("without a local database, still shows production and makes none", async () => {
    const { migrate, addProducts, check, has, expectOnlyReads, localCalls } =
      setUp();
    migrate("remote", MIGRATIONS.slice(0, -1));
    addProducts("remote", "p1");

    const result = await check();

    expect(result.status).toBe(1);
    expect(result.output).toContain("npm run db:migrate:local");
    expect(result.output).toContain(MIGRATIONS.at(-1));
    expect(result.output).toContain("npm run db:migrate:remote");
    expect(result.output).toContain("first push");
    expect(result.output).toMatch(/products: 1 now/);
    expect(result.output).not.toContain("--apply");
    expect(localCalls()).toEqual([]);
    expect(has("data")).toBe(false);
    expectOnlyReads();
  });

  it("without a local database, says that production has all migrations", async () => {
    const { migrate, check } = setUp();
    migrate("remote");

    const result = await check();

    expect(result.status).toBe(1);
    expect(result.output).toContain(
      `Migrations: production has all ${MIGRATIONS.length}`,
    );
    expect(result.output).toContain("npm run db:migrate:local");
  });

  it("says that a table isn't in production yet", async () => {
    const { repo, sql, recordPush, check, has, expectOnlyReads, makeSides } =
      setUp();
    writeFileSync(
      join(repo.dir, "migrations/9999_essai.sql"),
      "CREATE TABLE essai (id TEXT PRIMARY KEY);",
    );
    makeSides();
    sql(
      "local",
      `CREATE TABLE essai (id TEXT PRIMARY KEY);
       INSERT INTO essai VALUES ('x');
       INSERT INTO d1_migrations (name) VALUES ('9999_essai.sql')`,
    );
    await recordPush();

    const result = await check();

    expect(result.status).toBe(1);
    expect(result.output).toMatch(/essai: not in production yet, 1 after/);
    expect(result.output).toContain("9999_essai.sql");
    expect(result.output).toContain("npm run db:migrate:remote");
    expect(result.output).not.toContain("npm run db:migrate:local");
    expect(result.output).toMatch(/products: 1 now, 2 after/);
    expect(has(LAST_CHECK)).toBe(false);
    expectOnlyReads();
  });

  it("doesn't say nothing to push while the migrations differ", async () => {
    const { migrate, addProducts, recordPush, check, has } = setUp();
    migrate("local");
    migrate("remote", MIGRATIONS.slice(0, -1));
    addProducts("local", "p1");
    addProducts("remote", "p1");
    await recordPush();

    const result = await check();

    expect(result.status).toBe(1);
    expect(result.output).not.toContain("Nothing to push");
    expect(has(LAST_PUSH)).toBe(false);
    expect(has(LAST_CHECK)).toBe(false);
  });

  it("names the local migrations for a local database with no tables", async () => {
    const { sql, migrate, check, has } = setUp();
    sql("local", "SELECT 1");
    migrate("remote");

    const result = await check();

    expect(result.status).toBe(1);
    expect(result.output).toContain("npm run db:migrate:local");
    expect(result.output).not.toContain("npm run db:migrate:remote");
    expect(has(LAST_CHECK)).toBe(false);
  });

  it("reads a production with no tables", async () => {
    const { migrate, addProducts, check } = setUp();
    migrate("local");
    addProducts("local", "p1");

    const result = await check();

    expect(result.status).toBe(1);
    expect(result.output).toMatch(/products: not in production yet, 1 after/);
    expect(result.output).toContain("npm run db:migrate:remote");
  });

  it("refuses a local catalog with no product", async () => {
    const { migrate, check, has } = setUp();
    migrate("local");
    migrate("remote");

    const result = await check();

    expect(result.status).toBe(1);
    expect(result.output).toMatch(/no product/);
    expect(has(LAST_CHECK)).toBe(false);
  });

  it.each([1, 2, 3])(
    "exits with 1 when read %i of production fails",
    async (call) => {
      const { plan, check, has, makeSides } = setUp();
      makeSides();
      plan({ fail: { [call]: "before" } });

      const result = await check();

      expect(result.status).toBe(1);
      expect(result.output).toContain("made-up failure");
      expect(has("data/push")).toBe(false);
    },
  );

  it("doesn't take a last_push that it can't read for a first push", async () => {
    const { sql, check, has, makeSides } = setUp();
    makeSides();
    sql("remote", "INSERT INTO meta VALUES ('last_push', '{')");

    const result = await check();

    expect(result.status).toBe(1);
    expect(result.output).toContain("last_push");
    expect(result.output).not.toContain("--first");
    expect(has("data/push")).toBe(false);
  });

  it.each([
    ["--first"],
    ["--overwrite-production"],
    ["--first --overwrite-production --apply"],
    ["--force"],
  ])("refuses %s, and reads nothing", async (args) => {
    const { repo, check, makeSides } = setUp();
    makeSides();

    const result = await check(...args.split(" "));

    expect(result.status).toBe(1);
    expect(repo.calls()).toEqual([]);
  });
});

describe("db-push.mjs --check beside a dev server", OPTIONS, () => {
  it("shows all, saves the check, and exits with 1", async () => {
    const { fakeAstro, check, json, expectOnlyReads, makeSides } = setUp();
    makeSides();
    fakeAstro(SERVER);

    const result = await check();

    expect(result.status).toBe(1);
    expect(result.output).toContain("http://localhost:4399/");
    expect(result.output).toContain("npx astro dev stop");
    expect(result.output).toMatch(/products: 1 now, 2 after/);
    expect(result.output).toContain("--apply --first");
    expect(json(LAST_CHECK).tables.products.count).toBe(1);
    expectOnlyReads();
  });

  it("doesn't save when something else is wrong too", async () => {
    const { fakeAstro, addProducts, recordPush, check, has, makeSides } =
      setUp();
    makeSides();
    await recordPush();
    addProducts("remote", "p9");
    fakeAstro(SERVER);

    const result = await check();

    expect(result.status).toBe(1);
    expect(result.output).toMatch(/products: 1 at the last push, 2 now/);
    expect(has(LAST_CHECK)).toBe(false);
  });

  it("exits with 0 when there is nothing to push", async () => {
    const { fakeAstro, migrate, addProducts, recordPush, check, has } = setUp();
    for (const side of ["local", "remote"] as const) {
      migrate(side);
      addProducts(side, "p1");
    }
    await recordPush();
    fakeAstro(SERVER);

    const result = await check();

    expect(result.status, result.output).toBe(0);
    expect(result.output).toContain("Nothing to push");
    expect(has(LAST_PUSH)).toBe(true);
  });

  it("exits with 1 when it can't tell if a server runs", async () => {
    const { fakeAstro, check, has, makeSides } = setUp();
    makeSides();
    fakeAstro("something new");

    const result = await check();

    expect(result.status).toBe(1);
    expect(result.output).toContain("something new");
    expect(result.output).toMatch(/products: 1 now, 2 after/);
    expect(has(LAST_CHECK)).toBe(false);
  });

  it("doesn't look for one without a local database", async () => {
    const { repo, migrate, check } = setUp();
    migrate("remote");

    await check();

    expect(repo.calls("astro")).toEqual([]);
  });
});

describe("db-push.mjs --apply", OPTIONS, () => {
  it("does a first push, then a normal one, then has nothing to push", async () => {
    const {
      repo,
      addProducts,
      check,
      json,
      apply,
      makeChecked,
      remoteProducts,
      remoteLastPush,
      otherCalls,
      pushFiles,
    } = setUp();
    await makeChecked();

    const first = await apply("--first");

    expect(first.status, first.output).toBe(0);
    expect(remoteProducts()).toEqual(["p1", "p2"]);
    expect(otherCalls()).toEqual(["export", "time-travel", "file"]);
    expect(pushFiles()).toEqual([
      "-prod-before.bookmark.txt",
      "-prod-before.sql",
      ".sql",
    ]);
    expect(first.output).toContain(BOOKMARK);
    const names = readdirSync(join(repo.dir, "data/push"));
    const read = (end: string) =>
      readFileSync(
        join(
          repo.dir,
          "data/push",
          names.find((n) => n.endsWith(end))!,
        ),
        "utf8",
      );
    expect(read(".bookmark.txt").trim()).toBe(BOOKMARK);
    expect(read("prod-before.sql")).toContain("'p1'");
    expect(read("prod-before.sql")).not.toContain("'p2'");
    const { pushedAt } = JSON.parse(String(remoteLastPush()));
    expect(json(LAST_PUSH)).toEqual({ pushedAt });
    const exported = repo
      .calls("wrangler")
      .find(({ args }) => args[1] === "export")!.args;
    expect(exported).toContain("--skip-confirmation");

    addProducts("local", "p3");
    expect((await check()).status).toBe(0);
    const second = await apply();
    expect(second.status, second.output).toBe(0);
    expect(remoteProducts()).toEqual(["p1", "p2", "p3"]);

    const third = await check();
    expect(third.status, third.output).toBe(0);
    expect(third.output).toContain("Nothing to push");
  });

  describe("refuses, and writes nothing,", () => {
    it("on another branch, before any call", async () => {
      const { repo, apply, makeChecked, expectRefused } = setUp();
      await makeChecked();
      const before = repo.calls().length;
      repo.git("switch", "-q", "-c", "autre");

      const result = await apply("--first");

      expectRefused(result);
      expect(result.output).toContain("main");
      expect(repo.calls()).toHaveLength(before);
    });

    it.each(["a new file", "a changed file"])(
      "with %s in migrations/",
      async (kind) => {
        const { repo, apply, makeChecked, expectRefused } = setUp();
        await makeChecked();
        const before = repo.calls().length;
        const name = kind === "a new file" ? "9999_essai.sql" : MIGRATIONS[0];
        writeFileSync(join(repo.dir, "migrations", name), "SELECT 1;");

        const result = await apply("--first");

        expectRefused(result);
        expect(result.output).toContain("migrations/");
        expect(repo.calls()).toHaveLength(before);
      },
    );

    it("when the migrations differ", async () => {
      const { sql, apply, makeChecked, expectRefused } = setUp();
      await makeChecked();
      sql("remote", "DELETE FROM d1_migrations WHERE id = 1");

      const result = await apply("--first");

      expectRefused(result);
      expect(result.output).toContain("npm run db:migrate:remote");
    });

    it("without a local database, before any call", async () => {
      const { repo, migrate, has, apply, expectRefused } = setUp();
      migrate("remote");

      const result = await apply("--first");

      expectRefused(result);
      expect(result.output).toContain("npm run db:migrate:local");
      expect(repo.calls("wrangler")).toEqual([]);
      expect(has("data")).toBe(false);
    });

    it("with an empty local catalog", async () => {
      const { sql, apply, makeChecked, expectRefused } = setUp();
      await makeChecked();
      sql("local", "DELETE FROM products");

      const result = await apply("--first");

      expectRefused(result);
      expect(result.output).toContain("no product");
    });

    it.each([
      ["no last check", null],
      ["a last check that isn't JSON", "{"],
      ["a last check of another form", "{}"],
    ])("with %s", async (_, content) => {
      const { repo, apply, makeChecked, expectRefused } = setUp();
      await makeChecked();
      if (content === null) rmSync(join(repo.dir, LAST_CHECK));
      else writeFileSync(join(repo.dir, LAST_CHECK), content);

      const result = await apply("--first");

      expectRefused(result);
      expect(result.output).toContain("npm run db:push -- --check");
    });

    it("when production changed after the check, also with --first", async () => {
      const { sql, apply, makeChecked, expectRefused } = setUp();
      await makeChecked();
      sql("remote", CHANGE);

      const result = await apply("--first");

      expectRefused(result);
      expect(result.output).toContain("npm run db:push -- --check");
    });

    it.each([
      ["--first", false, "1 product more"],
      ["--overwrite-production", true, "1 product more"],
      ["--first", false, "only another name"],
    ])(
      "when the local data changed after the check, with %s (%s: %s)",
      async (flag, pushed, change) => {
        const { sql, addProducts, recordPush, check, ...rest } = setUp();
        rest.makeSides();
        if (pushed) {
          await recordPush();
          sql("remote", CHANGE);
        }
        await check();
        expect(rest.has(LAST_CHECK)).toBe(true);
        if (change === "1 product more") addProducts("local", "p3");
        else sql("local", CHANGE);

        const result = await rest.apply(flag);

        rest.expectRefused(result);
        expect(result.output).toContain("The local data changed");
        expect(result.output).toContain("npm run db:push -- --check");
      },
    );

    it("with a last check that didn't save the local data", async () => {
      const { repo, json, apply, makeChecked, expectRefused } = setUp();
      await makeChecked();
      const { localFingerprint, ...older } = json(LAST_CHECK);
      expect(localFingerprint).toMatch(/^[0-9a-f]{64}$/);
      writeFileSync(join(repo.dir, LAST_CHECK), JSON.stringify(older));

      const result = await apply("--first");

      expectRefused(result);
      expect(result.output).toContain("There is no check to go by");
    });

    it("when only last_push changed after the check", async () => {
      const { sql, apply, makeChecked, expectRefused } = setUp();
      await makeChecked({ pushed: true });
      sql(
        "remote",
        "UPDATE meta SET value = replace(value, '2026-12-20', '2026-12-21') WHERE key = 'last_push'",
      );

      const result = await apply();

      expectRefused(result);
      expect(result.output).toContain("npm run db:push -- --check");
    });

    it("when production changed again, with --overwrite-production", async () => {
      const {
        sql,
        addProducts,
        recordPush,
        check,
        makeSides,
        apply,
        expectRefused,
      } = setUp();
      makeSides();
      await recordPush();
      sql("remote", CHANGE);
      expect((await check()).status).toBe(1);
      addProducts("remote", "p9");

      const result = await apply("--overwrite-production");

      expectRefused(result);
      expect(result.output).toContain("npm run db:push -- --check");
    });

    it("when the guard refuses", async () => {
      const { sql, recordPush, check, makeSides, apply, expectRefused } =
        setUp();
      makeSides();
      await recordPush();
      sql("remote", CHANGE);
      await check();

      const result = await apply();

      expectRefused(result);
      expect(result.output).toContain("--overwrite-production");
    });

    it("for a first push without --first", async () => {
      const { apply, makeChecked, expectRefused } = setUp();
      await makeChecked();

      const result = await apply();

      expectRefused(result);
      expect(result.output).toContain("--first");
    });

    it("with --overwrite-production before any push", async () => {
      const { apply, makeChecked, expectRefused } = setUp();
      await makeChecked();

      expectRefused(await apply("--overwrite-production"));
    });

    it("with --first after a push", async () => {
      const { apply, makeChecked, expectRefused } = setUp();
      await makeChecked({ pushed: true });

      expectRefused(await apply("--first"));
    });

    it.each([
      ["while a dev server runs", SERVER, "npx astro dev stop"],
      ["when it can't tell if one runs", "something new", "something new"],
    ])("%s", async (_, status, text) => {
      const { fakeAstro, apply, makeChecked, expectRefused } = setUp();
      await makeChecked();
      fakeAstro(status);

      const result = await apply("--first");

      expectRefused(result);
      expect(result.output).toContain(text);
    });

    it("for a text that a SQL file can't hold", async () => {
      const { sql, check, makeSides, apply, expectRefused } = setUp();
      makeSides();
      sql("local", "UPDATE products SET name = 'BEGIN TRANSACTION'");
      expect((await check()).status).toBe(0);

      const result = await apply("--first");

      expectRefused(result);
      expect(result.output).toContain("BEGIN TRANSACTION");
    });
  });

  it.each([
    ["", NO_SERVER],
    [", also beside a dev server", SERVER],
  ])("has nothing to push for equal data%s", async (_, status) => {
    const {
      fakeAstro,
      migrate,
      addProducts,
      recordPush,
      json,
      apply,
      otherCalls,
    } = setUp();
    for (const side of ["local", "remote"] as const) {
      migrate(side);
      addProducts(side, "p1");
    }
    await recordPush();
    fakeAstro(status);

    const result = await apply();

    expect(result.status, result.output).toBe(0);
    expect(result.output).toContain("Nothing to push");
    expect(json(LAST_PUSH)).toEqual({
      pushedAt: "2026-12-20T08:00:00.000Z",
      checkedEqualAt: expect.any(String),
    });
    expect(otherCalls()).toEqual([]);
  });

  it("stops when production changes after the safety copy", async () => {
    const { plan, has, apply, makeChecked, remoteProducts, otherCalls } =
      setUp();
    await makeChecked();
    plan({ before: { [SECOND_READ]: CHANGE } });

    const result = await apply("--first");

    expect(result.status).toBe(1);
    expect(result.output).toContain("npm run db:push -- --check");
    expect(otherCalls()).toEqual(["export", "time-travel"]);
    expect(remoteProducts()).toEqual(["p1"]);
    expect(has(LAST_PUSH)).toBe(false);
  });

  // Only the script gets the signal, so the read itself still works.
  it.each(["SIGINT", "SIGTERM"])(
    "ends on %s during the last read, before the import",
    async (signal) => {
      const { plan, has, apply, makeChecked, remoteProducts, otherCalls } =
        setUp();
      await makeChecked();
      plan({ signal: { [LAST_READ]: signal } });

      const result = await apply("--first");

      expect(result.status).not.toBe(0);
      expect(otherCalls()).toEqual(["export", "time-travel"]);
      expect(remoteProducts()).toEqual(["p1"]);
      expect(has(LAST_PUSH)).toBe(false);
    },
  );

  it.each([
    ["the export fails", { fail: { [EXPORT]: "before" } }],
    ["the export is empty", { emptyExport: true }],
    ["the bookmark fails", { fail: { [BOOKMARK_CALL]: "before" } }],
    ["the second read fails", { fail: { [SECOND_READ]: "before" } }],
  ])("changes nothing when %s, and says so", async (_, content) => {
    const { plan, has, apply, makeChecked, remoteProducts, otherCalls } =
      setUp();
    await makeChecked();
    plan(content);

    const result = await apply("--first");

    expect(result.status).toBe(1);
    expect(result.output).toContain("Nothing was changed in production");
    expect(otherCalls()).not.toContain("file");
    expect(remoteProducts()).toEqual(["p1"]);
    expect(has(LAST_PUSH)).toBe(false);
  });

  describe("when Wrangler fails on the file", () => {
    it("says unchanged when nothing arrived, and needs a new check", async () => {
      const { plan, apply, makeChecked, otherCalls, expectRestoreOffered } =
        setUp();
      await makeChecked();
      plan({ fail: { [FILE]: "before" } });

      const result = await apply("--first");

      expect(result.status).toBe(1);
      expect(result.output).toMatch(/production is unchanged/i);
      expect(result.output).toContain("npm run db:push -- --check");
      expectRestoreOffered(result.output);

      // Production is as the old check saw it, but D1 can still finish.
      plan({});
      const again = await apply("--first");
      expect(again.status).toBe(1);
      expect(again.output).toContain("npm run db:push -- --check");
      expect(otherCalls().filter((name) => name === "file")).toHaveLength(1);
    });

    it("says complete when all of it arrived", async () => {
      const { plan, has, apply, makeChecked, remoteProducts } = setUp();
      await makeChecked();
      plan({ fail: { [FILE]: "after" } });

      const result = await apply("--first");

      expect(result.status, result.output).toBe(0);
      expect(result.output).toContain("Warning");
      expect(result.output).toContain("made-up failure");
      expect(remoteProducts()).toEqual(["p1", "p2"]);
      expect(has(LAST_PUSH)).toBe(true);
    });

    it("says partial when some of it arrived", async () => {
      const { plan, has, apply, makeChecked, expectRestoreOffered } = setUp();
      await makeChecked();
      // Only the DELETEs, one for each of the six tables.
      plan({ fail: { [FILE]: 6 } });

      const result = await apply("--first");

      expect(result.status).toBe(1);
      expect(result.output).toMatch(/partial/i);
      expect(has(LAST_CHECK)).toBe(false);
      expectRestoreOffered(result.output);
    });

    it("says not known after three failed reads", async () => {
      const { repo, plan, apply, makeChecked, expectRestoreOffered } = setUp();
      await makeChecked();
      plan({
        fail: {
          [FILE]: "after",
          [VERIFY]: "before",
          [VERIFY + 1]: "before",
          [VERIFY + 2]: "before",
        },
      });

      const result = await apply("--first");

      expect(result.status).toBe(1);
      expect(result.output).toMatch(/not known/i);
      expect(result.output).toContain("npm run db:push -- --check");
      expect(readFileSync(join(repo.dir, COUNT_FILE), "utf8")).toBe("12");
      expectRestoreOffered(result.output);
    });

    it("still looks at production when someone interrupts it", async () => {
      const { plan, apply, makeChecked, expectRestoreOffered } = setUp();
      await makeChecked();
      // Ctrl+C also ends Wrangler.
      plan({ signal: { [FILE]: "SIGINT" }, fail: { [FILE]: "before" } });

      const result = await apply("--first");

      expect(result.status).toBe(1);
      expect(result.output).toMatch(/production is unchanged/i);
      expectRestoreOffered(result.output);
    });

    it("still looks at production when Wrangler can't start", async () => {
      const { repo, plan, apply, makeChecked, expectRestoreOffered } = setUp();
      await makeChecked();
      // The last read before the file takes Wrangler away, and the next one
      // can't work either.
      const bin = join(repo.dir, "node_modules/.bin/wrangler");
      repo.fake(
        "wrangler",
        `if (args.includes("--file")) throw new Error("unreachable");
         import(${JSON.stringify(pathToFileURL(resolve("tests/support/fake-wrangler.mjs")).href)}).then((fake) => {
           fake.main(args);
           const { existsSync, readFileSync, rmSync } = require("node:fs");
           const count = ${JSON.stringify(COUNT_FILE)};
           if (existsSync(count) && readFileSync(count, "utf8") === "8") rmSync(${JSON.stringify(bin)});
         });`,
      );
      plan({});

      const result = await apply("--first");

      expect(result.status).toBe(1);
      expect(result.output).toMatch(/not known/i);
      expectRestoreOffered(result.output);
    });
  });

  it("tries the read after the push again when it fails", async () => {
    const { plan, has, apply, makeChecked } = setUp();
    await makeChecked();
    plan({ fail: { [VERIFY]: "before" } });

    const result = await apply("--first");

    expect(result.status, result.output).toBe(0);
    expect(has(LAST_PUSH)).toBe(true);
  });

  it("overwrites a changed production, after a safety copy", async () => {
    const {
      sql,
      recordPush,
      check,
      makeSides,
      apply,
      remoteProducts,
      otherCalls,
    } = setUp();
    makeSides();
    await recordPush();
    sql("remote", CHANGE);
    expect((await check()).status).toBe(1);

    const result = await apply("--overwrite-production");

    expect(result.status, result.output).toBe(0);
    expect(otherCalls()).toEqual(["export", "time-travel", "file"]);
    expect(remoteProducts()).toEqual(["p1", "p2"]);
    expect((await check()).output).toContain("Nothing to push");
  });
});
