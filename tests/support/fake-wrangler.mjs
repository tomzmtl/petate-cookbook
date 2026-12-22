// Stands in for node_modules/.bin/wrangler in the tests of db-push.mjs: real
// SQLite, in two files. The local database is where `hasDatabase` looks for
// it; "production" is remote.sqlite beside the temp repo. It accepts only the
// commands that the push may use, and exits with 1 for any other, so a
// restore or a migration can never pass unnoticed.
//
// fake-wrangler.json beside the repo tells it what goes wrong. Calls to
// production are counted from 1, over all runs of the script:
//   before       { [call]: sql }   runs this in production first
//   fail         { [call]: "before" | "after" | number }   fails before the
//                command, after it, or after that many statements of a file
//   signal       { [call]: "SIGINT" }   sends this to the script first, as
//                Ctrl+C does, and then fails before the command
//   emptyExport  true              the export makes an empty file

import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { insertRow, sqlFile } from "../../scripts/lib/sql.mjs";

export const LOCAL_FILE = `v3/d1/miniflare-D1DatabaseObject/${"a".repeat(64)}.sqlite`;
export const REMOTE_FILE = "../remote.sqlite";
export const PLAN_FILE = "../fake-wrangler.json";
export const BOOKMARK = "00000001-00000002-00000003-made-up";
export const COUNT_FILE = "../remote-calls";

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
    return remoteCall((plan) =>
      writeFileSync(flags.output, plan.emptyExport ? "" : dump()),
    );
  }
  if (command === "d1 time-travel info DB" && flags.json && only("json")) {
    return remoteCall(() =>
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
    return remoteCall((_, limit) => {
      const results = runBatch(REMOTE_FILE, sql, limit);
      if (limit === undefined) show(results);
    });
  }
  const file = join(flags["persist-to"], LOCAL_FILE);
  mkdirSync(dirname(file), { recursive: true }); // as Wrangler does
  show(runBatch(file, sql));
}

/** Counts the call, and does what the plan says around `action`. */
function remoteCall(action) {
  const plan = existsSync(PLAN_FILE)
    ? JSON.parse(readFileSync(PLAN_FILE, "utf8"))
    : {};
  const call =
    1 + (existsSync(COUNT_FILE) ? Number(readFileSync(COUNT_FILE)) : 0);
  writeFileSync(COUNT_FILE, String(call));

  const sql = plan.before?.[call];
  if (sql) withDatabase(REMOTE_FILE, (db) => db.exec(sql));

  const signal = plan.signal?.[call];
  if (signal) {
    process.kill(process.ppid, signal);
    stop("made-up interruption");
  }

  const failure = plan.fail?.[call];
  if (failure === "before") stop("made-up failure");
  action(plan, typeof failure === "number" ? failure : undefined);
  if (failure !== undefined) stop("made-up failure");
}

/**
 * All statements in one transaction, like D1's batch. With `limit`, only that
 * many run and stay: a partial import, which nobody proved impossible.
 */
function runBatch(file, sql, limit) {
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
      stop(error.message);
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
