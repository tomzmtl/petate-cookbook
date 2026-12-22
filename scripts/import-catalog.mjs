// Puts an apisserie snapshot in a local database (spec/SPEC-catalog-import.md,
// part 3):
//   npm run import:catalog                  the real data (data/d1), only on main
//   npm run import:catalog -- --replace     the same, over an existing catalog
//   npm run import:catalog -- --rehearse    data/rehearsal-d1, on any branch
// The newest snapshot in data/apisserie/ is the default; an argument names
// another folder. Everything that can be wrong with the snapshot or the
// database is checked before the first change.

import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import {
  formatProblems,
  formatReport,
  importStatements,
  planImport,
} from "./lib/catalog-import.mjs";
import { copyStatements, readRows, readSchema } from "./lib/db-state.mjs";
import {
  currentBranch,
  hasDatabase,
  portInUse,
  REAL,
  REHEARSAL,
  REHEARSAL_PORT,
  runningDevServer,
} from "./lib/local-db.mjs";
import { sqlFile } from "./lib/sql.mjs";
import { executeFile, migrateLocal, query } from "./lib/wrangler.mjs";

const SNAPSHOTS = "data/apisserie";
const BACKUPS = "data/backup";

const args = process.argv.slice(2);
const rehearse = args.includes("--rehearse");
const replace = args.includes("--replace");
const [folder, ...others] = args.filter(
  (arg) => arg !== "--rehearse" && arg !== "--replace",
);
if (
  (rehearse && replace) ||
  folder?.startsWith("-") ||
  folder === "" ||
  others.length > 0
) {
  fail(
    "Usage: npm run import:catalog -- [--rehearse | --replace] [<snapshot folder>]",
  );
}

try {
  await main();
} catch (error) {
  fail(error.message);
}

async function main() {
  if (!rehearse && currentBranch() !== "main") {
    fail(
      "The real data only gets an import from main. Nothing was changed.\n" +
        "To try it on this branch: npm run import:catalog -- --rehearse",
    );
  }

  // The SQL text is made now too: it refuses what D1 or Wrangler can't take.
  const source = folder ?? newestSnapshot();
  console.log(`Snapshot: ${source}`);
  const plan = planImport(
    {
      products: readJson(join(source, "products.json")),
      zones: readJson(join(source, "zones.json")),
    },
    { now: Date.now() },
  );
  if (!plan.ok) {
    fail(
      `${formatProblems(plan.problems)}Nothing was changed. Correct these items in apisserie, then take a new snapshot: npm run import:snapshot`,
    );
  }
  const sql = sqlFile(importStatements(plan.rows, { replace }));
  const report = formatReport(plan.report);

  const dir = rehearse ? REHEARSAL : REAL;
  if (rehearse) {
    await refuseRehearsalServer();
    rmSync(REHEARSAL, { recursive: true, force: true });
  } else {
    refuseDevServer();
    const backup = await checkCatalog();
    if (backup !== null) saveBackup(backup);
  }

  console.log(`Local database: ${dir}`);
  if (migrateLocal(dir) !== 0) {
    fail("The migrations failed, so the import didn't start.");
  }
  const files = `data/${rehearse ? "rehearsal" : "catalog"}-import`;
  writeFileSync(`${files}.sql`, sql);
  writeFileSync(`${files}.report.txt`, report);
  if (!executeFile({ local: dir }, `${files}.sql`)) {
    fail(
      "The import failed. Wrangler applies the file as one batch, so the data didn't change.",
    );
  }

  console.log(`\n${report}`);
  console.log(`Report: ${files}.report.txt`);
  console.log(`SQL: ${files}.sql`);
  console.log(
    `To see the result: npm run ${rehearse ? "dev:rehearsal" : "dev"}`,
  );
}

/** The newest folder named by a date that has both files. */
function newestSnapshot() {
  const names = existsSync(SNAPSHOTS) ? readdirSync(SNAPSHOTS) : [];
  const newest = names
    .filter(
      (name) =>
        /^\d{4}-\d{2}-\d{2}$/.test(name) &&
        existsSync(join(SNAPSHOTS, name, "products.json")) &&
        existsSync(join(SNAPSHOTS, name, "zones.json")),
    )
    .sort()
    .at(-1);
  if (!newest) {
    fail(`No snapshot in ${SNAPSHOTS}. To take one: npm run import:snapshot`);
  }
  return join(SNAPSHOTS, newest);
}

function readJson(path) {
  let text;
  try {
    text = readFileSync(path, "utf8");
  } catch (error) {
    fail(`Can't read the snapshot: ${error.message}`);
  }
  try {
    return JSON.parse(text);
  } catch {
    // Without the parser's message, which quotes the file: personal data.
    fail(`${path} isn't JSON. Nothing was changed.`);
  }
}

// With a dev server on the same database, some writes fail on both sides with
// SQLITE_BUSY. Neither check is complete: `astro dev status` doesn't see a
// server started with --ignore-lock, and a rehearsal server can have another
// --port.

function refuseDevServer() {
  const address = runningDevServer();
  if (address) {
    fail(
      `A dev server runs at ${address}, maybe on the same database. Nothing was changed.\n` +
        "To stop it: npx astro dev stop",
    );
  }
}

/** A rehearsal deletes the database that this server has open. */
async function refuseRehearsalServer() {
  if (await portInUse(REHEARSAL_PORT)) {
    fail(
      `Something uses port ${REHEARSAL_PORT}, maybe npm run dev:rehearsal. Nothing was changed.\n` +
        "Stop it first, with Ctrl+C where it runs.",
    );
  }
}

/**
 * Refuses when the catalog already has a product, unless it's to be replaced.
 * Then gives the SQL that brings the present rows back, or null when there's
 * no catalog yet: a database can be missing, or have no tables.
 */
async function checkCatalog() {
  if (!hasDatabase(REAL)) return null;
  const run = (statements) => query({ local: REAL }, statements);
  const schema = await readSchema(run);
  if (!Object.hasOwn(schema.tables, "products")) return null;

  const { rows } = await readRows(run, schema);
  if (replace) return sqlFile(copyStatements(schema, rows));
  if (rows.products.length > 0) {
    fail(
      `The catalog already has ${rows.products.length} products, and the import runs one time. Nothing was changed.\n` +
        "To delete them, their variants and the shopping list, and import again: npm run import:catalog -- --replace",
    );
  }
  return null;
}

function saveBackup(sql) {
  const file = join(BACKUPS, `${localTime(new Date())}.sql`);
  try {
    mkdirSync(BACKUPS, { recursive: true });
    writeFileSync(file, sql, { flag: "wx" }); // never over an earlier one
  } catch (error) {
    fail(
      `Couldn't save the present rows, so nothing was replaced: ${error.message}`,
    );
  }
  console.log(`The present rows are saved in ${file}`);
}

/** YYYY-MM-DD-HHmmss on this machine's clock, not in UTC. */
function localTime(date) {
  const two = (n) => String(n).padStart(2, "0");
  const day = [date.getMonth() + 1, date.getDate()].map(two).join("-");
  const time = [date.getHours(), date.getMinutes(), date.getSeconds()];
  return `${date.getFullYear()}-${day}-${time.map(two).join("")}`;
}

function fail(message) {
  console.error(message);
  process.exit(1);
}
