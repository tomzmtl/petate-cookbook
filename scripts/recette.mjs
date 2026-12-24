// What Claude runs for the skill /recette (spec/SPEC-recipe-skill.md, "The
// script"). It has no npm command, because the owner never calls it:
//   node scripts/recette.mjs catalog [--to <place>]          what the database has, as JSON
//   node scripts/recette.mjs check   [--to <place>] <file>   the recipe, or its mistakes
//   node scripts/recette.mjs save    --to <place> <file>     writes the draft
// `catalog` and `check` only read. It makes no database and applies no
// migration. A dev server can use the same database, so a call waits while the
// database is busy.

import { existsSync, readFileSync } from "node:fs";
import { setTimeout as wait } from "node:timers/promises";
import { compareNames } from "../src/lib/normalize.ts";
import { readUnit } from "../src/lib/recipes/typed.ts";
import { VARIANT_ORDER } from "../src/lib/server/catalog/positions.ts";
import { hasDatabase, REAL, REHEARSAL, SANDBOX } from "./lib/local-db.mjs";
import {
  formatCatalog,
  formatRecipe,
  printable,
  readRecipeFile,
  resolveRecipe,
  saveStatements,
} from "./lib/recipe-file.mjs";
import { sqlFile } from "./lib/sql.mjs";
import { query } from "./lib/wrangler.mjs";

/**
 * @typedef {import("./lib/wrangler.mjs").Target} Target
 * @typedef {import("./lib/recipe-file.mjs").State} State
 * @typedef {{ name: string, target: Target, where: string }} Place
 */

/** @type {Place[]} `name` is the word of `--to` */
const PLACES = [
  {
    name: "local",
    target: { local: REAL },
    where: `the local data (${REAL})`,
  },
  {
    name: "production",
    target: "remote",
    where: "production (https://recettes.petate.workers.dev)",
  },
  {
    name: "sandbox",
    target: { local: SANDBOX },
    where: `the sandbox (${SANDBOX})`,
  },
  {
    name: "rehearsal",
    target: { local: REHEARSAL },
    where: `the rehearsal (${REHEARSAL})`,
  },
];

const USAGE = `Usage:
  node scripts/recette.mjs catalog [--to <place>]
  node scripts/recette.mjs check   [--to <place>] <file>
  node scripts/recette.mjs save    --to <place> <file>
<place> is ${PLACES.map(({ name }) => name).join(", ")}.`;

const KEPT = "data/recettes";
const BUSY_LIMIT_MS = 10_000;
const BUSY_PAUSE_MS = 500;

try {
  await main();
} catch (error) {
  fail(error.message);
}

async function main() {
  // The default place depends on a file of this folder. In another folder it
  // would be production.
  if (!existsSync("scripts/recette.mjs")) {
    fail("Run this from the folder of the cookbook.");
  }

  const { action, to, file } = readArguments(process.argv.slice(2));
  if (action === "save") refuseWrongPlace(to);
  const place = placeOf(to ?? defaultPlace());

  if (action === "catalog") return catalog(place);
  console.log(`Place: ${place.name}, ${place.where}\n`);
  if (action === "check") return check(place, file);
  fail("Not saved: save is not built yet");
}

/**
 * The local data while `npm run db:push` exists, because production is then a
 * copy of it. The task of the switch removes that command, and so moves the
 * skill to production: nobody can forget it. Somebody must then check that
 * /recette works there.
 */
function defaultPlace() {
  return existsSync("scripts/db-push.mjs") ? "local" : "production";
}

/** @param {string} name */
function placeOf(name) {
  return PLACES.find((place) => place.name === name) ?? fail(USAGE);
}

/** @param {string[]} args */
function readArguments([action, ...rest]) {
  /** @type {string | null} */
  let to = null;
  const files = [];
  while (rest.length > 0) {
    const arg = rest.shift() ?? "";
    if (arg === "--to" && to === null) to = placeOf(rest.shift() ?? "").name;
    else if (arg === "" || arg.startsWith("-")) fail(USAGE);
    else files.push(arg);
  }

  const count = { catalog: 0, check: 1, save: 1 }[action ?? ""];
  if (count === undefined || files.length !== count) fail(USAGE);
  return { action, to, file: files[0] };
}

/**
 * A yes for one place never writes in another: a save always names its place,
 * and it can't be the one of the two that isn't the source now.
 *
 * @param {string | null} to
 */
function refuseWrongPlace(to) {
  const source = defaultPlace();
  if (to === null) {
    fail(`Not saved: save needs its place, for example --to ${source}`);
  }
  if ((to === "local" || to === "production") && to !== source) {
    fail(
      `Not saved: --to ${to} is refused, because the recipes now go in ${placeOf(source).where}: --to ${source}`,
    );
  }
}

