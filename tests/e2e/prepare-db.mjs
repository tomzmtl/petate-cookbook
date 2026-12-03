// Run before the e2e server starts. Gives the e2e run its own empty local D1
// in E2E_PERSIST_DIR, with every migration applied, so tests never write
// into the dev database (.wrangler/state, used by `npm run dev`).
// astro.config.mjs points `astro preview` at the same directory when
// E2E_PERSIST_DIR is set (playwright.config.ts sets it).

import { execFileSync } from "node:child_process";
import { rmSync } from "node:fs";

const dir = process.env.E2E_PERSIST_DIR;
if (!dir || !dir.startsWith(".wrangler/e2e")) {
  console.error("E2E_PERSIST_DIR must be set to a .wrangler/e2e* directory");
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
