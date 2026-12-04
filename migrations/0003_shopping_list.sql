-- The shopping list (spec/SPEC-shopping-list.md): one row per thing to buy,
-- a product with an optional variant. Deleting the product or the variant
-- takes the entry off the list. checked_at is when the entry last went into
-- the cart (null while it isn't in it); the cart lists the latest first.
CREATE TABLE list_entries (
  id         TEXT PRIMARY KEY,
  product_id TEXT NOT NULL REFERENCES products(id) ON DELETE CASCADE,
  variant_id TEXT REFERENCES product_variants(id) ON DELETE CASCADE,
  in_cart    INTEGER NOT NULL DEFAULT 0 CHECK (in_cart IN (0, 1)),
  created_at INTEGER NOT NULL,
  checked_at INTEGER
);

-- One entry per (product, variant), "no variant" included. A plain UNIQUE
-- (product_id, variant_id) wouldn't do: SQLite treats NULLs as distinct.
CREATE UNIQUE INDEX list_entries_pair
  ON list_entries (product_id, COALESCE(variant_id, ''));

UPDATE meta SET value = '3' WHERE key = 'schema_version';
