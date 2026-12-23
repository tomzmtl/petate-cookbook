// What stops the made-up recipes (tests/support/recipes.sql) from going into
// a database (spec/SPEC-recipes.md, "Test data and the one real recipe").
// Pure: no Node import, so the unit tests can run it in workerd.

/**
 * @typedef {{ id: string, name: string, unique_key: string, position: string }} Product
 * @typedef {{ id: string, product_id: string, name: string, unique_key: string }} Variant
 * @typedef {{ id: string, name: string, slug: string }} Recipe
 * @typedef {{ products: Product[], variants: Variant[], recipes: Recipe[] }} Rows
 */

/**
 * One sentence for each row of the database that is in the way of a row of
 * the file. The file updates its own rows by id, so those are never in the
 * way of themselves, also when somebody renamed or moved them.
 *
 * @param {Rows} seed the rows of the file
 * @param {Rows} current the rows of the database
 * @returns {string[]}
 */
export function seedConflicts(seed, current) {
  const conflicts = [];
  const present = new Set(current.products.map(({ id }) => id));

  for (const product of seed.products) {
    const others = current.products.filter(({ id }) => id !== product.id);
    const sameName = others.find((o) => o.unique_key === product.unique_key);
    if (sameName) {
      conflicts.push(
        `Another product already has the name "${sameName.name}".`,
      );
    }
    // The file sets the position of a new product only.
    const samePlace = others.find((o) => o.position === product.position);
    if (samePlace && !present.has(product.id)) {
      conflicts.push(
        `The product "${samePlace.name}" already has the place of "${product.name}" in the store order.`,
      );
    }
  }

  for (const variant of seed.variants) {
    const same = current.variants.find(
      (other) =>
        other.id !== variant.id &&
        other.product_id === variant.product_id &&
        other.unique_key === variant.unique_key,
    );
    if (same) {
      const product = seed.products.find(({ id }) => id === variant.product_id);
      conflicts.push(
        `Another variant of "${product?.name}" already has the name "${same.name}".`,
      );
    }
  }

  for (const recipe of seed.recipes) {
    const same = current.recipes.find(
      (other) => other.id !== recipe.id && other.slug === recipe.slug,
    );
    if (same) {
      conflicts.push(
        `The recipe "${same.name}" already has the address "${same.slug}".`,
      );
    }
  }
  return conflicts;
}
