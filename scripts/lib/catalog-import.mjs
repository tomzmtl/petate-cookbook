// Turns an apisserie snapshot into catalog rows and SQL
// (spec/SPEC-catalog-import.md, part 3). Pure: no file access and no Node
// import, so the unit tests can run it in workerd. All name decisions use
// src/lib/normalize.ts, as the app does.

import {
  cleanName,
  MAX_NAME_LENGTH,
  nameKey,
  namesClash,
  uniqueKey,
  validateName,
} from "../../src/lib/normalize.ts";
import { keysInOrder } from "../../src/lib/server/catalog/positions.ts";
import { insertRow } from "./sql.mjs";

/**
 * @typedef {{ Items: Record<string, Record<string, unknown>>[] }} Scan
 *   the output of `aws dynamodb scan`
 * @typedef {{ table: "products" | "zones", item: string, message: string }} Problem
 *   `item` is the id, or the place in the file when there's no usable id, or
 *   "file" for the whole file
 * @typedef {{ id: string, name: string }} Named
 *
 * @typedef {{
 *   id: string, name: string, unique_key: string, name_key: string,
 *   position: string, created_at: number, updated_at: number,
 *   legacy_tags: string | null,
 * }} ProductRow
 * @typedef {{
 *   id: string, product_id: string, name: string, unique_key: string,
 *   name_key: string, position: number, created_at: number, updated_at: number,
 * }} VariantRow
 * @typedef {{
 *   id: string, product_id: string, variant_id: null, in_cart: number,
 *   created_at: number, checked_at: null,
 * }} EntryRow
 * @typedef {{ products: ProductRow[], variants: VariantRow[], entries: EntryRow[] }} Rows
 *
 * @typedef {{
 *   counts: { products: number, variants: number, entries: number },
 *   merges: { id: string, name: string, ids: string[] }[],
 *   nearDuplicates: [Named, Named][],
 *   nearDuplicateTags: { product: Named, names: [string, string] }[],
 *   trimmedTags: { product: Named, from: string, to: string }[],
 *   emptyTags: { product: Named, tag: string }[],
 *   duplicateTags: { product: Named, tag: string, kept: string }[],
 *   noZone: Named[],
 *   unknownZone: { id: string, name: string, zoneId: string }[],
 *   checked: Named[],
 * }} Report
 *
 * @typedef {{
 *   id: string, name: string, zoneId: string | null, tags: string[],
 *   selected: boolean,
 * }} SourceProduct
 * @typedef {{ id: string, name: string, order: number }} SourceZone
 */

/**
 * The rows to import and a report, or every problem that stops the import.
 *
 * @param {{ products: Scan, zones: Scan }} snapshot the two parsed files
 * @param {{ now: number, newId?: () => string }} options
 * @returns {{ ok: false, problems: Problem[] } | { ok: true, rows: Rows, report: Report }}
 */
