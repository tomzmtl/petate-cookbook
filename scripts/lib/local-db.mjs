// The local databases (spec/SPEC-catalog-import.md), each a folder that
// Wrangler's --persist-to and the adapter's persistState.path both accept.
// The e2e tests have one more, .wrangler/e2e-state (playwright.config.ts).

import { spawnSync } from "node:child_process";
import { readdirSync } from "node:fs";
import { join } from "node:path";

/** The owner's real data. Not in .wrangler/, which clean-ups delete. */
export const REAL = "data/d1";
/** Test data, for hand checks. Also Wrangler's and the adapter's default. */
export const SANDBOX = ".wrangler/state";
/** The result of `import:catalog -- --rehearse`, made again each time. */
export const REHEARSAL = "data/rehearsal-d1";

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
