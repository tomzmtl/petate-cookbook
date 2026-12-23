// The state of the recipe editor's form (spec/SPEC-recipe-editor.md, "The
// form"), without the page. Each function takes a form and gives a new one, or
// the same one if nothing changes. Shared code: no server imports.
import { cleanName, uniqueKey } from "../normalize";
import { numberText } from "./display";
import { exactProduct } from "./item-choices";
import {
  checkRecipe,
  LIMITS,
  type LineInput,
  type Problem,
  type RecipeInput,
} from "./rules";
import { slugFromName } from "./slug";
import { pasteSteps, readQuantity, readUnit } from "./typed";
import type { CatalogProduct, EditorProps, RecipeLine } from "./types";
import { MEASURES } from "./units";

/** In the order of the page. */
export const ROW_FIELDS = [
  "quantity",
  "unit",
  "item",
  "variant",
  "note",
] as const;
export type RowField = (typeof ROW_FIELDS)[number];

export interface Row {
  key: string;
  quantity: string;
  /** The stored number, until the owner changes the field. */
  keptQuantity: number | null;
  unit: string;
  /** What the ingredient field shows. */
  text: string;
  /** The owner changed `text` since the last time it was settled. */
  edited: boolean;
  link: {
    productId: string;
    productName: string;
    variantId: string | null;
    variantName: string | null;
  } | null;
  /** "Affiché : …". Only with a link. */
  label: string | null;
  /** The linked product, or its variant, was deleted. */
  gone: "product" | "variant" | null;
  note: string;
  creating: "product" | "variant" | null;
  /** The message of a failed creation. */
  creationError: { text: string; signIn: boolean } | null;
  errors: Partial<Record<RowField, string>>;
}

export interface StepRow {
  key: string;
  text: string;
  error: string | null;
}

export interface Form {
  name: string;
  slug: string;
  slugFollows: boolean;
  rows: Row[];
  steps: StepRow[];
  errors: Partial<Record<"name" | "slug" | "lines" | "steps", string>>;
  /**
   * For the next key. Keys come from a counter, so the server and the browser
   * make the same ones.
   */
  nextKey: number;
  /**
   * The element that must get the focus after the next render. A new object
   * each time, and the same object while no function asks for the focus again.
   */
  focus: { id: string; caret?: number } | null;
}

// ---- The start ----

export function initialForm(recipe: EditorProps["recipe"]): Form {
  const { name, slug, draft, version } = recipe;
  let nextKey = 1;
  const steps = (recipe.steps.length > 0 ? recipe.steps : [""]).map((text) =>
    stepRow(`s${nextKey++}`, text),
  );
  const rows =
    recipe.lines.length > 0
      ? recipe.lines.map((line) => rowOfLine(`r${nextKey++}`, line))
      : [emptyRow(`r${nextKey++}`)];
  return {
    name,
    slug,
    slugFollows: version === null || (draft && slug === slugFromName(name)),
    rows,
    steps,
    errors: {},
    nextKey,
    focus: null,
  };
}

function emptyRow(key: string): Row {
  return {
    key,
    quantity: "",
    keptQuantity: null,
    unit: "",
    text: "",
    edited: false,
    link: null,
    label: null,
    gone: null,
    note: "",
    creating: null,
    creationError: null,
    errors: {},
  };
}

function rowOfLine(key: string, line: RecipeLine): Row {
  const { quantity, unit, productId, variantId } = line;
  const measure = MEASURES.find(({ code }) => code === unit);
  const productName = line.productName ?? "";
  return {
    ...emptyRow(key),
    quantity: quantity === null ? "" : numberText(quantity, unit),
    keptQuantity: quantity,
    unit: measure?.singular ?? unit ?? line.unitWord ?? "",
    text: productId === null ? (line.label ?? "") : productName,
    link:
      productId === null
        ? null
        : { productId, productName, variantId, variantName: line.variantName },
    label: productId === null ? null : line.label,
    note: line.note ?? "",
  };
}

