-- Proves the migration pipeline end to end. Product and recipe tables come
-- with their own modules.
CREATE TABLE meta (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

INSERT INTO meta (key, value) VALUES ('schema_version', '1');
