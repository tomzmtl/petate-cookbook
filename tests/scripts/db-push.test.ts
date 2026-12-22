import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import { dirname, join, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { pathToFileURL } from "node:url";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { makeScriptRepo, type ScriptRepo } from "../support/script-repo";
import {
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

let repo: ScriptRepo;

beforeEach(() => {
  repo = makeScriptRepo();
  repo.copy("migrations");
  fakeAstro(NO_SERVER);
  const fake = pathToFileURL(resolve("tests/support/fake-wrangler.mjs")).href;
  repo.fake(
    "wrangler",
    `import(${JSON.stringify(fake)}).then((fake) => fake.main(args));`,
  );
});
afterEach(() => repo.remove());

function fakeAstro(status: string) {
  repo.fake("astro", `console.log(${JSON.stringify(status)});`);
}

const at = {
  local: () => join(repo.dir, "data/d1", LOCAL_FILE),
  remote: () => join(repo.dir, REMOTE_FILE),
};
type Side = keyof typeof at;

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

function plan(content: object) {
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

describe("db-push.mjs --check", () => {
  it("is what npm run db:push runs", () => {
    const { scripts } = JSON.parse(readFileSync("package.json", "utf8"));

    expect(scripts["db:push"]).toBe("node scripts/db-push.mjs");
  });

  it("before the first push, shows the counts and names --first", async () => {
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
      "product_variants",
      "products",
    ]);
    expect(readdirSync(join(repo.dir, "data/push"))).toEqual([
      "last-check.json",
    ]);
    expect(has(LAST_PUSH)).toBe(false);
    expectOnlyReads();
  });

  it("accepts --check, and works on another branch", async () => {
    makeSides();
    repo.git("switch", "-q", "-c", "autre");

    const result = await check("--check");

    expect(result.status, result.output).toBe(0);
  });

  it("after a push, with new local data, names --apply alone", async () => {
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

  it("says when there is nothing to push, and writes the time of the check", async () => {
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

  it("says that a table isn't in production yet", async () => {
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
    sql("local", "SELECT 1");
    migrate("remote");

    const result = await check();

    expect(result.status).toBe(1);
    expect(result.output).toContain("npm run db:migrate:local");
    expect(result.output).not.toContain("npm run db:migrate:remote");
    expect(has(LAST_CHECK)).toBe(false);
  });

  it("reads a production with no tables", async () => {
    migrate("local");
    addProducts("local", "p1");

    const result = await check();

    expect(result.status).toBe(1);
    expect(result.output).toMatch(/products: not in production yet, 1 after/);
    expect(result.output).toContain("npm run db:migrate:remote");
  });

  it("refuses a local catalog with no product", async () => {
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
      makeSides();
      plan({ fail: { [call]: "before" } });

      const result = await check();

      expect(result.status).toBe(1);
      expect(result.output).toContain("made-up failure");
      expect(has("data/push")).toBe(false);
    },
  );

  it("doesn't take a last_push that it can't read for a first push", async () => {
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
    makeSides();

    const result = await check(...args.split(" "));

    expect(result.status).toBe(1);
    expect(repo.calls()).toEqual([]);
  });
});

describe("db-push.mjs --check beside a dev server", () => {
  it("shows all, saves the check, and exits with 1", async () => {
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
    makeSides();
    fakeAstro("something new");

    const result = await check();

    expect(result.status).toBe(1);
    expect(result.output).toContain("something new");
    expect(result.output).toMatch(/products: 1 now, 2 after/);
    expect(has(LAST_CHECK)).toBe(false);
  });

  it("doesn't look for one without a local database", async () => {
    migrate("remote");

    await check();

    expect(repo.calls("astro")).toEqual([]);
  });
});

describe("db-push.mjs --apply", () => {
  it("isn't there yet, and reads nothing", async () => {
    makeSides();

    const result = await check("--apply");

    expect(result.status).toBe(1);
    expect(repo.calls()).toEqual([]);
  });
});
