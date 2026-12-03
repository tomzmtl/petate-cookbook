// What the inventaire pages do with a form post. The pages only turn the
// outcome into a response, so the rules are testable without rendering.
import { MAX_NAME_LENGTH, type NameProblem } from "../../normalize";
import { readForm } from "../form";
import { createProduct } from "./products";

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
