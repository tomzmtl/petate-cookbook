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
import { LOCAL_FILE, REMOTE_FILE } from "../support/fake-wrangler.mjs";

// Runs the real script with a fake Wrangler on SQLite files. Nothing here can
// reach Cloudflare. All data is made up.
const MIGRATIONS = readdirSync("migrations")
  .filter((name) => name.endsWith(".sql"))
  .sort();

// Many short processes for each test: slow beside the other test files.
const OPTIONS = { concurrent: true, timeout: 30_000 };

const PLACES = {
  local: { dir: "data/d1", where: "the local data (data/d1)" },
  production: {
    dir: null,
    where: "production (https://recettes.petate.workers.dev)",
  },
  sandbox: { dir: ".wrangler/state", where: "the sandbox (.wrangler/state)" },
  rehearsal: {
    dir: "data/rehearsal-d1",
    where: "the rehearsal (data/rehearsal-d1)",
  },
};
type Place = keyof typeof PLACES;
const PLACE_NAMES = Object.keys(PLACES) as Place[];

/** The example of spec/SPEC-recipe-skill.md, "The recipe file". */
const EXAMPLE = {
  name: "Soupe aux pois",
  slug: "soupe-aux-pois",
  create: [{ product: "Pois cassés" }, { product: "Huile", variant: "noix" }],
  ingredients: [
    {
      quantity: "1 1/2",
      unit: "tasse",
      product: "Pois cassés",
      note: "rincés",
    },
    { quantity: 1, unit: "c. à soupe", product: "Huile", variant: "noix" },
    { text: "Eau" },
  ],
  steps: ["Rincer les pois.", "Cuire 1 h à feu doux."],
};

const ROWS = `
  INSERT INTO products (id, name, unique_key, name_key, position, created_at, updated_at) VALUES
    ('p-sel', 'Sel', 'sel', 'sel', 'a0', 1, 1),
    ('p-huile', 'Huile', 'huile', 'huile', 'a1', 1, 1);
  INSERT INTO product_variants (id, product_id, name, unique_key, name_key, position, created_at, updated_at) VALUES
    ('v-colza', 'p-huile', 'colza', 'colza', 'colza', 1, 1, 1),
    ('v-olive', 'p-huile', 'olive', 'olive', 'olive', 0, 1, 1);
  INSERT INTO recipes (id, slug, name, name_key, steps, created_at, updated_at) VALUES
    ('r-crepes', 'crepes', 'Crêpes', 'crepes', '[]', 1, 1);
  INSERT INTO recipe_ingredients (id, recipe_id, position, quantity, unit_word, label) VALUES
    ('l1', 'r-crepes', 0, 1, 'pincée', 'Sel'),
    ('l2', 'r-crepes', 1, 1, 'Tasse', 'Lait'),
    ('l3', 'r-crepes', 2, 1, 'échalote', 'Autre'),
    ('l4', 'r-crepes', 3, 2, 'pincée', 'Sucre');`;

const repos: ScriptRepo[] = [];
afterAll(() => repos.forEach((repo) => repo.remove()));

/**
 * A repo of its own for each test, so that the tests run side by side. The
 * default place is `local`, or `production` after the switch. No place has a
 * database yet.
 */
function setUp({ switched = false } = {}) {
  const repo = makeScriptRepo();
  repos.push(repo);
  repo.copy("scripts/recette.mjs");
  if (!switched) repo.copy("scripts/db-push.mjs");
  const fake = pathToFileURL(resolve("tests/support/fake-wrangler.mjs")).href;
  repo.fake(
    "wrangler",
    `import(${JSON.stringify(fake)}).then((fake) => fake.main(args));`,
  );

  function databaseFile(place: Place) {
    const { dir } = PLACES[place];
    return join(repo.dir, dir === null ? REMOTE_FILE : join(dir, LOCAL_FILE));
  }

  function open(place: Place) {
    mkdirSync(dirname(databaseFile(place)), { recursive: true });
    return new DatabaseSync(databaseFile(place));
  }

  function sql(place: Place, text: string) {
    const db = open(place);
    db.exec(text);
    db.close();
  }

  /** Makes the database of the place, with its tables and some rows. */
  function fill(place: Place) {
    for (const name of MIGRATIONS) {
      sql(place, readFileSync(join("migrations", name), "utf8"));
    }
    sql(place, ROWS);
  }

  /** Writes a file in the repo. A text is written as it is. */
  function write(path: string, content: unknown) {
    mkdirSync(dirname(join(repo.dir, path)), { recursive: true });
    writeFileSync(
      join(repo.dir, path),
      typeof content === "string" ? content : JSON.stringify(content),
    );
    return path;
  }

  const recette = (...args: string[]) => repo.run("recette.mjs", args);

  /** The calls went only to this place, and only with SELECT. */
  function expectOnlyReads(place: Place) {
    const { dir } = PLACES[place];
    const target =
      dir === null ? ["--remote"] : ["--local", "--persist-to", dir];
    const calls = repo.calls();
    expect(calls.length).toBeGreaterThan(0);
    for (const { args } of calls) {
      expect(args.slice(0, -1)).toEqual([
        ...["d1", "execute", "DB", ...target],
        ...["--json", "--yes", "--command"],
      ]);
      for (const statement of args.at(-1)!.split("; ")) {
        expect(statement).toMatch(/^SELECT /);
      }
    }
  }

  return { repo, open, sql, fill, write, recette, expectOnlyReads };
}

