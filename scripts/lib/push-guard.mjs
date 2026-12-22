// What `db:push` decides (spec/SPEC-catalog-import.md, part 4). Pure: no
// Node import, so the unit tests can run it in workerd.
//
// Each push leaves `last_push` in production's meta: what the data was then.
// If the data is different now, somebody changed production, and a push would
// silently overwrite that.

import { fingerprint } from "./db-state.mjs";
import { insertRow } from "./sql.mjs";

/**
 * @typedef {import("./db-state.mjs").Schema} Schema
 * @typedef {import("./db-state.mjs").Rows} Rows
 * @typedef {Awaited<ReturnType<typeof fingerprint>>} State
 * @typedef {State & { pushedAt: string }} LastPush `pushedAt` is an ISO time in UTC
 * @typedef {{ apply: boolean, first: boolean, overwrite: boolean }} Flags
 * @typedef {{ table: string, before: number | null, now: number | null }} Change
 *   counts of rows; `before` is null for a table that the last push didn't
 *   have, and `now` for one that no longer exists
 * @typedef {{ lastPush: string | null, fingerprint: string }} Production
 *   the text of `last_push`, and the fingerprint of all the data tables
 * @typedef {Production & { localFingerprint: string }} BothSides
 */

/**
 * @param {string[]} args
 * @returns {Flags | { error: string }}
 */
export function parseFlags(args) {
  const known = ["--check", "--apply", "--first", "--overwrite-production"];
  const unknown = args.find((arg) => !known.includes(arg));
  if (unknown !== undefined) return { error: `Unknown argument: ${unknown}` };

  const [check, apply, first, overwrite] = known.map((f) => args.includes(f));
  if (check && apply) return { error: "Use --check or --apply, not both" };
  if (first && overwrite) {
    return { error: "Use --first or --overwrite-production, not both" };
  }
  if ((first || overwrite) && !apply) {
    return { error: "--first and --overwrite-production need --apply" };
  }
  return { apply, first, overwrite };
}

/**
 * Why the flags don't fit production, or null.
 *
 * @param {Flags} flags
 * @param {boolean} hasLastPush
 * @returns {string | null}
 */
export function flagProblem({ first, overwrite }, hasLastPush) {
  if (first && hasLastPush) {
    return "--first is only for the first push, and production already had one";
  }
  if (overwrite && !hasLastPush) {
    return "--overwrite-production is for after a push, and production had none: use --first";
  }
  return null;
}

/**
 * The JSON for `last_push` in production's meta.
 *
 * @param {{ pushedAt: string, state: State }} push
 * @returns {string}
 */
export function lastPushValue({ pushedAt, state }) {
  const { fingerprint, tables } = state;
  return JSON.stringify({ pushedAt, fingerprint, tables });
}

/**
 * The last statement of a push: writes that value over an earlier one.
 *
 * @param {string} value
 * @returns {string}
 */
export function lastPushStatement(value) {
  const insert = insertRow("meta", { key: "last_push", value });
  return `${insert} ON CONFLICT (key) DO UPDATE SET value = excluded.value`;
}

/**
 * Reads `last_push` back; null when there was no push. Throws when it isn't
 * what `lastPushValue` writes, since that must never pass for a first push.
 *
 * @param {string | null} text
 * @returns {LastPush | null}
 */
export function parseLastPush(text) {
  if (text === null) return null;
  let value;
  try {
    value = JSON.parse(text);
  } catch {
    value = null;
  }
  const valid =
    typeof value?.fingerprint === "string" &&
    !Number.isNaN(Date.parse(value.pushedAt)) &&
    typeof value.tables === "object" &&
    value.tables !== null &&
    Object.values(value.tables).every(
      (table) =>
        Array.isArray(table?.columns) &&
        typeof table.count === "number" &&
        typeof table.fingerprint === "string",
    );
  if (!valid) throw new Error("Can't read last_push in production's meta");
  return value;
}

