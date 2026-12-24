// The pure rules of the skill /recette (spec/SPEC-recipe-skill.md, "The recipe
// file"): reads a recipe file and finds its products in the catalog. No file
// access and no Node import, so the unit tests can run it in workerd. The rules
// for names, quantities, units and recipes are those of src/lib/, as in the
// editor.

import {
  cleanName,
  MAX_NAME_LENGTH,
  nameKey,
  namesClash,
  uniqueKey,
  validateName,
} from "../../src/lib/normalize.ts";
import {
  checkRecipe,
  LIMITS,
  MAX_QUANTITY,
  MIN_QUANTITY,
} from "../../src/lib/recipes/rules.ts";
import { slugFromName } from "../../src/lib/recipes/slug.ts";
import { readQuantity, readUnit } from "../../src/lib/recipes/typed.ts";

/**
 * @typedef {import("../../src/lib/recipes/rules.ts").RecipeInput} RecipeInput
 * @typedef {import("../../src/lib/recipes/rules.ts").Problem} Problem
 *
 * @typedef {{ product: string, variant: string | null }} NewItem
 * @typedef {{
 *   quantity: number | null, unit: string | null, unitWord: string | null,
 *   product: string | null, variant: string | null, text: string | null,
 *   note: string | null,
 * }} Ingredient has a product or a text, never both
 * @typedef {{
 *   name: string, slug: string, create: NewItem[],
 *   ingredients: Ingredient[], steps: string[],
 * }} RecipeFile
 *
 * @typedef {{
 *   products: {
 *     id: string, name: string, position: string,
 *     variants: { id: string, name: string, position: number }[],
 *   }[],
 *   recipes: { id: string, name: string, slug: string }[],
 * }} State what the database holds
 *
 * @typedef {{
 *   recipe: RecipeInput,
 *   newProducts: { id: string, name: string }[],
 *   newVariants: { id: string, productId: string, name: string }[],
 *   names: ({ product: string, variant: string | null } | null)[],
 * }} Plan `names` has the names of each line as the catalog writes them, or
 *   null for plain text
 */

const FILE_KEYS = ["name", "slug", "create", "ingredients", "steps"];
const CREATE_KEYS = ["product", "variant"];
const INGREDIENT_KEYS = [
  "quantity",
  "unit",
  "product",
  "variant",
  "text",
  "note",
];

// cleanName makes a space of a tab and of a line break, so these are correct.
const CONTROL = /(?![\t\n\r])\p{Cc}/u;

// Characters that can change the terminal or the order of its text. Not the
// joiner that holds emoji together.
const UNPRINTABLE = /(?!\u200d)[\p{Cc}\p{Cf}\u2028\u2029]/gu;

/**
 * The text with each control and format character as `\uXXXX`. In a JSON text,
 * these are escapes, so its value stays the same.
 *
 * @param {string} text
 */
export function printable(text) {
  return text.replace(UNPRINTABLE, (character) =>
    character
      .split("")
      .map((unit) => `\\u${unit.charCodeAt(0).toString(16).padStart(4, "0")}`)
      .join(""),
  );
}

/**
 * A text from the file or the database, for a mistake.
 *
 * @param {string} text
 */
function quoted(text) {
  return printable(JSON.stringify(text));
}

/**
 * Checks the parsed JSON of a recipe file, or gives all its mistakes. Each one
 * starts with its place, counted from 1: `ingredients[2].quantity: …`.
 *
 * @param {unknown} value
 * @returns {{ ok: true, file: RecipeFile } | { ok: false, mistakes: string[] }}
 */
