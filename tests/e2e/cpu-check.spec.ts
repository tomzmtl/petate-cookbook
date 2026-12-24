import { readdirSync } from "node:fs";
import { join, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { pathToFileURL } from "node:url";
import { expect, test } from "@playwright/test";
import { fakeCloudflare } from "../support/fake-cloudflare";
import { REMOTE_FILE } from "../support/fake-wrangler.mjs";
import { makeScriptRepo } from "../support/script-repo";
import { E2E_PASSPHRASE } from "./test-secrets";

// `npm run cpu:check` against the real pages and the real sign-in. The script
// tests use a simulated site, so they can't see that a page changes its address
// or its answer. Wrangler is simulated, and nothing goes to Cloudflare.
//
// Runs in its own Playwright project, after all the tests that change this
// database.
const DATABASES = ".wrangler/e2e-state/v3/d1/miniflare-D1DatabaseObject";
const ONLY_LOCAL = pathToFileURL(
  resolve("tests/support/only-local-fetch.mjs"),
).href;
const LINES = [
  "/connexion",
  "Sign-in",
  "/",
  "A recipe",
  "/liste",
  "/inventaire",
  "A product",
  "/editeur",
  "A saved recipe in the editor",
];

/** The database of the e2e server, only to read. */
function openDatabase() {
  const files = readdirSync(DATABASES).filter(
    (file) => file.endsWith(".sqlite") && file !== "metadata.sqlite",
  );
  expect(files).toHaveLength(1);
  return new DatabaseSync(join(DATABASES, files[0]), { readOnly: true });
}

/** Each row of each table. */
function content(db: DatabaseSync) {
  const tables = db
    .prepare(
      `SELECT name FROM sqlite_master
       WHERE type = 'table' AND name NOT GLOB '_cf_*' ORDER BY name`,
    )
    .all();
  return tables.map(({ name }) => [
    name,
    db.prepare(`SELECT * FROM "${name}"`).all(),
  ]);
}

test("the CPU check measures each real page, and changes no data", async ({
  baseURL,
}) => {
  test.setTimeout(120_000);
  const repo = makeScriptRepo();
  const cloud = await fakeCloudflare(repo, {
    sitePort: Number(new URL(baseURL!).port),
  });
  const db = openDatabase();
  try {
    // "Production", where the command looks for the recipe and the product.
    db.prepare("VACUUM INTO ?").run(join(repo.dir, REMOTE_FILE));
    const before = content(db);
    expect(before.length).toBeGreaterThan(0);

    const { status, output } = await repo.run(
      "cpu-check.mjs",
      // The pause is for the tail of Cloudflare, which is simulated here.
      ["--test-url", cloud.url, "--test-waits", '{"pause":1}'],
      {
        env: { NODE_OPTIONS: `--import=${ONLY_LOCAL}` },
        // The site refuses the first one, and the command asks again.
        input: `pas le bon mot de passe\n${E2E_PASSPHRASE}\n`,
      },
    );

    expect(status, output).toBe(0);
    expect(output).toContain("Wrong passphrase.");
    const report = output
      .trimEnd()
      .split("\n")
      .slice(-(LINES.length + 2));
    LINES.forEach((name, i) => {
      const count = name === "Sign-in" ? 10 : 20;
      expect(report[i].split(/ {2,}/)).toEqual([
        ...[name, "OK", "median 2 ms", "highest 2 ms"],
        `${count} of ${count} figures`,
      ]);
    });
    expect(report.at(-1)).toBe("9 lines: all OK.");

    expect(output).not.toContain(E2E_PASSPHRASE);
    expect(output).not.toMatch(/owner\.\d+\./); // the start of a real session
    expect(content(db)).toEqual(before);
    expect(cloud.tailSignals()).toEqual(["SIGINT"]);
    expect(cloud.tailRuns()).toBe(false);
  } finally {
    db.close();
    await cloud.close();
    repo.remove();
  }
});
