// Run between `astro build` and `wrangler deploy` (see `npm run deploy`).
// Stops the deploy if the build is about to publish a static file that isn't
// on the list in scripts/lib/public-assets.mjs: a prerendered private page or
// a file left in public/ would be readable by anyone, whatever the
// middleware says.

import { existsSync, readdirSync } from "node:fs";
import { unexpectedAssets } from "./lib/public-assets.mjs";

const STATIC_DIR = "dist/client";
if (!existsSync(STATIC_DIR)) {
  console.error(`${STATIC_DIR} not found: run the build first.`);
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
