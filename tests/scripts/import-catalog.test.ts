import {
  cpSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import { createServer, type AddressInfo, type Server } from "node:net";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
} from "vitest";
import {
  PRODUCTS,
  STORE_ORDER,
  ZONES,
  product,
  scan,
} from "../support/apisserie-fixture";
import { makeScriptRepo, type ScriptRepo } from "../support/script-repo";

// Every item here is made up. The first part runs the real script with a fake
// Wrangler and a fake Astro; the second one with the real programs, on
// databases in a temp folder.
const NEWEST = "data/apisserie/2026-12-22";
const NO_SERVER = '{"message":"No dev server is running.","level":"info"}';
const lib = (name: string) => pathToFileURL(resolve("scripts/lib", name)).href;

const servers: Server[] = [];
afterEach(async () => {
  for (const server of servers.splice(0)) await close(server);
});

function listen(host: string): Promise<number> {
  return new Promise((done, failed) => {
    const server = createServer();
    server.on("error", failed);
    server.listen(0, host, () => {
      servers.push(server);
      done((server.address() as AddressInfo).port);
    });
  });
}

function close(server: Server) {
  return new Promise((done) => server.close(done));
}

function saveSnapshot(
  repo: ScriptRepo,
  folder: string,
  products: unknown = PRODUCTS,
  zones: unknown = ZONES,
) {
  mkdirSync(join(repo.dir, folder), { recursive: true });
  for (const [file, content] of Object.entries({ products, zones })) {
    writeFileSync(
      join(repo.dir, folder, `${file}.json`),
      JSON.stringify(content),
    );
  }
}

/**
 * Runs the script. A real rehearsal server can use port 4332 on this machine,
 * so the script reaches `rehearsalPort` in its place: by default port 1, where
 * nothing listens.
 */
async function importCatalog(
  repo: ScriptRepo,
  args: string[] = [],
  rehearsalPort = 1,
) {
  const preload = join(repo.dir, "..", "port.mjs");
  writeFileSync(
    preload,
    `import net from "node:net";
     import { syncBuiltinESMExports } from "node:module";
     const { connect } = net;
     net.connect = (to, ...rest) =>
       connect(to?.port === 4332 ? { ...to, port: ${rehearsalPort} } : to, ...rest);
     syncBuiltinESMExports();`,
  );
  return repo.run("import-catalog.mjs", args, {
    env: {
      NODE_OPTIONS: `--import=${pathToFileURL(preload).href}`,
      ASTRO_TELEMETRY_DISABLED: "1",
    },
  });
}

/** The files and folders in data/, without the snapshots. */
function dataFiles(repo: ScriptRepo) {
  return readdirSync(join(repo.dir, "data"))
    .filter((name) => name !== "apisserie")
    .sort();
}