function stepRow(key: string, text: string): StepRow {
  return { key, text, error: null };
}

// ---- The name and the address ----

/** In a draft, the slug follows until the owner edits it. */
export function changeName(form: Form, name: string, draft: boolean): Form {
  const slug = draft && form.slugFollows ? slugFromName(name) : form.slug;
  return refreshTexts(form, { ...form, name, slug });
}

export function changeSlug(form: Form, slug: string): Form {
  return refreshTexts(form, { ...form, slug, slugFollows: false });
}

/** An address left empty in a draft takes the slug of the name again. */
export function leaveSlug(form: Form, draft: boolean): Form {
  if (!draft || !isBlank(form.slug)) return form;
  const slug = slugFromName(form.name);
  return refreshTexts(form, { ...form, slug, slugFollows: true });
}

/**
 * After a save that published the recipe with the address of `sent`: if the
 * address only followed the name since, it goes back, so the next save does not
 * break the public link. An address that the owner chose since stays.
 */
export function keepPublishedSlug(form: Form, sent: Form): Form {
  if (!sent.slugFollows || !form.slugFollows) return form;
  return refreshTexts(form, { ...form, slug: sent.slug });
}

/**
 * After a save that found or made a draft of a public recipe: the address
 * follows the name again, if the name of `sent` gives it and the owner did not
 * change it since. It takes the newest name, as if it was typed after the save.
 */
export function followNameAgain(form: Form, sent: Form): Form {
  const slugFollows =
    sent.slug === slugFromName(sent.name) && form.slug === sent.slug;
  return changeName({ ...form, slugFollows }, form.name, true);
}

/** Of the browser, and of the page. It names the saved recipe. */
export function pageTitle(saved: { name: string } | null): string {
  return saved ? `Modifier : ${saved.name}` : "Nouvelle recette";
}

/** Whether a save with this address breaks the links that people have. */
export function breaksLinks(
  slug: string,
  saved: { slug: string; draft: boolean } | null,
): boolean {
  return saved !== null && !saved.draft && slug !== saved.slug;
}

// ---- The ingredient rows ----

export function changeRow(
  form: Form,
  key: string,
  change: Partial<Pick<Row, "quantity" | "unit" | "text" | "note">>,
): Form {
  return updateRow(form, key, (row) => ({
    ...row,
    ...change,
    ...(change.quantity !== undefined && { keptQuantity: null }),
    // The link, the variant and the label wait for settleRow.
    ...(change.text !== undefined && { edited: true, creationError: null }),
  }));
}

/**
 * When the owner leaves the ingredient field, and at a save: a text that the
 * owner changed links the product with exactly this name, or is a free label.
 */
export function settleRow(
  form: Form,
  key: string,
  catalog: CatalogProduct[],
): Form {
  return updateRow(form, key, (row) => {
    if (!row.edited || row.creating === "product") return row;
    const { text, link } = row;
    // Before the catalog, which does not have a product that is gone.
    if (link && uniqueKey(text) === uniqueKey(link.productName)) {
      return withName(row, link.productName);
    }
    const product = isBlank(text) ? null : exactProduct(text, catalog);
    if (!product) return unlinked(row);
    if (product.id === link?.productId) return withName(row, product.name);
    return linked(row, product, null);
  });
}

export function choose(
  form: Form,
  key: string,
  product: CatalogProduct,
  variantId: string | null,
): Form {
  return updateRow(form, key, (row) => linked(row, product, variantId));
}

/** Null is "aucune". */
export function chooseVariant(
  form: Form,
  key: string,
  variant: { id: string; name: string } | null,
): Form {
  return updateRow(form, key, (row) => {
    if (!row.link) return row;
    const variantId = variant?.id ?? null;
    return {
      ...row,
      link: { ...row.link, variantId, variantName: variant?.name ?? null },
      label: variantId === row.link.variantId ? row.label : null,
      gone: row.gone === "variant" ? null : row.gone,
      creationError: null,
    };
  });
}

