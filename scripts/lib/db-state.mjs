// Reads, compares and copies all the data of a D1 database
// (spec/SPEC-catalog-import.md, part 4). The tables come from the database
// itself, so a new one joins without a change here. No Node import: the
// integration tests run it in workerd. It only sends SELECTs.

import { insertRow, sqlValue } from "./sql.mjs";

/**
 * @typedef {Record<string, unknown>} Row
 * @typedef {(statements: string[]) => Row[][] | Promise<Row[][]>} Run
 *   sends the statements as one command; gives the rows of each, in order
 * @typedef {{ table: string, from: string, to: string | null }} Reference
 *   `to` is null when the foreign key doesn't name the parent's column
 * @typedef {{ columns: string[], primaryKey: string[], references: Reference[] }} Table
 * @typedef {{ tables: Record<string, Table>, migrations: string[], meta: boolean }} Schema
 *   `tables` has only the data tables; `meta` says whether that table exists
 * @typedef {Record<string, Row[]>} Rows
 * @typedef {Record<string, { columns: string[] }>} Shape
 * @typedef {{ columns: string[], count: number, fingerprint: string }} TableState
 */

/**
 * The data tables, and the names of the applied migrations. A database with
 * no tables at all is fine.
 *
 * @param {Run} run
 * @returns {Promise<Schema>}
 */
export async function readSchema(run) {
  const [found] = await run([
    "SELECT name FROM sqlite_master WHERE type = 'table'",
  ]);
  const names = found.map((row) => String(row.name));
  const dataTables = names.filter(isDataTable);
  const hasMigrations = names.includes("d1_migrations");

  const statements = dataTables.flatMap((name) => [
    `SELECT name, pk FROM pragma_table_info(${sqlValue(name)})`,
    `SELECT "table", "from", "to" FROM pragma_foreign_key_list(${sqlValue(name)})`,
  ]);
  if (hasMigrations) {
    statements.push("SELECT name FROM d1_migrations ORDER BY name");
  }
  const results = statements.length > 0 ? await run(statements) : [];

  /** @type {Schema["tables"]} */
  const tables = {};
  dataTables.forEach((name, index) => {
    const columns = /** @type {{ name: string, pk: number }[]} */ (
      results[2 * index]
    );
    tables[name] = {
      columns: columns.map((column) => column.name),
      // `pk` is the column's place in the primary key, from 1, or 0.
      primaryKey: columns
        .filter((column) => column.pk > 0)
        .sort((a, b) => a.pk - b.pk)
        .map((column) => column.name),
      references: /** @type {Reference[]} */ (results[2 * index + 1]),
    };
  });
  return {
    tables,
    migrations: hasMigrations
      ? results[2 * dataTables.length].map((row) => String(row.name))
      : [],
    meta: names.includes("meta"),
  };
}

/**
 * All rows of the data tables, in primary-key order, and the text of
 * `last_push` in meta. One command, so they belong together. Throws for a
 * BLOB, which Wrangler would show as a text.
 *
 * @param {Run} run
 * @param {Schema} schema
 * @returns {Promise<{ rows: Rows, lastPush: string | null }>}
 */
export async function readRows(run, schema) {
  const tables = Object.entries(schema.tables);
  const statements = tables.flatMap(([name, { columns, primaryKey }]) => {
    const order = primaryKey.length > 0 ? primaryKey : columns;
    const isBlob = columns.map((c) => `typeof(${identifier(c)}) = 'blob'`);
    return [
      `SELECT ${identifiers(columns)} FROM ${identifier(name)} ORDER BY ${identifiers(order)}`,
      `SELECT count(*) AS n FROM ${identifier(name)} WHERE ${isBlob.join(" OR ")}`,
    ];
  });
  if (schema.meta) {
    statements.push("SELECT value FROM meta WHERE key = 'last_push'");
  }
  const results = statements.length > 0 ? await run(statements) : [];

  /** @type {Rows} */
  const rows = {};
  tables.forEach(([name], index) => {
    if (results[2 * index + 1][0].n !== 0) {
      throw new Error(`The table ${name} has a BLOB, which can't be copied`);
    }
    rows[name] = results[2 * index];
  });
  const lastPush = schema.meta ? results[2 * tables.length][0]?.value : null;
  return { rows, lastPush: lastPush == null ? null : String(lastPush) };
}

