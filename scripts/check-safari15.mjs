// Run after `astro build`, by `npm run deploy` and by the e2e tests. Stops if
// a built file has a media query or JavaScript syntax that Safari 15, on the
// kitchen iPad, doesn't know (spec/SPEC-recipes.md, R15). Small CSS isn't in a
// file of its own: it is a string in the server's scripts, so those are read
// too, for media queries only.
//
// It doesn't find everything. A function that Safari 15 doesn't have, such as
// AbortSignal.timeout, passes, and so does a flag inside a regular expression,
// such as (?i:a). Only a review and the real iPad find those.

import { existsSync, readFileSync, readdirSync } from "node:fs";
import { hasNewSyntax, newMediaQueries } from "./lib/safari15.mjs";

const CLIENT_DIR = "dist/client";
const SCRIPT = /\.m?js$/;

// Without these, the check would pass because it read nothing.
for (const dir of [`${CLIENT_DIR}/_astro`, "dist/server"]) {
  if (!filesIn(dir).some((file) => SCRIPT.test(file))) {
    console.error(
      `${dir} has no script: run the build first. If you did, its layout changed.`,
    );
    process.exit(1);
  }
}

const clientFiles = filesIn(CLIENT_DIR);
const scripts = clientFiles.filter((file) => SCRIPT.test(file));
const withCss = [
  ...clientFiles.filter((file) => file.endsWith(".css")),
  ...filesIn("dist/server").filter((file) => SCRIPT.test(file)),
];

const problems = [
  ...withCss.flatMap((file) =>
    newMediaQueries(read(file)).map((rule) => `${file}: ${rule}`),
  ),
  ...scripts
    .filter((file) => hasNewSyntax(read(file)))
    .map((file) => `${file}: new JavaScript syntax`),
];
if (problems.length > 0) {
  console.error(
    "Safari 15 doesn't know what these files contain:\n" +
      [...new Set(problems)].map((problem) => `  ${problem}`).join("\n"),
  );
  process.exit(1);
}
console.log(
  `Safari 15 OK (${scripts.length} scripts, ${withCss.length} files that can hold CSS).`,
);

/** @param {string} dir @returns {string[]} all files below it, or none */
function filesIn(dir) {
  if (!existsSync(dir)) return [];
  return readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => `${entry.parentPath}/${entry.name}`)
    .sort();
}

/** @param {string} file */
function read(file) {
  return readFileSync(file, "utf8");
}