/** The text stays, and is not linked again until the owner changes it. */
export function removeLink(form: Form, key: string): Form {
  return updateRow(form, key, unlinked);
}

export function removeLabel(form: Form, key: string): Form {
  return updateRow(form, key, (row) => ({ ...row, label: null }));
}

/** Escape: a linked row shows the name of its product again. */
export function restoreName(form: Form, key: string): Form {
  return updateRow(form, key, (row) =>
    row.link ? withName(row, row.link.productName) : row,
  );
}

/** A creation starts (`creating`), or ends (null), with a message if it failed. */
export function setCreation(
  form: Form,
  key: string,
  creating: Row["creating"],
  creationError: Row["creationError"] = null,
): Form {
  return updateRow(form, key, (row) => ({ ...row, creating, creationError }));
}

/** Marks each row that uses the deleted product or variant. */
export function markGone(
  form: Form,
  kind: "product" | "variant",
  id: string,
): Form {
  const rows = form.rows.map((row) => {
    const used = kind === "product" ? row.link?.productId : row.link?.variantId;
    // With no product, its variant does not matter any more.
    if (used !== id || row.gone === "product") return row;
    const marked: Row = { ...row, gone: kind };
    const { variant: _, ...others } = row.errors;
    return { ...marked, errors: { ...others, ...goneError(marked) } };
  });
  return { ...form, rows };
}

/** What the row says if a creation failed. */
export function creationErrorOf(
  kind: "product" | "variant",
  { status, body }: { status: number; body?: unknown },
): Row["creationError"] {
  if (status === 401) {
    return { text: "Votre session est terminée.", signIn: true };
  }
  // The product is gone: the row says that at the ingredient.
  if (status === 404 && kind === "variant") return null;
  if (status === 422 && typeof body === "object" && body && "message" in body) {
    if (typeof body.message === "string") {
      return { text: body.message, signIn: false };
    }
  }
  const text =
    kind === "product"
      ? "Le produit n’a pas pu être créé. Réessayez."
      : "La variante n’a pas pu être créée. Réessayez.";
  return { text, signIn: false };
}

/** What an announcement calls a row. `number` is from 1. */
export function rowName({ text }: Row, number: number): string {
  return isBlank(text) ? `Ingrédient ${number}` : `« ${cleanName(text)} »`;
}

/** "Sans produit": not while the owner still types, or for an empty field. */
export function isFreeLabel({ link, edited, text }: Row): boolean {
  return link === null && !edited && !isBlank(text);
}

/**
 * The choices of the variant next to "aucune", or null if there is nothing to
 * choose or to remove. `missing` is the variant of the row if the catalog does
 * not have it: it shows until the owner chooses.
 */
export function variantMenu(
  { link }: Row,
  catalog: CatalogProduct[],
): {
  variants: CatalogProduct["variants"];
  missing: { id: string; name: string } | null;
} | null {
  if (!link) return null;
  const { productId, variantId, variantName } = link;
  const variants = catalog.find(({ id }) => id === productId)?.variants ?? [];
  const missing =
    variantId !== null && !variants.some(({ id }) => id === variantId)
      ? { id: variantId, name: variantName ?? "" }
      : null;
  return variants.length > 0 || missing ? { variants, missing } : null;
}

/**
 * chooseVariant, by the owner. If the menu then goes away (the only variant was
 * deleted), the focus would go with it: the ingredient gets it.
 */
export function chooseInMenu(
  form: Form,
  key: string,
  variant: { id: string; name: string } | null,
  catalog: CatalogProduct[],
): Form {
  const chosen = chooseVariant(form, key, variant);
  const row = chosen.rows.find((one) => one.key === key);
  if (!row || variantMenu(row, catalog)) return chosen;
  return { ...chosen, focus: { id: fieldId(key, "item") } };
}

function withName(row: Row, name: string): Row {
  return { ...row, text: name, edited: false, creationError: null };
}

