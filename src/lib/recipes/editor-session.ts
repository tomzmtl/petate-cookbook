// What a save of the recipe editor sends, and what its answer does to the page
// (spec/SPEC-recipe-editor.md, "Save, publish, delete"). It makes no request:
// the page does. Shared code: no server imports.
import type { ApiResult } from "../../islands/api";
import {
  fingerprint,
  type Form,
  initialForm,
  keepPublishedSlug,
  leaveSlug,
  markGone,
  problemText,
  type Row,
  settleRow,
  toRequest,
} from "./editor-form";
import { withoutProduct, withoutVariant } from "./item-choices";
import type { Problem, RecipeInput } from "./rules";
import { slugFromName } from "./slug";
import type { CatalogProduct, EditorProps } from "./types";

export type Action = "save" | "publish" | "unpublish";

/**
 * "overwrite": "Enregistrer quand même", after a conflict. "as-new":
 * "Enregistrer comme nouvelle recette", after a deletion.
 */
export type Mode = "normal" | "overwrite" | "as-new";

export type Refusal =
  | {
      kind:
        | "fields"
        | "needs"
        | "recheck"
        | "failed"
        | "signed-out"
        | "too-large"
        | "delete-failed";
    }
  | {
      kind: "conflict";
      /** What the owner asked for. */
      action: Action;
      /** The stored version, only for "Enregistrer quand même". */
      version: number;
      /** The stored state, if the page did not know it. */
      newState: "published" | "draft" | null;
    }
  | { kind: "deleted"; action: Action };

export interface Session {
  id: string;
  /** What the page knows of the stored recipe. Null: never saved. */
  saved: {
    /** The one that the page read or wrote: a conflict does not change it. */
    version: number | null;
    name: string;
    slug: string;
    draft: boolean;
  } | null;
  /**
   * Whether the recipe was a draft for the page before a conflict put the
   * stored state in `saved`. Null: no conflict since the last save.
   */
  draftBefore: boolean | null;
  form: Form;
  catalog: CatalogProduct[];
  /** The fingerprint of the saved content. */
  savedMark: string;
  busy: "save" | "delete" | null;
  /** The last action, if it succeeded and nothing changed since. */
  notice: Action | null;
  refusals: Refusal[];
}

/** A save on its way: its answer talks about this form, not the newest one. */
export interface Sent {
  body: RecipeInput & { version: number | null };
  action: Action;
  form: Form;
  lineKeys: string[];
  stepKeys: string[];
}

export function initialSession({ recipe, catalog }: EditorProps): Session {
  const { id, version, name, slug, draft } = recipe;
  const form = initialForm(recipe);
  return {
    id,
    saved: version === null ? null : { version, name, slug, draft },
    draftBefore: null,
    form,
    catalog,
    savedMark: fingerprint(form),
    busy: null,
    notice: null,
    refusals: [],
  };
}

export function isDraft({ saved }: Session): boolean {
  return saved?.draft ?? true;
}

/** Whether leaving the page would lose something. */
export function isDirty({ form, savedMark }: Session): boolean {
  return fingerprint(form) !== savedMark;
}

/**
 * Applies a change to the form. The message of the last save goes away if the
 * content changes: to leave a field, for example, changes nothing.
 */
export function editForm(
  session: Session,
  change: (form: Form) => Form,
): Session {
  const form = change(session.form);
  if (form === session.form) return session;
  const changed =
    session.notice !== null && fingerprint(form) !== fingerprint(session.form);
  return { ...session, form, notice: changed ? null : session.notice };
}

/**
 * What a save sends, or null if the page refuses it. In the modes "overwrite"
 * and "as-new", the action is the one that was refused.
 */
export function prepareSave(
  session: Session,
  action: Action,
  mode: Mode,
): { session: Session; sent: Sent | null } {
  const questions = session.refusals.filter(isQuestion);
  let version = session.saved?.version ?? null;
  for (const question of questions) {
    if (mode === "overwrite" && question.kind === "conflict") {
      version = question.version;
      action = question.action;
    } else if (mode === "as-new" && question.kind === "deleted") {
      version = null;
      action = question.action;
    }
  }

  const draft = draftToSave(session, action, mode);
  // A save counts as leaving each field. For a new recipe, the state of the
  // deleted one does not matter.
  let form = leaveSlug(
    session.form,
    mode === "as-new" ? draft : isDraft(session),
  );
  for (const { key } of form.rows) {
    form = settleRow(form, key, session.catalog);
  }
  const request = toRequest(form, draft);

  if (request.refused || request.needs) {
    const refusals: Refusal[] = [...questions];
    if (request.refused) refusals.push({ kind: "fields" });
    if (request.needs) refusals.push({ kind: "needs" });
    return {
      session: {
        ...session,
        form: request.form,
        busy: null,
        notice: null,
        refusals,
      },
      sent: null,
    };
  }
  return {
    session: {
      ...session,
      form: request.form,
      busy: "save",
      notice: null,
      refusals: [],
    },
    sent: {
      body: { ...request.input, version },
      action,
      form: request.form,
      lineKeys: request.lineKeys,
      stepKeys: request.stepKeys,
    },
  };
}

