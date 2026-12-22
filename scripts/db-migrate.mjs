// Applies the migrations to a local database.
//   npm run db:migrate:local     the real data (data/d1), only on main
//   npm run db:migrate:sandbox   the test data (.wrangler/state), any branch
// A migration on a branch can still change, and the real data later goes to
// production, so the real data only gets the migrations of main.

import { currentBranch, REAL, SANDBOX } from "./lib/local-db.mjs";
import { migrateLocal } from "./lib/wrangler.mjs";

const [target, ...rest] = process.argv.slice(2);
if (rest.length > 0 || (target !== "local" && target !== "sandbox")) {
  fail("Usage: node scripts/db-migrate.mjs <local|sandbox>");
}
if (target === "local" && currentBranch() !== "main") {
  fail(
    "The real data only gets migrations from main. Nothing was changed.\n" +
      "For the test data, use: npm run db:migrate:sandbox",
  );
}
process.exit(migrateLocal(target === "local" ? REAL : SANDBOX));

function fail(message) {
  console.error(message);
  process.exit(1);
}
