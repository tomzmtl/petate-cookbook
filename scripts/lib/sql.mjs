// Writes SQL text for the scripts. Wrangler applies it as one batch: the import
// and the push give it a file, and the skill /recette gives it the statements
// in a command. No Node import: the unit tests run in workerd.

/** D1 refuses a statement of more than 100 KB. */
const MAX_STATEMENT_BYTES = 100_000;

/**
 * A value as SQL text. Doubling the quotes is all a string needs. Throws for
 * anything that SQL text can't hold exactly.
 *
 * @param {string | number | null} value
 * @returns {string}
 */
export function sqlValue(value) {
  if (value === null) return "NULL";
  if (typeof value === "string") {
    if (value.includes("\0")) {
      throw new Error("Can't write a text with a NUL character as SQL");
    }
    return `'${value.replaceAll("'", "''")}'`;
  }
  if (typeof value === "number") {
    if (
      !Number.isFinite(value) ||
      (Number.isInteger(value) && !Number.isSafeInteger(value))
    ) {
      throw new Error(`Can't write the number ${value} exactly as SQL`);
    }
    return String(value);
  }
  throw new Error(`Can't write a value of type ${typeof value} as SQL`);
}

/**
 * One INSERT for one row, whose keys are the column names.
 *
 * @param {string} table
 * @param {{ [column: string]: string | number | null }} row
 * @returns {string}
 */
export function insertRow(table, row) {
  const columns = Object.keys(row).map(identifier).join(", ");
  const values = Object.values(row).map(sqlValue).join(", ");
  return `INSERT INTO ${identifier(table)} (${columns}) VALUES (${values})`;
}

/**
 * The statements as the text of one SQL file. Throws for a statement that D1
 * or Wrangler wouldn't run as it is; the message names its table, not its
 * values, which can be personal data.
 *
 * @param {string[]} statements
 * @returns {string}
 */
export function sqlFile(statements) {
  const encoder = new TextEncoder();
  for (const statement of statements) {
    const bytes = encoder.encode(statement).length;
    if (bytes > MAX_STATEMENT_BYTES) {
      throw new Error(
        `A statement for ${tableOf(statement)} is too long for D1: ${bytes} bytes`,
      );
    }
    // Wrangler cuts this text out of a file or refuses it, even in a value.
    if (statement.includes("BEGIN TRANSACTION")) {
      throw new Error(
        `A statement for ${tableOf(statement)} contains "BEGIN TRANSACTION", which Wrangler changes`,
      );
    }
  }
  return statements.map((statement) => `${statement};\n`).join("");
}

/** @param {string} name */
function identifier(name) {
  return `"${name.replaceAll('"', '""')}"`;
}

/** @param {string} statement */
function tableOf(statement) {
  return (
    statement.match(/^(?:INSERT INTO|DELETE FROM)\s+"?([^"\s]+)/)?.[1] ??
    "an unknown table"
  );
}