/**
 * The names of the data tables, parents first. Throws on a cycle, also for a
 * table that refers to itself: no order of whole tables would do.
 *
 * @param {Schema} schema
 * @returns {string[]}
 */
export function tableOrder({ tables }) {
  /** @type {Set<string>} */
  const ordered = new Set();

  /** @param {string} name @param {string[]} path the tables that led here */
  const visit = (name, path) => {
    if (ordered.has(name)) return;
    if (path.includes(name)) {
      const cycle = [...path.slice(path.indexOf(name)), name].join(" → ");
      throw new Error(`Tables refer to each other in a cycle: ${cycle}`);
    }
    for (const { table } of tables[name].references) {
      // A parent that isn't a data table, such as meta, isn't copied.
      if (Object.hasOwn(tables, table)) visit(table, [...path, name]);
    }
    ordered.add(name);
  };
  for (const name of Object.keys(tables)) visit(name, []);
  return [...ordered];
}

/**
 * What the data is, to compare two databases or two moments. Expects the
 * rows as `readRows` sorts them. `shape`, such as the `tables` of an earlier
 * result, limits it to those tables and columns; the ones that no longer
 * exist are left out, and the caller must notice that.
 *
 * @param {Schema} schema
 * @param {Rows} rows
 * @param {Shape} [shape]
 * @returns {Promise<{ tables: Record<string, TableState>, fingerprint: string }>}
 */
export async function fingerprint(schema, rows, shape = schema.tables) {
  /** @type {Record<string, TableState>} */
  const tables = {};
  /** @type {[string, string][]} */
  const all = [];
  for (const name of Object.keys(shape).sort()) {
    if (!Object.hasOwn(schema.tables, name)) continue;
    // Sorted, so that the order of the columns in the table has no effect.
    const columns = shape[name].columns
      .filter((column) => schema.tables[name].columns.includes(column))
      .sort();
    const values = rows[name].map((row) => columns.map((c) => row[c]));
    const hash = await sha256(JSON.stringify([name, columns, values]));
    tables[name] = { columns, count: values.length, fingerprint: hash };
    all.push([name, hash]);
  }
  return { tables, fingerprint: await sha256(JSON.stringify(all)) };
}

/**
 * The statements that make these rows the only data of a database with the
 * same schema. Children go first and come back last, so no foreign key gets
 * in the way, not even ON DELETE RESTRICT.
 *
 * @param {Schema} schema
 * @param {Rows} rows
 * @returns {string[]}
 */
export function copyStatements(schema, rows) {
  const parentsFirst = tableOrder(schema);
  return [
    ...parentsFirst
      .toReversed()
      .map((name) => `DELETE FROM ${identifier(name)}`),
    ...parentsFirst.flatMap((name) =>
      rows[name].map((row) =>
        // insertRow refuses a value of any other type.
        insertRow(
          name,
          /** @type {Record<string, string | number | null>} */ (row),
        ),
      ),
    ),
  ];
}

/** By name in JavaScript: in a SQL LIKE, `_` is a wildcard. @param {string} name */
function isDataTable(name) {
  return (
    name !== "meta" &&
    name !== "d1_migrations" &&
    !name.startsWith("_cf_") &&
    !name.startsWith("sqlite_")
  );
}

/** @param {string} name */
function identifier(name) {
  return `"${name.replaceAll('"', '""')}"`;
}

/** @param {string[]} names */
function identifiers(names) {
  return names.map(identifier).join(", ");
}

/** @param {string} text @returns {Promise<string>} in hexadecimal */
async function sha256(text) {
  const hash = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(text),
  );
  // Not toHex(): workerd has it, but Node only from version 25.
  return Array.from(new Uint8Array(hash), (byte) =>
    byte.toString(16).padStart(2, "0"),
  ).join("");
}
