import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { createServer, type AddressInfo } from "node:net";
import { dirname, join, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { pathToFileURL } from "node:url";
import { afterAll, describe, expect, it } from "vitest";
import { makeScriptRepo, type ScriptRepo } from "../support/script-repo";
import {
  LOCAL_FILE,
  PLAN_FILE,
  REMOTE_FILE,
} from "../support/fake-wrangler.mjs";

// Runs the real script with a fake Wrangler on SQLite files, and at the end
// with the real one on a database in a temp folder. Nothing here can reach
// Cloudflare. All data is made up.
const MIGRATIONS = readdirSync("migrations")
  .filter((name) => name.endsWith(".sql"))
  .sort();

// Many short processes for each test: slow beside the other test files.
const OPTIONS = { concurrent: true, timeout: 30_000 };

const PLACES = {
  local: {
    dir: "data/d1",
    where: "the local data (data/d1)",
    site: "http://localhost:4321",
    start: "npm run dev",
  },
  production: {
    dir: null,
    where: "production (https://recettes.petate.workers.dev)",
    site: "https://recettes.petate.workers.dev",
    start: null,
  },
  sandbox: {
    dir: ".wrangler/state",
    where: "the sandbox (.wrangler/state)",
    site: "http://localhost:4331",
    start: "npm run dev:sandbox",
  },
  rehearsal: {
    dir: "data/rehearsal-d1",
    where: "the rehearsal (data/rehearsal-d1)",
    site: "http://localhost:4332",
    start: "npm run dev:rehearsal",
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
    { quantity: 1, unit: "c. à table", product: "Huile", variant: "noix" },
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

const LOCKED = "database is locked: SQLITE_BUSY";
const TABLES = [
  "products",
  "product_variants",
  "recipes",
  "recipe_ingredients",
] as const;
type Rows = Record<(typeof TABLES)[number], Record<string, unknown>[]>;

const repos: ScriptRepo[] = [];
afterAll(() => repos.forEach((repo) => repo.remove()));

/** The environment for a preload, and the ports that the script looked at. */
function redirectPorts(repo: ScriptRepo, port: number) {
  // The owner's own servers can use these ports on this machine, so the script
  // reaches `port` in their place.
  const preload = join(repo.dir, "..", "ports.mjs");
  const log = join(repo.dir, "..", "ports.log");
  writeFileSync(
    preload,
    `import { appendFileSync } from "node:fs";
     import net from "node:net";
     import { syncBuiltinESMExports } from "node:module";
     const { connect } = net;
     net.connect = (to, ...rest) => {
       if (![4321, 4331, 4332].includes(to?.port)) return connect(to, ...rest);
       appendFileSync(${JSON.stringify(log)}, to.port + "\\n");
       return connect({ ...to, port: ${port} }, ...rest);
     };
     syncBuiltinESMExports();`,
  );
  return {
    env: { NODE_OPTIONS: `--import=${pathToFileURL(preload).href}` },
    ports: () =>
      existsSync(log)
        ? [...new Set(readFileSync(log, "utf8").trim().split("\n"))].map(Number)
        : [],
  };
}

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

  /** All rows of the place. */
  function rows(place: Place) {
    const db = open(place);
    try {
      return Object.fromEntries(
        TABLES.map((table) => [
          table,
          db.prepare(`SELECT * FROM ${table} ORDER BY id`).all(),
        ]),
      ) as Rows;
    } finally {
      db.close();
    }
  }

  /** What goes wrong in the calls to a local database: see fake-wrangler.mjs. */
  function planLocal(local: object) {
    writeFileSync(join(repo.dir, PLAN_FILE), JSON.stringify({ local }));
  }

  /** Saves the recipe. By default, nothing listens on the port of the site. */
  async function save(
    recipe: unknown,
    { to = "local" as Place, port = 1 } = {},
  ) {
    write("recipe.json", recipe);
    const { env, ports } = redirectPorts(repo, port);
    const result = await repo.run(
      "recette.mjs",
      ["save", "--to", to, "recipe.json"],
      { env },
    );
    return { ...result, ports: ports() };
  }

  /** The SQL of each write so far. */
  const writes = () =>
    repo
      .calls()
      .map(({ args }) => args.at(-1)!)
      .filter((sql) => !sql.startsWith("SELECT "));

  /** The calls went only to this place, and only with these statements. */
  function expectOnly(kind: RegExp, place: Place) {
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
        expect(statement).toMatch(kind);
      }
    }
  }
  const expectOnlyReads = (place: Place) => expectOnly(/^SELECT /, place);

  return {
    repo,
    open,
    sql,
    fill,
    write,
    recette,
    rows,
    planLocal,
    save,
    writes,
    expectOnly,
    expectOnlyReads,
  };
}

