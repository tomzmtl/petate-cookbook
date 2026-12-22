-- The tags a product had in apisserie (spec/SPEC-catalog-import.md): a JSON
-- array of plain strings, each exactly as it was there (not trimmed, empty
-- and duplicate ones included). NULL when there were none. No page reads it:
-- it keeps the source of the imported variants for later.
ALTER TABLE products ADD COLUMN legacy_tags TEXT;

UPDATE meta SET value = '4' WHERE key = 'schema_version';
