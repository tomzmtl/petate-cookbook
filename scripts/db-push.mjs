// Makes production's data a copy of the local data (spec/SPEC-catalog-import.md,
// part 4):
//   npm run db:push              the same as --check
//   npm run db:push -- --check   compares the two, and only reads
// The exit code is 0 when a push can follow or isn't needed.

import { mkdirSync, readdirSync, renameSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { fingerprint, readRows, readSchema } from "./lib/db-state.mjs";
import { hasDatabase, REAL, runningDevServer } from "./lib/local-db.mjs";
import {
  compareMigrations,
  compareWithLastPush,
  parseFlags,
  parseLastPush,
} from "./lib/push-guard.mjs";
import { query } from "./lib/wrangler.mjs";

/** What the last check read of production: a push needs the same data. */
const LAST_CHECK = "data/push/last-check.json";
/** When production last got, or already had, the local data. */
const LAST_PUSH = "data/last-push.json";

const flags = parseFlags(process.argv.slice(2));
if ("error" in flags) {
  fail(
    `${flags.error}\nUsage: npm run db:push -- [--check | --apply] [--first] [--overwrite-production]`,
  );
}
if (flags.apply) fail("--apply doesn't exist yet. Nothing was read.");

try {
  process.exitCode = (await check()) ? 0 : 1;
} catch (error) {
  fail(error.message);
}

/** Prints the comparison, and gives whether a push can follow or isn't needed. */
async function check() {
  // Wrangler makes an empty database when there is none, so look first.
  const hasLocal = hasDatabase(REAL);
  const server = hasLocal ? lookForServer() : { ok: true };
  // Said first: beside a server, a read can fail too.
  if (server.problem) console.log(server.problem);
  const local = hasLocal ? await readSide({ local: REAL }) : null;
  const remote = await readSide("remote");
  const lastPush = parseLastPush(remote.lastPush);

  const files = readdirSync("migrations").filter((f) => f.endsWith(".sql"));
  const migrations = compareMigrations(
    files,
    local && local.schema.migrations,
    remote.schema.migrations,
  );
  const guard = await compareWithLastPush(lastPush, remote.schema, remote.rows);
  const noProduct = local?.rows.products?.length === 0;

  if (!local) {
    console.log(
      `No local database in ${REAL}. To make it: npm run db:migrate:local`,
    );
  }
  console.log(
    migrations.equal
      ? `Migrations: the same ${files.length} on both sides`
      : ["Migrations:", ...migrations.problems].join("\n  "),
  );
  printGuard(guard, lastPush);
  printCounts(local, remote);

  const remoteState = await fingerprint(remote.schema, remote.rows);
  const saveCheck = () =>
    writeJson(LAST_CHECK, {
      checkedAt: new Date().toISOString(),
      lastPush: remote.lastPush,
      ...remoteState,
    });

  if (noProduct) {
    console.log(
      "The local catalog has no product, so it can't be pushed. To fill it: npm run import:catalog",
    );
  }
  if (!migrations.equal || noProduct || server.unknown) return false;

  if (guard.result === "changed") {
    if (server.ok) saveCheck();
    console.log(
      "Somebody changed production since the last push, and a push would overwrite that.\n" +
        "Only on the owner's word: npm run db:push -- --apply --overwrite-production",
    );
    return false;
  }

  saveCheck();
  if (guard.result === "unchanged") {
    const localState = await fingerprint(local.schema, local.rows);
    if (localState.fingerprint === remoteState.fingerprint) {
      writeJson(LAST_PUSH, {
        pushedAt: lastPush.pushedAt,
        checkedEqualAt: new Date().toISOString(),
      });
      console.log("Nothing to push: production already has the local data.");
      return true;
    }
  }
  const first = guard.result === "first" ? " --first" : "";
  console.log(
    `To push, with the owner's go: npm run db:push -- --apply${first}`,
  );
  return server.ok;
}

/** A push refuses beside a dev server: some writes fail with SQLITE_BUSY. */
function lookForServer() {
  try {
    const address = runningDevServer();
    if (!address) return { ok: true };
    return {
      ok: false,
      problem: `A dev server runs at ${address}. Before a push, stop it: npx astro dev stop`,
    };
  } catch (error) {
    return { ok: false, unknown: true, problem: error.message };
  }
}

/** All the data of one side. Throws, with Wrangler's output, on a failure. */
async function readSide(target) {
  const run = (statements) => query(target, statements);
  const schema = await readSchema(run);
  return { schema, ...(await readRows(run, schema)) };
}

function printGuard({ result, changes }, lastPush) {
  if (result === "first") {
    console.log("Guard: no push yet, so this would be the first push");
    return;
  }
  console.log(
    `Guard: production ${result === "changed" ? "changed" : "didn't change"} since the last push (${lastPush.pushedAt})`,
  );
  for (const { table, before, now } of changes) {
    console.log(
      `  ${table}: ${before} at the last push, ${now === null ? "gone" : now} now`,
    );
  }
}

/** The rows in production now, and those that a push would leave there. */
function printCounts(local, remote) {
  console.log("Rows in production:");
  const names = new Set([
    ...Object.keys(local?.rows ?? {}),
    ...Object.keys(remote.rows),
  ]);
  for (const name of [...names].sort()) {
    const now = remote.rows[name]
      ? `${remote.rows[name].length} now`
      : "not in production yet";
    const after = local?.rows[name]
      ? `, ${local.rows[name].length} after a push`
      : local
        ? ", not in the local database"
        : "";
    console.log(`  ${name}: ${now}${after}`);
  }
}

/** Through a temporary file, so that nobody reads half of it. */
function writeJson(file, value) {
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(`${file}.tmp`, `${JSON.stringify(value, null, 2)}\n`);
  renameSync(`${file}.tmp`, file);
}

function fail(message) {
  console.error(message);
  process.exit(1);
}