function unlinked(row: Row): Row {
  return {
    ...row,
    edited: false,
    link: null,
    label: null,
    gone: null,
    creationError: null,
  };
}

function linked(
  row: Row,
  product: CatalogProduct,
  variantId: string | null,
): Row {
  const same =
    row.link?.productId === product.id && row.link.variantId === variantId;
  const variant = product.variants.find(({ id }) => id === variantId);
  return {
    ...withName(row, product.name),
    link: {
      productId: product.id,
      productName: product.name,
      variantId,
      variantName: variant?.name ?? null,
    },
    label: same ? row.label : null,
    gone: null,
  };
}

/** Adds an empty row after this one, or at the end. */
export function addRow(form: Form, afterKey?: string): Form {
  const after = form.rows.findIndex(({ key }) => key === afterKey);
  const index = after === -1 ? form.rows.length : after + 1;
  const row = emptyRow(`r${form.nextKey}`);
  return refreshCounts({
    ...form,
    rows: [...form.rows.slice(0, index), row, ...form.rows.slice(index)],
    nextKey: form.nextKey + 1,
    focus: { id: fieldId(row.key, "quantity") },
  });
}

export function removeRow(form: Form, key: string): Form {
  const index = form.rows.findIndex((row) => row.key === key);
  if (index === -1) return form;
  const rows = form.rows.filter((row) => row.key !== key);
  const next = rows[index] as Row | undefined;
  return refreshCounts({
    ...form,
    rows,
    focus: { id: next ? fieldId(next.key, "quantity") : "add-row" },
  });
}

export function moveRow(form: Form, from: number, to: number): Form {
  const rows = moved(form.rows, from, to);
  return rows === form.rows ? form : { ...form, rows };
}

// ---- The steps ----

export function changeStep(form: Form, key: string, text: string): Form {
  return replaceStep(form, key, (step) => [{ ...step, text }]);
}

/** Enter: the text after the caret goes to a new step. A selection goes away. */
export function splitStep(
  form: Form,
  key: string,
  start: number,
  end: number,
): Form {
  const next = `s${form.nextKey}`;
  const split = replaceStep(form, key, (step) => [
    { ...step, text: step.text.slice(0, start) },
    stepRow(next, step.text.slice(end)),
  ]);
  if (split === form) return form;
  return {
    ...split,
    nextKey: form.nextKey + 1,
    focus: { id: fieldId(next, "step"), caret: 0 },
  };
}

/** Backspace in an empty step removes it, if it is not the first one. */
export function backspaceStep(form: Form, key: string): Form {
  const index = form.steps.findIndex((step) => step.key === key);
  if (index < 1 || form.steps[index].text !== "") return form;
  const before = form.steps[index - 1];
  return {
    ...replaceStep(form, key, () => []),
    focus: { id: fieldId(before.key, "step"), caret: before.text.length },
  };
}

/** The same form if there is nothing to paste. */
export function pasteIntoStep(
  form: Form,
  key: string,
  start: number,
  end: number,
  pasted: string,
): Form {
  const step = form.steps.find((one) => one.key === key);
  const result = step && pasteSteps(step.text, start, end, pasted);
  if (!result) return form;

  const [first, ...others] = result.steps;
  let { nextKey } = form;
  const added = others.map((text) => stepRow(`s${nextKey++}`, text));
  const last = added.length > 0 ? added[added.length - 1].key : key;
  return {
    ...replaceStep(form, key, (one) => [{ ...one, text: first }, ...added]),
    nextKey,
    focus: { id: fieldId(last, "step"), caret: result.caret },
  };
}

export function addStep(form: Form): Form {
  const step = stepRow(`s${form.nextKey}`, "");
  return {
    ...form,
    steps: [...form.steps, step],
    nextKey: form.nextKey + 1,
    focus: { id: fieldId(step.key, "step") },
  };
}