describe("the arguments", OPTIONS, () => {
  it.each([
    ["no action", []],
    ["an unknown action", ["delete"]],
    ["an unknown place", ["catalog", "--to", "remote"]],
    ["a name that every object has", ["catalog", "--to", "constructor"]],
    ["--to with no place", ["catalog", "--to"]],
    ["--to two times", ["catalog", "--to", "local", "--to", "sandbox"]],
    ["an unknown flag", ["check", "--force", "recipe.json"]],
    ["check with no file", ["check", "--to", "sandbox"]],
    ["check with an empty file name", ["check", ""]],
    ["save with no file", ["save", "--to", "local"]],
    ["check with two files", ["check", "recipe.json", "recipe.json"]],
    ["catalog with a file", ["catalog", "recipe.json"]],
  ])("refuses %s", async (_, args) => {
    const { repo, fill, write, recette } = setUp();
    fill("local");
    write("recipe.json", EXAMPLE);

    const { status, output } = await recette(...args);

    expect(status).toBe(1);
    expect(output).toContain("Usage");
    expect(repo.calls()).toEqual([]);
  });

  it("refuses to run in another folder", async () => {
    const { repo, recette } = setUp();
    rmSync(join(repo.dir, "scripts"), { recursive: true });

    const { status, output } = await recette("catalog");

    expect(status).toBe(1);
    expect(output).toContain("the folder of the cookbook");
    expect(repo.calls()).toEqual([]);
  });
});

describe("save, before it is built", OPTIONS, () => {
  it.each([
    ["no --to", false, []],
    ["no --to after the switch", true, []],
    ["local after the switch", true, ["--to", "local"]],
    ["production before the switch", false, ["--to", "production"]],
  ])("refuses %s", async (_, switched, to) => {
    const { repo, fill, write, recette } = setUp({ switched });
    fill("local");
    fill("production");
    write("recipe.json", EXAMPLE);

    const { status, output } = await recette("save", ...to, "recipe.json");

    expect(status).toBe(1);
    expect(output).toMatch(/^Not saved: .*--to/m);
    expect(output).not.toContain("not built");
    expect(repo.calls()).toEqual([]);
  });

  it.each<[Place, boolean]>([
    ["local", false],
    ["production", true],
    ["sandbox", false],
    ["rehearsal", true],
  ])("writes nothing in %s", async (place, switched) => {
    const { repo, fill, write, recette } = setUp({ switched });
    fill(place);
    write("recipe.json", EXAMPLE);

    const { status, output } = await recette(
      ...["save", "--to", place, "recipe.json"],
    );

    expect(status).toBe(1);
    expect(output).toContain(`Place: ${place}, ${PLACES[place].where}\n`);
    expect(output).toContain("Not saved: save is not built yet");
    expect(repo.calls()).toEqual([]);
  });
});

