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
import {
  hasDatabase,
  portInUse,
  REAL,
  REHEARSAL,
  REHEARSAL_PORT,
  SANDBOX,
} from "./lib/local-db.mjs";
import {
  differences,
  formatCatalog,
  formatNewItems,
  formatRecipe,
  printable,
  READ_BACK,
  readRecipeFile,
  resolveRecipe,
  saveStatements,
} from "./lib/recipe-file.mjs";
import { sqlFile } from "./lib/sql.mjs";
import { query } from "./lib/wrangler.mjs";

/**
 * @typedef {import("./lib/wrangler.mjs").Target} Target
 * @typedef {import("./lib/recipe-file.mjs").State} State
 * @typedef {import("./lib/recipe-file.mjs").RecipeFile} RecipeFile
 * @typedef {import("./lib/recipe-file.mjs").Plan} Plan
 * @typedef {{
 *   name: string, target: Target, where: string,
 *   site: string, start: string | null,
 * }} Place `name` is the word of `--to`, and `start` the command that starts
 *   the site
 */

const PRODUCTION_SITE = "https://recettes.petate.workers.dev";

/** @type {Place[]} */
const PLACES = [
  {
    name: "local",
    target: { local: REAL },
    where: `the local data (${REAL})`,
    site: "http://localhost:4321",
    start: "npm run dev",
  },
  {
    name: "production",
    target: "remote",
    where: `production (${PRODUCTION_SITE})`,
    site: PRODUCTION_SITE,
    start: null,
  },
  {
    name: "sandbox",
    target: { local: SANDBOX },
    where: `the sandbox (${SANDBOX})`,
    site: "http://localhost:4331",
    start: "npm run dev:sandbox",
  },
  {
    name: "rehearsal",
    target: { local: REHEARSAL },
    where: `the rehearsal (${REHEARSAL})`,
    site: `http://localhost:${REHEARSAL_PORT}`,
    start: "npm run dev:rehearsal",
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
const CHANGE_ATTEMPTS = 3;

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
  if (action === "save") return save(place, file);
  console.log(`${placeLine(place)}\n`);
  return check(place, file);
}

/** @param {Place} place */
function placeLine({ name, where }) {
  return `Place: ${name}, ${where}`;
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
  const { bytes, file } = readRecipe(path);
  const { state } = await readDatabase(place);
  // The id and the time of the rows don't matter here.
  const { plan } = planSave(file, state, crypto.randomUUID());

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

/**
 * Writes the recipe as a draft, and prints one of the four results of
 * spec/SPEC-recipe-skill.md, "The save". An error means that the recipe is not
 * in the database.
 *
 * @param {Place} place
 * @param {string} path
 */
async function save(place, path) {
  let result;
  try {
    result = await write(place, readRecipe(path).file);
  } catch (error) {
    const lines = [
      `Not saved:${error.message.includes("\n") ? "\n" : " "}${error.message.trimEnd()}`,
      placeLine(place),
    ];
    if (existsSync(path)) lines.push(`The file is kept: ${path}`);
    return fail(lines.join("\n"));
  }

  const { id, plan, fields, unread } = result;
  if (unread) {
    process.exitCode = 2;
    return print(
      [
        "Not known",
        `Id: ${id}`,
        placeLine(place),
        `The recipe can't be read after the write: ${unread.message.trimEnd()}`,
        "Run check later. Do not save again before.",
      ].join("\n"),
    );
  }

  const lines = ["Saved"];
  if (fields.length > 0) {
    process.exitCode = 2;
    lines[0] = "Saved, but different";
    lines.push(`Different: ${fields.join(", ")}`);
  }
  lines.push(
    `Id: ${id}`,
    `Address: /recettes/${plan.recipe.slug}`,
    placeLine(place),
    `Link: ${place.site}/editeur/${id}`,
  );
  if (place.start && !(await portInUse(Number(new URL(place.site).port)))) {
    lines.push(`The site does not run. To start it: ${place.start}`);
  }
  print(`${lines.join("\n")}\n\n${formatNewItems("Created", plan)}`);
}

/**
 * Sends the rows as one batch, until the recipe is there. Only a read says if
 * it is: Wrangler can report an error for a write that worked, or that arrives
 * later. Each attempt has the same id for the recipe, so the database refuses
 * a second one, with its full batch.
 *
 * Throws when the recipe is not there. `unread` is the error of a read after a
 * write, also of the first read of a new attempt: nobody can then know.
 *
 * @param {Place} place
 * @param {RecipeFile} file
 * @returns {Promise<{ id: string, plan: Plan, fields: string[], unread: Error | null }>}
 */
async function write(place, file) {
  const id = crypto.randomUUID();
  /** @type {Plan | null} the plan of the last write */
  let plan = null;
  /** @type {number | null} */
  let busyEnd = null;
  let changes = 0;

  for (;;) {
    let state;
    try {
      ({ state } = await readDatabase(place));
    } catch (error) {
      if (!plan) throw error;
      // The write of the last attempt can have arrived late.
      return { id, plan, fields: [], unread: error };
    }
    const start = Date.now();
    /** @type {Error | null} */
    let refused = null;
    // Else a write of an earlier attempt arrived late.
    if (!plan || !state.recipes.some((recipe) => recipe.id === id)) {
      const next = planSave(file, state, id);
      plan = next.plan;
      try {
        query(place.target, next.statements);
      } catch (error) {
        refused = error;
      }
    }

    let results;
    try {
      results = await patiently(() => query(place.target, READ_BACK(id)));
    } catch (error) {
      return { id, plan, fields: [], unread: error };
    }
    if (results[0].length > 0) {
      return { id, plan, fields: differences(plan, results), unread: null };
    }

    if (!refused) {
      throw new Error(
        "Wrangler reported no error, but the recipe is not in the database.",
      );
    }
    if (isBusy(refused)) {
      busyEnd ??= start + BUSY_LIMIT_MS;
      if (Date.now() + BUSY_PAUSE_MS >= busyEnd) throw refused;
      await wait(BUSY_PAUSE_MS);
    } else if (/constraint failed/i.test(refused.message)) {
      // Something changed between the read and the write.
      changes++;
      if (changes === CHANGE_ATTEMPTS) throw refused;
    } else {
      throw refused;
    }
  }
}

/**
 * The rows of a save. Throws all the mistakes.
 *
 * @param {RecipeFile} file
 * @param {State} state
 * @param {string} id
 */
function planSave(file, state, id) {
  const resolved = resolveRecipe(file, state);
  if (!resolved.ok) throw new Error(resolved.mistakes.join("\n"));
  const { plan } = resolved;
  const statements = saveStatements(plan, state, { id, now: Date.now() });
  try {
    sqlFile(statements); // only for its checks of the SQL text
  } catch (error) {
    throw new Error(`file: ${error.message}`);
  }
  return { plan, statements };
}

/** @param {string} path */
function readRecipe(path) {
  const { bytes, value } = readJson(path);
  const read = readRecipeFile(value);
  if (!read.ok) throw new Error(read.mistakes.join("\n"));
  return { bytes, file: read.file };
}

/** @param {string} path */
function readJson(path) {
  let bytes;
  try {
    bytes = readFileSync(path);
  } catch (error) {
    throw new Error(`Can't read the recipe file: ${error.message}`);
  }
  try {
    // `fatal`: a broken character must not become another one in silence.
    const text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    return { bytes, value: JSON.parse(text) };
  } catch {
    // Without the parser's message, which quotes the file.
    throw new Error("file: is not JSON in UTF-8");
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
    throw new Error(`There is no database in ${where}.${command}`);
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
    throw new Error(`The database has no tables for the recipes: ${where}.`);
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
 * @param {string} message
 * @returns {never}
 */
function fail(message) {
  print(message, console.error);
  process.exit(1);
}

/**
 * A message can hold text of the file, of the database or of Wrangler.
 *
 * @param {string} message
 */
function print(message, write = console.log) {
  write(message.split("\n").map(printable).join("\n"));
}