export function planImport(
  { products, zones },
  { now, newId = () => crypto.randomUUID() },
) {
  /** @type {Problem[]} */
  const problems = [];
  const sourceProducts = readItems("products", products, readProduct, problems);
  // Never a real catalog, and with `replace` it would delete the present one.
  if (products?.Items?.length === 0) {
    problems.push({
      table: "products",
      item: "file",
      message: "it has no product",
    });
  }
  const sourceZones = readItems("zones", zones, readZone, problems);
  if (problems.length > 0) return { ok: false, problems };

  const zoneRanks = rankZones(sourceZones);
  const merged = mergeDuplicates(sourceProducts, zoneRanks);
  merged.sort(
    (a, b) =>
      compare(a.rank, b.rank) ||
      compare(nameKey(a.name), nameKey(b.name)) ||
      compare(a.id, b.id),
  );
  const positions = keysInOrder(merged.length);

  /** @type {Rows} */
  const rows = { products: [], variants: [], entries: [] };
  /** @type {Report} */
  const report = {
    counts: { products: 0, variants: 0, entries: 0 },
    merges: [],
    nearDuplicates: nearDuplicates(merged, (product) => product.name).map(
      ([a, b]) => [named(a), named(b)],
    ),
    nearDuplicateTags: [],
    trimmedTags: [],
    emptyTags: [],
    duplicateTags: [],
    noZone: [],
    unknownZone: [],
    checked: [],
  };

  merged.forEach((product, index) => {
    const who = named(product);
    rows.products.push({
      id: product.id,
      name: product.name,
      unique_key: uniqueKey(product.name),
      name_key: nameKey(product.name),
      position: positions[index],
      created_at: now,
      updated_at: now,
      legacy_tags:
        product.tags.length > 0 ? JSON.stringify(product.tags) : null,
    });
    variantNames(who, product.tags, report).forEach((name, position) => {
      rows.variants.push({
        id: newId(),
        product_id: product.id,
        name,
        unique_key: uniqueKey(name),
        name_key: nameKey(name),
        position,
        created_at: now,
        updated_at: now,
      });
    });
    if (product.selected) {
      rows.entries.push({
        id: newId(),
        product_id: product.id,
        variant_id: null,
        in_cart: 0,
        created_at: now,
        checked_at: null,
      });
      report.checked.push(who);
    }

    if (product.ids.length > 1)
      report.merges.push({ ...who, ids: product.ids });
    if (product.rank === NO_ZONE) {
      if (product.zoneId === null) report.noZone.push(who);
      else report.unknownZone.push({ ...who, zoneId: product.zoneId });
    }
  });

  report.counts = {
    products: rows.products.length,
    variants: rows.variants.length,
    entries: rows.entries.length,
  };
  return { ok: true, rows, report };
}

/**
 * One statement for each row, parents first. With `replace`, the catalog is
 * emptied first: variants and list entries go with their product.
 *
 * @param {Rows} rows
 * @param {{ replace?: boolean }} [options]
 * @returns {string[]}
 */
export function importStatements(rows, { replace = false } = {}) {
  return [
    ...(replace ? ["DELETE FROM products"] : []),
    ...rows.products.map((row) => insertRow("products", row)),
    ...rows.variants.map((row) => insertRow("product_variants", row)),
    ...rows.entries.map((row) => insertRow("list_entries", row)),
  ];
}

/**
 * @param {Report} report
 * @returns {string}
 */
export function formatReport(report) {
  const { products, variants, entries } = report.counts;
  /** @type {(product: Named) => string} */
  const who = ({ id, name }) => `${name} (${id})`;
  // Quoted, so that a stray space shows.
  const text = JSON.stringify;
  /** @type {[string, string[]][]} */
  const parts = [
    [
      "Products merged, because they have the same name",
      report.merges.map(
        (m) => `${m.name}: kept ${m.id}, from ${m.ids.join(", ")}`,
      ),
    ],
    [
      "Near-duplicate products, kept apart (settle them in /inventaire)",
      report.nearDuplicates.map(([a, b]) => `${who(a)} / ${who(b)}`),
    ],
    [
      "Near-duplicate tags of one product, kept apart",
      report.nearDuplicateTags.map(
        ({ product, names }) => `${who(product)}: ${names.join(" / ")}`,
      ),
    ],
    [
      "Cleaned tags",
      report.trimmedTags.map(
        ({ product, from, to }) =>
          `${who(product)}: ${text(from)} → ${text(to)}`,
      ),
    ],
    [
      "Empty tags dropped",
      report.emptyTags.map(
        ({ product, tag }) => `${who(product)}: ${text(tag)}`,
      ),
    ],
    [
      "Duplicate tags dropped",
      report.duplicateTags.map(
        ({ product, tag, kept }) =>
          `${who(product)}: ${text(tag)}, the same as ${text(kept)}`,
      ),
    ],
    ["Products with no zone, put last", report.noZone.map(who)],
    [
      "Products with an unknown zone, put last",
      report.unknownZone.map((p) => `${who(p)}: zone ${p.zoneId}`),
    ],
    ["Checked products, put on the list", report.checked.map(who)],
  ];
  return [
    `${products} products, ${variants} variants, ${entries} list entries\n`,
    ...parts.map(([title, lines]) =>
      [`${title} (${lines.length})`, ...lines.map((l) => `  - ${l}`), ""].join(
        "\n",
      ),
    ),
  ].join("\n");
}

