// The shopping list's JSON API (spec/SPEC-shopping-list.md, "API"). Each
// route in src/pages/api/liste/ only calls one of these handlers, so they
// are tested against local D1 without Astro. Access (401 signed out, 403
// from another site) is decided before, in auth/guard.ts. Every change
// answers with the whole list, so the phone never drifts from the server.
import type { ListState } from "../../list/types";
import { refusalMessage } from "../catalog/forms";
import { createProduct, listProducts, moveProduct } from "../catalog/products";
import { json, readJson } from "../json";
import { addEntry, clearCart, listEntries, setInCart } from "./entries";

/** GET /api/liste: what /liste starts from, to refresh it. */
export async function handleGetList(db: D1Database): Promise<Response> {
  return json(200, await listState(db));
}

/**
 * GET /api/liste/entrees: the list without the catalog, which a recipe page
 * doesn't need.
 */
export async function handleGetEntries(db: D1Database): Promise<Response> {
  return json(200, { entries: await listEntries(db) });
}

/** The list and the catalog its search needs: what /liste starts from. */
export async function listState(db: D1Database): Promise<ListState> {
  const [entries, products] = await Promise.all([
    listEntries(db),
    listProducts(db),
  ]);
  return {
    entries,
    catalog: products.map(({ id, name, position, variants }) => ({
      id,
      name,
      position,
      variants,
    })),
  };
}

// Product and variant ids are UUIDs (apisserie's are kept on import). This
// only rejects what can't be an id; the database decides if it exists.
const ID = /^[A-Za-z0-9-]{1,64}$/;

function isId(value: unknown): value is string {
  return typeof value === "string" && ID.test(value);
}

/**
 * An id, or null where the field may be empty (no variant, or no neighbour
 * at that end of the list). Absent isn't allowed: the client says which.
 */
function isIdOrNull(value: unknown): value is string | null {
  return value === null || isId(value);
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * POST /api/liste/entrees `{ productId, variantId | null, recipeId? }`: adds
 * the pair. A recipe page sends its recipe, which becomes a source of the
 * entry; /liste leaves `recipeId` out. Null isn't accepted for it.
 */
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
  if (!isIdOrNull(body.variantId)) return json(400, { error: "bad-request" });
  const { recipeId } = body; // undefined only when the body doesn't have it
  if (recipeId !== undefined && !isId(recipeId)) {
    return json(400, { error: "bad-request" });
  }

  const result = await addEntry(
    db,
    body.productId,
    body.variantId,
    now,
    recipeId,
  );
  if (!result.ok) return json(404, { error: "not-found" });
  return json(200, { entries: await listEntries(db) });
}

/**
 * POST /api/liste/produits `{ name }`: "Ajouter « … »". Creates the product
 * with the catalog's rules, then adds it. A refused name answers 422 with
 * the reason and the catalog's French message (and the existing product
 * for a duplicate); the phone only offers names it expects to be accepted,
 * so this happens when another device created the same name meanwhile.
 */
export async function handleCreateProduct(
  request: Request,
  db: D1Database,
  now: number,
): Promise<Response> {
  const read = await readJson(request);
  if ("status" in read) return json(read.status, { error: read.status });
  const body = read.body;
  if (!isObject(body) || typeof body.name !== "string") {
    return json(400, { error: "bad-request" });
  }

  const created = await createProduct(db, body.name, now);
  if (!created.ok) {
    const { ok: _, ...refusal } = created;
    return json(422, { ...refusal, message: refusalMessage(created) });
  }
  const { id, name, position, variants } = created.product;
  await addEntry(db, id, null, now);
  return json(200, {
    entries: await listEntries(db),
    product: { id, name, position, variants },
  });
}

/**
 * POST /api/liste/entrees/<id> `{ inCart: boolean }`: puts the entry in the
 * cart or takes it out. Repeating it does no harm. 404 when the entry is
 * gone (emptied from another device).
 */
export async function handleSetInCart(
  request: Request,
  db: D1Database,
  id: string | undefined,
  now: number,
): Promise<Response> {
  const read = await readJson(request);
  if ("status" in read) return json(read.status, { error: read.status });
  const body = read.body;
  if (!isId(id) || !isObject(body) || typeof body.inCart !== "boolean") {
    return json(400, { error: "bad-request" });
  }

  const result = await setInCart(db, id, body.inCart, now);
  if (!result.ok) return json(404, { error: "not-found" });
  return json(200, { entries: await listEntries(db) });
}

/**
 * POST /api/liste/vider `{ ids }`: "Vider le panier". Deletes the entries
 * the phone shows in the cart, and only those still in it, so an entry
 * another device put in or took out meanwhile isn't lost.
 */
export async function handleClearCart(
  request: Request,
  db: D1Database,
): Promise<Response> {
  const read = await readJson(request);
  if ("status" in read) return json(read.status, { error: read.status });
  const body = read.body;
  if (
    !isObject(body) ||
    !Array.isArray(body.ids) ||
    !body.ids.every((id) => isId(id))
  ) {
    return json(400, { error: "bad-request" });
  }

  await clearCart(db, body.ids);
  return json(200, { entries: await listEntries(db) });
}

/**
 * POST /api/liste/deplacer `{ productId, after, before }`: a drag on the
 * list. Moves the product in the global store order (the catalog's
 * moveProduct, which rewrites only that product's row). 409 when the
 * neighbours don't fit the store order any more (the phone's view is out
 * of date), 404 when the product is gone.
 */
export async function handleMove(
  request: Request,
  db: D1Database,
  now: number,
): Promise<Response> {
  const read = await readJson(request);
  if ("status" in read) return json(read.status, { error: read.status });
  const body = read.body;
  if (
    !isObject(body) ||
    !isId(body.productId) ||
    !isIdOrNull(body.after) ||
    !isIdOrNull(body.before)
  ) {
    return json(400, { error: "bad-request" });
  }

  const result = await moveProduct(
    db,
    body.productId,
    { after: body.after, before: body.before },
    now,
  );
  if (!result.ok) {
    return result.reason === "not-found"
      ? json(404, { error: "not-found" })
      : json(409, { error: "invalid-neighbours" });
  }
  return json(200, { entries: await listEntries(db) });
}
