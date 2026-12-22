// Saves apisserie's two tables, unchanged, in data/apisserie/<YYYY-MM-DD>/:
//   npm run import:snapshot
// It only reads DynamoDB, with the owner's AWS credentials: one scan of each
// table below, and no other AWS call. `import:catalog` does all the cleaning,
// so nobody edits the files. data/ is gitignored: they're personal data.

import { spawnSync } from "node:child_process";
import { mkdirSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const PRODUCT_TABLE = "productTable-staging";
const ZONE_TABLE = "zoneTable-staging";
const REGION = "us-east-1";
const MAX_BUFFER = 256 * 1024 * 1024;

if (process.argv.length > 2) {
  fail("import:snapshot takes no arguments. Nothing was read.");
}

// Both reads come first, so a failed one leaves an earlier snapshot as it was.
const products = scan(PRODUCT_TABLE);
const zones = scan(ZONE_TABLE);

const folder = join("data/apisserie", localDate(new Date()));
mkdirSync(folder, { recursive: true });
const files = [
  { path: join(folder, "products.json"), bytes: products.bytes },
  { path: join(folder, "zones.json"), bytes: zones.bytes },
];
for (const { path, bytes } of files) writeFileSync(`${path}.tmp`, bytes);
for (const { path } of files) renameSync(`${path}.tmp`, path);

console.log(`Snapshot saved in ${folder}`);
console.log(`${products.count} products, ${zones.count} zones`);

/** Reads a whole table: the AWS CLI follows the pages by itself. */
function scan(table) {
  const { status, stdout, error } = spawnSync(
    "aws",
    [
      ...["dynamodb", "scan", "--table-name", table, "--region", REGION],
      ...["--output", "json", "--no-cli-pager"],
    ],
    { maxBuffer: MAX_BUFFER, stdio: ["ignore", "pipe", "inherit"] },
  );
  if (error) fail(`Couldn't read ${table}: ${error.message}`);
  if (status !== 0) {
    fail(
      `Couldn't read ${table}: aws exited with ${status}. Nothing was saved.`,
    );
  }
  const count = itemCount(stdout);
  if (count === null) {
    fail(`The answer for ${table} isn't a list of items. Nothing was saved.`);
  }
  return { bytes: stdout, count };
}

/** How many items a scan's output holds, or null if it isn't one. */
function itemCount(bytes) {
  try {
    const items = JSON.parse(bytes.toString("utf8"))?.Items;
    return Array.isArray(items) ? items.length : null;
  } catch {
    return null;
  }
}

/** YYYY-MM-DD on this machine's clock, not in UTC. */
function localDate(date) {
  const two = (n) => String(n).padStart(2, "0");
  return `${date.getFullYear()}-${two(date.getMonth() + 1)}-${two(date.getDate())}`;
}

function fail(message) {
  console.error(message);
  process.exit(1);
}