/**
 * One line for each problem, with the table and the id.
 *
 * @param {Problem[]} problems
 * @returns {string}
 */
export function formatProblems(problems) {
  return problems
    .map(({ table, item, message }) => `${table} ${item}: ${message}\n`)
    .join("");
}

// --- Reading the snapshot -------------------------------------------------

/** The rank of a product whose zone is missing or unknown: after them all. */
const NO_ZONE = Infinity;

/**
 * Reads each item of a table with `read`, which reports what's wrong through
 * its second argument. Reads them all, so all problems show together.
 *
 * @template T
 * @param {"products" | "zones"} table
 * @param {Scan} scan
 * @param {(item: Record<string, any>, problem: (message: string) => void) => T} read
 * @param {Problem[]} problems
 * @returns {(T & { id: string })[]}
 */
function readItems(table, scan, read, problems) {
  if (!Array.isArray(scan?.Items)) {
    problems.push({ table, item: "file", message: "it has no list of items" });
    return [];
  }
  const seen = new Set();
  return scan.Items.map((source, index) => {
    const item = source ?? {};
    const id = typeof item.id?.S === "string" ? item.id.S : "";
    /** @param {string} message */
    const problem = (message) =>
      problems.push({ table, item: id || `item ${index + 1}`, message });

    if (id === "") problem("it has no usable id");
    else if (seen.has(id)) problem("another item has the same id");
    seen.add(id);
    return { ...read(item, problem), id };
  });
}

/**
 * @param {Record<string, any>} item
 * @param {(message: string) => void} problem
 * @returns {Omit<SourceProduct, "id">}
 */
function readProduct(item, problem) {
  const { zoneId, tags, selected } = item;

  const name = readName(item.name, problem);
  const nameProblem = name === null ? null : validateName(name);
  if (nameProblem) problem(`the name is ${describe(nameProblem)}`);

  let zone = null;
  if (typeof zoneId?.S === "string") zone = zoneId.S.trim() ? zoneId.S : null;
  else if (!isNone(zoneId)) problem("zoneId isn't a string");

  /** @type {string[]} */
  let names = [];
  /** @type {unknown[] | null} */
  const list = Array.isArray(tags?.L)
    ? tags.L.map((/** @type {any} */ tag) => tag?.S)
    : Array.isArray(tags?.SS)
      ? tags.SS
      : null;
  if (list?.every((tag) => typeof tag === "string")) {
    names = /** @type {string[]} */ (list);
  } else if (list !== null || !isNone(tags)) {
    problem("tags isn't a list of strings");
  }
  names.forEach((tag, index) => {
    // An empty tag is dropped later, and is no problem.
    if (validateName(tag) === "too-long") {
      problem(`tag ${index + 1} is ${describe("too-long")}`);
    }
  });

  if (typeof selected?.BOOL !== "boolean" && !isNone(selected)) {
    problem("selected isn't true or false");
  }

  return {
    name: cleanName(name ?? ""),
    zoneId: zone,
    tags: names,
    selected: selected?.BOOL === true,
  };
}

/**
 * @param {Record<string, any>} item
 * @param {(message: string) => void} problem
 * @returns {Omit<SourceZone, "id">}
 */
function readZone(item, problem) {
  const text = item.order?.N ?? item.order?.S;
  // Number("") and Number(" ") are 0, so a blank one is refused by itself.
  const order =
    typeof text === "string" && text.trim() !== "" ? Number(text) : NaN;
  if (!Number.isFinite(order)) problem("order isn't a number");
  return { name: readName(item.name, problem) ?? "", order };
}

/**
 * The name as it is in the source, "" for none, or null for another type,
 * which is then already reported.
 *
 * @param {any} attribute
 * @param {(message: string) => void} problem
 * @returns {string | null}
 */