describe("import-catalog.mjs, before it changes anything", () => {
  let repo: ScriptRepo;

  beforeEach(() => {
    repo = makeScriptRepo();
    repo.fake("wrangler");
    repo.fake("astro", `console.log(${JSON.stringify(NO_SERVER)});`);
    saveSnapshot(repo, NEWEST);
  });
  afterEach(() => repo.remove());

  /** Nothing ran in Wrangler, and nothing new is in data/. */
  function expectNothingDone(existing: string[] = []) {
    expect(repo.calls("wrangler")).toEqual([]);
    expect(dataFiles(repo)).toEqual(existing);
  }

  it("is what npm run import:catalog runs", () => {
    const { scripts } = JSON.parse(readFileSync("package.json", "utf8"));

    expect(scripts["import:catalog"]).toBe("node scripts/import-catalog.mjs");
  });

  it.each([
    ["an unknown flag", ["--force"]],
    ["the two flags together", ["--rehearse", "--replace"]],
    ["two folders", [NEWEST, NEWEST]],
  ])("refuses %s", async (_, args) => {
    const result = await importCatalog(repo, args);

    expect(result.status).toBe(1);
    expect(result.output).toContain("Usage");
    expectNothingDone();
  });

  it.each([[[]], [["--replace"]]])(
    "refuses the real import on another branch, with %j",
    async (args) => {
      repo.git("switch", "-q", "-c", "autre");

      const result = await importCatalog(repo, args);

      expect(result.status).toBe(1);
      expect(result.output).toContain("main");
      expect(result.output).toContain("--rehearse");
      expectNothingDone();
    },
  );

  it("names import:snapshot when there is no whole snapshot", async () => {
    const empty = makeScriptRepo();
    try {
      // One without zones.json, and one whose name isn't a date.
      mkdirSync(join(empty.dir, "data/apisserie/2026-12-23"), {
        recursive: true,
      });
      writeFileSync(
        join(empty.dir, "data/apisserie/2026-12-23/products.json"),
        "{}",
      );
      saveSnapshot(empty, "data/apisserie/essai");

      const result = await importCatalog(empty, ["--rehearse"]);

      expect(result.status).toBe(1);
      expect(result.output).toContain("npm run import:snapshot");
      expect(dataFiles(empty)).toEqual([]);
    } finally {
      empty.remove();
    }
  });

  it("refuses a folder that isn't a snapshot", async () => {
    const result = await importCatalog(repo, ["data/apisserie/1999-01-01"]);

    expect(result.status).toBe(1);
    expect(result.output).toContain("data/apisserie/1999-01-01");
    expectNothingDone();
  });

  it("refuses a file that isn't JSON, without showing its text", async () => {
    writeFileSync(join(repo.dir, NEWEST, "zones.json"), "Rayon secret");

    const result = await importCatalog(repo);

    expect(result.status).toBe(1);
    expect(result.output).toContain(`${NEWEST}/zones.json`);
    expect(result.output).not.toContain("secret");
    expectNothingDone();
  });

  it.each([[[]], [["--rehearse"]]])(
    "shows all problems of the newest snapshot, with %j",
    async (args) => {
      mkdirSync(join(repo.dir, "data/rehearsal-d1"));
      writeFileSync(join(repo.dir, "data/rehearsal-d1/avant"), "");
      saveSnapshot(repo, "data/apisserie/2026-12-21");
      saveSnapshot(
        repo,
        NEWEST,
        scan([product("p-vide", " "), product("p-long", "a".repeat(81))]),
        scan([{ id: { S: "z-sans-ordre" } }]),
      );

      const result = await importCatalog(repo, args);

      expect(result.status).toBe(1);
      expect(result.output).toContain(NEWEST);
      for (const id of ["p-vide", "p-long", "z-sans-ordre"]) {
        expect(result.output).toContain(id);
      }
      expectNothingDone(["rehearsal-d1"]);
      expect(existsSync(join(repo.dir, "data/rehearsal-d1/avant"))).toBe(true);
    },
  );

  it.each([[[]], [["--replace"]], [["--rehearse"]]])(
    "stops on a snapshot with no product, with %j",
    async (args) => {
      for (const dir of ["d1", "rehearsal-d1"]) {
        mkdirSync(join(repo.dir, "data", dir));
        writeFileSync(join(repo.dir, "data", dir, "avant"), "");
      }
      saveSnapshot(repo, NEWEST, scan([]));

      const result = await importCatalog(repo, args);

      expect(result.status).toBe(1);
      expect(result.output).toContain("no product");
      expectNothingDone(["d1", "rehearsal-d1"]);
      for (const dir of ["d1", "rehearsal-d1"]) {
        expect(existsSync(join(repo.dir, "data", dir, "avant"))).toBe(true);
      }
    },
  );

  it.each([
    ["a NUL character", "Produit\0"],
    ["text that Wrangler changes", "BEGIN TRANSACTION"],
  ])("stops on a name with %s", async (_, name) => {
    saveSnapshot(repo, NEWEST, scan([product("p1", name)]));

    const result = await importCatalog(repo, ["--rehearse"]);

    expect(result.status).toBe(1);
    expect(result.output).toMatch(/NUL|BEGIN TRANSACTION/);
    expectNothingDone();
  });

  it("refuses the real import while a dev server runs", async () => {
    repo.fake(
      "astro",
      `console.log('{"message":"Dev server running at http://localhost:4399/ (pid 1)"}');`,
    );

    for (const args of [[], ["--replace"]]) {
      const result = await importCatalog(repo, args);

      expect(result.status).toBe(1);
      expect(result.output).toContain("http://localhost:4399/");
      expect(result.output).toContain("npx astro dev stop");
    }
    expect(repo.calls("astro")[0].args).toEqual(["dev", "status"]);
    expectNothingDone();
  });

  it("refuses the real import when it can't tell if a server runs", async () => {
    repo.fake("astro", `console.log("something new");`);

    const result = await importCatalog(repo);

    expect(result.status).toBe(1);
    expect(result.output).toContain("something new");
    expectNothingDone();
  });

  it.each(["127.0.0.1", "::1"])(
    "refuses a rehearsal while something listens on port 4332 of %s",
    async (host) => {
      mkdirSync(join(repo.dir, "data/rehearsal-d1"));

      const result = await importCatalog(
        repo,
        ["--rehearse"],
        await listen(host),
      );

      expect(result.status).toBe(1);
      expect(result.output).toContain("4332");
      expect(result.output).toMatch(/stop/i);
      expectNothingDone(["rehearsal-d1"]);
    },
  );
});