export function readRecipeFile(value) {
  if (!isObject(value)) {
    return { ok: false, mistakes: ["file: must be a JSON object"] };
  }

  /** @type {string[]} */
  const mistakes = [];
  checkKeys(value, FILE_KEYS, "file", mistakes);

  const name = readText(value.name, "name", mistakes);
  const slug =
    value.slug === undefined
      ? slugFromName(name)
      : readText(value.slug, "slug", mistakes);
  const create =
    value.create === undefined
      ? []
      : readList(value.create, "create", mistakes, readNewItem);
  const ingredients = readList(
    value.ingredients,
    "ingredients",
    mistakes,
    readIngredient,
  );
  const steps = readList(value.steps, "steps", mistakes, readText);

  if (mistakes.length > 0) return { ok: false, mistakes };
  return {
    ok: true,
    // With no mistake, no item was left out as null.
    file: {
      name,
      slug,
      create: create.filter((item) => item !== null),
      ingredients: ingredients.filter((item) => item !== null),
      steps,
    },
  };
}

/**
 * @param {unknown} value
 * @returns {value is Record<string, unknown>}
 */
function isObject(value) {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * @param {Record<string, unknown>} value
 * @param {string[]} known
 * @param {string} place
 * @param {string[]} mistakes
 */
function checkKeys(value, known, place, mistakes) {
  for (const key of Object.keys(value)) {
    if (!known.includes(key)) {
      mistakes.push(`${place}: the key ${quoted(key)} is not known`);
    }
  }
}

/**
 * The text as it is in the file. Empty after a mistake.
 *
 * @param {unknown} value
 * @param {string} place
 * @param {string[]} mistakes
 */
function readText(value, place, mistakes) {
  const wrong = textMistake(value);
  if (wrong) mistakes.push(`${place}: ${wrong}`);
  return typeof value === "string" && !wrong ? value : "";
}

/** @param {unknown} value */
function textMistake(value) {
  if (value === undefined) return "is required";
  if (typeof value !== "string") return "must be a text";
  if (CONTROL.test(value)) return "has a control character";
  if (!value.isWellFormed()) return "has a broken character";
  return null;
}

/**
 * @template T
 * @param {unknown} value
 * @param {string} place
 * @param {string[]} mistakes
 * @param {(item: unknown, place: string, mistakes: string[]) => T} readItem
 * @returns {T[]}
 */
function readList(value, place, mistakes, readItem) {
  if (!Array.isArray(value)) {
    mistakes.push(
      `${place}: ${value === undefined ? "is required" : "must be a list"}`,
    );
    return [];
  }
  return value.map((item, index) =>
    readItem(item, `${place}[${index + 1}]`, mistakes),
  );
}

/**
 * @param {unknown} value
 * @param {string} place
 * @param {string[]} mistakes
 * @returns {NewItem | null}
 */
function readNewItem(value, place, mistakes) {
  if (!isObject(value)) {
    mistakes.push(`${place}: must be an object`);
    return null;
  }
  checkKeys(value, CREATE_KEYS, place, mistakes);
  return {
    product: readText(value.product, `${place}.product`, mistakes),
    variant:
      value.variant === undefined
        ? null
        : readText(value.variant, `${place}.variant`, mistakes),
  };
}

/**
 * @param {unknown} value
 * @param {string} place
 * @param {string[]} mistakes
 * @returns {Ingredient | null}
 */
function readIngredient(value, place, mistakes) {
  if (!isObject(value)) {
    mistakes.push(`${place}: must be an object`);
    return null;
  }
  checkKeys(value, INGREDIENT_KEYS, place, mistakes);

  // Null is the same as an absent key, except for `product` and `text`.
  /** @param {string} key */
  const optional = (key) =>
    value[key] === undefined || value[key] === null
      ? null
      : readText(value[key], `${place}.${key}`, mistakes);
  /** @param {string} key */
  const item = (key) =>
    value[key] === undefined
      ? null
      : readText(value[key], `${place}.${key}`, mistakes);

  const quantity = readAmount(value.quantity, `${place}.quantity`, mistakes);
  const { unit, unitWord } = readUnit(optional("unit") ?? "");
  const product = item("product");
  const variant = optional("variant");
  const text = item("text");
  const note = optional("note");

  if ((product === null) === (text === null)) {
    mistakes.push(`${place}: needs a product or a text, and not both`);
  }
  if (variant !== null && product === null) {
    mistakes.push(`${place}.variant: needs a product`);
  }
  return { quantity, unit, unitWord, product, variant, text, note };
}

/**
 * checkRecipe checks the range of a number.
 *
 * @param {unknown} value
 * @param {string} place
 * @param {string[]} mistakes
 */
function readAmount(value, place, mistakes) {
  if (value === undefined || value === null) return null;
  if (typeof value === "number") return value;
  if (typeof value !== "string") {
    mistakes.push(`${place}: must be a number or a text`);
    return null;
  }
  const wrong = textMistake(value);
  const quantity = wrong ? null : readQuantity(value);
  if (wrong) mistakes.push(`${place}: ${wrong}`);
  if (quantity === undefined) {
    mistakes.push(`${place}: ${quoted(value)} is not a quantity`);
  }
  return quantity ?? null;
}

/**
 * Finds the products of the file in the catalog and in its `create`, and makes
 * the ids of the new ones. Or gives all the mistakes.
 *
 * @param {RecipeFile} file
 * @param {State} state
 * @returns {{ ok: true, plan: Plan } | { ok: false, mistakes: string[] }}
 */
export function resolveRecipe(file, state) {
  /** @type {string[]} */
  const mistakes = [];
  const { catalog, newProducts, newVariants } = createItems(
    file,
    state,
    mistakes,
  );

  /** @type {Plan["names"]} */
  const names = [];
  const lines = file.ingredients.map((ingredient, index) => {
    const { quantity, unit, unitWord, text, note } = ingredient;
    const found = findItem(ingredient, catalog, index, mistakes);
    names.push(
      found && {
        product: found.product.name,
        variant: found.variant?.name ?? null,
      },
    );
    return {
      quantity,
      unit,
      unitWord,
      productId: found?.product.id ?? null,
      variantId: found?.variant?.id ?? null,
      label: text,
      note,
    };
  });

  for (const { name, slug } of state.recipes) {
    if (slug === file.slug || nameKey(name) === nameKey(file.name)) {
      const field = slug === file.slug ? "slug" : "name";
      mistakes.push(
        `${field}: the recipe ${quoted(name)} exists already, at /recettes/${printable(slug)}`,
      );
    }
  }

  const { name, slug, steps } = file;
  const checked = checkRecipe({ name, slug, draft: true, steps, lines });
  if (!checked.ok) {
    for (const problem of checked.problems) {
      // A product that was not found has its mistake already.
      const line =
        problem.index === null ? null : file.ingredients[problem.index];
      if (problem.field === "item" && line?.product != null) continue;
      mistakes.push(problemText(problem));
    }
  }

  if (!checked.ok || mistakes.length > 0) return { ok: false, mistakes };
  return {
    ok: true,
    plan: { recipe: checked.recipe, newProducts, newVariants, names },
  };
}

/**
 * @typedef {{ id: string, name: string }} Named
 * @typedef {Named & { variants: Named[] }} KnownProduct
 */

/**
 * The catalog with the items of `create` added, and what is new in it. An item
 * with a mistake is added too, so that its lines give no second mistake.
 *
 * @param {RecipeFile} file
 * @param {State} state
 * @param {string[]} mistakes
 */
function createItems(file, state, mistakes) {
  /** @type {KnownProduct[]} */
  const catalog = state.products.map(({ id, name, variants }) => ({
    id,
    name,
    variants: [...variants],
  }));
  /** @type {Plan["newProducts"]} */
  const newProducts = [];
  /** @type {Plan["newVariants"]} */
  const newVariants = [];

  file.create.forEach((item, index) => {
    const place = `create[${index + 1}]`;

    let product = findNamed(catalog, item.product);
    if (!product) {
      checkNewName(item.product, catalog, `${place}.product`, mistakes);
      const added = newNamed(item.product);
      product = { ...added, variants: [] };
      catalog.push(product);
      newProducts.push(added);
    }

    if (item.variant !== null && !findNamed(product.variants, item.variant)) {
      checkNewName(
        item.variant,
        product.variants,
        `${place}.variant`,
        mistakes,
      );
      const added = newNamed(item.variant);
      product.variants.push(added);
      newVariants.push({ ...added, productId: product.id });
    }

    if (!file.ingredients.some((ingredient) => uses(ingredient, item))) {
      mistakes.push(`${place}: no ingredient uses it`);
    }
  });

  return { catalog, newProducts, newVariants };
}

/**
 * @template {Named} T
 * @param {T[]} list
 * @param {string} name
 */
function findNamed(list, name) {
  return list.find((one) => uniqueKey(one.name) === uniqueKey(name));
}

/**
 * @param {string} name
 * @returns {Named}
 */
function newNamed(name) {
  return { id: crypto.randomUUID(), name: cleanName(name) };
}

/**
 * @param {string} name
 * @param {Named[]} existing
 * @param {string} place
 * @param {string[]} mistakes
 */
function checkNewName(name, existing, place, mistakes) {
  const problem = validateName(name);
  if (problem) {
    mistakes.push(
      problem === "empty"
        ? `${place}: is empty`
        : `${place}: has more than ${MAX_NAME_LENGTH} characters`,
    );
    return;
  }
  const other = existing.find((one) => namesClash(name, one.name));
  if (other) {
    mistakes.push(
      `${place}: ${quoted(name)} is too close to ${quoted(other.name)}, which exists already`,
    );
  }
}

/**
 * @param {Ingredient} ingredient
 * @param {NewItem} item
 */
function uses({ product, variant }, item) {
  if (product === null || uniqueKey(product) !== uniqueKey(item.product)) {
    return false;
  }
  if (item.variant === null) return true;
  return variant !== null && uniqueKey(variant) === uniqueKey(item.variant);
}

/**
 * The product and the variant of a line. Null for plain text, and after a
 * mistake.
 *
 * @param {Ingredient} ingredient
 * @param {KnownProduct[]} catalog
 * @param {number} index
 * @param {string[]} mistakes
 */
function findItem(ingredient, catalog, index, mistakes) {
  if (ingredient.product === null) return null;
  const place = `ingredients[${index + 1}]`;

  const product = findNamed(catalog, ingredient.product);
  if (!product) {
    mistakes.push(
      `${place}.product: ${quoted(ingredient.product)} is not in the catalog and not in \`create\``,
    );
    return null;
  }
  if (ingredient.variant === null) return { product, variant: null };

  const variant = findNamed(product.variants, ingredient.variant);
  if (!variant) {
    mistakes.push(
      `${place}.variant: ${quoted(product.name)} has no variant ${quoted(ingredient.variant)}, in the catalog or in \`create\``,
    );
    return null;
  }
  return { product, variant };
}

/**
 * A problem of checkRecipe with the place and the words of the recipe file.
 *
 * @param {Problem} problem
 */
function problemText({ field, index, reason }) {
  if (field === "lines" || field === "steps") {
    const place = field === "lines" ? "ingredients" : "steps";
    return reason === "too-many"
      ? `${place}: has more than ${LIMITS[field]} items`
      : `${place}: is empty`;
  }

  const row = (index ?? 0) + 1;
  const place =
    index === null
      ? field
      : field === "step"
        ? `steps[${row}]`
        : `ingredients[${row}].${field === "item" ? "text" : field}`;

  if (field === "quantity") {
    return reason === "missing"
      ? `${place}: is required, because the ingredient has a unit`
      : `${place}: must be from ${MIN_QUANTITY} to ${MAX_QUANTITY}`;
  }
  if (reason === "too-long" && field !== "variant") {
    return `${place}: has more than ${LIMITS[field]} characters`;
  }
  if (field === "slug") {
    return `${place}: ${reason === "missing" ? "is empty, and the name gives none" : "is not an address"}. Use small letters with no accent, digits, and single hyphens between them`;
  }
  return `${place}: ${reason === "missing" ? "is empty" : "is not correct"}`;
}
