// Run between `astro build` and `wrangler deploy` (see `npm run deploy`).
// Stops the deploy if the build is about to publish a static file that isn't
// on the list in scripts/lib/public-assets.mjs: a prerendered private page or
// a file left in public/ would be readable by anyone, whatever the
// middleware says. It also checks that the deploy publishes dist/client only:
// dist/server holds the build's copy of the local secrets.

import { existsSync, readFileSync, readdirSync } from "node:fs";
import { relative, resolve } from "node:path";
import { unexpectedAssets } from "./lib/public-assets.mjs";

const STATIC_DIR = "dist/client";
// Written by the adapter at build time; `wrangler deploy` uses it, not
// wrangler.jsonc.
const DEPLOY_CONFIG = "dist/server/wrangler.json";

if (!existsSync(STATIC_DIR)) {
  console.error(`${STATIC_DIR} not found: run the build first.`);
  process.exit(1);
}
if (!existsSync(DEPLOY_CONFIG)) {
  console.error(`${DEPLOY_CONFIG} not found: did the build layout change?`);
  process.exit(1);
}
const published = resolve(
  "dist/server",
  JSON.parse(readFileSync(DEPLOY_CONFIG, "utf8")).assets?.directory ?? "",
);
if (published !== resolve(STATIC_DIR)) {
  console.error(
    `${DEPLOY_CONFIG} publishes ${relative(".", published) || "."}, not ${STATIC_DIR}.`,
  );
  process.exit(1);
}

const files = readdirSync(STATIC_DIR, { recursive: true, withFileTypes: true })
  .filter((entry) => entry.isFile())
  .map((entry) =>
    `${entry.parentPath}/${entry.name}`
      .slice(STATIC_DIR.length + 1)
      .replaceAll("\\", "/"),
  );

const unexpected = unexpectedAssets(files);
if (unexpected.length > 0) {
  console.error(
    "These files would be published without any access check:\n" +
      unexpected.map((path) => `  ${path}`).join("\n") +
      "\nRemove them, or add them to scripts/lib/public-assets.mjs if they are meant to be public.",
  );
  process.exit(1);
}
console.log(`Static files OK (${files.length} checked).`);
