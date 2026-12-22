// The only way the scripts call Wrangler: the one installed in the current
// folder, never `npx` or PATH, so a test in a folder of its own can't reach
// the real one by accident.

import { spawnSync } from "node:child_process";

const WRANGLER = "node_modules/.bin/wrangler";
const MAX_BUFFER = 256 * 1024 * 1024;

/** @typedef {{ local: string } | "remote"} Target a local folder, or production */

/**
 * The rows of each statement, in order. Throws, with Wrangler's output, on a
 * failure or an unexpected shape.
 *
 * @param {Target} target
 * @param {string[]} statements
 * @returns {Record<string, unknown>[][]}
 */
export function query(target, statements) {
  const { status, stdout, stderr, error } = spawnSync(
    WRANGLER,
    [
      ...["d1", "execute", "DB", ...targetFlags(target)],
      ...["--json", "--yes", "--command", statements.join("; ")],
    ],
    { encoding: "utf8", maxBuffer: MAX_BUFFER },
  );
  if (error) throw error;

  const results = status === 0 ? parse(stdout) : null;
  if (
    !Array.isArray(results) ||
    results.length !== statements.length ||
    !results.every((r) => r?.success === true && Array.isArray(r.results))
  ) {
    throw new Error(
      `Wrangler couldn't run the query (exit code ${status}):\n${stdout}${stderr}`,
    );
  }
  return results.map((result) => result.results);
}

/**
 * Runs a SQL file, showing Wrangler's output. Returns whether that worked.
 *
 * @param {Target} target
 * @param {string} file
 * @returns {boolean}
 */
export function executeFile(target, file) {
  return (
    run([
      ...["d1", "execute", "DB", ...targetFlags(target)],
      ...["--yes", "--file", file],
    ]) === 0
  );
}

/**
 * Applies the migrations to a local database, showing Wrangler's output.
 * Returns its exit code.
 *
 * @param {string} dir
 * @returns {number}
 */
export function migrateLocal(dir) {
  return run([
    ...["d1", "migrations", "apply", "DB"],
    ...targetFlags({ local: dir }),
  ]);
}

/**
 * Saves all of production as a SQL file, showing Wrangler's output. Returns
 * whether that worked.
 *
 * @param {string} file
 * @returns {boolean}
 */
export function exportRemote(file) {
  return (
    run([
      ...["d1", "export", "DB", "--remote"],
      ...["--output", file, "--skip-confirmation"],
    ]) === 0
  );
}

/**
 * The Time Travel bookmark of production as it is now. Throws, with
 * Wrangler's output, on a failure.
 *
 * @returns {string}
 */
export function remoteBookmark() {
  const { status, stdout, stderr, error } = spawnSync(
    WRANGLER,
    ["d1", "time-travel", "info", "DB", "--json"],
    { encoding: "utf8" },
  );
  if (error) throw error;
  const bookmark = status === 0 ? parse(stdout)?.bookmark : null;
  if (typeof bookmark !== "string" || bookmark === "") {
    throw new Error(
      `Wrangler gave no bookmark (exit code ${status}):\n${stdout}${stderr}`,
    );
  }
  return bookmark;
}

/** @param {Target} target */
function targetFlags(target) {
  return target === "remote"
    ? ["--remote"]
    : ["--local", "--persist-to", target.local];
}

/** @param {string[]} args */
function run(args) {
  const { status, error } = spawnSync(WRANGLER, args, { stdio: "inherit" });
  if (error) throw error;
  return status ?? 1; // null when a signal ended it
}

/** @param {string} text */
function parse(text) {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}