describe("the place", OPTIONS, () => {
  it.each(PLACE_NAMES)("reads %s with --to", async (place) => {
    const { fill, write, recette, expectOnlyReads } = setUp();
    fill(place);
    write("recipe.json", EXAMPLE);

    const catalog = await recette("catalog", "--to", place);
    const check = await recette("check", "--to", place, "recipe.json");

    expect(catalog.status, catalog.output).toBe(0);
    expect(JSON.parse(catalog.output)).toMatchObject({
      place,
      where: PLACES[place].where,
    });
    expect(check.status, check.output).toBe(0);
    expect(check.output).toContain(`Place: ${place}, ${PLACES[place].where}\n`);
    expectOnlyReads(place);
  });

  it.each<[Place, boolean]>([
    ["local", false],
    ["production", true],
  ])("is %s by default, with db:push removed: %s", async (place, switched) => {
    const { fill, write, recette, expectOnlyReads } = setUp({ switched });
    fill("local");
    fill("production");
    write("recipe.json", EXAMPLE);

    const catalog = await recette("catalog");
    const check = await recette("check", "recipe.json");

    expect(JSON.parse(catalog.output)).toMatchObject({ place });
    expect(check.output).toContain(`Place: ${place}, `);
    expectOnlyReads(place);
  });

  it.each<[Place, string | null]>([
    ["local", null],
    ["sandbox", "npm run db:migrate:sandbox"],
    ["rehearsal", null],
  ])("makes no database in %s", async (place, command) => {
    const { repo, write, recette } = setUp();
    write("recipe.json", EXAMPLE);

    for (const args of [["catalog"], ["check", "recipe.json"]]) {
      const { status, output } = await recette(...args, "--to", place);
      expect(status).toBe(1);
      expect(output).toContain(`no database in ${PLACES[place].where}`);
      if (command) expect(output).toContain(command);
      else expect(output).not.toContain("npm run");
    }
    expect(repo.calls()).toEqual([]);
    expect(existsSync(join(repo.dir, PLACES[place].dir!))).toBe(false);
  });

  it.each<Place>(["local", "production"])(
    "refuses a database with no tables in %s",
    async (place) => {
      const { sql, recette, expectOnlyReads } = setUp();
      sql(place, "CREATE TABLE autre (id TEXT)");

      const { status, output } = await recette("catalog", "--to", place);

      expect(status).toBe(1);
      expect(output).toContain("no tables for the recipes");
      expect(output).toContain(PLACES[place].where);
      expectOnlyReads(place);
    },
  );
});

describe("catalog", OPTIONS, () => {
  it("prints only JSON, in the order of the site", async () => {
    const { fill, recette } = setUp();
    fill("local");

    const { status, output } = await recette("catalog");

    expect(status).toBe(0);
    expect(JSON.parse(output)).toEqual({
      place: "local",
      where: "the local data (data/d1)",
      products: [
        { name: "Huile", variants: ["olive", "colza"] },
        { name: "Sel", variants: [] },
      ],
      recipes: [{ name: "Crêpes", slug: "crepes" }],
      // "Tasse" is a measure.
      unitWords: ["échalote", "pincée"],
    });
  });

  it("waits for a busy database", async () => {
    const { repo, open, fill, recette } = setUp();
    fill("local");
    const lock = open("local");
    lock.exec("BEGIN EXCLUSIVE");

    const running = recette("catalog");
    await expect
      .poll(() => repo.calls().length, { timeout: 20_000 })
      .toBeGreaterThanOrEqual(2);
    lock.exec("ROLLBACK");
    lock.close();

    const { status, output } = await running;
    expect(status, output).toBe(0);
    expect(JSON.parse(output).products).toHaveLength(2);
  });

  it("stops after 10 seconds when the database stays busy", async () => {
    const { repo, open, fill, recette } = setUp();
    fill("local");
    const lock = open("local");
    lock.exec("BEGIN EXCLUSIVE");

    const start = Date.now();
    const { status, output } = await recette("catalog");
    const seconds = (Date.now() - start) / 1000;
    lock.close();

    expect(status).toBe(1);
    expect(output).toContain("database is locked");
    expect(seconds).toBeGreaterThan(8);
    expect(repo.calls().length).toBeGreaterThan(2);
  });

  it("does not try again after another error", async () => {
    const { repo, fill, sql, recette } = setUp();
    fill("local");
    sql("local", "ALTER TABLE recipes RENAME COLUMN slug TO autre");

    const { status, output } = await recette("catalog");

    expect(status).toBe(1);
    expect(output).toContain("no such column");
    expect(repo.calls()).toHaveLength(1);
  });
});

