-- The product catalog (spec/SPEC-catalog.md): one row per product, with an
-- optional list of variants. See src/lib/normalize.ts for the two keys:
-- unique_key (no capitals, accents kept: "Pâte" and "Pâté" are two names) is
-- what a name is unique by; name_key (no accents either) is what searches
-- match and lists sort by. `position` is a fractional-indexing key giving the
-- single global store order, compared byte by byte.
CREATE TABLE products (
  id         TEXT PRIMARY KEY,
  name       TEXT NOT NULL,
  unique_key TEXT NOT NULL UNIQUE,
  name_key   TEXT NOT NULL,
  position   TEXT NOT NULL UNIQUE COLLATE BINARY,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

-- Variants are their own table, so several attribute groups per product can
-- come later (a variant_groups table and a nullable group_id) without a
-- rewrite. `position` is 0..n-1 within the product.
CREATE TABLE product_variants (
  id         TEXT PRIMARY KEY,
  product_id TEXT NOT NULL REFERENCES products(id) ON DELETE CASCADE,
  name       TEXT NOT NULL,
  unique_key TEXT NOT NULL,
  name_key   TEXT NOT NULL,
  position   INTEGER NOT NULL,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  UNIQUE (product_id, unique_key)
);

-- Duplicate checks and the alphabetical list look products up by name_key.
CREATE INDEX products_name_key ON products (name_key);

UPDATE meta SET value = '2' WHERE key = 'schema_version';
