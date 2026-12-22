// Run before the e2e server starts. Gives the e2e run its own empty local D1
// in LOCAL_STATE_DIR, with every migration applied, so tests never write
// into the real data (data/d1) or the sandbox (.wrangler/state).
// astro.config.mjs points `astro preview` at the same directory when
// LOCAL_STATE_DIR is set (playwright.config.ts sets it).

import { execFileSync } from "node:child_process";
import { rmSync } from "node:fs";

// This script deletes the folder, so it only accepts one made for e2e runs:
// that protects the real data, whatever the shell holds.
const dir = process.env.LOCAL_STATE_DIR;
if (!dir || !dir.startsWith(".wrangler/e2e")) {
  console.error("LOCAL_STATE_DIR must be set to a .wrangler/e2e* directory");
  process.exit(1);
}

rmSync(dir, { recursive: true, force: true });
execFileSync(
  "npx",
  [
    "wrangler",
    "d1",
    "migrations",
    "apply",
    "DB",
    "--local",
    "--persist-to",
    dir,
  ],
  { stdio: "inherit" },
);
