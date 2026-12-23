-- The recipes (spec/SPEC-recipes.md). A recipe is a draft unless the row says
-- otherwise, so a forgotten value publishes nothing. `slug` is its public
-- address: a change breaks shared links. name_key sorts the list, as for the
-- products. `steps` is a JSON array of plain texts, in order.
CREATE TABLE recipes (
  id         TEXT PRIMARY KEY,
  slug       TEXT NOT NULL UNIQUE,
  name       TEXT NOT NULL,
  name_key   TEXT NOT NULL,
  draft      INTEGER NOT NULL DEFAULT 1 CHECK (draft IN (0, 1)),
  steps      TEXT NOT NULL DEFAULT '[]'
             CHECK (json_valid(steps) AND json_type(steps) = 'array'),
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

-- An id is unique already: this index is only here because the foreign key on
-- the pair (product_id, variant_id) below needs one on its two columns.
CREATE UNIQUE INDEX product_variants_pair ON product_variants (product_id, id);

-- One row per line of a recipe: a product, a text to show (`label`), or both.
-- `position` is the order from 0, and may repeat within a recipe. `unit` is
-- the code of a fixed measure and `unit_word` a free word in the singular
-- ("gousse"); the code knows the measures, not the database. SQLite takes a
-- text in a REAL column, so the check on quantity looks at its type too. A
-- product or variant in use can't be deleted, and the pair makes sure that the
-- variant belongs to the product (not checked when there is no variant).
CREATE TABLE recipe_ingredients (
  id         TEXT PRIMARY KEY,
  recipe_id  TEXT NOT NULL REFERENCES recipes(id) ON DELETE CASCADE,
  position   INTEGER NOT NULL,
  quantity   REAL CHECK (quantity IS NULL
             OR (typeof(quantity) = 'real' AND quantity >= 0.01)),
  unit       TEXT,
  unit_word  TEXT,
  product_id TEXT REFERENCES products(id) ON DELETE RESTRICT,
  variant_id TEXT,
  label      TEXT,
  note       TEXT,
  CHECK (product_id IS NOT NULL OR label IS NOT NULL),
  CHECK (variant_id IS NULL OR product_id IS NOT NULL),
  CHECK (unit IS NULL OR unit_word IS NULL),
  CHECK (quantity IS NOT NULL OR (unit IS NULL AND unit_word IS NULL)),
  FOREIGN KEY (product_id, variant_id)
    REFERENCES product_variants (product_id, id) ON DELETE RESTRICT
);

-- The first reads a recipe in order; the second is for the deletion of a
-- product or a variant.
CREATE INDEX recipe_ingredients_recipe ON recipe_ingredients (recipe_id, position);
CREATE INDEX recipe_ingredients_product ON recipe_ingredients (product_id, variant_id);

-- The recipes that added a list entry. A row goes away with its entry or its
-- recipe, so it never blocks a deletion.
CREATE TABLE list_entry_sources (
  list_entry_id TEXT NOT NULL REFERENCES list_entries(id) ON DELETE CASCADE,
  recipe_id     TEXT NOT NULL REFERENCES recipes(id) ON DELETE CASCADE,
  created_at    INTEGER NOT NULL,
  PRIMARY KEY (list_entry_id, recipe_id)
);

CREATE INDEX list_entry_sources_recipe ON list_entry_sources (recipe_id);

UPDATE meta SET value = '5' WHERE key = 'schema_version';