describe("check", OPTIONS, () => {
  it("prints the example of the spec", async () => {
    const { fill, write, recette } = setUp();
    fill("local");

    const { status, output } = await recette(
      "check",
      write("recipe.json", EXAMPLE),
    );

    expect(status).toBe(0);
    expect(output).toBe(`Place: local, the local data (data/d1)

Soupe aux pois
/recettes/soupe-aux-pois (draft)

Ingredients
1. 1 ½ tasse | Pois cassés | rincés (new product)
2. 1 c. à soupe | Huile · noix (new variant)
3. Eau (plain text)

Steps
1. Rincer les pois.
2. Cuire 1 h à feu doux.

To create
- Product: Pois cassés
- Variant: Huile · noix

data/recettes/soupe-aux-pois.json: no such file
`);
  });

  it("compares the file with the one in data/recettes/", async () => {
    const { fill, write, recette } = setUp();
    fill("local");
    write("recipe.json", EXAMPLE);
    const kept = "data/recettes/soupe-aux-pois.json";

    write(kept, EXAMPLE);
    const same = await recette("check", "recipe.json");
    const itself = await recette("check", kept);
    // The same recipe, but other bytes.
    write(kept, JSON.stringify(EXAMPLE, null, 2));
    const other = await recette("check", "recipe.json");

    expect(same.output).toContain(`\n${kept}: the same content\n`);
    expect(itself.output).toContain(`\n${kept}: the same content\n`);
    expect(other.status).toBe(0);
    expect(other.output).toContain(
      `\n${kept}: another content, which a save replaces\n`,
    );
  });

  it("refuses a file that is missing", async () => {
    const { repo, fill, recette } = setUp();
    fill("local");

    const { status, output } = await recette("check", "absent.json");

    expect(status).toBe(1);
    expect(output).toContain("absent.json");
    expect(repo.calls()).toEqual([]);
  });

  it.each([
    ["is not JSON", "Recette secrète"],
    ["is not UTF-8", Buffer.from('{"name":"Cr\xeape"}', "latin1")],
  ])("refuses a file that %s, and does not quote it", async (_, content) => {
    const { repo, fill, recette } = setUp();
    fill("local");
    writeFileSync(join(repo.dir, "recipe.json"), content);

    const { status, output } = await recette("check", "recipe.json");

    expect(status).toBe(1);
    expect(output).toContain("file: is not JSON");
    expect(output).not.toMatch(/secr|Cr/);
    expect(repo.calls()).toEqual([]);
  });

  it("prints all the mistakes of the file, and does not read the database", async () => {
    const { repo, fill, write, recette } = setUp();
    fill("local");
    write("recipe.json", { ...EXAMPLE, name: 1, portions: 4 });

    const { status, output } = await recette("check", "recipe.json");

    expect(status).toBe(1);
    expect(output).toContain('file: the key "portions" is not known\n');
    expect(output).toContain("name: must be a text\n");
    expect(repo.calls()).toEqual([]);
  });

  it("prints all the mistakes that the catalog shows", async () => {
    const { fill, write, recette, expectOnlyReads } = setUp();
    fill("local");
    write("recipe.json", {
      ...EXAMPLE,
      name: "Crêpes",
      ingredients: [{ product: "Safran" }],
    });

    const { status, output } = await recette("check", "recipe.json");

    expect(status).toBe(1);
    expect(output).toContain("create[1]: no ingredient uses it\n");
    expect(output).toContain('ingredients[1].product: "Safran"');
    expect(output).toContain("/recettes/crepes\n");
    expect(output).not.toContain("To create");
    expectOnlyReads("local");
  });

  it("refuses what D1 cannot store", async () => {
    const { fill, write, recette } = setUp();
    fill("local");
    write("recipe.json", {
      ...EXAMPLE,
      steps: Array(60).fill("a".repeat(2000)),
    });

    const { status, output } = await recette("check", "recipe.json");

    expect(status).toBe(1);
    expect(output).toContain("too long for D1");
    expect(output).not.toContain("To create");
  });

  it("prints no control character of the file or the database", async () => {
    const { fill, sql, write, recette } = setUp();
    fill("local");
    sql("local", "UPDATE products SET name = 'Hu\u001bile' WHERE id = 'p-sel'");
    sql("local", "UPDATE recipes SET name = 'Cr\u001b\u009bêpes'");
    const wrong = write("wrong.json", { ...EXAMPLE, name: "a\u001b[31m" });
    const key = write("key.json", { ...EXAMPLE, "a\u001b[31m": 1 });
    const taken = write("taken.json", { ...EXAMPLE, slug: "crepes" });

    const outputs = [
      await recette("catalog"),
      await recette("check", wrong),
      await recette("check", key),
      await recette("check", taken),
      await recette("check", "absent\u001b[31m.json"),
    ].map(({ output }) => output);

    for (const output of outputs) {
      expect(output.replaceAll("\n", "")).not.toMatch(/\p{Cc}/u);
    }
    expect(outputs[0]).toContain("Hu\\u001bile");
    expect(outputs[3]).toContain("Cr\\u001b\\u009bêpes");
    expect(outputs[4]).toContain("absent\\u001b[31m.json");
  });
});
