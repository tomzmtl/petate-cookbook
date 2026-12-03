// What the inventaire pages do with a form post. The pages only turn the
// outcome into a response, so the rules are testable without rendering.
import { MAX_NAME_LENGTH, type NameProblem } from "../../normalize";
import { readForm } from "../form";
import { createProduct, deleteProduct, renameProduct } from "./products";

export type FormOutcome =
  | { kind: "redirect"; location: string }
  | {
      kind: "invalid";
      message: string;
      value: string;
      existing?: { id: string; name: string };
    }
  | { kind: "status"; status: 400 | 404 | 413 };

/** The list page's posts: only "create" for now. */
export async function handleInventoryPost(
  request: Request,
  db: D1Database,
  now: number,
): Promise<FormOutcome> {
  const form = await readForm(request);
  if ("status" in form) return { kind: "status", status: form.status };

  if (form.get("intent") !== "create") return { kind: "status", status: 400 };
  const value = form.get("q") ?? "";
  const result = await createProduct(db, value, now);
  if (result.ok) {
    return { kind: "redirect", location: `/inventaire/${result.product.id}` };
  }
  return invalidName(result, value);
}

/**
 * A product page's posts: "rename" (field `name`) and "delete". Both go back
 * with the list's search (?q=) kept, so the list looks as it was left.
 */
export async function handleProductPost(
  request: Request,
  db: D1Database,
  id: string,
  now: number,
): Promise<FormOutcome> {
  const form = await readForm(request);
  if ("status" in form) return { kind: "status", status: form.status };
  const q = new URL(request.url).searchParams.get("q");
  const withSearch = (path: string) =>
    q ? `${path}?${new URLSearchParams({ q })}` : path;

  switch (form.get("intent")) {
    case "rename": {
      const value = form.get("name") ?? "";
      const result = await renameProduct(db, id, value, now);
      if (result.ok) {
        return { kind: "redirect", location: withSearch(`/inventaire/${id}`) };
      }
      if (result.reason === "not-found") return { kind: "status", status: 404 };
      return invalidName(result, value);
    }
    case "delete": {
      const result = await deleteProduct(db, id);
      if (!result.ok) return { kind: "status", status: 404 };
      return { kind: "redirect", location: withSearch("/inventaire") };
    }
    default:
      return { kind: "status", status: 400 };
  }
}

/** The form outcome for a name the data layer refused. */
function invalidName(
  result:
    | { reason: NameProblem }
    | { reason: "duplicate"; existing: { id: string; name: string } },
  value: string,
): FormOutcome {
  if (result.reason === "duplicate") {
    return {
      kind: "invalid",
      message: `« ${result.existing.name} » existe déjà.`,
      value,
      existing: result.existing,
    };
  }
  return { kind: "invalid", message: nameProblemMessage(result.reason), value };
}

function nameProblemMessage(problem: NameProblem): string {
  return problem === "empty"
    ? "Le nom est vide."
    : `Le nom dépasse ${MAX_NAME_LENGTH} caractères.`;
}