/** @param {Place} place */
async function catalog(place) {
  const { state, unitWords } = await readDatabase(place);
  // Nothing else on stdout: Claude reads it as JSON.
  console.log(
    formatCatalog({ place: place.name, where: place.where, state, unitWords }),
  );
}

/**
 * Finds all that a save would refuse. Writes nothing.
 *
 * @param {Place} place
 * @param {string} path
 */
async function check(place, path) {
  const { bytes, value } = readJson(path);
  const read = readRecipeFile(value);
  if (!read.ok) return fail(read.mistakes.join("\n"));

  const { state } = await readDatabase(place);
  const resolved = resolveRecipe(read.file, state);
  if (!resolved.ok) return fail(resolved.mistakes.join("\n"));
  const { plan } = resolved;
  try {
    // Only for the checks of the SQL text. The id and the time don't matter.
    sqlFile(
      saveStatements(plan, state, { id: crypto.randomUUID(), now: Date.now() }),
    );
  } catch (error) {
    fail(`file: ${error.message}`);
  }

  console.log(`${formatRecipe(plan)}\n`);
  const kept = `${KEPT}/${plan.recipe.slug}.json`;
  console.log(`${kept}: ${compareKept(kept, bytes)}`);
}

/**
 * The message before the yes must say that a save replaces another recipe file.
 *
 * @param {string} kept
 * @param {Buffer} bytes
 */
function compareKept(kept, bytes) {
  if (!existsSync(kept)) return "no such file";
  return readFileSync(kept).equals(bytes)
    ? "the same content"
    : "another content, which a save replaces";
}

/** @param {string} path */
function readJson(path) {
  let bytes;
  try {
    bytes = readFileSync(path);
  } catch (error) {
    return fail(`Can't read the recipe file: ${error.message}`);
  }
  try {
    // `fatal`: a broken character must not become another one in silence.
    const text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    return { bytes, value: JSON.parse(text) };
  } catch {
    // Without the parser's message, which quotes the file.
    return fail("file: is not JSON in UTF-8");
  }
}

/**
 * What the database holds, all read at one moment, and the free unit words in
 * use.
 *
 * @param {Place} place
 * @returns {Promise<{ state: State, unitWords: string[] }>}
 */
async function readDatabase({ name, target, where }) {
  // Wrangler makes an empty database when there is none, so look first.
  if (target !== "remote" && !hasDatabase(target.local)) {
    const command =
      name === "sandbox" ? "\nTo make it: npm run db:migrate:sandbox" : "";
    fail(`There is no database in ${where}.${command}`);
  }

  let results;
  try {
    results = await patiently(() =>
      query(target, [
        "SELECT id, name, position FROM products ORDER BY name_key, unique_key, id",
        `SELECT id, product_id, name, position FROM product_variants ORDER BY product_id, ${VARIANT_ORDER}`,
        "SELECT id, name, slug FROM recipes ORDER BY name_key, id",
        "SELECT DISTINCT unit_word FROM recipe_ingredients WHERE unit_word IS NOT NULL",
      ]),
    );
  } catch (error) {
    if (!error.message.includes("no such table")) throw error;
    return fail(`The database has no tables for the recipes: ${where}.`);
  }

  const [products, variants, recipes, words] = results;
  const byProduct = Map.groupBy(variants, (row) => row.product_id);
  return {
    state: /** @type {State} */ ({
      products: products.map((row) => ({
        ...row,
        variants: byProduct.get(row.id) ?? [],
      })),
      recipes,
    }),
    // As listUnitWords (src/lib/server/recipes/recipes.ts): a word that the
    // editor reads as a measure is left out.
    unitWords: words
      .map((row) => String(row.unit_word))
      .filter((word) => readUnit(word).unit === null)
      .sort(compareNames),
  };
}

/**
 * Runs a call of `query` again while the database is busy: a dev server can
 * hold it. SQLite itself doesn't wait.
 *
 * @template T
 * @param {() => T} action
 * @returns {Promise<T>}
 */
async function patiently(action) {
  const end = Date.now() + BUSY_LIMIT_MS;
  for (;;) {
    try {
      return action();
    } catch (error) {
      if (!isBusy(error) || Date.now() + BUSY_PAUSE_MS >= end) throw error;
    }
    await wait(BUSY_PAUSE_MS);
  }
}

/** @param {Error} error */
function isBusy({ message }) {
  return /SQLITE_BUSY|database is locked/.test(message);
}

/**
 * A message can hold text of the file, of the database or of Wrangler.
 *
 * @param {string} message
 * @returns {never}
 */
function fail(message) {
  console.error(message.split("\n").map(printable).join("\n"));
  process.exit(1);
}
