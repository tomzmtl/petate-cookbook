/**
 * Whether a D1 error is a UNIQUE constraint refusing a write: another request
 * took the same value between our check and our write.
 */
export function isUniqueViolation(error: unknown): boolean {
  return error instanceof Error && error.message.includes("UNIQUE constraint");
}

/**
 * Whether a D1 error is a foreign key refusing a write, such as the deletion
 * of a product that a recipe uses. By its text: the extended code isn't the
 * same for a deletion and for an insert.
 */
export function isForeignKeyViolation(error: unknown): boolean {
  return (
    error instanceof Error && error.message.includes("FOREIGN KEY constraint")
  );
}
