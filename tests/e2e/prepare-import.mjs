// Run before the server of import.spec.ts starts. Runs the real
// `import:catalog`, as it runs on main, on the made-up snapshot of
// tests/support/apisserie-fixture.ts.
//
// The script works in its current folder, so it gets one of its own that
// stands in for the repo: it never sees the real data/ or the real branch.
// playwright.config.ts gives the server the database that this makes.

import { execFileSync } from "node:child_process";
import { cpSync, mkdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { PRODUCTS, ZONES } from "../support/apisserie-fixture.ts";

const DIR = ".wrangler/e2e-import";
const SNAPSHOT = join(DIR, "data/apisserie/2026-12-22");

rmSync(DIR, { recursive: true, force: true });
mkdirSync(SNAPSHOT, { recursive: true });
writeFileSync(join(SNAPSHOT, "products.json"), JSON.stringify(PRODUCTS));
writeFileSync(join(SNAPSHOT, "zones.json"), JSON.stringify(ZONES));
for (const path of ["wrangler.jsonc", "migrations"]) {
  cpSync(path, join(DIR, path), { recursive: true });
}
symlinkSync(resolve("node_modules"), join(DIR, "node_modules"));

const options = { cwd: DIR, stdio: "inherit" };
execFileSync("git", ["init", "-q", "-b", "main"], options);
execFileSync(
  process.execPath,
  [resolve("scripts/import-catalog.mjs")],
  options,
);
