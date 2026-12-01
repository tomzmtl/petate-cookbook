/** Reads the schema version recorded by the migrations in the `meta` table. */
export async function getSchemaVersion(db: D1Database): Promise<number> {
  const row = await db
    .prepare("SELECT value FROM meta WHERE key = 'schema_version'")
    .first<{ value: string }>();
  if (row === null) {
    throw new Error("meta.schema_version is missing: run the migrations");
  }
  return Number(row.value);
}
