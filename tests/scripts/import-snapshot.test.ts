import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { makeScriptRepo, type ScriptRepo } from "../support/script-repo";

// Runs the real script with a fake `aws` on PATH, which records its arguments.
// Every item here is made up; nothing reaches AWS.
const PRODUCTS =
  '{\n    "Items": [ {"id": {"S": "p1"}, "name": {"S": "Produit É "}},\n  {"id": {"S": "p2"}} ],\n    "Count": 2\n}\n';
const ZONES = '{"Items":[{"id":{"S":"z1"}}],"Count":1}';

let repo: ScriptRepo;

beforeEach(() => {
  repo = makeScriptRepo();
  fakeAws(answer(PRODUCTS), answer(ZONES));
});

afterEach(() => repo.remove());

/** What `aws` does for each of the two tables, as JavaScript. */
function fakeAws(products: string, zones: string) {
  repo.fakeOnPath(
    "aws",
    `if (args.includes("productTable-staging")) { ${products} }
     else if (args.includes("zoneTable-staging")) { ${zones} }
     else process.exit(9);`,
  );
}

function answer(output: string) {
  return `process.stdout.write(${JSON.stringify(output)});`;
}

/** Today in local time, as the script names its folder. */
function today() {
  const now = new Date();
  const two = (n: number) => String(n).padStart(2, "0");
  return `${now.getFullYear()}-${two(now.getMonth() + 1)}-${two(now.getDate())}`;
}

function folder() {
  return join(repo.dir, "data/apisserie", today());
}

function read(file: string) {
  return readFileSync(join(folder(), file), "utf8");
}

describe("import-snapshot.mjs", () => {
  it("is what npm run import:snapshot runs", () => {
    const { scripts } = JSON.parse(readFileSync("package.json", "utf8"));

    expect(scripts["import:snapshot"]).toBe("node scripts/import-snapshot.mjs");
  });

  it("makes exactly two calls, each a scan of one table", async () => {
    await repo.run("import-snapshot.mjs");

    const scan = (table: string) => [
      ...["dynamodb", "scan", "--table-name", table, "--region", "us-east-1"],
      ...["--output", "json", "--no-cli-pager"],
    ];
    expect(repo.calls().map((call) => call.args)).toEqual([
      scan("productTable-staging"),
      scan("zoneTable-staging"),
    ]);
  });

  it("saves both outputs byte for byte, and prints the counts but no name", async () => {
    const result = await repo.run("import-snapshot.mjs");

    expect(result.status, result.output).toBe(0);
    expect(readdirSync(folder()).sort()).toEqual([
      "products.json",
      "zones.json",
    ]);
    expect(read("products.json")).toBe(PRODUCTS);
    expect(read("zones.json")).toBe(ZONES);
    expect(result.output).toContain(`data/apisserie/${today()}`);
    expect(result.output).toContain("2 products");
    expect(result.output).toContain("1 zones");
    expect(result.output).not.toContain("Produit");
  });

  it("replaces the files of an earlier run on the same day", async () => {
    await repo.run("import-snapshot.mjs");
    const newer = '{"Items":[]}';
    fakeAws(answer(newer), answer(ZONES));

    const result = await repo.run("import-snapshot.mjs");

    expect(result.status, result.output).toBe(0);
    expect(read("products.json")).toBe(newer);
    expect(readdirSync(folder())).toHaveLength(2);
  });

  describe.each([
    ["the second read fails", `console.error("raison"); process.exit(255);`],
    ["an output isn't JSON", answer("raison")],
    ["an output has no Items", answer('{"Count":0}')],
    ["an output is null", answer("null")],
  ])("when %s", (_, zones) => {
    it("fails and makes no folder", async () => {
      fakeAws(answer(PRODUCTS), zones);

      const result = await repo.run("import-snapshot.mjs");

      expect(result.status).toBe(1);
      expect(result.output).toContain("zoneTable-staging");
      expect(existsSync(join(repo.dir, "data"))).toBe(false);
    });

    it("leaves the files of an earlier run unchanged", async () => {
      mkdirSync(folder(), { recursive: true });
      writeFileSync(join(folder(), "products.json"), "avant");
      writeFileSync(join(folder(), "zones.json"), "avant aussi");
      fakeAws(answer(PRODUCTS), zones);

      const result = await repo.run("import-snapshot.mjs");

      expect(result.status).toBe(1);
      expect(read("products.json")).toBe("avant");
      expect(read("zones.json")).toBe("avant aussi");
      expect(readdirSync(folder())).toHaveLength(2);
    });
  });

  it("shows what AWS said when a read fails", async () => {
    fakeAws(`console.error("raison"); process.exit(255);`, answer(ZONES));

    const result = await repo.run("import-snapshot.mjs");

    expect(result.status).toBe(1);
    expect(result.output).toContain("raison");
  });

  it("accepts no arguments, so no other table can be named", async () => {
    const result = await repo.run("import-snapshot.mjs", ["autreTable"]);

    expect(result.status).toBe(1);
    expect(result.output).toContain("no arguments");
    expect(repo.calls()).toEqual([]);
  });

  it("doesn't know the table it must never read", () => {
    expect(readFileSync("scripts/import-snapshot.mjs", "utf8")).not.toContain(
      "ProductInventory",
    );
  });
});
