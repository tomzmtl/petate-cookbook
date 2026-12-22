import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { makeScriptRepo, type ScriptRepo } from "../support/script-repo";

// Runs the real script with a fake Wrangler, which records its arguments.
let repo: ScriptRepo;

beforeEach(() => {
  repo = makeScriptRepo();
  repo.fake("wrangler");
});

afterEach(() => repo.remove());

function migrateArgs(dir: string) {
  return ["d1", "migrations", "apply", "DB", "--local", "--persist-to", dir];
}

describe("db-migrate.mjs", () => {
  it.each(["local", "sandbox"])("is what npm run db:migrate:%s runs", (to) => {
    const { scripts } = JSON.parse(readFileSync("package.json", "utf8"));

    expect(scripts[`db:migrate:${to}`]).toBe(
      `node scripts/db-migrate.mjs ${to}`,
    );
  });

  it("local migrates the real data on main", async () => {
    const result = await repo.run("db-migrate.mjs", ["local"]);

    expect(result.status, result.output).toBe(0);
    expect(repo.calls().map((call) => call.args)).toEqual([
      migrateArgs("data/d1"),
    ]);
  });

  it("local refuses on another branch", async () => {
    repo.git("switch", "-q", "-c", "autre");

    const result = await repo.run("db-migrate.mjs", ["local"]);

    expect(result.status).toBe(1);
    expect(result.output).toContain("npm run db:migrate:sandbox");
    expect(repo.calls()).toEqual([]);
  });

  it("local refuses on a detached HEAD, even at main's commit", async () => {
    repo.git("commit", "-q", "--allow-empty", "-m", "Premier");
    repo.git("switch", "-q", "--detach");

    const result = await repo.run("db-migrate.mjs", ["local"]);

    expect(result.status).toBe(1);
    expect(result.output).toContain("npm run db:migrate:sandbox");
    expect(repo.calls()).toEqual([]);
  });

  it("sandbox migrates the test data on any branch", async () => {
    repo.git("switch", "-q", "-c", "autre");

    const result = await repo.run("db-migrate.mjs", ["sandbox"]);

    expect(result.status, result.output).toBe(0);
    expect(repo.calls().map((call) => call.args)).toEqual([
      migrateArgs(".wrangler/state"),
    ]);
  });

  it("exits with Wrangler's code", async () => {
    repo.fake("wrangler", "process.exit(3);");

    expect((await repo.run("db-migrate.mjs", ["sandbox"])).status).toBe(3);
  });

  it.each([[["prod"]], [[]]])("refuses the target %j", async (args) => {
    const result = await repo.run("db-migrate.mjs", args);

    expect(result.status).toBe(1);
    expect(result.output).toContain("Usage");
    expect(repo.calls()).toEqual([]);
  });
});

describe("lib/wrangler.mjs", () => {
  const LIB = pathToFileURL(resolve("scripts/lib/wrangler.mjs")).href;

  function query(target: string, statements: string[]) {
    return repo.evaluate(
      `import { query } from "${LIB}";
       console.log(JSON.stringify(query(${target}, ${JSON.stringify(statements)})));`,
    );
  }

  it("query returns the rows of each statement", async () => {
    repo.fake(
      "wrangler",
      `console.log(JSON.stringify([
         { results: [{ a: 1 }], success: true, meta: {} },
         { results: [], success: true, meta: {} },
       ]));`,
    );

    const result = await query('{ local: "data/d1" }', [
      "SELECT 1",
      "SELECT 2",
    ]);

    expect(result.status, result.output).toBe(0);
    expect(JSON.parse(result.output)).toEqual([[{ a: 1 }], []]);
    expect(repo.calls()[0].args).toEqual([
      ...["d1", "execute", "DB", "--local", "--persist-to", "data/d1"],
      ...["--json", "--yes", "--command", "SELECT 1; SELECT 2"],
    ]);
  });

  it("query reads production with --remote", async () => {
    repo.fake("wrangler", `console.log('[{"results":[],"success":true}]');`);

    await query('"remote"', ["SELECT 1"]);

    expect(repo.calls()[0].args).toEqual([
      ...["d1", "execute", "DB", "--remote"],
      ...["--json", "--yes", "--command", "SELECT 1"],
    ]);
  });

  it.each([
    ["Wrangler fails", `console.log("raison"); process.exit(1);`],
    ["the output isn't JSON", `console.log("raison");`],
    [
      "a result is missing",
      `console.log('[{"results":["raison"],"success":true}]');`,
    ],
    [
      "a statement failed",
      `console.log('[{"results":[],"success":true},{"error":"raison","success":false}]');`,
    ],
  ])("query throws with Wrangler's output when %s", async (_, body) => {
    repo.fake("wrangler", body);

    const result = await query('"remote"', ["SELECT 1", "SELECT 2"]);

    expect(result.status).toBe(1);
    expect(result.output).toContain("raison");
  });

  it("executeFile runs a file, and says if that worked", async () => {
    const run = () =>
      repo.evaluate(
        `import { executeFile } from "${LIB}";
         console.log(executeFile({ local: "data/d1" }, "a.sql"));`,
      );

    expect((await run()).output).toBe("true\n");
    repo.fake("wrangler", "process.exit(1);");
    expect((await run()).output).toBe("false\n");
    expect(repo.calls()[0].args).toEqual([
      ...["d1", "execute", "DB", "--local", "--persist-to", "data/d1"],
      ...["--yes", "--file", "a.sql"],
    ]);
  });
});

describe("with the real Wrangler", () => {
  it("migrates, writes and reads the folder it's given, and no other", async () => {
    repo.remove();
    repo = makeScriptRepo({ realNodeModules: true });
    for (const file of ["wrangler.jsonc", "migrations"]) {
      repo.copy(file);
    }
    writeFileSync(
      join(repo.dir, "a.sql"),
      "INSERT INTO meta (key, value) VALUES ('essai', 'l''été');\n",
    );

    const migrated = await repo.run("db-migrate.mjs", ["local"]);
    expect(migrated.status, migrated.output).toBe(0);
    const result = await repo.evaluate(
      `import { hasDatabase, REAL, SANDBOX } from "${pathToFileURL(resolve("scripts/lib/local-db.mjs")).href}";
       import { executeFile, query } from "${pathToFileURL(resolve("scripts/lib/wrangler.mjs")).href}";
       const before = hasDatabase(REAL);
       executeFile({ local: REAL }, "a.sql");
       console.log("RESULT" + JSON.stringify([
         before,
         hasDatabase(SANDBOX),
         query({ local: REAL }, ["SELECT value FROM meta WHERE key = 'essai'", "SELECT 1 AS un"]),
       ]));`,
    );

    expect(result.status, result.output).toBe(0);
    expect(JSON.parse(result.output.split("RESULT")[1])).toEqual([
      true,
      false,
      [[{ value: "l'été" }], [{ un: 1 }]],
    ]);
    expect(existsSync(join(repo.dir, ".wrangler/state"))).toBe(false);
  }, 60_000);
});