/**
 * Whether production's data is still what the last push left, over the
 * tables and columns that existed then. So a migration that adds one is no
 * change, but one that is gone is. A table that is newer than the push counts
 * as soon as it has rows, because the next push would delete them.
 *
 * @param {LastPush | null} lastPush
 * @param {Schema} schema
 * @param {Rows} rows
 * @returns {Promise<{ result: "first" | "unchanged" | "changed", changes: Change[] }>}
 */
export async function compareWithLastPush(lastPush, schema, rows) {
  if (lastPush === null) return { result: "first", changes: [] };

  const { tables } = await fingerprint(schema, rows, lastPush.tables);
  // The columns are in the fingerprint, so a missing one changes it.
  /** @type {Change[]} */
  const changes = Object.entries(lastPush.tables)
    .filter(([name, before]) => {
      return tables[name]?.fingerprint !== before.fingerprint;
    })
    .map(([table, before]) => ({
      table,
      before: before.count,
      now: tables[table]?.count ?? null,
    }));
  for (const table of Object.keys(schema.tables)) {
    const now = rows[table].length;
    if (!Object.hasOwn(lastPush.tables, table) && now > 0) {
      changes.push({ table, before: null, now });
    }
  }
  return { result: changes.length > 0 ? "changed" : "unchanged", changes };
}

/**
 * Whether both sides are still what the last check read: the owner's go is
 * for the counts of that check. A file that isn't a check counts as missing.
 * "changed" is production, whatever the local data did.
 *
 * @param {string | null} text the content of last-check.json, if it exists
 * @param {BothSides} now
 * @returns {"same" | "changed" | "local changed" | "missing"}
 */
export function compareWithLastCheck(text, now) {
  let saved;
  try {
    saved = JSON.parse(text ?? "null");
  } catch {
    saved = null;
  }
  if (
    typeof saved?.fingerprint !== "string" ||
    typeof saved.localFingerprint !== "string" ||
    (saved.lastPush !== null && typeof saved.lastPush !== "string")
  ) {
    return "missing";
  }
  if (!sameProduction(saved, now)) return "changed";
  return saved.localFingerprint === now.localFingerprint
    ? "same"
    : "local changed";
}

/**
 * @param {Production} a
 * @param {Production} b
 */
export function sameProduction(a, b) {
  return a.lastPush === b.lastPush && a.fingerprint === b.fingerprint;
}

/**
 * What a push did, whatever Wrangler said about it. `pushed` is the
 * fingerprint over the pushed tables and columns only. `after` is null when
 * production couldn't be read.
 *
 * @param {{
 *   before: Production,
 *   wanted: { lastPush: string, fingerprint: string },
 *   after: (Production & { pushed: string }) | null,
 * }} states
 * @returns {"complete" | "unchanged" | "partial" | "not known"}
 */
export function pushResult({ before, wanted, after }) {
  if (after === null) return "not known";
  if (
    after.lastPush === wanted.lastPush &&
    after.pushed === wanted.fingerprint
  ) {
    return "complete";
  }
  return sameProduction(before, after) ? "unchanged" : "partial";
}

/**
 * Whether both databases have exactly the migrations of `migrations/`, and a
 * sentence for each difference. `local` is null when there's no database.
 *
 * @param {string[]} files
 * @param {string[] | null} local
 * @param {string[]} remote
 * @returns {{ equal: boolean, problems: string[] }}
 */
export function compareMigrations(files, local, remote) {
  const sides = [
    {
      name: "The local database",
      applied: local ?? files,
      command: "npm run db:migrate:local",
    },
    {
      name: "Production",
      applied: remote,
      command: "npm run db:migrate:remote, with the owner's go",
    },
  ];
  const problems = sides.flatMap(({ name, applied, command }) => {
    const missing = files.filter((file) => !applied.includes(file));
    const unknown = applied.filter((file) => !files.includes(file));
    return [
      ...(missing.length > 0
        ? [`${name} misses ${missing.join(", ")}. To apply: ${command}`]
        : []),
      ...(unknown.length > 0
        ? [`${name} has ${unknown.join(", ")}, which migrations/ doesn't have`]
        : []),
    ];
  });
  return { equal: local !== null && problems.length === 0, problems };
}