function readName(attribute, problem) {
  if (typeof attribute?.S === "string") return attribute.S;
  if (isNone(attribute)) return "";
  problem("the name isn't a string");
  return null;
}

/** Absent, or DynamoDB's NULL. @param {any} attribute */
function isNone(attribute) {
  return attribute === undefined || attribute?.NULL === true;
}

/** @param {"empty" | "too-long"} nameProblem */
function describe(nameProblem) {
  return nameProblem === "empty"
    ? "empty"
    : `longer than ${MAX_NAME_LENGTH} characters`;
}

// --- From items to the catalog --------------------------------------------

/**
 * The place of each zone in the store. Zones that share an order and a name
 * still have two places.
 *
 * @param {SourceZone[]} zones
 * @returns {Map<string, number>}
 */
function rankZones(zones) {
  const sorted = zones.toSorted(
    (a, b) =>
      compare(a.order, b.order) ||
      compare(nameKey(a.name), nameKey(b.name)) ||
      compare(a.id, b.id),
  );
  return new Map(sorted.map((zone, rank) => [zone.id, rank]));
}

/**
 * Products with the same uniqueKey become one, since the catalog holds each
 * name once: the first of the group, with the tags of all.
 *
 * @param {SourceProduct[]} products
 * @param {Map<string, number>} zoneRanks
 * @returns {(SourceProduct & { ids: string[], rank: number })[]}
 */
function mergeDuplicates(products, zoneRanks) {
  return [...Map.groupBy(products, (p) => uniqueKey(p.name)).values()].map(
    (group) => {
      group.sort(
        (a, b) =>
          Number(b.selected) - Number(a.selected) ||
          b.tags.length - a.tags.length ||
          compare(a.id, b.id),
      );
      const [first] = group;
      const zoneId =
        group.find((p) => p.zoneId !== null && zoneRanks.has(p.zoneId))
          ?.zoneId ?? first.zoneId;
      return {
        id: first.id,
        name: first.name,
        zoneId,
        tags: group.flatMap((p) => p.tags),
        selected: first.selected, // checked ones come first
        ids: group.map((p) => p.id),
        rank: zoneRanks.get(zoneId ?? "") ?? NO_ZONE,
      };
    },
  );
}

/**
 * The variants' names from a product's raw tags. Each change goes in the
 * report.
 *
 * @param {Named} product
 * @param {string[]} tags
 * @param {Report} report
 * @returns {string[]}
 */
function variantNames(product, tags, report) {
  /** @type {Map<string, string>} */
  const kept = new Map();
  for (const tag of tags) {
    const name = cleanName(tag);
    if (name === "") {
      report.emptyTags.push({ product, tag });
      continue;
    }
    const same = kept.get(uniqueKey(name));
    if (same !== undefined) {
      report.duplicateTags.push({ product, tag, kept: same });
      continue;
    }
    if (name !== tag) report.trimmedTags.push({ product, from: tag, to: name });
    kept.set(uniqueKey(name), name);
  }
  const names = [...kept.values()];
  for (const pair of nearDuplicates(names, (name) => name)) {
    report.nearDuplicateTags.push({ product, names: pair });
  }
  return names;
}

/**
 * The pairs that the app would call duplicates in one direction or the other.
 * Exact duplicates must be gone already.
 *
 * @template T
 * @param {T[]} items
 * @param {(item: T) => string} nameOf
 * @returns {[T, T][]}
 */
function nearDuplicates(items, nameOf) {
  /** @type {[T, T][]} */
  const pairs = [];
  items.forEach((a, index) => {
    for (const b of items.slice(index + 1)) {
      const [x, y] = [nameOf(a), nameOf(b)];
      if (namesClash(x, y) || namesClash(y, x)) pairs.push([a, b]);
    }
  });
  return pairs;
}

/** @param {Named} product @returns {Named} */
function named({ id, name }) {
  return { id, name };
}

/**
 * By code unit for strings, never by locale, like the database.
 *
 * @template {string | number} T
 * @param {T} a
 * @param {T} b
 */
function compare(a, b) {
  return a < b ? -1 : a > b ? 1 : 0;
}
