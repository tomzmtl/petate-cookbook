// Run before the e2e server starts. Gives the e2e run its own empty local D1
// in LOCAL_STATE_DIR, with every migration applied, so tests never write
// into the real data (data/d1) or the sandbox (.wrangler/state).
// astro.config.mjs points `astro preview` at the same directory when
// LOCAL_STATE_DIR is set (playwright.config.ts sets it).
//
// Then it loads the made-up recipes (tests/support/recipes.sql says which
// cases they show), and the data for the size budgets of the recipe pages:
//   /recettes/recette-de-budget       30 lines and 20 steps
//   /recettes/recette-de-budget-002   to -100: 99 published recipes, no lines

import { execFileSync } from "node:child_process";
import { rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { insertRow, sqlFile } from "../../scripts/lib/sql.mjs";
import { executeFile, query } from "../../scripts/lib/wrangler.mjs";
import { nameKey, uniqueKey } from "../../src/lib/normalize.ts";
import { keyBetween } from "../../src/lib/server/catalog/positions.ts";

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

load("tests/support/recipes.sql");
const [[last]] = query({ local: dir }, [
  "SELECT MAX(position) AS position FROM products",
]);
const budgetFile = join(dir, "budget.sql");
writeFileSync(budgetFile, sqlFile(budgetStatements(last.position)));
load(budgetFile);

function load(file) {
  if (!executeFile({ local: dir }, file)) {
    console.error(`Couldn't load ${file} in ${dir}`);
    process.exit(1);
  }
}

/** The data for the budgets. Its products come after `lastPosition`. */
function budgetStatements(lastPosition) {
  const now = Date.UTC(2026, 0, 1);
  const times = { created_at: now, updated_at: now };
  const keys = (name) => ({
    name,
    unique_key: uniqueKey(name),
    name_key: nameKey(name),
  });
  // UUIDs, as the API wants. The first part keeps them apart from the ids of
  // recipes.sql.
  const id = (kind, n) =>
    `b0d6e700-0000-4000-8000-${String(kind * 1000 + n).padStart(12, "0")}`;
  const [PRODUCT, VARIANT, RECIPE, LINE] = [1, 2, 3, 4];
  const recipe = (n, values) =>
    insertRow("recipes", {
      id: id(RECIPE, n),
      name_key: nameKey(values.name),
      draft: 0,
      ...values,
      ...times,
    });

  const STEPS = [
    "Préchauffer le four à 180 °C et huiler légèrement un grand plat allant au four.",
    "Couper les légumes en morceaux de même taille, pour que la cuisson soit égale, puis les étaler dans le plat.",
    "Dans un petit bol, mélanger l’huile, les épices et une pincée de sel. Verser sur les légumes et bien remuer.",
    "Enfourner pendant 25 minutes, en remuant à la moitié du temps, jusqu’à ce que les bords soient dorés.",
    "Laisser reposer 5 minutes hors du four, goûter et corriger l’assaisonnement avant de servir.",
  ];
  const steps = Array.from(
    { length: 20 },
    (_, i) => `Étape ${i + 1}. ${STEPS[i % STEPS.length]}`,
  );
  const QUANTITIES = [
    { quantity: 250, unit: "g" },
    { quantity: 1.5, unit: "cup" },
    { quantity: 2, unit_word: "gousse" },
    { quantity: 0.5, unit: "tsp" },
    { quantity: 3 },
  ];

  const statements = [
    recipe(1, {
      slug: "recette-de-budget",
      name: "Recette de budget",
      steps: JSON.stringify(steps),
    }),
  ];
  let position = lastPosition;
  for (let n = 1; n <= 30; n++) {
    const number = String(n).padStart(2, "0");
    const hasVariant = n % 3 === 0;
    position = keyBetween(position, null);
    statements.push(
      insertRow("products", {
        id: id(PRODUCT, n),
        ...keys(`Ingrédient de budget ${number}`),
        position,
        ...times,
      }),
    );
    if (hasVariant) {
      statements.push(
        insertRow("product_variants", {
          id: id(VARIANT, n),
          product_id: id(PRODUCT, n),
          ...keys("en conserve"),
          position: 0,
          ...times,
        }),
      );
    }
    statements.push(
      insertRow("recipe_ingredients", {
        id: id(LINE, n),
        recipe_id: id(RECIPE, 1),
        position: n - 1,
        ...QUANTITIES[n % QUANTITIES.length],
        product_id: id(PRODUCT, n),
        variant_id: hasVariant ? id(VARIANT, n) : null,
        label: n % 4 === 0 ? `Légume du marché ${number}` : null,
        note: n % 2 === 0 ? "coupé en petits morceaux" : null,
      }),
    );
  }
  for (let n = 2; n <= 100; n++) {
    const number = String(n).padStart(3, "0");
    statements.push(
      recipe(n, {
        slug: `recette-de-budget-${number}`,
        name: `Recette de budget ${number}`,
      }),
    );
  }
  return statements;
}