export function removeStep(form: Form, key: string): Form {
  const index = form.steps.findIndex((step) => step.key === key);
  if (index === -1) return form;
  const removed = replaceStep(form, key, () => []);
  const next = removed.steps[index] as StepRow | undefined;
  return {
    ...removed,
    focus: { id: next ? fieldId(next.key, "step") : "add-step" },
  };
}

export function moveStep(form: Form, from: number, to: number): Form {
  const steps = moved(form.steps, from, to);
  return steps === form.steps ? form : { ...form, steps };
}

// ---- The errors ----

const TOO_LONG = (limit: number) =>
  `Ce texte est trop long : ${limit} caractères au maximum.`;

const OTHER_TEXTS: Partial<
  Record<`${Problem["field"]} ${Problem["reason"]}`, string>
> = {
  "name missing": "Donnez un nom à la recette.",
  "slug missing": "Écrivez une adresse.",
  "slug bad":
    "Utilisez seulement des lettres minuscules sans accent, des chiffres et des tirets simples.",
  "quantity missing": "Ajoutez une quantité, par exemple 1.",
  "quantity bad": "Écrivez un nombre, par exemple 2, 1,5 ou 1/2.",
  "item missing": "Écrivez un ingrédient, ou retirez la ligne.",
  "item gone": "Ce produit n’existe plus.",
  "variant gone": "Cette variante n’existe plus.",
  "lines too-many": `${LIMITS.lines} ingrédients au maximum.`,
  "steps too-many": `${LIMITS.steps} étapes au maximum.`,
};

/**
 * The text of an error at its field. Null for a problem that no field shows:
 * a public recipe with no ingredient or no step, and what the page can't send.
 */
export function problemText({ field, reason }: Problem): string | null {
  const limit = (LIMITS as Partial<Record<string, number>>)[field];
  if (reason === "too-long" && limit !== undefined) return TOO_LONG(limit);
  return OTHER_TEXTS[`${field} ${reason}`] ?? null;
}

/**
 * When the owner leaves a field: shows its error of form. It never shows an
 * error for something that is missing, and an error that shows already stays:
 * the change that corrects it removes it.
 */
export function checkOnLeave(form: Form, key: "name" | "slug"): Form;
export function checkOnLeave(
  form: Form,
  key: string,
  field: RowField | "step",
): Form;
export function checkOnLeave(form: Form, key: string, field?: string): Form {
  const textOf = (problems: Problem[], name: string | undefined) => {
    const found = problems.find((one) => one.field === name);
    return found && found.reason !== "missing" ? problemText(found) : null;
  };

  if (key === "name" || key === "slug") {
    const text = textOf(textProblems(form), key);
    return text === null
      ? form
      : { ...form, errors: { ...form.errors, [key]: text } };
  }
  return {
    ...form,
    rows: form.rows.map((row) => {
      if (row.key !== key || field === undefined) return row;
      const text = textOf(rowProblems(row), field);
      return text === null
        ? row
        : { ...row, errors: { ...row.errors, [field]: text } };
    }),
    steps: form.steps.map((step) =>
      step.key === key
        ? { ...step, error: textOf(stepProblems(step), "step") ?? step.error }
        : step,
    ),
  };
}

/**
 * After a refused save: the first field with an error gets the focus. A list
 * that is too long has no field: the button below its message gets it.
 */
export function focusFirstError(form: Form): Form {
  const ids = [
    form.errors.name && "recipe-name",
    form.errors.slug && "recipe-slug",
    ...form.rows.flatMap(({ key, errors }) =>
      ROW_FIELDS.map((field) => errors[field] && fieldId(key, field)),
    ),
    form.errors.lines && "add-row",
    ...form.steps.map(({ key, error }) => error && fieldId(key, "step")),
    form.errors.steps && "add-step",
  ];
  const id = ids.find(Boolean);
  return id ? { ...form, focus: { id } } : form;
}

// The functions below keep an error only while the same problem is there. A
// new problem shows when the owner leaves the field, or at a save.

