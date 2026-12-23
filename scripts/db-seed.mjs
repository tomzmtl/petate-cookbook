// Puts the made-up recipes of tests/support/recipes.sql in the sandbox:
//   npm run db:seed:sandbox
// A second run brings their rows back to their first content. It never
// deletes a row, and never changes one that isn't from the file: if such a
// row is in the way, it stops before the first change.
//
// The folder is fixed on purpose. No argument and no variable can point this
// at the real data or at production.

import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { hasDatabase, SANDBOX } from "./lib/local-db.mjs";
import { seedConflicts } from "./lib/seed.mjs";
import { executeFile, query } from "./lib/wrangler.mjs";

const FILE = "tests/support/recipes.sql";
const MIGRATIONS = "migrations";
const TARGET = { local: SANDBOX };

// In the order of `toRows`.
const READ = [
  "SELECT id, name, unique_key, position FROM products",
  "SELECT id, product_id, name, unique_key FROM product_variants",
  "SELECT id, name, slug FROM recipes",
];

if (process.argv.length > 2) {
  fail("Usage: npm run db:seed:sandbox (it takes no argument)");
}
try {
  main();
} catch (error) {
  fail(error.message);
}

function main() {
  // Wrangler makes an empty database when there is none, so look first.
  if (!hasDatabase(SANDBOX) || !hasRecipes()) {
    fail(
      "The sandbox has no tables for the recipes yet. Nothing was changed.\n" +
        "To make them: npm run db:migrate:sandbox",
    );
  }

  const conflicts = seedConflicts(rowsOfFile(), toRows(query(TARGET, READ)));
  if (conflicts.length > 0) {
    fail(
      `${conflicts.join("\n")}\nNothing was changed. Rename or delete what is in the way, then run this again.`,
    );
  }

  if (!executeFile(TARGET, FILE)) {
    fail(
      "Wrangler couldn't load the file. Nothing was changed: it applies the file as one batch.\n" +
        "npm run dev:sandbox can be in the way. Stop it, then run this again.",
    );
  }
  console.log("The made-up recipes are in the sandbox: npm run dev:sandbox");
}

function hasRecipes() {
  const [tables] = query(TARGET, [
    "SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'recipes'",
  ]);
  return tables.length > 0;
}

/** The rows that the file makes, read from an empty database in memory. */
function rowsOfFile() {
  const db = new DatabaseSync(":memory:");
  try {
    for (const name of readdirSync(MIGRATIONS).sort()) {
      if (name.endsWith(".sql")) {
        db.exec(readFileSync(join(MIGRATIONS, name), "utf8"));
      }
    }
    db.exec(readFileSync(FILE, "utf8"));
    return toRows(READ.map((sql) => db.prepare(sql).all()));
  } finally {
    db.close();
  }
}

function toRows([products, variants, recipes]) {
  return { products, variants, recipes };
}

function fail(message) {
  console.error(message);
  process.exit(1);
}
