/**
 * Whether a D1 error is a UNIQUE constraint refusing a write: another request
 * took the same value between our check and our write.
 */
export function isUniqueViolation(error: unknown): boolean {
  return error instanceof Error && error.message.includes("UNIQUE constraint");
}
