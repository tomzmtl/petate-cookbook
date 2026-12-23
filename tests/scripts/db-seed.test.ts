import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import { join, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { pathToFileURL } from "node:url";
import { generateKeyBetween } from "fractional-indexing";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { nameKey, uniqueKey } from "../../src/lib/normalize";
import { isSlug } from "../../src/lib/recipes/slug";
import { makeScriptRepo, type ScriptRepo } from "../support/script-repo";

const FILE = "tests/support/recipes.sql";
const TABLES = [
  "products",
  "product_variants",
  "recipes",
  "recipe_ingredients",
];

type Row = Record<string, string | number | null>;

/** Every migration, then the file, as often as asked. */
function load(times: number) {
  const db = new DatabaseSync(":memory:");
  for (const name of readdirSync("migrations").sort()) {
    db.exec(readFileSync(join("migrations", name), "utf8"));
  }
  for (let i = 0; i < times; i++) db.exec(readFileSync(FILE, "utf8"));
  const rows = (table: string) =>
    db.prepare(`SELECT * FROM ${table} ORDER BY id`).all() as Row[];
  return Object.fromEntries(TABLES.map((table) => [table, rows(table)]));
}

describe("recipes.sql", () => {
  it("gives the same rows when it is loaded two times", () => {
    const once = load(1);

    expect(load(2)).toEqual(once);
    for (const table of TABLES) {
      expect(once[table].length, table).toBeGreaterThan(0);
    }
  });

  it("has the keys that the app gives to each name", () => {
    const { products, product_variants, recipes } = load(1);

    for (const row of [...products, ...product_variants]) {
      expect(row.unique_key).toBe(uniqueKey(String(row.name)));
    }
    for (const row of [...products, ...product_variants, ...recipes]) {
      expect(row.name_key).toBe(nameKey(String(row.name)));
    }
  });

  it("has only products that are made up by their name", () => {
    for (const { name } of load(1).products) {
      expect(name).toMatch(/ficti(f|ve)s?\b/);
    }
  });

  it("has a valid slug for each recipe", () => {
    for (const { slug } of load(1).recipes) {
      expect(isSlug(String(slug)), String(slug)).toBe(true);
    }
  });

  it("has valid, different keys for the store order", () => {
    const keys = load(1).products.map(({ position }) => String(position));

    expect(new Set(keys).size).toBe(keys.length);
    for (const key of keys) {
      expect(key).toMatch(/^b5Fr3c/);
      // Throws for a key that isn't valid.
      expect(generateKeyBetween(key, null) > key).toBe(true);
    }
  });
});

describe("db-seed.mjs", () => {
  let repo: ScriptRepo;

  afterEach(() => repo.remove());

  it("is what npm run db:seed:sandbox runs", () => {
    repo = makeScriptRepo();
    const { scripts } = JSON.parse(readFileSync("package.json", "utf8"));

    expect(scripts["db:seed:sandbox"]).toBe("node scripts/db-seed.mjs");
  });

  describe("with a fake Wrangler", () => {
    beforeEach(() => {
      repo = makeScriptRepo();
      repo.copy("migrations");
      repo.copy(FILE);
    });

    /** Makes the sandbox look as if it has a database. */
    function giveDatabase() {
      const dir = ".wrangler/state/v3/d1/miniflare-D1DatabaseObject";
      mkdirSync(join(repo.dir, dir), { recursive: true });
      writeFileSync(join(repo.dir, dir, "a.sqlite"), "");
    }

    /**
     * Answers each query of the script: whether the table exists, and these
     * products. Another command exits with `fileStatus`.
     */
    function answer({ table = true, products = [] as Row[], fileStatus = 0 }) {
      repo.fake(
        "wrangler",
        `if (args.includes("--file")) process.exit(${fileStatus});
         const statements = args[args.indexOf("--command") + 1].split("; ");
         console.log(JSON.stringify(statements.map((sql) => ({
           success: true,
           results: sql.includes("sqlite_master")
             ? ${JSON.stringify(table ? [{ name: "recipes" }] : [])}
             : / FROM products\\b/.test(sql) ? ${JSON.stringify(products)} : [],
         }))));`,
      );
    }

    const fileCalls = () =>
      repo.calls().filter(({ args }) => args.includes("--file"));

    it("stops without a database, and makes none", async () => {
      answer({});

      const result = await repo.run("db-seed.mjs");

      expect(result.status).toBe(1);
      expect(result.output).toContain("npm run db:migrate:sandbox");
      expect(repo.calls()).toEqual([]);
      expect(existsSync(join(repo.dir, ".wrangler"))).toBe(false);
    });

    it("stops when the database has no table for the recipes", async () => {
      giveDatabase();
      answer({ table: false });

      const result = await repo.run("db-seed.mjs");

      expect(result.status).toBe(1);
      expect(result.output).toContain("npm run db:migrate:sandbox");
      expect(fileCalls()).toEqual([]);
    });

    it("refuses an argument", async () => {
      giveDatabase();
      answer({});

      const result = await repo.run("db-seed.mjs", ["data/d1"]);

      expect(result.status).toBe(1);
      expect(result.output).toContain("Usage");
      expect(repo.calls()).toEqual([]);
    });

    it("writes nothing when something is in the way", async () => {
      giveDatabase();
      const name = String(load(1).products[0].name);
      answer({
        products: [
          { id: "x", name, unique_key: uniqueKey(name), position: "a0" },
        ],
      });

      const result = await repo.run("db-seed.mjs");

      expect(result.status).toBe(1);
      expect(result.output).toContain(
        `Another product already has the name "${name}".`,
      );
      expect(fileCalls()).toEqual([]);
    });

    it("writes only in the sandbox, whatever the environment says", async () => {
      giveDatabase();
      answer({});

      const result = await repo.run("db-seed.mjs", [], {
        env: { LOCAL_STATE_DIR: "data/d1" },
      });

      expect(result.status, result.output).toBe(0);
      expect(fileCalls().map(({ args }) => args)).toEqual([
        [
          ...["d1", "execute", "DB", "--local"],
          ...["--persist-to", ".wrangler/state", "--yes", "--file", FILE],
        ],
      ]);
      for (const { args } of repo.calls()) {
        expect(args.join(" ")).toContain(
          "--local --persist-to .wrangler/state",
        );
      }
    });

    it("says that nothing changed when Wrangler fails", async () => {
      giveDatabase();
      answer({ fileStatus: 1 });

      const result = await repo.run("db-seed.mjs");

      expect(result.status).toBe(1);
      expect(result.output).toContain("Nothing was changed");
      expect(result.output).toContain("npm run dev:sandbox");
    });
  });

  it("with the real Wrangler, brings its rows back and leaves the others", async () => {
    repo = makeScriptRepo({ realNodeModules: true });
    for (const path of ["wrangler.jsonc", "migrations", FILE]) repo.copy(path);
    const seed = load(1);
    const [moved] = seed.products;
    const [renamed] = seed.recipes;
    const lib = (name: string) =>
      pathToFileURL(resolve("scripts/lib", name)).href;

    const migrated = await repo.run("db-migrate.mjs", ["sandbox"]);
    expect(migrated.status, migrated.output).toBe(0);
    const first = await repo.run("db-seed.mjs");
    expect(first.status, first.output).toBe(0);

    writeFileSync(
      join(repo.dir, "changes.sql"),
      `UPDATE recipes SET name = 'Autre nom' WHERE id = '${renamed.id}';
       UPDATE products SET position = 'a1' WHERE id = '${moved.id}';
       INSERT INTO list_entries (id, product_id, created_at)
         VALUES ('entree', '${moved.id}', 1);
       INSERT INTO products
         (id, name, unique_key, name_key, position, created_at, updated_at)
         VALUES ('lait', 'Lait', 'lait', 'lait', 'a0', 1, 2);`,
    );
    const changed = await repo.evaluate(
      `import { executeFile } from "${lib("wrangler.mjs")}";
       process.exit(executeFile({ local: ".wrangler/state" }, "changes.sql") ? 0 : 1);`,
    );
    expect(changed.status, changed.output).toBe(0);

    const second = await repo.run("db-seed.mjs");
    expect(second.status, second.output).toBe(0);

    const statements = [...TABLES, "list_entries"].map(
      (table) => `SELECT * FROM ${table} ORDER BY id`,
    );
    const read = await repo.evaluate(
      `import { query } from "${lib("wrangler.mjs")}";
       console.log(JSON.stringify(query({ local: ".wrangler/state" }, ${JSON.stringify(statements)})));`,
    );
    expect(read.status, read.output).toBe(0);
    const [products, variants, recipes, lines, entries] = JSON.parse(
      read.output,
    ) as Row[][];
    expect(recipes).toEqual(seed.recipes);
    expect(variants).toEqual(seed.product_variants);
    expect(lines).toEqual(seed.recipe_ingredients);
    expect(products.filter(({ id }) => id !== "lait")).toEqual(
      seed.products.map((row) =>
        row.id === moved.id ? { ...row, position: "a1" } : row,
      ),
    );
    expect(products.find(({ id }) => id === "lait")).toEqual({
      id: "lait",
      name: "Lait",
      unique_key: "lait",
      name_key: "lait",
      position: "a0",
      created_at: 1,
      updated_at: 2,
      legacy_tags: null,
    });
    expect(entries).toMatchObject([{ id: "entree", product_id: moved.id }]);
    expect(existsSync(join(repo.dir, "data"))).toBe(false);
  }, 60_000);
});
