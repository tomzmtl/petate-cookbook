// The only way the scripts call Wrangler: the one installed in the current
// folder, never `npx` or PATH, so a test in a folder of its own can't reach
// the real one by accident.

import { spawn, spawnSync } from "node:child_process";
import { setTimeout as wait } from "node:timers/promises";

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

/**
 * The ids of the versions of the Worker that get requests now. Throws, with
 * Wrangler's output, on a failure. It blocks the process, so `limit` (in ms)
 * ends a Wrangler that hangs.
 *
 * @param {number} [limit]
 * @returns {string[]}
 */
export function activeVersions(limit) {
  const { status, stdout, stderr, error } = spawnSync(
    WRANGLER,
    ["deployments", "status", "--json"],
    { encoding: "utf8", timeout: limit },
  );
  if (/** @type {NodeJS.ErrnoException} */ (error)?.code === "ETIMEDOUT") {
    throw new Error(
      `Wrangler did not give the active version in ${limit / 1000} s.`,
    );
  }
  if (error) throw error;
  const versions = status === 0 ? parse(stdout)?.versions : null;
  if (
    !Array.isArray(versions) ||
    !versions.every(
      (v) =>
        typeof v?.version_id === "string" && typeof v.percentage === "number",
    )
  ) {
    throw new Error(
      `Wrangler gave no active version (exit code ${status}):\n${stdout}${stderr}`,
    );
  }
  return versions.filter((v) => v.percentage > 0).map((v) => v.version_id);
}

const STDERR_KEPT = 4000; // characters
const PIPES_OPEN_MS = 1000;
const GROUP_CHECK_MS = 20;

/**
 * Starts `wrangler tail`, which opens a live session on the account. Always
 * call `stop`, or the session stays open.
 *
 * `ended` never rejects. Its `reason` is one line, and its `output` is the end
 * of stderr. Neither holds text of an event, which has the headers of a
 * request, also the cookie. `stop` waits at most `limit` ms. It gives false
 * when it had to end Wrangler by force: the session can then stay open.
 *
 * Wrangler deletes the session on the first SIGINT, and a second one can end it
 * before that is done. So exactly one may reach it. `node_modules/.bin/wrangler`
 * is a wrapper that sends the signal on to the real process, and Ctrl+C in a
 * terminal goes to each process of the group. The tail thus has a group of its
 * own (`detached`), which Ctrl+C doesn't reach, and `stop` signals the wrapper
 * only.
 *
 * @param {{ versionId: string, header: string, onOutput: (text: string) => void }} options
 * @returns {{
 *   ended: Promise<{ reason: string, output: string }>,
 *   hasEnded: () => boolean,
 *   stop: (limit: number) => Promise<boolean>,
 * }}
 */
export function openTail({ versionId, header, onOutput }) {
  const child = spawn(
    WRANGLER,
    [
      ...["tail", "--format", "json"],
      ...["--version-id", versionId, "--header", header],
    ],
    // With no stdin, Wrangler asks no question and opens no sign-in.
    { stdio: ["ignore", "pipe", "pipe"], detached: true },
  );

  let errors = "";
  child.stderr.setEncoding("utf8").on("data", (text) => {
    errors = (errors + text).slice(-STDERR_KEPT);
  });

  let line = ""; // the line that isn't complete yet
  let lastLine = "";
  child.stdout.setEncoding("utf8").on("data", (text) => {
    const lines = (line + text).split("\n");
    line = lines.pop() ?? "";
    lastLine = lines.findLast((one) => one.trim() !== "") ?? lastLine;
    onOutput(text);
  });

  /** @type {Promise<NodeJS.Signals | null>} the signal that ended the wrapper */
  const exited = new Promise((done) => {
    child.on("exit", (_code, signal) => done(signal));
  });

  let over = false;
  /** @type {Promise<{ reason: string, output: string }>} */
  const ended = new Promise((done) => {
    /** @param {string} reason */
    const end = (reason) => {
      over = true;
      done({ reason: reason.replace(/\s+/g, " ").trim(), output: errors });
    };
    const endOfProcess = () =>
      end(endReason(child, line.trim() === "" ? lastLine : line));

    child.on("error", (error) => {
      // A signal that can't be sent also gives this event.
      if (child.pid === undefined) end(error.message);
    });
    child.on("exit", () => {
      // The last figures can still be in the pipe, so wait for `close`. But a
      // process that stays can hold the pipes open.
      const timer = setTimeout(endOfProcess, PIPES_OPEN_MS);
      child.on("close", () => {
        clearTimeout(timer);
        endOfProcess();
      });
    });
  });

  /** @param {number} limit */
  async function stopOnce(limit) {
    const { pid } = child;
    if (pid === undefined) return true; // it never started
    const deadline = Date.now() + limit;

    if (child.exitCode === null && child.signalCode === null) {
      child.kill("SIGINT");
      const timer = new AbortController();
      const signal = await Promise.race([
        exited,
        wait(limit, "too late", { signal: timer.signal }).catch(() => null),
      ]);
      timer.abort();
      if (signal === "too late") {
        signalGroup(pid, "SIGKILL");
        return false;
      }
      // The wrapper had no handler yet, so it sent nothing on: the real process
      // didn't get the signal, and can stay.
      if (signal !== null) signalGroup(pid, "SIGINT");
    }

    while (signalGroup(pid, 0)) {
      if (Date.now() >= deadline) {
        signalGroup(pid, "SIGKILL");
        return false;
      }
      await wait(GROUP_CHECK_MS);
    }
    return true;
  }

  /** @type {Promise<boolean> | undefined} */
  let stopping;
  return {
    ended,
    hasEnded: () => over,
    stop: (limit) => (stopping ??= stopOnce(limit)),
  };
}

/**
 * Why the tail ended. Wrangler prints its last message on stdout, as a JSON
 * text. Any other line there can be a part of an event.
 *
 * @param {{ exitCode: number | null, signalCode: string | null }} child
 * @param {string} lastLine
 * @returns {string}
 */
function endReason({ exitCode, signalCode }, lastLine) {
  if (exitCode === 0) return "Cloudflare closed the connection";
  const message = lastLine.startsWith('"') ? parse(lastLine) : null;
  if (typeof message === "string" && message.trim() !== "") return message;
  return signalCode === null
    ? `Wrangler ended with the code ${exitCode}`
    : `Wrangler ended by ${signalCode}`;
}

/**
 * Sends a signal to each process of a group; 0 only looks. Returns whether the
 * group still exists.
 *
 * @param {number} pid the process that the group is named after
 * @param {NodeJS.Signals | 0} signal
 * @returns {boolean}
 */
function signalGroup(pid, signal) {
  try {
    process.kill(-pid, signal);
    return true;
  } catch (error) {
    // macOS gives EPERM for a group whose processes ended a moment ago.
    return error.code !== "ESRCH";
  }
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