/**
 * A plain save keeps the state: after a conflict, the stored one. A deleted
 * recipe comes back as a draft. Only the owner's word publishes.
 */
function draftToSave(session: Session, action: Action, mode: Mode): boolean {
  if (action === "publish") return false;
  if (action === "unpublish" || mode === "as-new") return true;
  return isDraft(session);
}

/** A refusal that waits for a choice of the owner. */
function isQuestion(
  refusal: Refusal,
): refusal is Extract<Refusal, { action: Action }> {
  return refusal.kind === "conflict" || refusal.kind === "deleted";
}

/** `session` is the newest one: the owner can type while a save runs. */
export function applyAnswer(
  session: Session,
  sent: Sent,
  result: ApiResult<{ version: number }>,
): Session {
  const answered: Session = { ...session, busy: null };
  if (result.ok) {
    const { version } = result.data;
    return typeof version === "number"
      ? applySuccess(answered, sent, version)
      : refuse(answered, "failed");
  }

  switch (result.status) {
    case 401:
      return refuse(answered, "signed-out");
    case 404:
      return {
        ...answered,
        // The text exists only in the page now, so leaving would lose it.
        savedMark: "",
        refusals: [{ kind: "deleted", action: sent.action }],
      };
    case 409:
      return applyConflict(answered, sent, result.body);
    case 413:
      return refuse(answered, "too-large");
    case 422: {
      const problems = readProblems(result.body);
      return problems
        ? applyProblems(answered, sent, problems)
        : refuse(answered, "failed");
    }
    default:
      return refuse(answered, "failed");
  }
}

function applySuccess(
  session: Session,
  { body, action, form: sent }: Sent,
  version: number,
): Session {
  const { name, slug, draft } = body;
  const { form } = session;
  return withState(
    {
      ...session,
      form: draft ? form : keepPublishedSlug(form, sent),
      draftBefore: null,
      // Of what was sent: a text typed since is a change that is not saved.
      savedMark: fingerprint(sent),
      notice: action,
      refusals: [],
    },
    { version, name, slug, draft },
  );
}

function applyConflict(session: Session, sent: Sent, body: unknown): Session {
  if (!isRecord(body)) return refuse(session, "failed");

  if (body.reason === "slug-taken" && typeof body.name === "string") {
    const { form } = session;
    if (form.slug !== sent.form.slug) return refuse(session, "recheck");
    const slug = `Cette adresse est déjà utilisée par « ${body.name} ».`;
    return {
      ...refuse(session, "fields"),
      form: { ...form, errors: { ...form.errors, slug } },
    };
  }

  const { reason, version, draft, slug } = body;
  if (
    reason !== "conflict" ||
    typeof version !== "number" ||
    typeof draft !== "boolean" ||
    typeof slug !== "string"
  ) {
    return refuse(session, "failed");
  }
  // Not the state in `saved`: an earlier conflict can have put it there, and
  // each question must say what "Enregistrer quand même" would replace.
  const draftBefore = session.draftBefore ?? isDraft(session);
  const changed = draft !== draftBefore;
  const refusal: Refusal = {
    kind: "conflict",
    action: sent.action,
    version,
    newState: changed ? (draft ? "draft" : "published") : null,
  };
  return withState(
    { ...session, draftBefore, refusals: [refusal] },
    {
      // Its own version stays, so each other save gives the question again.
      version: session.saved?.version ?? null,
      name: session.saved?.name ?? sent.body.name,
      slug,
      draft,
    },
  );
}

/** A recipe that is a draft again has a slug that follows as in each draft. */
function withState(
  session: Session,
  saved: NonNullable<Session["saved"]>,
): Session {
  const { form } = session;
  if (!saved.draft || isDraft(session)) return { ...session, saved };
  const slugFollows = form.slug === slugFromName(form.name);
  return { ...session, saved, form: { ...form, slugFollows } };
}

/** Shows each problem at its field, if the owner did not change it since. */
function applyProblems(
  session: Session,
  sent: Sent,
  problems: Problem[],
): Session {
  let { form, catalog } = session;
  const found = { fields: false, needs: false, recheck: false };

  for (const problem of problems) {
    if (isNeed(problem)) {
      found.needs = true;
      continue;
    }
    if (problem.reason === "gone") {
      const line = sent.body.lines[problem.index ?? -1];
      if (problem.field === "item" && line?.productId) {
        catalog = withoutProduct(catalog, line.productId);
        form = markGone(form, "product", line.productId);
      } else if (problem.field === "variant" && line?.variantId) {
        catalog = withoutVariant(catalog, line.variantId);
        form = markGone(form, "variant", line.variantId);
      }
    }
    const shown = withProblem(form, sent, problem);
    if (shown) form = shown;
    found[shown ? "fields" : "recheck"] = true;
  }

  const kinds = ["fields", "needs", "recheck"] as const;
  return {
    ...session,
    form,
    catalog,
    refusals: kinds.filter((kind) => found[kind]).map((kind) => ({ kind })),
  };
}