/** The id that the output of a save gives. */
function savedId(output: string) {
  const id = output.match(/^Id: ([0-9a-f-]{36})$/m)?.[1];
  expect(id, output).toBeDefined();
  return id!;
}

/** One recipe more than the rows of `fill`, with its three lines. */
function expectSavedOnce(output: string, { recipes, ...rows }: Rows) {
  const id = savedId(output);
  expect(recipes.map((row) => row.id).sort()).toEqual([id, "r-crepes"].sort());
  expect(
    rows.recipe_ingredients.filter((row) => row.recipe_id === id),
  ).toHaveLength(3);
  for (const name of ["Pois cassés", "Huile", "Sel"]) {
    expect(rows.products.filter((row) => row.name === name)).toHaveLength(1);
  }
}

/** The first words of the result, its exit code, and that the file is kept. */
function expectNotSaved({
  status,
  output,
}: {
  status: number | null;
  output: string;
}) {
  expect(output).toMatch(/^Not saved:/);
  expect(output).toContain("\nThe file is kept: recipe.json\n");
  expect(status).toBe(1);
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

describe("the place of save", OPTIONS, () => {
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
2. 1 c. à table | Huile · noix (new variant)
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

describe("save", OPTIONS, () => {
  it.each<[Place, boolean]>([
    ["local", false],
    ["production", true],
    ["sandbox", false],
    ["rehearsal", true],
  ])("writes the example in %s, and only there", async (place, switched) => {
    const { fill, rows, save, writes, expectOnly } = setUp({ switched });
    for (const name of PLACE_NAMES) fill(name);
    const before = rows(place);
    const start = Date.now();

    const { status, output, ports } = await save(EXAMPLE, { to: place });

    expect(status, output).toBe(0);
    const after = rows(place);
    const id = savedId(output);
    const { where, site, start: command } = PLACES[place];
    expect(output).toBe(
      [
        "Saved",
        `Id: ${id}`,
        "Address: /recettes/soupe-aux-pois",
        `Place: ${place}, ${where}`,
        `Link: ${site}/editeur/${id}`,
        ...(command ? [`The site does not run. To start it: ${command}`] : []),
        "",
        "Created",
        "- Product: Pois cassés",
        "- Variant: Huile · noix",
        "",
      ].join("\n"),
    );
    expect(ports).toEqual(command ? [Number(new URL(site).port)] : []);

    const added = (table: keyof Rows) => {
      expect(after[table]).toEqual(expect.arrayContaining(before[table]));
      const known = before[table].map((row) => row.id);
      return after[table].filter((row) => !known.includes(row.id));
    };
    const [product, ...products] = added("products");
    expect(products).toEqual([]);
    const time = product.created_at as number;
    expect(time).toBeGreaterThanOrEqual(start);
    expect(time).toBeLessThanOrEqual(Date.now());
    const times = { created_at: time, updated_at: time };
    expect(product).toEqual({
      id: expect.any(String),
      name: "Pois cassés",
      unique_key: "pois cassés",
      name_key: "pois casses",
      position: "a2",
      legacy_tags: null,
      ...times,
    });
    const variants = added("product_variants");
    expect(variants).toEqual([
      {
        id: expect.any(String),
        product_id: "p-huile",
        name: "noix",
        unique_key: "noix",
        name_key: "noix",
        position: 2,
        ...times,
      },
    ]);
    expect(added("recipes")).toEqual([
      {
        id,
        slug: "soupe-aux-pois",
        name: "Soupe aux pois",
        name_key: "soupe aux pois",
        draft: 1,
        steps: JSON.stringify(EXAMPLE.steps),
        ...times,
      },
    ]);
    const line = {
      id: expect.any(String),
      recipe_id: id,
      quantity: null,
      unit: null,
      unit_word: null,
      product_id: null,
      variant_id: null,
      label: null,
      note: null,
    };
    expect(
      added("recipe_ingredients").sort(
        (a, b) => Number(a.position) - Number(b.position),
      ),
    ).toEqual([
      {
        ...line,
        position: 0,
        quantity: 1.5,
        unit: "cup",
        product_id: product.id,
        note: "rincés",
      },
      {
        ...line,
        position: 1,
        quantity: 1,
        unit: "tbsp",
        product_id: "p-huile",
        variant_id: variants[0].id,
      },
      { ...line, position: 2, label: "Eau" },
    ]);

    expect(writes()).toHaveLength(1);
    expectOnly(/^(SELECT|INSERT INTO) /, place);
    for (const other of PLACE_NAMES.filter((name) => name !== place)) {
      expect(rows(other)).toEqual(before);
    }
  });

  it("names no command when the site runs, and nothing that is not new", async () => {
    const { fill, save } = setUp();
    fill("sandbox");
    const server = createServer().listen(0, "127.0.0.1");
    await new Promise((done) => server.once("listening", done));
    const { port } = server.address() as AddressInfo;

    const { status, output } = await save(
      { name: "Eau salée", ingredients: [{ product: "sel" }], steps: [] },
      { to: "sandbox", port },
    );
    server.close();

    expect(status, output).toBe(0);
    expect(output).toMatch(
      /\nLink: http:\/\/localhost:4331\/editeur\/[0-9a-f-]{36}\n\nCreated: nothing\n$/,
    );
  });

  it.each([
    ["the same address", { name: "Autre nom", slug: "crepes" }],
    ["the same name", { name: "CREPES", slug: "autre-adresse" }],
  ])("refuses a recipe with %s", async (_, change) => {
    const { fill, rows, save, writes } = setUp();
    fill("local");
    const before = rows("local");

    const result = await save({ ...EXAMPLE, ...change });

    expectNotSaved(result);
    expect(result.output).toContain(
      '"Crêpes" exists already, at /recettes/crepes',
    );
    expect(result.output).toContain("Place: local, the local data (data/d1)");
    expect(writes()).toEqual([]);
    expect(rows("local")).toEqual(before);
  });

  it("refuses a file with mistakes, and does not read the database", async () => {
    const { repo, fill, save } = setUp();
    fill("local");

    const result = await save({ ...EXAMPLE, name: 1, portions: 4 });

    expectNotSaved(result);
    expect(result.output).toContain("name: must be a text\n");
    expect(result.output).toContain('the key "portions" is not known\n');
    expect(repo.calls()).toEqual([]);
  });

  it("refuses what D1 cannot store", async () => {
    const { fill, save, writes } = setUp();
    fill("local");

    const result = await save({
      ...EXAMPLE,
      steps: Array(60).fill("a".repeat(2000)),
    });

    expectNotSaved(result);
    expect(result.output).toContain("too long for D1");
    expect(writes()).toEqual([]);
  });

  it("does not say that a missing file is kept", async () => {
    const { repo, fill, recette } = setUp();
    fill("local");

    const { status, output } = await recette(
      ...["save", "--to", "local", "absent.json"],
    );

    expect(status).toBe(1);
    expect(output).toMatch(/^Not saved: Can't read the recipe file/);
    expect(output).not.toContain("kept");
    expect(repo.calls()).toEqual([]);
  });

  it("makes no database", async () => {
    const { repo, save } = setUp();

    const result = await save(EXAMPLE, { to: "sandbox" });

    expectNotSaved(result);
    expect(result.output).toContain("no database in the sandbox");
    expect(repo.calls()).toEqual([]);
    expect(existsSync(join(repo.dir, ".wrangler"))).toBe(false);
  });
});

// In a save with no trouble, the calls are: 1 reads the state, 2 writes, 3
// reads the recipe. Each new attempt has the same three.
describe("save, on a busy database", OPTIONS, () => {
  it("reads again", async () => {
    const { fill, rows, planLocal, save, writes } = setUp();
    fill("local");
    planLocal({
      fail: { 1: "before", 4: "before" },
      error: { 1: LOCKED, 4: LOCKED },
    });

    const { status, output } = await save(EXAMPLE);

    expect(status, output).toBe(0);
    expect(writes()).toHaveLength(1);
    expectSavedOnce(output, rows("local"));
  });

  it("writes again", async () => {
    const { fill, rows, planLocal, save, writes } = setUp();
    fill("local");
    planLocal({
      fail: { 2: "before", 5: "before" },
      error: { 2: LOCKED, 5: LOCKED },
    });

    const { status, output } = await save(EXAMPLE);

    expect(status, output).toBe(0);
    expect(output).toMatch(/^Saved\n/);
    expect(writes()).toHaveLength(3);
    expectSavedOnce(output, rows("local"));
  });

  it("stops after 10 seconds when no write works", async () => {
    const { open, fill, rows, save, writes } = setUp();
    fill("local");
    const before = rows("local");
    const lock = open("local");
    lock.exec("BEGIN IMMEDIATE"); // a read still works

    const start = Date.now();
    const result = await save(EXAMPLE);
    const seconds = (Date.now() - start) / 1000;
    lock.exec("ROLLBACK");
    lock.close();

    expectNotSaved(result);
    expect(result.output).toContain("database is locked");
    expect(seconds).toBeGreaterThan(8);
    expect(seconds).toBeLessThan(20);
    expect(writes().length).toBeGreaterThan(2);
    expect(rows("local")).toEqual(before);
  });

  it("writes nothing when the first read stays busy", async () => {
    const { open, fill, rows, save, writes } = setUp();
    fill("local");
    const before = rows("local");
    const lock = open("local");
    lock.exec("BEGIN EXCLUSIVE");

    const result = await save(EXAMPLE);
    lock.close();

    expectNotSaved(result);
    expect(result.output).toContain("database is locked");
    expect(writes()).toEqual([]);
    expect(rows("local")).toEqual(before);
  });

  it.each([[LOCKED], ["Network connection lost"]])(
    "sees a write that worked although it failed with: %s",
    async (error) => {
      const { fill, rows, planLocal, save, writes } = setUp();
      fill("local");
      planLocal({ fail: { 2: "after" }, error: { 2: error } });

      const { status, output } = await save(EXAMPLE);

      expect(status, output).toBe(0);
      expect(output).toMatch(/^Saved\n/);
      expect(writes()).toHaveLength(1);
      expectSavedOnce(output, rows("local"));
    },
  );

  it.each([
    ["the next read", 4, 1],
    ["the second write", 5, 2],
  ])(
    "sees a write that arrives late, before %s",
    async (_, call, writeCount) => {
      const { fill, rows, planLocal, save, writes } = setUp();
      fill("local");
      planLocal({ late: { 2: call }, error: { 2: LOCKED } });

      const { status, output } = await save(EXAMPLE);

      expect(status, output).toBe(0);
      expect(output).toMatch(/^Saved\n/);
      expect(output).toContain("- Product: Pois cassés\n");
      expect(writes()).toHaveLength(writeCount);
      expectSavedOnce(output, rows("local"));
    },
  );
});

describe("save, when a call fails", OPTIONS, () => {
  it("writes nothing when the first read fails", async () => {
    const { fill, rows, planLocal, save, writes } = setUp();
    fill("local");
    const before = rows("local");
    planLocal({ fail: { 1: "before" }, error: { 1: "made-up cause" } });

    const result = await save(EXAMPLE);

    expectNotSaved(result);
    expect(result.output).toContain("made-up cause");
    expect(writes()).toEqual([]);
    expect(rows("local")).toEqual(before);
  });

  // The recipe is not there after the first write. That write then arrives
  // late, and nobody can see it.
  it.each([
    ["fails", "made-up cause", 1],
    ["stays busy", LOCKED, 60],
  ])(
    "does not know the result when the read of a new attempt %s",
    async (_, error, count) => {
      const { fill, rows, planLocal, save, writes } = setUp();
      fill("local");
      const calls = Array.from({ length: count }, (_, index) => index + 4);
      planLocal({
        late: { 2: 4 },
        fail: Object.fromEntries(calls.map((call) => [call, "before"])),
        error: {
          2: LOCKED,
          ...Object.fromEntries(calls.map((call) => [call, error])),
        },
      });

      const { status, output } = await save(EXAMPLE);

      expect(output).toMatch(/^Not known\n/);
      expect(output).toContain(`\nPlace: local, ${PLACES.local.where}\n`);
      expect(output).toContain(error);
      expect(output).toContain("Run check later. Do not save again before.\n");
      expect(status).toBe(2);
      expect(writes()).toHaveLength(1);
      expectSavedOnce(output, rows("local"));
    },
  );

  it("does not write again after another error, and shows it safely", async () => {
    const { fill, rows, planLocal, save, writes } = setUp();
    fill("local");
    const before = rows("local");
    planLocal({
      fail: { 2: "before" },
      error: { 2: "made-up \u009b31m cause" },
    });

    const result = await save(EXAMPLE);

    expectNotSaved(result);
    expect(result.output).toContain("made-up \\u009b31m cause");
    expect(writes()).toHaveLength(1);
    expect(rows("local")).toEqual(before);
  });

  it("believes the read, and not a write that reported no error", async () => {
    const { fill, planLocal, save, writes } = setUp();
    fill("local");
    planLocal({
      before: { 3: "DELETE FROM recipes WHERE slug = 'soupe-aux-pois'" },
    });

    const result = await save(EXAMPLE);

    expectNotSaved(result);
    expect(result.output).toContain("reported no error");
    expect(writes()).toHaveLength(1);
  });

  it.each<[Place, boolean]>([
    ["local", false],
    ["production", true],
  ])("does not know the result in %s", async (place, switched) => {
    const { repo, fill, rows, save, writes } = setUp({ switched });
    fill(place);
    const plan = { fail: { 3: "before" }, error: { 3: "made-up cause" } };
    writeFileSync(
      join(repo.dir, PLAN_FILE),
      JSON.stringify(place === "local" ? { local: plan } : plan),
    );

    const { status, output } = await save(EXAMPLE, { to: place });

    expect(output).toMatch(/^Not known\n/);
    expect(output).toContain(`\nPlace: ${place}, ${PLACES[place].where}\n`);
    expect(output).toContain("made-up cause");
    expect(output).toContain("Run check later. Do not save again before.\n");
    expect(status).toBe(2);
    expect(writes()).toHaveLength(1);
    expectSavedOnce(output, rows(place));
  });

  it("reads for 10 seconds before it does not know the result", async () => {
    const { repo, fill, planLocal, save, writes } = setUp();
    fill("local");
    const calls = Array.from({ length: 60 }, (_, index) => index + 3);
    planLocal({
      fail: Object.fromEntries(calls.map((call) => [call, "before"])),
      error: Object.fromEntries(calls.map((call) => [call, LOCKED])),
    });

    const start = Date.now();
    const { status, output } = await save(EXAMPLE);

    expect(Date.now() - start).toBeGreaterThan(8000);
    expect(output).toMatch(/^Not known\n/);
    expect(status).toBe(2);
    expect(writes()).toHaveLength(1);
    expect(repo.calls().length).toBeGreaterThan(4);
  });

  it("names the fields that are different", async () => {
    const { fill, sql, save, writes } = setUp();
    fill("local");
    sql(
      "local",
      `CREATE TRIGGER autre AFTER INSERT ON recipe_ingredients
       WHEN NEW.position = 0
       BEGIN UPDATE recipe_ingredients SET note = 'autre' WHERE id = NEW.id; END`,
    );

    const { status, output } = await save(EXAMPLE);

    expect(output).toMatch(
      /^Saved, but different\nDifferent: ingredients\[1\]\.note\nId: /,
    );
    expect(output).toContain(`/editeur/${savedId(output)}\n`);
    expect(output).toContain("- Product: Pois cassés\n");
    expect(status).toBe(2);
    expect(writes()).toHaveLength(1);
  });
});

describe("save, when the database changes after the read", OPTIONS, () => {
  const product = (id: string, name: string, position: string) =>
    `INSERT INTO products (id, name, unique_key, name_key, position, created_at, updated_at)
     VALUES ('${id}', '${name}', '${name.toLowerCase()}', '${id}', '${position}', 1, 1)`;

  it("names the recipe that took the address", async () => {
    const { fill, rows, planLocal, save, writes } = setUp();
    fill("local");
    planLocal({
      before: {
        2: `INSERT INTO recipes (id, slug, name, name_key, created_at, updated_at)
            VALUES ('r-autre', 'soupe-aux-pois', 'Autre soupe', 'autre soupe', 1, 1)`,
      },
    });

    const result = await save(EXAMPLE);

    expectNotSaved(result);
    expect(result.output).toContain('"Autre soupe" exists already');
    expect(writes()).toHaveLength(1);
    expect(rows("local").products).toHaveLength(2);
  });

  it("puts a new product after one that took its position", async () => {
    const { fill, rows, planLocal, save, writes } = setUp();
    fill("local");
    planLocal({ before: { 2: product("p-riz", "Riz", "a2") } });

    const { status, output } = await save(EXAMPLE);

    expect(status, output).toBe(0);
    expect(writes()).toHaveLength(2);
    expectSavedOnce(output, rows("local"));
    expect(
      rows("local").products.find((row) => row.name === "Pois cassés"),
    ).toMatchObject({ position: "a3" });
  });

  it("uses a product that took the name", async () => {
    const { fill, rows, planLocal, save, writes } = setUp();
    fill("local");
    planLocal({ before: { 2: product("p-pois", "Pois cassés", "a5") } });

    const { status, output } = await save(EXAMPLE);

    expect(status, output).toBe(0);
    expect(output).toContain("\nCreated\n- Variant: Huile · noix\n");
    expect(writes()).toHaveLength(2);
    expectSavedOnce(output, rows("local"));
    expect(
      rows("local").recipe_ingredients.map((row) => row.product_id),
    ).toContain("p-pois");
  });

  it("names a product that is gone", async () => {
    const { fill, rows, planLocal, save, writes } = setUp();
    fill("local");
    planLocal({ before: { 2: "DELETE FROM products WHERE id = 'p-sel'" } });

    const result = await save({
      ...EXAMPLE,
      ingredients: [...EXAMPLE.ingredients, { product: "Sel" }],
    });

    expectNotSaved(result);
    expect(result.output).toContain('"Sel" is not in the catalog');
    expect(writes()).toHaveLength(1);
    expect(rows("local").recipes).toHaveLength(1);
  });

  it("stops after 3 writes", async () => {
    const { repo, fill, rows, planLocal, save, writes } = setUp();
    fill("local");
    planLocal({
      before: {
        2: product("p-riz", "Riz", "a2"),
        5: product("p-mais", "Maïs", "a3"),
        8: product("p-orge", "Orge", "a4"),
      },
    });

    const result = await save(EXAMPLE);

    expectNotSaved(result);
    expect(result.output).toContain("products.position");
    expect(writes()).toHaveLength(3);
    expect(repo.calls()).toHaveLength(9);
    expect(rows("local").recipes).toHaveLength(1);
    expect(rows("local").products).toHaveLength(5);
  });
});

// Only the sandbox of a temp folder: such a repo must never send --remote.
describe("save with the real Wrangler", OPTIONS, () => {
  const lib = (name: string) =>
    JSON.stringify(pathToFileURL(resolve("scripts/lib", name)).href);

  async function setUpReal() {
    const repo = makeScriptRepo({ realNodeModules: true });
    repos.push(repo);
    for (const path of [
      "wrangler.jsonc",
      "migrations",
      "scripts/recette.mjs",
      "scripts/db-push.mjs",
    ]) {
      repo.copy(path);
    }

    /** Runs code that can use `query` and `target`, and gives its `result`. */
    async function run(code: string) {
      const { status, output } = await repo.evaluate(
        `import { migrateLocal, query } from ${lib("wrangler.mjs")};
         import { resolveRecipe, readRecipeFile, saveStatements } from ${lib("recipe-file.mjs")};
         const target = { local: ".wrangler/state" };
         let result = null;
         ${code}
         console.log("RESULT" + JSON.stringify(result));`,
      );
      expect(status, output).toBe(0);
      return JSON.parse(output.split("RESULT")[1]);
    }
    const readAll = () =>
      run(
        `result = query(target, ${JSON.stringify(TABLES.map((table) => `SELECT * FROM ${table} ORDER BY id`))});`,
      ) as Promise<Record<string, unknown>[][]>;

    await run(`result = migrateLocal(".wrangler/state");
      query(target, ${JSON.stringify(
        ROWS.split(";")
          .map((one) => one.trim())
          .filter((one) => one !== ""),
      )});`);
    return { repo, run, readAll };
  }

  it("saves a recipe that can be read", async () => {
    const { repo, readAll } = await setUpReal();
    writeFileSync(join(repo.dir, "recipe.json"), JSON.stringify(EXAMPLE));

    const { status, output } = await repo.run(
      "recette.mjs",
      ["save", "--to", "sandbox", "recipe.json"],
      { env: redirectPorts(repo, 1).env },
    );

    expect(status, output).toBe(0);
    expect(output).toMatch(/^Saved\n/);
    const [products, variants, recipes, lines] = await readAll();
    expectSavedOnce(output, {
      products,
      product_variants: variants,
      recipes,
      recipe_ingredients: lines,
    });
    expect(variants).toHaveLength(3);
  }, 60_000);

  it("leaves no row of a batch that fails", async () => {
    const { run, readAll } = await setUpReal();
    const before = await readAll();

    const error = await run(
      `const { file } = readRecipeFile(${JSON.stringify(EXAMPLE)});
       const state = { products: [{ id: "p-huile", name: "Huile", position: "a1", variants: [] }], recipes: [] };
       const { plan } = resolveRecipe(file, state);
       Object.assign(plan.recipe.lines.at(-1), { productId: "p-absent", label: null });
       try { query(target, saveStatements(plan, state, { id: "r-neuf", now: 1 })); }
       catch (error) { result = error.message; }`,
    );

    expect(error).toContain("FOREIGN KEY constraint failed");
    expect(await readAll()).toEqual(before);
  }, 60_000);
});
