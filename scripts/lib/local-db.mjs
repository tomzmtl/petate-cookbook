// The local databases (spec/SPEC-catalog-import.md), each a folder that
// Wrangler's --persist-to and the adapter's persistState.path both accept.
// The e2e tests have one more, .wrangler/e2e-state (playwright.config.ts).

import { spawnSync } from "node:child_process";
import { readdirSync } from "node:fs";
import { connect } from "node:net";
import { join } from "node:path";

/** The owner's real data. Not in .wrangler/, which clean-ups delete. */
export const REAL = "data/d1";
/** Test data, for hand checks. Also Wrangler's and the adapter's default. */
export const SANDBOX = ".wrangler/state";
/** The result of `import:catalog -- --rehearse`, made again each time. */
export const REHEARSAL = "data/rehearsal-d1";
/** The port of `npm run dev:rehearsal`, unless it gets another `--port`. */
export const REHEARSAL_PORT = 4332;

/**
 * Whether a D1 database file exists below `dir`. Creates nothing, unlike
 * Wrangler, which makes an empty database when there is none.
 *
 * @param {string} dir
 * @returns {boolean}
 */
export function hasDatabase(dir) {
  try {
    return readdirSync(join(dir, "v3/d1/miniflare-D1DatabaseObject")).some(
      (name) => name.endsWith(".sqlite") && name !== "metadata.sqlite",
    );
  } catch (error) {
    if (error.code === "ENOENT") return false;
    throw error;
  }
}

/**
 * The checked-out branch, or null for a detached HEAD.
 *
 * @returns {string | null}
 */
export function currentBranch() {
  const { status, stdout } = spawnSync(
    "git",
    ["symbolic-ref", "--quiet", "--short", "HEAD"],
    { encoding: "utf8" },
  );
  return status === 0 ? stdout.trim() : null;
}

/**
 * The address of the dev server that runs in this folder, or null. Throws
 * when it can't tell. It doesn't see a server started with `--ignore-lock`,
 * as `dev:sandbox` and `dev:rehearsal` are. Also clears a lock file whose
 * process is gone: `astro dev status` does.
 *
 * @returns {string | null}
 */
export function runningDevServer() {
  const { status, stdout, stderr, error } = spawnSync(
    "node_modules/.bin/astro",
    ["dev", "status"],
    { encoding: "utf8" },
  );
  if (error) throw new Error(`Astro didn't start: ${error.message}`);
  // Either text can be inside a line of JSON, when an agent runs this.
  const output = stdout + stderr;
  const running = output.match(/running at (https?:\/\/[^\s"\\]+)/);
  if (running) return running[1];
  if (status !== 0 || !output.includes("No dev server is running")) {
    throw new Error(
      `Can't tell if a dev server already runs. Astro said:\n${output}`,
    );
  }
  return null;
}

/**
 * Whether something on this machine accepts connections on that port.
 *
 * @param {number} port
 * @returns {Promise<boolean>}
 */
export async function portInUse(port) {
  for (const host of ["127.0.0.1", "::1"]) {
    if (await accepts(host, port)) return true;
  }
  return false;
}

/**
 * @param {string} host
 * @param {number} port
 * @returns {Promise<boolean>}
 */
function accepts(host, port) {
  return new Promise((done) => {
    const socket = connect({ host, port });
    socket.on("connect", () => {
      socket.destroy();
      done(true);
    });
    socket.on("error", () => done(false));
  });
}
