// Run between `astro build` and `astro preview` for the e2e tests.
// The Cloudflare Vite plugin copies the resolved local secrets (from the
// owner's .dev.vars, if any) into dist/server/.dev.vars at build time, and
// `astro preview` reads that copy. Overwriting it keeps the e2e server on the
// made-up test secrets, whatever the owner's .dev.vars holds.

import { existsSync, writeFileSync } from "node:fs";
import { setDevVar } from "../../scripts/lib/dev-vars.mjs";
import { E2E_PASSWORD_HASH, E2E_SESSION_SECRET } from "./test-secrets.ts";

const BUILD_DIR = "dist/server";
if (!existsSync(`${BUILD_DIR}/wrangler.json`)) {
  console.error(
    `${BUILD_DIR}/wrangler.json not found: did the build layout change?`,
  );
  process.exit(1);
}

let content = setDevVar("", "SESSION_SECRET", E2E_SESSION_SECRET);
content = setDevVar(content, "OWNER_PASSWORD_HASH", E2E_PASSWORD_HASH);
writeFileSync(`${BUILD_DIR}/.dev.vars`, content, { mode: 0o600 });
