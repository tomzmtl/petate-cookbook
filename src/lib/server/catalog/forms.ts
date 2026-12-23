// What the inventaire pages do with a form post. The pages only turn the
// outcome into a response, so the rules are testable without rendering.
import { MAX_NAME_LENGTH, type NameProblem } from "../../normalize";
import { limitQuery } from "../../search";
import { readForm } from "../form";
import type { RecipeLink } from "../recipes/usage";
import { createProduct, deleteProduct, renameProduct } from "./products";
import {
  addVariant,
  deleteVariant,
  moveVariant,
  renameVariant,
} from "./variants";

export type FormOutcome =
  | { kind: "redirect"; location: string }
  | {
      kind: "invalid";
      /** Which field the message belongs next to (none: the page's only one). */
      field?: string;
      message: string;
      value: string;
      /** The product the name duplicates, to link to. */
      existing?: { id: string; name: string };
    }
  | {
      /** Not deleted: these recipes use the product, or this variant of it. */
      kind: "in-use";
      variantId?: string;
      recipes: RecipeLink[];
    }
  | { kind: "status"; status: 400 | 404 | 413 };

export type NameRefusal =
  | { reason: NameProblem }
  | { reason: "duplicate"; existing: { id: string; name: string } };

/** Why a product or variant name was refused, in French. */
export function refusalMessage(refusal: NameRefusal): string {
  if (refusal.reason === "duplicate") {
    return `« ${refusal.existing.name} » existe déjà.`;
  }
  return refusal.reason === "empty"
    ? "Le nom est vide."
    : `Le nom dépasse ${MAX_NAME_LENGTH} caractères.`;
}

/** Why a product or variant can't be deleted, in French. */
export function inUseMessage(name: string, recipeCount: number): string {
  const recipes =
    recipeCount === 1 ? "une recette l’utilise" : "des recettes l’utilisent";
  return `Impossible de supprimer « ${name} » : ${recipes}.`;
}

/** The list page's posts: only "create". */
export async function handleInventoryPost(
  request: Request,
  db: D1Database,
  now: number,
): Promise<Exclude<FormOutcome, { kind: "in-use" }>> {
  const form = await readForm(request);
  if ("status" in form) return { kind: "status", status: form.status };

  if (form.get("intent") !== "create") return { kind: "status", status: 400 };
  const value = form.get("q") ?? "";
  const result = await createProduct(db, value, now);
  if (result.ok) {
    return { kind: "redirect", location: `/inventaire/${result.product.id}` };
  }
  return invalidName(result, value, { linkExisting: true });
}

/**
 * A product page's posts: "rename" (field `name`), "delete", and for its
 * variants "add-variant" (field `variant`), "rename-variant",
 * "delete-variant", "variant-up" and "variant-down" (fields `variant-id`,
 * `variant-name`). All go back with the list's search (?q=) kept, so the
 * list looks as it was left. After a move, the address also names the variant,
 * so that the page opens it and the browser brings it in view. A variant that's gone meanwhile (another tab)
 * is ignored: the page just reloads. A deletion that a recipe prevents gives
 * "in-use".
 */
export async function handleProductPost(
  request: Request,
  db: D1Database,
  id: string,
  now: number,
): Promise<FormOutcome> {
  const form = await readForm(request);
  if ("status" in form) return { kind: "status", status: form.status };
  const q = limitQuery(new URL(request.url).searchParams.get("q") ?? "");
  const withSearch = (path: string) =>
    q ? `${path}?${new URLSearchParams({ q })}` : path;
  const backToProduct: FormOutcome = {
    kind: "redirect",
    location: withSearch(`/inventaire/${id}`),
  };
  const variantId = form.get("variant-id") ?? "";

  switch (form.get("intent")) {
    case "rename": {
      const value = form.get("name") ?? "";
      const result = await renameProduct(db, id, value, now);
      if (result.ok) return backToProduct;
      if (result.reason === "not-found") return { kind: "status", status: 404 };
      return invalidName(result, value, { field: "name", linkExisting: true });
    }
    case "delete": {
      // Already gone (a double-tap, another tab) is what was asked for.
      const result = await deleteProduct(db, id);
      if (!result.ok && result.reason === "used-by-recipes") {
        return { kind: "in-use", recipes: result.recipes };
      }
      return { kind: "redirect", location: withSearch("/inventaire") };
    }
    case "add-variant": {
      const value = form.get("variant") ?? "";
      const result = await addVariant(db, id, value, now);
      if (result.ok) return backToProduct;
      if (result.reason === "not-found") return { kind: "status", status: 404 };
      return invalidName(result, value, { field: "new-variant" });
    }
    case "rename-variant": {
      const value = form.get("variant-name") ?? "";
      const result = await renameVariant(db, id, variantId, value, now);
      if (result.ok || result.reason === "not-found") return backToProduct;
      return invalidName(result, value, { field: `variant-${variantId}` });
    }
    case "delete-variant": {
      const result = await deleteVariant(db, id, variantId);
      if (!result.ok && result.reason === "used-by-recipes") {
        return { kind: "in-use", variantId, recipes: result.recipes };
      }
      return backToProduct;
    }
    case "variant-up":
    case "variant-down": {
      const direction = form.get("intent") === "variant-up" ? "up" : "down";
      const result = await moveVariant(db, id, variantId, direction, now);
      if (!result.ok) return backToProduct;
      const params = new URLSearchParams({
        ...(q && { q }),
        variante: variantId,
      });
      return {
        kind: "redirect",
        location: `/inventaire/${id}?${params}#variante-${encodeURIComponent(variantId)}`,
      };
    }
    default:
      return { kind: "status", status: 400 };
  }
}

/** The form outcome for a name the data layer refused. */
function invalidName(
  result: NameRefusal,
  value: string,
  options: { field?: string; linkExisting?: boolean },
): Extract<FormOutcome, { kind: "invalid" }> {
  return {
    kind: "invalid",
    ...(options.field && { field: options.field }),
    message: refusalMessage(result),
    value,
    ...(options.linkExisting &&
      result.reason === "duplicate" && { existing: result.existing }),
  };
}
