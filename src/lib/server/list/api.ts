// The shopping list's JSON API (spec/SPEC-shopping-list.md, "API"). Each
// route in src/pages/api/liste/ only calls one of these handlers, so they
// are tested against local D1 without Astro. Access (401 signed out, 403
// from another site) is decided before, in auth/guard.ts. Every change
// answers with the whole list, so the phone never drifts from the server.
import type { ListState } from "../../list/types";
import { listProducts } from "../catalog/products";
import { json, readJson } from "../json";
import { addEntry, listEntries } from "./entries";

/** The list and the catalog its search needs: what /liste starts from. */
export async function listState(db: D1Database): Promise<ListState> {
  const [entries, products] = await Promise.all([
    listEntries(db),
    listProducts(db),
  ]);
  return {
    entries,
    catalog: products.map(({ id, name, variants }) => ({ id, name, variants })),
  };
}

// Product and variant ids are UUIDs (apisserie's are kept on import). This
// only rejects what can't be an id; the database decides if it exists.
const ID = /^[A-Za-z0-9-]{1,64}$/;

function isId(value: unknown): value is string {
  return typeof value === "string" && ID.test(value);
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** POST /api/liste/entrees `{ productId, variantId | null }`: adds the pair. */
export async function handleAddEntry(
  request: Request,
  db: D1Database,
  now: number,
): Promise<Response> {
  const read = await readJson(request);
  if ("status" in read) return json(read.status, { error: read.status });
  const body = read.body;
  if (!isObject(body) || !isId(body.productId)) {
    return json(400, { error: "bad-request" });
  }
  const variantId = body.variantId ?? null;
  if (variantId !== null && !isId(variantId)) {
    return json(400, { error: "bad-request" });
  }

  const result = await addEntry(db, body.productId, variantId, now);
  if (!result.ok) return json(404, { error: "not-found" });
  return json(200, { entries: await listEntries(db) });
}