function refreshTexts(before: Form, form: Form): Form {
  const problems = textProblems(form);
  const errors = { ...form.errors };
  for (const field of ["name", "slug"] as const) {
    if (form[field] === before[field]) continue;
    const found = problems.find((one) => one.field === field);
    if (!found || problemText(found) !== errors[field]) delete errors[field];
  }
  return { ...form, errors };
}

function refreshRow(row: Row): Row {
  const kept: Row["errors"] = {};
  for (const problem of rowProblems(row)) {
    const field = problem.field as RowField;
    const text = row.errors[field];
    if (text !== undefined && text === problemText(problem)) kept[field] = text;
  }
  return { ...row, errors: kept };
}

function refreshCounts(form: Form): Form {
  const { lines, steps, ...errors } = form.errors;
  const rowCount = form.rows.filter((row) => !isEmptyRow(row)).length;
  const stepCount = form.steps.filter(({ text }) => !isBlank(text)).length;
  return {
    ...form,
    errors: {
      ...errors,
      ...(lines !== undefined && rowCount > LIMITS.lines && { lines }),
      ...(steps !== undefined && stepCount > LIMITS.steps && { steps }),
    },
  };
}

/** What the shared rules say of a part of a recipe that is correct if not. */
function problemsOf(part: Partial<RecipeInput>): Problem[] {
  const correct = { name: "a", slug: "a", draft: true, steps: [], lines: [] };
  const result = checkRecipe({ ...correct, ...part });
  return result.ok ? [] : result.problems;
}

const textProblems = ({ name, slug }: Form) => problemsOf({ name, slug });

const stepProblems = ({ text }: StepRow) =>
  isBlank(text) ? [] : problemsOf({ steps: [text] });

function rowProblems(row: Row): Problem[] {
  if (isEmptyRow(row)) return [];
  const gone = goneProblem(row);
  const problems = problemsOf({ lines: [lineOf(row)] });
  return gone ? [gone, ...problems] : problems;
}

function goneProblem({ gone }: Row): Problem | null {
  if (gone === null) return null;
  const field = gone === "product" ? "item" : "variant";
  return { field, index: 0, reason: "gone" };
}

function goneError(row: Row): Row["errors"] {
  const problem = goneProblem(row);
  return problem ? { [problem.field]: problemText(problem) } : {};
}

// ---- What a save sends ----

export interface FormRequest {
  /** With clean texts, if there is no error. */
  input: RecipeInput;
  /** The keys of the lines and the steps, in the order of the input. */
  lineKeys: string[];
  stepKeys: string[];
  /** The form with exactly the errors that were found. */
  form: Form;
  /** An error shows at a field, so the save can't be sent. */
  refused: boolean;
  /** A public recipe has no ingredient or no step: no field shows it. */
  needs: boolean;
}

/** `draft` is the state to save. */
export function toRequest(form: Form, draft: boolean): FormRequest {
  const rows = form.rows.filter((row) => !isEmptyRow(row));
  const steps = form.steps.filter(({ text }) => !isBlank(text));
  const input: RecipeInput = {
    name: form.name,
    slug: form.slug,
    draft,
    steps: steps.map(({ text }) => text),
    lines: rows.map(lineOf),
  };
  const result = checkRecipe(input);

  const errors: Form["errors"] = {};
  const rowErrors = new Map<string, Row["errors"]>();
  const stepErrors = new Map<string, string>();
  let needs = false;
  for (const problem of result.ok ? [] : result.problems) {
    const { field, index } = problem;
    const text = problemText(problem);
    if (field === "lines" || field === "steps") {
      if (text === null) needs = true;
      else errors[field] = text;
    } else if (text === null) {
      // The fields of this page can't give such a problem.
      throw new Error(`No text for ${field} ${problem.reason}`);
    } else if (field === "name" || field === "slug") {
      errors[field] = text;
    } else if (field === "step") {
      stepErrors.set(steps[index!].key, text);
    } else {
      const { key } = rows[index!];
      rowErrors.set(key, { ...rowErrors.get(key), [field]: text });
    }
  }
  // The name that is missing will give the address too.
  if (isBlank(form.name) && isBlank(form.slug) && form.slugFollows) {
    delete errors.slug;
  }
  for (const row of rows) {
    if (row.gone) {
      rowErrors.set(row.key, { ...rowErrors.get(row.key), ...goneError(row) });
    }
  }

  return {
    input: result.ok ? result.recipe : input,
    lineKeys: rows.map(({ key }) => key),
    stepKeys: steps.map(({ key }) => key),
    form: {
      ...form,
      errors,
      rows: form.rows.map((row) => ({
        ...row,
        errors: rowErrors.get(row.key) ?? {},
      })),
      steps: form.steps.map((step) => ({
        ...step,
        error: stepErrors.get(step.key) ?? null,
      })),
    },
    refused:
      Object.keys(errors).length > 0 ||
      rowErrors.size > 0 ||
      stepErrors.size > 0,
    needs,
  };
}