function isNeed({ field, reason }: Problem): boolean {
  return reason === "missing" && (field === "lines" || field === "steps");
}

/** The form with the error at its field, or null if no field can show it. */
function withProblem(form: Form, sent: Sent, problem: Problem): Form | null {
  const { field, reason } = problem;
  const index = problem.index ?? -1;
  const text = problemText(problem);
  if (text === null) return null;

  switch (field) {
    case "name":
    case "slug":
      if (form[field] !== sent.form[field]) return null;
      return { ...form, errors: { ...form.errors, [field]: text } };
    case "lines":
    case "steps":
      return { ...form, errors: { ...form.errors, [field]: text } };
    case "step": {
      const key = sent.stepKeys[index];
      const now = form.steps.find((step) => step.key === key);
      const then = sent.form.steps.find((step) => step.key === key);
      if (!now || now.text !== then?.text) return null;
      return {
        ...form,
        steps: form.steps.map((step) =>
          step === now ? { ...step, error: text } : step,
        ),
      };
    }
    default: {
      const key = sent.lineKeys[index];
      const now = form.rows.find((row) => row.key === key);
      const then = sent.form.rows.find((row) => row.key === key);
      if (!now || !then) return null;
      // markGone did the marking, on each row that still has the item.
      if (reason === "gone") return now.gone === null ? null : form;
      if (valueOf(now, field) !== valueOf(then, field)) return null;
      return {
        ...form,
        rows: form.rows.map((row) =>
          row === now
            ? { ...row, errors: { ...row.errors, [field]: text } }
            : row,
        ),
      };
    }
  }
}

function valueOf(row: Row, field: keyof Row["errors"]): string | null {
  switch (field) {
    case "item":
      return JSON.stringify([row.text, row.link?.productId]);
    case "variant":
      return row.link?.variantId ?? null;
    default:
      return row[field];
  }
}

function refuse(
  session: Session,
  kind: Exclude<Refusal["kind"], "conflict" | "deleted">,
): Session {
  return { ...session, refusals: [{ kind }] };
}

/** The problems of a 422, or null if the body does not have their shape. */
function readProblems(body: unknown): Problem[] | null {
  if (!isRecord(body) || !Array.isArray(body.problems)) return null;
  const problems: unknown[] = body.problems;
  return problems.length > 0 && problems.every(isProblem) ? problems : null;
}

/** An unknown field or reason is no fault here: no field shows it. */
function isProblem(value: unknown): value is Problem {
  return (
    isRecord(value) &&
    typeof value.field === "string" &&
    typeof value.reason === "string" &&
    (value.index === null || typeof value.index === "number")
  );
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

const TEXTS: Record<Refusal["kind"], string | null> = {
  // The errors show at the fields.
  fields: null,
  needs:
    "Pour être publiée, la recette a besoin d’au moins un ingrédient et une étape.",
  recheck: "La recette n’a pas été enregistrée. Vérifiez-la et réessayez.",
  failed: "La recette n’a pas pu être enregistrée. Réessayez.",
  "signed-out": "Votre session est terminée.",
  "too-large": "La recette est trop longue.",
  "delete-failed": "La recette n’a pas pu être supprimée. Réessayez.",
  conflict: "Cette recette a été modifiée ailleurs.",
  deleted: "Cette recette a été supprimée.",
};

export function refusalText(refusal: Refusal): string | null {
  const text = TEXTS[refusal.kind];
  if (refusal.kind !== "conflict" || refusal.newState === null) return text;
  return refusal.newState === "published"
    ? `${text} Elle est maintenant publiée.`
    : `${text} Elle est maintenant un brouillon.`;
}

/** The question of a conflict stays open during a deletion. */
export function prepareDelete(session: Session): Session {
  return {
    ...session,
    busy: "delete",
    notice: null,
    refusals: session.refusals.filter(isQuestion),
  };
}

/**
 * A recipe that is already gone is a success too. The page then leaves: it
 * stays busy, and has nothing to save, so there is no warning.
 */
export function applyDeleteAnswer(
  session: Session,
  result: ApiResult<unknown>,
): { session: Session; deleted: boolean } {
  if (result.ok || result.status === 404) {
    const savedMark = fingerprint(session.form);
    return { session: { ...session, savedMark }, deleted: true };
  }
  const kind = result.status === 401 ? "signed-out" : "delete-failed";
  return {
    session: {
      ...session,
      busy: null,
      refusals: [...session.refusals, { kind }],
    },
    deleted: false,
  };
}
