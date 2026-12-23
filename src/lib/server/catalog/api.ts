// The catalog's JSON API, for the recipe editor (spec/SPEC-recipe-editor.md,
// "Products and variants"). Each route in src/pages/api/produits/ only calls
// one of these handlers. Unlike POST /api/liste/produits, nothing here touches
// the shopping list. Access is decided before, in auth/guard.ts.
import type { NameProblem } from "../../normalize";
import { isId, isObject, json, readJson } from "../json";
import { refusalMessage } from "./forms";
import { createProduct, getProduct, type Product } from "./products";
import { addVariant } from "./variants";

/**
 * POST /api/produits `{ name }`: creates the product. For a duplicate, answers
 * with the existing product and `created: false`: the editor uses it.
 */
export async function handleCreateProduct(
  request: Request,
  db: D1Database,
  now: number,
): Promise<Response> {
  const read = await readName(request);
  if (read instanceof Response) return read;

  for (let attempt = 1; ; attempt++) {
    const result = await createProduct(db, read.name, now);
    if (result.ok) return productAnswer(true, result.product);
    if (result.reason !== "duplicate") return refusedName(result.reason);

    const existing = await getProduct(db, result.existing.id);
    if (existing) return productAnswer(false, existing);
    // Deleted since: its name is free again.
    if (attempt === 2) throw new Error("The product keeps changing");
  }
}

function productAnswer(created: boolean, product: Product): Response {
  const { id, name, variants } = product;
  return json(200, { created, product: { id, name, variants } });
}

/**
 * POST /api/produits/<id>/variantes `{ name }`: creates a variant, or answers
 * with the existing one and `created: false`. 404 when the product is gone.
 */
export async function handleCreateVariant(
  request: Request,
  db: D1Database,
  productId: string | undefined,
  now: number,
): Promise<Response> {
  if (!isId(productId)) return json(400, { error: "bad-request" });
  const read = await readName(request);
  if (read instanceof Response) return read;

  const result = await addVariant(db, productId, read.name, now);
  if (result.ok) return json(200, { created: true, variant: result.variant });
  switch (result.reason) {
    case "duplicate":
      return json(200, { created: false, variant: result.existing });
    case "not-found":
      return json(404, { error: "not-found" });
    default:
      return refusedName(result.reason);
  }
}

/** The name in the body, or the answer to a wrong body. */
async function readName(
  request: Request,
): Promise<{ name: string } | Response> {
  const read = await readJson(request);
  if ("status" in read) return json(read.status, { error: read.status });
  const body = read.body;
  if (!isObject(body) || typeof body.name !== "string") {
    return json(400, { error: "bad-request" });
  }
  return { name: body.name };
}

function refusedName(reason: NameProblem): Response {
  return json(422, { reason, message: refusalMessage({ reason }) });
}