function lineOf(row: Row): LineInput {
  const { link } = row;
  return {
    // Not a number: checkRecipe says that the quantity is bad.
    quantity: row.keptQuantity ?? readNumber(row.quantity),
    ...readUnit(row.unit),
    productId: link?.productId ?? null,
    variantId: link?.variantId ?? null,
    label: link ? row.label : row.text,
    note: row.note,
  };
}

function readNumber(text: string): number | null {
  const quantity = readQuantity(text);
  return quantity === undefined ? NaN : quantity;
}

/**
 * Equal for two forms with the same content, whatever their errors, their keys
 * and their empty rows.
 */
export function fingerprint(form: Form): string {
  return JSON.stringify([
    form.name,
    form.slug,
    form.rows
      .filter((row) => !isEmptyRow(row))
      .map(({ quantity, keptQuantity, unit, text, link, label, note }) => [
        quantity,
        keptQuantity,
        unit,
        text,
        link && [link.productId, link.variantId],
        label,
        note,
      ]),
    form.steps.map(({ text }) => text).filter((text) => !isBlank(text)),
  ]);
}

// ---- Helpers ----

/** The id of a field in the page. */
export function fieldId(key: string, field: RowField | "step"): string {
  return `${key}-${field}`;
}

const isBlank = (text: string) => cleanName(text) === "";

/** A save ignores such a row. */
function isEmptyRow({ quantity, unit, text, note, link }: Row): boolean {
  return link === null && [quantity, unit, text, note].every(isBlank);
}

/** The same form for an unknown key, and if `change` gives the same row. */
function updateRow(form: Form, key: string, change: (row: Row) => Row): Form {
  const row = form.rows.find((one) => one.key === key);
  const next = row && change(row);
  if (!next || next === row) return form;
  const refreshed = refreshRow(next);
  return refreshCounts({
    ...form,
    rows: form.rows.map((one) => (one === row ? refreshed : one)),
  });
}

/** Puts other steps in the place of one, which keeps its error if it holds. */
function replaceStep(
  form: Form,
  key: string,
  change: (step: StepRow) => StepRow[],
): Form {
  if (!form.steps.some((step) => step.key === key)) return form;
  const refreshed = (step: StepRow) => {
    if (step.error === null) return step;
    const texts = stepProblems(step).map(problemText);
    return texts.includes(step.error) ? step : { ...step, error: null };
  };
  return refreshCounts({
    ...form,
    steps: form.steps.flatMap((step) =>
      step.key === key ? change(step).map(refreshed) : [step],
    ),
  });
}

/** The same list if a place does not exist, or nothing moves. */
function moved<T>(list: T[], from: number, to: number): T[] {
  const inside = (index: number) => index >= 0 && index < list.length;
  if (from === to || !inside(from) || !inside(to)) return list;
  const next = [...list];
  const [one] = next.splice(from, 1);
  next.splice(to, 0, one);
  return next;
}
