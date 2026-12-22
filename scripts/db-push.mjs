// Makes production's data a copy of the local data (spec/SPEC-catalog-import.md,
// part 4):
//   npm run db:push              the same as --check
//   npm run db:push -- --check   compares the two, and only reads
//   npm run db:push -- --apply   pushes, only from main and on the owner's go
//     --first                    for the first push
//     --overwrite-production     although somebody changed production
// The exit code is 0 when a push can follow, worked or isn't needed.

import { spawnSync } from "node:child_process";
import {
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { dirname } from "node:path";
import { setTimeout as wait } from "node:timers/promises";
import {
  copyStatements,
  fingerprint,
  readRows,
  readSchema,
} from "./lib/db-state.mjs";
import {
  currentBranch,
  hasDatabase,
  REAL,
  runningDevServer,
} from "./lib/local-db.mjs";
import {
  compareMigrations,
  compareWithLastCheck,
  compareWithLastPush,
  flagProblem,
  lastPushStatement,
  lastPushValue,
  parseFlags,
  parseLastPush,
  pushResult,
  sameProduction,
} from "./lib/push-guard.mjs";
import { sqlFile } from "./lib/sql.mjs";
import { localTime } from "./lib/time.mjs";
import {
  executeFile,
  exportRemote,
  query,
  remoteBookmark,
} from "./lib/wrangler.mjs";

/** What the last check read of both sides: a push needs the same data. */
const LAST_CHECK = "data/push/last-check.json";
/** When production last got, or already had, the local data. */
const LAST_PUSH = "data/last-push.json";
const CHECK = "npm run db:push -- --check";
const NO_DATABASE = `No local database in ${REAL}. To make it: npm run db:migrate:local`;
const NO_PRODUCT =
  "The local catalog has no product, so it can't be pushed. To fill it: npm run import:catalog";
const PRODUCTION_CHANGED =
  "Somebody changed production since the last push, and a push would overwrite that.\n" +
  "Only on the owner's word: npm run db:push -- --apply --overwrite-production";

const flags = parseFlags(process.argv.slice(2));
if ("error" in flags) {
  fail(
    `${flags.error}\nUsage: npm run db:push -- [--check | --apply] [--first] [--overwrite-production]`,
  );
}

try {
  if (flags.apply) await push(await preparePush());
  else process.exitCode = (await check()) ? 0 : 1;
} catch (error) {
  fail(
    flags.apply
      ? `${error.message}\nNothing was changed in production.`
      : error.message,
  );
}

/** Prints the comparison, and gives whether a push can follow or isn't needed. */
async function check() {
  const { server, local, remote, migrations, guard, noProduct, ...found } =
    await compare();
  if (noProduct) console.log(NO_PRODUCT);
  if (!migrations.equal || noProduct || server.unknown) return false;

  const saveCheck = () =>
    writeJson(LAST_CHECK, {
      checkedAt: new Date().toISOString(),
      lastPush: remote.lastPush,
      ...remote.state,
      localFingerprint: local.state.fingerprint,
    });
  if (guard.result === "changed") {
    if (server.ok) saveCheck();
    console.log(PRODUCTION_CHANGED);
    return false;
  }
  saveCheck();
  if (found.upToDate) {
    recordUpToDate(found.lastPush);
    return true;
  }
  const first = guard.result === "first" ? " --first" : "";
  console.log(
    `To push, with the owner's go: npm run db:push -- --apply${first}`,
  );
  return server.ok;
}

/** Reads both sides, and prints how they differ. */
async function compare() {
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

  if (!local) console.log(NO_DATABASE);
  if (migrations.equal) {
    console.log(`Migrations: the same ${files.length} on both sides`);
  } else if (migrations.problems.length > 0) {
    console.log(["Migrations:", ...migrations.problems].join("\n  "));
  } else {
    // Only without a local database, which the line above already names.
    console.log(`Migrations: production has all ${files.length}`);
  }
  printGuard(guard, lastPush);
  printCounts(local, remote);

  const upToDate =
    migrations.equal &&
    !noProduct &&
    guard.result === "unchanged" &&
    local.state.fingerprint === remote.state.fingerprint;
  return {
    server,
    local,
    remote,
    lastPush,
    migrations,
    guard,
    noProduct,
    upToDate,
  };
}

/**
 * All that can refuse a push, before the first write anywhere. Ends the
 * script when there is nothing to push.
 */
async function preparePush() {
  if (currentBranch() !== "main") refuse("A push only goes from main.");
  const git = spawnSync("git", ["status", "--porcelain", "--", "migrations"], {
    encoding: "utf8",
  });
  if (git.status !== 0) refuse(`Can't read the state of git: ${git.stderr}`);
  if (git.stdout !== "") {
    refuse(`migrations/ has changes that aren't committed:\n${git.stdout}`);
  }
  if (!hasDatabase(REAL)) refuse(NO_DATABASE);

  const { server, local, remote, migrations, guard, noProduct, ...found } =
    await compare();
  const wrongFlag = flagProblem(flags, found.lastPush !== null);
  if (wrongFlag) refuse(wrongFlag);
  if (!migrations.equal) refuse("The migrations must be the same first.");
  if (noProduct) refuse(NO_PRODUCT);
  if (server.unknown) refuse("A push needs to know that no dev server runs.");
  if (found.upToDate) {
    recordUpToDate(found.lastPush);
    process.exit(0);
  }
  if (!server.ok) refuse("Stop the dev server first: npx astro dev stop");
  if (guard.result === "first" && !flags.first) {
    refuse("The first push needs --first, on the owner's word.");
  }
  if (guard.result === "changed" && !flags.overwrite) {
    refuse(PRODUCTION_CHANGED);
  }
  const before = {
    lastPush: remote.lastPush,
    fingerprint: remote.state.fingerprint,
  };
  const lastCheck = compareWithLastCheck(readText(LAST_CHECK), {
    ...before,
    localFingerprint: local.state.fingerprint,
  });
  if (lastCheck !== "same") {
    const problem = {
      missing: "There is no check to go by",
      changed: "Production changed since the last check",
      "local changed": "The local data changed since the last check",
    }[lastCheck];
    refuse(`${problem}. Run it, and show the counts to the owner: ${CHECK}`);
  }

  const pushedAt = new Date().toISOString();
  const lastPush = lastPushValue({ pushedAt, state: local.state });
  // Made now, because it refuses what D1 or Wrangler can't take.
  const sql = sqlFile([
    ...copyStatements(local.schema, local.rows),
    lastPushStatement(lastPush),
  ]);
  return { sql, pushedAt, lastPush, state: local.state, before };
}

/** Copies production, runs the file there, and looks at what it did. */
async function push({ sql, pushedAt, lastPush, state, before }) {
  const files = `data/push/${localTime(new Date())}`;
  mkdirSync(dirname(files), { recursive: true });
  const copy = `${files}-prod-before.sql`;
  if (!exportRemote(copy) || !(statSync(copy).size > 0)) {
    throw new Error("The safety copy of production failed.");
  }
  const bookmark = remoteBookmark();
  writeFileSync(`${files}-prod-before.bookmark.txt`, `${bookmark}\n`);
  console.log(`Safety copy: ${copy}\nBookmark: ${bookmark}`);
  writeFileSync(`${files}.sql`, sql);

  // A check is good for one push. After one that failed, D1 can still finish
  // the import, so the next push needs a new look at production.
  rmSync(LAST_CHECK);

  const now = await readSide("remote");
  if (
    !sameProduction(before, {
      lastPush: now.lastPush,
      fingerprint: now.state.fingerprint,
    })
  ) {
    throw new Error(
      `Somebody changed production during the push. Look again: ${CHECK}`,
    );
  }
  // Nothing slow may come between that read and the import. Until here, a stop
  // signal ends the script. From here, it goes on, to say what happened to
  // production: Ctrl+C also reaches Wrangler, and ends it.
  for (const signal of ["SIGINT", "SIGTERM"]) process.on(signal, () => {});
  let wranglerProblem = null;
  try {
    if (!executeFile("remote", `${files}.sql`)) {
      wranglerProblem = "its output is above";
    }
  } catch (error) {
    wranglerProblem = error.message;
  }

  // Wrangler promises that a failed file changes nothing. Nobody proved it,
  // so only production itself says what happened.
  const after = await readResult(state.tables);
  const result = pushResult({
    before,
    wanted: { lastPush, fingerprint: state.fingerprint },
    after,
  });
  if (result === "complete") {
    if (wranglerProblem) {
      console.log(
        `Warning: Wrangler reported a problem (${wranglerProblem}), but all the data arrived.`,
      );
    }
    console.log("Pushed: production now has the local data.");
    try {
      writeJson(LAST_PUSH, { pushedAt });
    } catch (error) {
      fail(`Couldn't write ${LAST_PUSH}: ${error.message}`);
    }
    return;
  }
  fail(
    [
      ...(wranglerProblem ? [`Wrangler failed: ${wranglerProblem}`] : []),
      {
        unchanged: "The push failed. Production is unchanged.",
        partial:
          "The push failed. Production is partial: it has neither the earlier data nor all of the new data.",
        "not known":
          "The result of the push is not known: production couldn't be read.",
      }[result],
      ...(result === "partial"
        ? []
        : [`D1 can still finish the import. Before a new push: ${CHECK}`]),
      `Bookmark from before the push: ${bookmark}`,
      "A restore is a write in production, so only with the owner's go:",
      `  npx wrangler d1 time-travel restore DB --bookmark=${bookmark}`,
    ].join("\n"),
  );
}

/** Production after the push, or null when three reads failed. */
async function readResult(pushedTables) {
  for (let time = 1; time <= 3; time++) {
    if (time > 1) await wait(2000);
    try {
      const { schema, rows, lastPush, state } = await readSide("remote");
      const pushed = await fingerprint(schema, rows, pushedTables);
      return {
        lastPush,
        fingerprint: state.fingerprint,
        pushed: pushed.fingerprint,
      };
    } catch (error) {
      console.error(error.message);
    }
  }
  return null;
}

function recordUpToDate(lastPush) {
  writeJson(LAST_PUSH, {
    pushedAt: lastPush.pushedAt,
    checkedEqualAt: new Date().toISOString(),
  });
  console.log("Nothing to push: production already has the local data.");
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
  const { rows, lastPush } = await readRows(run, schema);
  return { schema, rows, lastPush, state: await fingerprint(schema, rows) };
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
      `  ${table}: ${before ?? "not there"} at the last push, ${now === null ? "gone" : now} now`,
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

/** The content of a file, or null when it doesn't exist. */
function readText(file) {
  try {
    return readFileSync(file, "utf8");
  } catch (error) {
    if (error.code === "ENOENT") return null;
    throw error;
  }
}

function refuse(reason) {
  fail(`${reason.trimEnd()}\nNothing was pushed.`);
}

function fail(message) {
  console.error(message);
  process.exit(1);
}