// Each test has a folder of its own, so they run side by side: each Wrangler
// call takes about a second.
describe.concurrent("import-catalog.mjs with the real Wrangler", () => {
  /** On main, with the fixture imported. Each test copies its data/. */
  let imported: ScriptRepo;
  let first: { status: number | null; output: string };
  const copies: ScriptRepo[] = [];

  function makeRepo() {
    const made = makeScriptRepo({ realNodeModules: true });
    for (const file of ["wrangler.jsonc", "migrations"]) made.copy(file);
    return made;
  }

  /** The ids in the store order, the counts and the fingerprint. */
  async function read(from: ScriptRepo, dir: string) {
    const { status, output } = await from.evaluate(
      `import { query } from "${lib("wrangler.mjs")}";
       import { fingerprint, readRows, readSchema } from "${lib("db-state.mjs")}";
       const run = (s) => query({ local: ${JSON.stringify(dir)} }, s);
       const schema = await readSchema(run);
       const { rows } = await readRows(run, schema);
       const state = await fingerprint(schema, rows);
       console.log("RESULT" + JSON.stringify({
         products: rows.products.toSorted((a, b) => a.position < b.position ? -1 : 1).map((p) => p.id),
         variants: rows.product_variants.length,
         entries: rows.list_entries.length,
         fingerprint: state.fingerprint,
       }));`,
    );
    expect(status, output).toBe(0);
    return JSON.parse(output.split("RESULT")[1]) as {
      products: string[];
      variants: number;
      entries: number;
      fingerprint: string;
    };
  }

  async function executeFile(from: ScriptRepo, dir: string, file: string) {
    const { output } = await from.evaluate(
      `import { executeFile } from "${lib("wrangler.mjs")}";
       console.log("RESULT" + executeFile({ local: "${dir}" }, "${file}"));`,
    );
    return output.split("RESULT")[1].trim() === "true";
  }

  beforeAll(async () => {
    imported = makeRepo();
    saveSnapshot(imported, "data/apisserie/2026-12-21", scan([]), scan([]));
    saveSnapshot(imported, NEWEST);
    // `npm run dev` without a database makes one like this, with no tables.
    const made = await imported.evaluate(
      `import { query } from "${lib("wrangler.mjs")}";
       query({ local: "data/d1" }, ["SELECT 1"]);`,
    );
    expect(made.status, made.output).toBe(0);
    first = await importCatalog(imported);
  }, 60_000);
  afterAll(() => {
    for (const made of [imported, ...copies]) made.remove();
  });

  function copyImported() {
    const repo = makeRepo();
    copies.push(repo);
    cpSync(join(imported.dir, "data"), join(repo.dir, "data"), {
      recursive: true,
    });
    return repo;
  }

  it("imports the newest snapshot, also into a database with no tables", async () => {
    expect(first.status, first.output).toBe(0);
    expect(await read(imported, "data/d1")).toMatchObject({
      products: STORE_ORDER,
      variants: 4,
      entries: 3,
    });

    const report = readFileSync(
      join(imported.dir, "data/catalog-import.report.txt"),
      "utf8",
    );
    expect(report).toContain("7 products, 4 variants, 3 list entries");
    for (const text of [
      report,
      NEWEST,
      "data/catalog-import.sql",
      "data/catalog-import.report.txt",
    ]) {
      expect(first.output).toContain(text);
    }
    expect(dataFiles(imported)).toEqual([
      "catalog-import.report.txt",
      "catalog-import.sql",
      "d1",
    ]);
  }, 60_000);

  it("refuses a second import, and changes nothing", async () => {
    const repo = copyImported();
    const before = await read(repo, "data/d1");
    writeFileSync(join(repo.dir, "data/catalog-import.sql"), "avant");

    const result = await importCatalog(repo);

    expect(result.status).toBe(1);
    expect(result.output).toContain("7 products");
    expect(result.output).toContain("--replace");
    expect(await read(repo, "data/d1")).toEqual(before);
    expect(
      readFileSync(join(repo.dir, "data/catalog-import.sql"), "utf8"),
    ).toBe("avant");
  }, 60_000);

  it("replaces the catalog, with a backup that brings it back", async () => {
    const repo = copyImported();
    const before = await read(repo, "data/d1");
    saveSnapshot(repo, "autre", scan([product("p-neuf", "Produit neuf")]));

    const result = await importCatalog(repo, ["--replace", "autre"]);

    expect(result.status, result.output).toBe(0);
    expect(await read(repo, "data/d1")).toMatchObject({
      products: ["p-neuf"],
      variants: 0,
      entries: 0,
    });
    const [backup, ...others] = readdirSync(join(repo.dir, "data/backup"));
    expect(others).toEqual([]);
    expect(backup).toMatch(/^\d{4}-\d{2}-\d{2}-\d{6}\.sql$/);
    expect(result.output).toContain(`data/backup/${backup}`);

    expect(await executeFile(repo, "data/d1", `data/backup/${backup}`)).toBe(
      true,
    );
    expect(await read(repo, "data/d1")).toEqual(before);
  }, 60_000);

  it("doesn't replace the catalog when the backup fails", async () => {
    const repo = copyImported();
    const before = await read(repo, "data/d1");
    writeFileSync(join(repo.dir, "data/backup"), "not a folder");

    const result = await importCatalog(repo, ["--replace"]);

    expect(result.status).toBe(1);
    expect(result.output).toContain("data/backup");
    expect(await read(repo, "data/d1")).toEqual(before);
  }, 60_000);

  it("changes nothing when a statement of the file fails", async () => {
    const repo = copyImported();
    const before = await read(repo, "data/d1");
    writeFileSync(
      join(repo.dir, "broken.sql"),
      "DELETE FROM products;\nINSERT INTO nowhere VALUES (1);\n",
    );

    expect(await executeFile(repo, "data/d1", "broken.sql")).toBe(false);

    expect(await read(repo, "data/d1")).toEqual(before);
  }, 60_000);

  it("exits with 1 when Wrangler refuses the import", async () => {
    const repo = copyImported();
    // A later migration that this import doesn't satisfy.
    writeFileSync(
      join(repo.dir, "migrations/9999_essai.sql"),
      "CREATE TRIGGER essai BEFORE INSERT ON products BEGIN SELECT RAISE(ABORT, 'refus'); END;\n",
    );
    const before = await read(repo, "data/d1");

    const result = await importCatalog(repo, ["--replace"]);

    expect(result.status).toBe(1);
    expect(result.output).toContain("one batch");
    expect(await read(repo, "data/d1")).toEqual(before);
  }, 60_000);

  it("rehearses on any branch, in a new database, and leaves the real one", async () => {
    const repo = copyImported();
    repo.git("switch", "-q", "-c", "autre");
    const before = await read(repo, "data/d1");
    const realReport = join(repo.dir, "data/catalog-import.report.txt");
    writeFileSync(realReport, "avant");
    mkdirSync(join(repo.dir, "data/rehearsal-d1"));
    writeFileSync(join(repo.dir, "data/rehearsal-d1/avant"), "");

    // Twice: the second one replaces the database of the first.
    for (let time = 1; time <= 2; time++) {
      const result = await importCatalog(repo, ["--rehearse"]);
      expect(result.status, result.output).toBe(0);
      expect(result.output).toContain("npm run dev:rehearsal");
      expect(result.output).toContain("data/rehearsal-import.report.txt");
    }

    expect(existsSync(join(repo.dir, "data/rehearsal-d1/avant"))).toBe(false);
    expect((await read(repo, "data/rehearsal-d1")).products).toEqual(
      STORE_ORDER,
    );
    expect(await read(repo, "data/d1")).toEqual(before);
    expect(readFileSync(realReport, "utf8")).toBe("avant");
    expect(dataFiles(repo)).toEqual([
      "catalog-import.report.txt",
      "catalog-import.sql",
      "d1",
      "rehearsal-d1",
      "rehearsal-import.report.txt",
      "rehearsal-import.sql",
    ]);
  }, 60_000);
});
