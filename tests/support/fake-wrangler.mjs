// Stands in for node_modules/.bin/wrangler in the tests of the scripts: real
// SQLite, in files. A local database is where `hasDatabase` looks for it;
// "production" is remote.sqlite beside the temp repo. It accepts only the
// commands that the push, the CPU check and the skill /recette may use, and
// exits with 1 for any other, so a restore or a migration can never pass
// unnoticed.
//
// fake-wrangler.json beside the repo tells it what goes wrong. Calls to
// production are counted from 1, over all runs of the script:
//   before       { [call]: sql }   runs this in production first
//   fail         { [call]: "before" | "after" | number }   fails before the
//                command, after it, or after that many statements of a file
//   signal       { [call]: "SIGINT" }   sends this to the script first; the
//                command still runs, unless "fail" stops it too
//   emptyExport  true              the export makes an empty file
//   error        { [call]: text }  the text of a failure
//   late         { [call]: later } this call fails, and its SQL runs directly
//                before the call `later`: a write that arrives late
//   local        { before, fail, error, late }   the same for the calls to a
//                local database, which have a count of their own

import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { insertRow, sqlFile } from "../../scripts/lib/sql.mjs";

export const LOCAL_FILE = `v3/d1/miniflare-D1DatabaseObject/${"a".repeat(64)}.sqlite`;
export const REMOTE_FILE = "../remote.sqlite";
export const PLAN_FILE = "../fake-wrangler.json";
export const BOOKMARK = "00000001-00000002-00000003-made-up";
export const COUNT_FILE = "../remote-calls";
export const LOCAL_COUNT_FILE = "../local-calls";

/** Runs one command line; the current folder is the temp repo. */
export function main(args) {
  const { flags, words } = parse(args);
  const command = words.join(" ");
  const only = (...names) =>
    Object.keys(flags).every((name) => names.includes(name));

  if (command === "d1 execute DB" && isTarget(flags)) {
    const other = ["remote", "local", "persist-to", "yes"];
    if (flags.json && flags.command && only(...other, "json", "command")) {
      return execute(flags, flags.command, (results) =>
        console.log(JSON.stringify(results)),
      );
    }
    if (flags.file && only(...other, "file")) {
      return execute(flags, readFileSync(flags.file, "utf8"), (results) =>
        console.log(`Executed ${results.length} statements`),
      );
    }
  }
  if (
    command === "d1 export DB" &&
    flags.remote &&
    flags.output &&
    only("remote", "output", "skip-confirmation")
  ) {
    return remoteCall(null, (plan) =>
      writeFileSync(flags.output, plan.emptyExport ? "" : dump()),
    );
  }
  if (command === "d1 time-travel info DB" && flags.json && only("json")) {
    return remoteCall(null, () =>
      console.log(JSON.stringify({ bookmark: BOOKMARK }, null, 2)),
    );
  }
  stop(`fake-wrangler doesn't know: ${args.join(" ")}`);
}

const WITH_VALUE = ["persist-to", "command", "file", "output"];

function parse(args) {
  const flags = {};
  const words = [];
  for (let i = 0; i < args.length; i++) {
    if (!args[i].startsWith("--")) {
      words.push(args[i]);
      continue;
    }
    const name = args[i].slice(2);
    flags[name] = WITH_VALUE.includes(name) ? args[++i] : true;
  }
  return { flags, words };
}

function isTarget(flags) {
  return flags.remote
    ? !flags.local && !flags["persist-to"]
    : Boolean(flags.local && flags["persist-to"]);
}

function execute(flags, sql, show) {
  if (flags.remote) {
    return remoteCall(sql, (_, limit) => {
      const results = runBatch(REMOTE_FILE, sql, limit);
      if (limit === undefined) show(results);
    });
  }
  const file = join(flags["persist-to"], LOCAL_FILE);
  mkdirSync(dirname(file), { recursive: true }); // as Wrangler does
  const plan = readPlan().local ?? {};
  countedCall({ plan, countFile: LOCAL_COUNT_FILE, file, sql }, () =>
    show(runBatch(file, sql)),
  );
}

function remoteCall(sql, action) {
  const plan = readPlan();
  countedCall({ plan, countFile: COUNT_FILE, file: REMOTE_FILE, sql }, action);
}

function readPlan() {
  return existsSync(PLAN_FILE)
    ? JSON.parse(readFileSync(PLAN_FILE, "utf8"))
    : {};
}

/** Counts the call, and does what the plan says around `action`. */
function countedCall({ plan, countFile, file, sql }, action) {
  const call =
    1 + (existsSync(countFile) ? Number(readFileSync(countFile)) : 0);
  writeFileSync(countFile, String(call));
  const failNow = () => stop(plan.error?.[call] ?? "made-up failure");
  const lateFile = (number) => `${countFile}-late-${number}`;

  if (existsSync(lateFile(call))) {
    // The database can refuse a late write. Nobody hears of it.
    runBatch(file, readFileSync(lateFile(call), "utf8"), undefined, () => {});
  }
  const before = plan.before?.[call];
  if (before) withDatabase(file, (db) => db.exec(before));

  const signal = plan.signal?.[call];
  if (signal) process.kill(process.ppid, signal);

  const later = plan.late?.[call];
  if (later !== undefined) {
    writeFileSync(lateFile(later), sql);
    failNow();
  }
  const failure = plan.fail?.[call];
  if (failure === "before") failNow();
  action(plan, typeof failure === "number" ? failure : undefined);
  if (failure !== undefined) failNow();
}

/**
 * All statements in one transaction, like D1's batch. With `limit`, only that
 * many run and stay: a partial import, which nobody proved impossible.
 */
function runBatch(file, sql, limit, onError = (error) => stop(error.message)) {
  return withDatabase(file, (db) => {
    db.exec("BEGIN");
    try {
      const results = split(sql)
        .slice(0, limit)
        .map((statement) => ({
          results: db.prepare(statement).all(),
          success: true,
          meta: {},
        }));
      db.exec("COMMIT");
      return results;
    } catch (error) {
      onError(error);
    }
  });
}

/** Cuts at each `;` that isn't in a text or a quoted name. */
function split(sql) {
  return (sql.match(/(?:[^;'"]+|'[^']*'|"[^"]*")+/g) ?? []).filter(
    (statement) => statement.trim() !== "",
  );
}

/** The rows of production as SQL. */
function dump() {
  return withDatabase(REMOTE_FILE, (db) =>
    sqlFile(
      db
        .prepare("SELECT name FROM sqlite_master WHERE type = 'table'")
        .all()
        .flatMap(({ name }) =>
          db
            .prepare(`SELECT * FROM "${name}"`)
            .all()
            .map((row) => insertRow(name, row)),
        ),
    ),
  );
}

function withDatabase(file, action) {
  const db = new DatabaseSync(file);
  try {
    return action(db);
  } finally {
    db.close();
  }
}

/** Wrangler's way to fail with --json: the error is on stdout. */
function stop(text) {
  console.log(JSON.stringify({ error: { text } }));
  process.exit(1);
}
