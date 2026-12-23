import { describe, expect, it } from "vitest";
import {
  addRow,
  addStep,
  backspaceStep,
  breaksLinks,
  changeName,
  changeRow,
  changeSlug,
  changeStep,
  checkOnLeave,
  choose,
  chooseInMenu,
  chooseVariant,
  creationErrorOf,
  fingerprint,
  focusFirstError,
  type Form,
  initialForm,
  isFreeLabel,
  leaveSlug,
  markGone,
  moveRow,
  moveStep,
  pageTitle,
  pasteIntoStep,
  problemText,
  removeLabel,
  removeLink,
  removeRow,
  removeStep,
  restoreName,
  rowName,
  setCreation,
  settleRow,
  splitStep,
  toRequest,
  variantMenu,
} from "../../src/lib/recipes/editor-form";
import type {
  CatalogProduct,
  EditorProps,
  RecipeLine,
} from "../../src/lib/recipes/types";

const olives: CatalogProduct = {
  id: "p-olives",
  name: "Olives",
  variants: [
    { id: "v-vertes", name: "vertes" },
    { id: "v-noires", name: "noires" },
  ],
};
const creme: CatalogProduct = { id: "p-creme", name: "Crème", variants: [] };
const catalog = [creme, olives];

const GONE_PRODUCT = "Ce produit n’existe plus.";
const GONE_VARIANT = "Cette variante n’existe plus.";
const NO_QUANTITY = "Ajoutez une quantité, par exemple 1.";
const BAD_QUANTITY = "Écrivez un nombre, par exemple 2, 1,5 ou 1/2.";
const NO_ITEM = "Écrivez un ingrédient, ou retirez la ligne.";
const tooLong = (limit: number) =>
  `Ce texte est trop long : ${limit} caractères au maximum.`;

const line = (changes: Partial<RecipeLine> = {}): RecipeLine => ({
  quantity: null,
  unit: null,
  unitWord: null,
  productId: null,
  productName: null,
  variantId: null,
  variantName: null,
  label: null,
  note: null,
  ...changes,
});
/** "Olives · vertes", shown as "Olives du marché". */
const linkedLine = line({
  productId: "p-olives",
  productName: "Olives",
  variantId: "v-vertes",
  variantName: "vertes",
  label: "Olives du marché",
});

function form(changes: Partial<EditorProps["recipe"]> = {}): Form {
  return initialForm({
    id: "r",
    version: 1,
    name: "Soupe",
    slug: "soupe",
    draft: true,
    steps: ["Cuire."],
    lines: [line({ label: "Ail" })],
    ...changes,
  });
}
const withLines = (...lines: RecipeLine[]) => form({ lines });
const withSteps = (...steps: string[]) => form({ steps });

const keyOf = (state: Form, index = 0) => state.rows[index].key;
const texts = (state: Form) => state.steps.map(({ text }) => text);
const items = (state: Form) => state.rows.map(({ text }) => text);

/** Types in the ingredient field of the first row, then leaves it. */
function typeItem(state: Form, text: string, from = catalog): Form {
  const typed = changeRow(state, keyOf(state), { text });
  return settleRow(typed, keyOf(state), from);
}

/** The errors that a save finds in the first row. */
const savedErrors = (state: Form) => toRequest(state, true).form.rows[0].errors;

describe("initialForm", () => {
  it("shows a stored line as the page reads it, and keeps the number", () => {
    const { rows } = withLines(
      line({ quantity: 1.5, unit: "cup", label: "Riz", note: "rond" }),
      line({ quantity: 1.5, unit: "kg", label: "Riz" }),
      line({ quantity: 5.004, unitWord: "gousse", label: "Ail" }),
      line({ quantity: 1, unit: "pinch", label: "Sel" }),
      linkedLine,
    );

    expect(
      rows.map(({ quantity, unit, text, note }) => [
        quantity,
        unit,
        text,
        note,
      ]),
    ).toEqual([
      ["1 ½", "tasse", "Riz", "rond"],
      ["1,5", "kg", "Riz", ""],
      ["5", "gousse", "Ail", ""],
      ["1", "pinch", "Sel", ""],
      ["", "", "Olives", ""],
    ]);
    expect(rows[2].keptQuantity).toBe(5.004);
    expect(rows[0]).toMatchObject({ link: null, label: null, edited: false });
    expect(rows[4]).toMatchObject({
      label: "Olives du marché",
      link: {
        productId: "p-olives",
        productName: "Olives",
        variantId: "v-vertes",
        variantName: "vertes",
      },
    });
  });

  it("starts with one empty row and one empty step", () => {
    const state = form({ lines: [], steps: [] });

    expect(state.rows).toHaveLength(1);
    expect(state.rows[0]).toMatchObject({ quantity: "", text: "", link: null });
    expect(texts(state)).toEqual([""]);
    expect(state.focus).toBeNull();
  });

  it("makes the same keys each time, all different", () => {
    const make = () => form({ steps: ["a", "b"], lines: [line(), line()] });
    const keys = [...make().rows, ...make().steps].map(({ key }) => key);

    expect(make()).toEqual(make());
    expect(new Set(keys).size).toBe(4);
  });

  it.each([
    ["a draft with the slug of its name", {}, true],
    ["a draft with a slug of its own", { slug: "autre" }, false],
    ["a published recipe", { draft: false }, false],
    ["a new recipe", { version: null, name: "", slug: "" }, true],
  ])("knows if the slug follows: %s", (_, changes, follows) => {
    expect(form(changes).slugFollows).toBe(follows);
  });
});

describe("the name and the address", () => {
  it("changes the slug with the name in a draft", () => {
    const state = changeName(form(), "Soupe à l’ail", true);
    expect(state).toMatchObject({
      name: "Soupe à l’ail",
      slug: "soupe-a-l-ail",
    });
  });

  it("does not change the slug of a published recipe", () => {
    // Published from this page: the slug followed until then.
    expect(changeName(form(), "Velouté", false).slug).toBe("soupe");
  });

  it("stops when the owner edits the slug", () => {
    const edited = changeSlug(form(), "ma-soupe");
    expect(changeName(edited, "Velouté", true).slug).toBe("ma-soupe");
  });

  it("keeps an emptied slug empty until the owner leaves the field", () => {
    const emptied = changeSlug(form(), "");
    expect(emptied.slug).toBe("");
    expect(changeName(emptied, "Velouté", true).slug).toBe("");

    const left = leaveSlug(emptied, true);
    expect(left.slug).toBe("soupe");
    expect(changeName(left, "Velouté", true).slug).toBe("veloute");
  });

  it("takes a slug of spaces as an empty one", () => {
    expect(leaveSlug(changeSlug(form(), "  "), true).slug).toBe("soupe");
  });

  it("leaves an emptied slug empty in a published recipe", () => {
    const state = form({ draft: false });
    expect(leaveSlug(changeSlug(state, ""), false).slug).toBe("");
  });

  it("does not repair a typed slug", () => {
    expect(leaveSlug(changeSlug(form(), "Ma Soupe"), true)).toMatchObject({
      slug: "Ma Soupe",
      slugFollows: false,
    });
  });
});

describe("changeRow", () => {
  it("forgets the stored number when the quantity changes, only then", () => {
    const state = withLines(line({ quantity: 5.004, label: "Riz" }));
    const key = keyOf(state);
    expect(toRequest(state, true).input.lines[0].quantity).toBe(5.004);

    const other = changeRow(state, key, { unit: "kg", note: "x", text: "Blé" });
    expect(toRequest(other, true).input.lines[0].quantity).toBe(5.004);

    const typed = changeRow(state, key, { quantity: "5" });
    expect(typed.rows[0].keptQuantity).toBeNull();
    expect(toRequest(typed, true).input.lines[0].quantity).toBe(5);
  });

  it("keeps the link, the variant and the label while the text changes", () => {
    const state = withLines(linkedLine);
    const [before] = state.rows;
    const [row] = changeRow(state, before.key, { text: "Oli" }).rows;

    expect(row).toEqual({ ...before, text: "Oli", edited: true });
  });

  it("removes the message of a failed creation when the text changes", () => {
    const state = withLines(line({ label: "Riz" }));
    const key = keyOf(state);
    const error = { text: "Réessayez.", signIn: false };
    const failed = setCreation(state, key, null, error);
    expect(failed.rows[0].creationError).toEqual(error);

    expect(changeRow(failed, key, { note: "x" }).rows[0].creationError).toEqual(
      error,
    );
    expect(changeRow(failed, key, { text: "Ri" }).rows[0].creationError).toBe(
      null,
    );
  });

  it("changes no other row, and nothing for an unknown key", () => {
    const state = withLines(line({ label: "a" }), line({ label: "b" }));
    const changed = changeRow(state, keyOf(state), { note: "x" });
    expect(changed.rows[1]).toBe(state.rows[1]);
    expect(changeRow(state, "inconnue", { note: "x" })).toBe(state);
  });
});

describe("settleRow", () => {
  it("links the product with exactly this name, with no variant", () => {
    const [row] = typeItem(form(), "creme").rows;
    expect(row).toMatchObject({
      text: "Crème",
      edited: false,
      link: {
        productId: "p-creme",
        productName: "Crème",
        variantId: null,
        variantName: null,
      },
    });
  });

  it("leaves a text with no such product as a free label", () => {
    const [row] = typeItem(form(), "Cumin").rows;
    expect(row).toMatchObject({ text: "Cumin", edited: false, link: null });
  });

  it("does not link a saved label that the owner did not change", () => {
    const state = withLines(line({ label: "Crème" }));
    expect(settleRow(state, keyOf(state), catalog)).toBe(state);
  });

  it.each(["Olives", " olives ", "OLIVES"])(
    "changes nothing in a linked row for its own name, typed as %j",
    (text) => {
      const state = withLines(linkedLine);
      expect(typeItem(state, text).rows).toEqual(state.rows);
    },
  );

  it("knows its own name with a missing accent too", () => {
    const state = withLines(
      line({ productId: "p-creme", productName: "Crème", label: "35 %" }),
    );
    expect(typeItem(state, "creme").rows).toEqual(state.rows);
  });

  it("links another product, without the variant and the label", () => {
    const [row] = typeItem(withLines(linkedLine), "crème").rows;
    expect(row).toMatchObject({
      text: "Crème",
      label: null,
      link: { productId: "p-creme", variantId: null },
    });
  });

  it.each(["Olive", ""])("breaks the link for the new text %j", (text) => {
    const [row] = typeItem(withLines(linkedLine), text).rows;
    expect(row).toMatchObject({ text, link: null, label: null, edited: false });
  });

  it("does nothing while a product is being created", () => {
    const state = form();
    const key = keyOf(state);
    const typed = changeRow(state, key, { text: "creme" });
    const creating = setCreation(typed, key, "product");
    expect(settleRow(creating, key, catalog)).toBe(creating);
  });

  it("still settles while a variant is being created", () => {
    const state = withLines(linkedLine);
    const creating = setCreation(state, keyOf(state), "variant");
    expect(typeItem(creating, "creme").rows[0].link?.productId).toBe("p-creme");
  });
});

describe("choose, chooseVariant, and the link", () => {
  it("links the row to the product and the variant", () => {
    const typed = changeRow(form(), keyOf(form()), { text: "oli" });
    const [row] = choose(typed, keyOf(typed), olives, "v-noires").rows;
    expect(row).toMatchObject({
      text: "Olives",
      edited: false,
      link: {
        productId: "p-olives",
        variantId: "v-noires",
        variantName: "noires",
      },
    });
  });

  it.each([
    ["the same product and variant", olives, "v-vertes", "Olives du marché"],
    ["another variant", olives, "v-noires", null],
    ["the product alone", olives, null, null],
    ["another product", creme, null, null],
  ])(
    "keeps the label only for the same choice: %s",
    (_, product, id, label) => {
      const state = withLines(linkedLine);
      expect(choose(state, keyOf(state), product, id).rows[0].label).toBe(
        label,
      );
    },
  );

  it("removes the label when the variant changes, also for none", () => {
    const state = withLines(linkedLine);
    const key = keyOf(state);

    const other = chooseVariant(state, key, olives.variants[1]).rows[0];
    expect(other).toMatchObject({
      label: null,
      link: {
        productId: "p-olives",
        variantId: "v-noires",
        variantName: "noires",
      },
    });
    const none = chooseVariant(state, key, null).rows[0];
    expect(none).toMatchObject({
      label: null,
      link: { productId: "p-olives", variantId: null, variantName: null },
    });
    const same = chooseVariant(state, key, olives.variants[0]).rows[0];
    expect(same.label).toBe("Olives du marché");
  });

  it("chooses no variant in a row with no link", () => {
    const state = form();
    expect(chooseVariant(state, keyOf(state), olives.variants[0]).rows).toEqual(
      state.rows,
    );
  });

  it("removes the link, and does not link the same text again", () => {
    const state = withLines(linkedLine);
    const key = keyOf(state);
    const free = removeLink(state, key);
    expect(free.rows[0]).toMatchObject({
      text: "Olives",
      link: null,
      label: null,
      edited: false,
    });
    expect(settleRow(free, key, catalog).rows[0].link).toBeNull();
    // A change of the text permits it again.
    expect(typeItem(free, "olives").rows[0].link?.productId).toBe("p-olives");
  });

  it("removes only the label", () => {
    const state = withLines(linkedLine);
    const [row] = removeLabel(state, keyOf(state)).rows;
    expect(row).toEqual({ ...state.rows[0], label: null });
  });

  it("puts the name back in a linked row", () => {
    const state = withLines(linkedLine);
    const key = keyOf(state);
    const typed = changeRow(state, key, { text: "Oli" });
    expect(restoreName(typed, key).rows).toEqual(state.rows);

    const free = changeRow(form(), key, { text: "Cum" });
    expect(restoreName(free, key).rows[0].text).toBe("Cum");
  });
});

describe("a product or a variant that is gone", () => {
  const state = withLines(linkedLine, line({ label: "Ail" }), linkedLine);
  const key = keyOf(state);
  const noOlives = [creme];
  const noProduct = markGone(state, "product", "p-olives");
  const noVariant = markGone(state, "variant", "v-vertes");

  const isRefused = (form: Form) => toRequest(form, true).refused;
  /** Without the other row that has the same product. */
  const alone = (form: Form) => removeRow(form, keyOf(form, 2));

  it("marks each row that uses it, and keeps the link and the text", () => {
    expect(noProduct.rows.map(({ gone }) => gone)).toEqual([
      "product",
      null,
      "product",
    ]);
    expect(noProduct.rows[0]).toEqual({
      ...state.rows[0],
      gone: "product",
      errors: { item: GONE_PRODUCT },
    });
    expect(noVariant.rows[2]).toEqual({
      ...state.rows[2],
      gone: "variant",
      errors: { variant: GONE_VARIANT },
    });
    expect(markGone(state, "product", "autre").rows).toEqual(state.rows);
  });

  it("shows a deleted product rather than its deleted variant", () => {
    const both = { gone: "product", errors: { item: GONE_PRODUCT } };
    expect(markGone(noVariant, "product", "p-olives").rows[0]).toMatchObject(
      both,
    );
    const [row] = markGone(noProduct, "variant", "v-vertes").rows;
    expect(row.errors).toEqual(both.errors);
    expect(row.gone).toBe("product");
  });

  it("refuses a save of the row, and gives the error again", () => {
    expect(toRequest(noProduct, true)).toMatchObject({ refused: true });
    expect(savedErrors(noProduct)).toEqual({ item: GONE_PRODUCT });
    expect(toRequest(noVariant, true)).toMatchObject({ refused: true });
    expect(savedErrors(noVariant)).toEqual({ variant: GONE_VARIANT });
  });

  it.each([
    ["product: choose", choose(noProduct, key, creme, null)],
    [
      "product: choose it again, created anew",
      choose(noProduct, key, { ...olives, id: "p-2" }, null),
    ],
    ["product: removeLink", removeLink(noProduct, key)],
    ["product: a new text", typeItem(noProduct, "Tapenade", noOlives)],
    [
      "product: the name of another product",
      typeItem(noProduct, "creme", noOlives),
    ],
    ["product: an empty text", typeItem(noProduct, "", noOlives)],
    ["variant: choose", choose(noVariant, key, olives, null)],
    [
      "variant: another variant",
      chooseVariant(noVariant, key, olives.variants[1]),
    ],
    ["variant: aucune", chooseVariant(noVariant, key, null)],
    ["variant: removeLink", removeLink(noVariant, key)],
    ["variant: a new text", typeItem(noVariant, "Tapenade")],
    ["variant: the name of another product", typeItem(noVariant, "creme")],
  ])("accepts the row after a way out, %s", (_, left) => {
    expect(left.rows[0]).toMatchObject({ gone: null, errors: {} });
    expect(isRefused(alone(left))).toBe(false);
    // The other row still waits.
    expect(isRefused(left)).toBe(true);
  });

  it.each([
    [
      "product: another variant",
      chooseVariant(noProduct, key, olives.variants[1]),
    ],
    ["product: aucune", chooseVariant(noProduct, key, null)],
    ["product: the same text", typeItem(noProduct, "olives", noOlives)],
    [
      "product: Escape",
      restoreName(changeRow(noProduct, key, { text: "O" }), key),
    ],
    [
      "product: a text that is not settled",
      changeRow(noProduct, key, { text: "O" }),
    ],
    ["product: another field", changeRow(noProduct, key, { note: "x" })],
    ["product: removeLabel", removeLabel(noProduct, key)],
    ["variant: the same text", typeItem(noVariant, "olives")],
    [
      "variant: Escape",
      restoreName(changeRow(noVariant, key, { text: "O" }), key),
    ],
    ["variant: another field", changeRow(noVariant, key, { quantity: "2" })],
  ])("still refuses the row after what is no way out, %s", (_, still) => {
    const before = _.startsWith("product") ? noProduct : noVariant;
    expect(still.rows[0].gone).toBe(before.rows[0].gone);
    expect(still.rows[0].errors).toEqual(before.rows[0].errors);
    expect(isRefused(alone(still))).toBe(true);
  });
});

describe("the rows", () => {
  const abc = withLines(...["a", "b", "c"].map((label) => line({ label })));
  const [a, b, c] = abc.rows.map(({ key }) => key);

  it("adds an empty row at the end, or after a row, with the focus", () => {
    const end = addRow(abc);
    expect(items(end)).toEqual(["a", "b", "c", ""]);
    expect(end.focus).toEqual({ id: `${end.rows[3].key}-quantity` });
    expect([a, b, c]).not.toContain(end.rows[3].key);

    const middle = addRow(abc, a);
    expect(items(middle)).toEqual(["a", "", "b", "c"]);
    expect(middle.focus).toEqual({ id: `${middle.rows[1].key}-quantity` });
  });

  it("removes a row, and gives the focus to the one that takes the place", () => {
    const first = removeRow(abc, a);
    expect(items(first)).toEqual(["b", "c"]);
    expect(first.focus).toEqual({ id: `${b}-quantity` });

    expect(removeRow(abc, c).focus).toEqual({ id: "add-row" });
    expect(removeRow(abc, "inconnue")).toBe(abc);
  });

  it("moves a row with its errors", () => {
    const marked = checkOnLeave(
      changeRow(abc, a, { quantity: "x" }),
      a,
      "quantity",
    );
    const moved = moveRow(marked, 0, 2);
    expect(items(moved)).toEqual(["b", "c", "a"]);
    expect(moved.rows[2].errors).toEqual({ quantity: BAD_QUANTITY });
    expect(items(moveRow(abc, 2, 0))).toEqual(["c", "a", "b"]);
    expect(moveRow(abc, 1, 1)).toBe(abc);
    expect(moveRow(abc, 0, 3)).toBe(abc);
    expect(moveRow(abc, -1, 0)).toBe(abc);
  });
});

describe("the steps", () => {
  const two = withSteps("Laver le riz.", "Cuire.");
  const [first, second] = two.steps.map(({ key }) => key);

  it("changes one step", () => {
    expect(texts(changeStep(two, second, "Frire."))).toEqual([
      "Laver le riz.",
      "Frire.",
    ]);
  });

  it("splits a step at the caret, with the focus at the start of the new one", () => {
    const split = splitStep(two, first, 5, 5);
    expect(texts(split)).toEqual(["Laver", " le riz.", "Cuire."]);
    expect(split.steps[0].key).toBe(first);
    expect(split.focus).toEqual({ id: `${split.steps[1].key}-step`, caret: 0 });
  });

  it("replaces the selection when it splits", () => {
    expect(texts(splitStep(two, first, 5, 9))).toEqual([
      "Laver",
      "riz.",
      "Cuire.",
    ]);
  });

  it("removes an empty step with Backspace, with the caret in the one before", () => {
    const state = withSteps("Laver.", "", "Cuire.");
    const joined = backspaceStep(state, state.steps[1].key);
    expect(texts(joined)).toEqual(["Laver.", "Cuire."]);
    expect(joined.focus).toEqual({
      id: `${state.steps[0].key}-step`,
      caret: 6,
    });
  });

  it("does nothing with Backspace in the first step, or with text", () => {
    const empty = withSteps("", "Cuire.");
    expect(backspaceStep(empty, empty.steps[0].key)).toBe(empty);
    expect(backspaceStep(two, second)).toBe(two);
  });

  it("pastes several lines as several steps", () => {
    const pasted = pasteIntoStep(two, first, 5, 13, " bien\n\nPeler");
    expect(texts(pasted)).toEqual(["Laver bien", "Peler", "Cuire."]);
    expect(pasted.steps[0].key).toBe(first);
    expect(pasted.steps[2].key).toBe(second);
    expect(pasted.focus).toEqual({
      id: `${pasted.steps[1].key}-step`,
      caret: 5,
    });
    expect(new Set(pasted.steps.map(({ key }) => key)).size).toBe(3);

    expect(pasteIntoStep(two, first, 0, 0, " \n ")).toBe(two);
  });

  it("keeps all pasted steps above 100, and refuses the save", () => {
    const lines = Array.from({ length: 101 }, (_, i) => `Étape ${i}`);
    const pasted = pasteIntoStep(withSteps(""), "s1", 0, 0, lines.join("\n"));
    expect(pasted.steps).toHaveLength(101);

    const { refused, form: checked } = toRequest(pasted, true);
    expect(refused).toBe(true);
    expect(checked.errors).toEqual({ steps: "100 étapes au maximum." });
    // It goes away with one step less.
    const less = removeStep(checked, checked.steps[0].key);
    expect(less.errors).toEqual({});
  });

  it("adds a step at the end, and removes one", () => {
    const added = addStep(two);
    expect(texts(added)).toEqual(["Laver le riz.", "Cuire.", ""]);
    expect(added.focus).toEqual({ id: `${added.steps[2].key}-step` });

    const removed = removeStep(two, first);
    expect(texts(removed)).toEqual(["Cuire."]);
    expect(removed.focus).toEqual({ id: `${second}-step` });
    expect(removeStep(two, second).focus).toEqual({ id: "add-step" });
  });

  it("moves a step", () => {
    expect(texts(moveStep(two, 0, 1))).toEqual(["Cuire.", "Laver le riz."]);
    expect(moveStep(two, 0, 2)).toBe(two);
  });
});

describe("checkOnLeave", () => {
  const state = form();
  const key = keyOf(state);

  it.each([
    ["quantity", { quantity: "2 à 3" }, BAD_QUANTITY],
    ["quantity", { quantity: "100000" }, BAD_QUANTITY],
    ["unit", { unit: "a".repeat(81) }, tooLong(80)],
    ["item", { text: "a".repeat(81) }, tooLong(80)],
    ["note", { note: "a".repeat(201) }, tooLong(200)],
  ] as const)("shows an error of form at %s", (field, change, text) => {
    const changed = changeRow(state, key, change);
    expect(changed.rows[0].errors).toEqual({});

    const left = checkOnLeave(changed, key, field);
    expect(left.rows[0].errors).toEqual({ [field]: text });
  });

  it("shows only the error of the field that the owner leaves", () => {
    const bad = changeRow(state, key, { quantity: "x", note: "a".repeat(201) });
    expect(checkOnLeave(bad, key, "note").rows[0].errors).toEqual({
      note: tooLong(200),
    });
  });

  it("shows an error of form at the name, the address and a step", () => {
    const long = "a".repeat(81);
    expect(checkOnLeave(changeName(state, long, false), "name").errors).toEqual(
      { name: tooLong(80) },
    );
    expect(checkOnLeave(changeSlug(state, long), "slug").errors).toEqual({
      slug: tooLong(80),
    });
    expect(checkOnLeave(changeSlug(state, "Ma soupe"), "slug").errors).toEqual({
      slug: "Utilisez seulement des lettres minuscules sans accent, des chiffres et des tirets simples.",
    });
    const step = state.steps[0].key;
    const longStep = changeStep(state, step, "a".repeat(2001));
    expect(checkOnLeave(longStep, step, "step").steps[0].error).toBe(
      tooLong(2000),
    );
  });

  it("never shows an error for something that is missing", () => {
    const name = changeName(state, "", false);
    expect(checkOnLeave(name, "name").errors).toEqual({});
    expect(checkOnLeave(changeSlug(state, ""), "slug").errors).toEqual({});

    const row = changeRow(state, key, { unit: "tasse", text: "" });
    for (const field of ["quantity", "unit", "item"] as const) {
      expect(checkOnLeave(row, key, field).rows[0].errors).toEqual({});
    }
  });

  it("removes an error when it is corrected, not before", () => {
    const bad = checkOnLeave(
      changeRow(state, key, { quantity: "x" }),
      key,
      "quantity",
    );
    const worse = changeRow(bad, key, { quantity: "xy" });
    expect(worse.rows[0].errors).toEqual({ quantity: BAD_QUANTITY });
    expect(changeRow(bad, key, { quantity: "2" }).rows[0].errors).toEqual({});
    expect(changeRow(bad, key, { quantity: "" }).rows[0].errors).toEqual({});

    const slug = checkOnLeave(changeSlug(state, "A"), "slug");
    expect(changeSlug(slug, "a").errors).toEqual({});
    const step = state.steps[0].key;
    const long = checkOnLeave(
      changeStep(state, step, "a".repeat(2001)),
      step,
      "step",
    );
    expect(changeStep(long, step, "a").steps[0].error).toBeNull();
  });

  it("removes only the error of the corrected field, when two texts are equal", () => {
    const long = "a".repeat(81);
    const both = toRequest(
      changeRow(state, key, { quantity: "1", unit: long, text: long }),
      true,
    ).form;
    expect(both.rows[0].errors).toEqual({
      unit: tooLong(80),
      item: tooLong(80),
    });

    expect(changeRow(both, key, { unit: "g" }).rows[0].errors).toEqual({
      item: tooLong(80),
    });
  });

  it("keeps an error of a save until it is corrected", () => {
    const missing = toRequest(
      changeRow(state, key, { unit: "tasse", text: "" }),
      true,
    ).form;
    expect(missing.rows[0].errors).toEqual({
      quantity: NO_QUANTITY,
      item: NO_ITEM,
    });
    // Leaving the field again corrects nothing.
    expect(checkOnLeave(missing, key, "quantity").rows).toEqual(missing.rows);

    const counted = changeRow(missing, key, { quantity: "1" });
    expect(counted.rows[0].errors).toEqual({ item: NO_ITEM });
    // The unit was all that asked for a quantity, and all that the row had.
    expect(changeRow(missing, key, { unit: "" }).rows[0].errors).toEqual({});
  });

  it("keeps the error of another recipe’s address until the slug changes", () => {
    const taken: Form = {
      ...form({ slug: "prise" }),
      errors: { slug: "Cette adresse est déjà utilisée par « Riz »." },
    };
    expect(checkOnLeave(taken, "slug").errors).toEqual(taken.errors);
    expect(changeName(taken, "Riz rond", true).errors).toEqual(taken.errors);
    expect(changeSlug(taken, "libre").errors).toEqual({});
  });
});

describe("toRequest", () => {
  it("gives the clean recipe, with the ids and the label", () => {
    const state = form({
      name: " Soupe  verte ",
      lines: [
        { ...linkedLine, quantity: 1.5, unit: "cup", note: "dénoyautées" },
        line({ quantity: 2, unitWord: "gousse", label: " Ail " }),
        line({ quantity: 1, unit: "pinch", label: "Sel" }),
      ],
      steps: ["Laver.\nCuire."],
    });

    const { input, refused, needs } = toRequest(state, false);

    expect([refused, needs]).toEqual([false, false]);
    const empty = { unit: null, unitWord: null, note: null };
    expect(input).toEqual({
      name: "Soupe verte",
      slug: "soupe",
      draft: false,
      steps: ["Laver. Cuire."],
      lines: [
        {
          ...empty,
          quantity: 1.5,
          unit: "cup",
          productId: "p-olives",
          variantId: "v-vertes",
          label: "Olives du marché",
          note: "dénoyautées",
        },
        {
          ...empty,
          quantity: 2,
          unitWord: "gousse",
          productId: null,
          variantId: null,
          label: "Ail",
        },
        // A code that nobody knows becomes a free word (R8).
        {
          ...empty,
          quantity: 1,
          unitWord: "pinch",
          productId: null,
          variantId: null,
          label: "Sel",
        },
      ],
    });
  });

  it("leaves out empty rows and steps, and says which row each index is", () => {
    const state = form({
      lines: [line(), line({ label: "a" }), line(), line({ label: "b" })],
      steps: ["", "un", " \u200b ", "deux"],
    });

    const { input, lineKeys, stepKeys, refused } = toRequest(state, true);

    expect(refused).toBe(false);
    expect(input.lines.map(({ label }) => label)).toEqual(["a", "b"]);
    expect(lineKeys).toEqual([state.rows[1].key, state.rows[3].key]);
    expect(input.steps).toEqual(["un", "deux"]);
    expect(stepKeys).toEqual([state.steps[1].key, state.steps[3].key]);
  });

  it("puts each error at its own row, after empty ones", () => {
    const state = form({
      lines: [line(), line({ label: "a" }), line({ quantity: 1 })],
      steps: ["", "a".repeat(2001)],
    });

    const { refused, form: checked } = toRequest(state, true);

    expect(refused).toBe(true);
    expect(checked.rows.map(({ errors }) => errors)).toEqual([
      {},
      {},
      { item: NO_ITEM },
    ]);
    expect(checked.steps.map(({ error }) => error)).toEqual([
      null,
      tooLong(2000),
    ]);
  });

  it.each([{ quantity: "2" }, { unit: "tasse" }, { note: "haché" }])(
    "asks for an ingredient in a row with only %j",
    (change) => {
      const state = form({ lines: [] });
      const row = changeRow(state, keyOf(state), change);
      expect(savedErrors(row).item).toBe(NO_ITEM);
    },
  );

  it("gives one error for a quantity that cannot be read, with a unit", () => {
    const state = form();
    const row = changeRow(state, keyOf(state), {
      quantity: "deux",
      unit: "tasse",
    });
    expect(savedErrors(row)).toEqual({ quantity: BAD_QUANTITY });
  });

  it("replaces all the old errors", () => {
    const old: Form = { ...form(), errors: { slug: "ancienne" } };
    const checked = toRequest(old, true).form;
    expect(checked.errors).toEqual({});
    expect(checked.rows).toEqual(old.rows);
  });

  it("asks for a name, and not also for the slug that follows it", () => {
    const state = form({ version: null, name: "", slug: "" });
    expect(toRequest(state, true).form.errors).toEqual({
      name: "Donnez un nom à la recette.",
    });
  });

  it("asks for an address when the name gives none, or it was emptied", () => {
    const emoji = changeName(form(), "🍳", true);
    expect(emoji.slug).toBe("");
    expect(toRequest(emoji, true).form.errors).toEqual({
      slug: "Écrivez une adresse.",
    });

    const published = changeSlug(form({ draft: false, name: "" }), "");
    expect(toRequest(published, false).form.errors).toEqual({
      name: "Donnez un nom à la recette.",
      slug: "Écrivez une adresse.",
    });
  });

  it.each([
    ["no ingredient", { lines: [] }],
    ["no step", { steps: [" "] }],
  ])(
    "says that a public recipe has %s, with no error at a field",
    (_, changes) => {
      const state = form(changes);
      const { refused, needs, form: checked } = toRequest(state, false);
      expect({ refused, needs }).toEqual({ refused: false, needs: true });
      expect(checked).toEqual(state);
      expect(toRequest(state, true).needs).toBe(false);
    },
  );

  it("refuses more than 100 ingredients", () => {
    const state = form({
      lines: Array.from({ length: 101 }, () => line({ label: "a" })),
    });
    const { refused, form: checked } = toRequest(state, true);
    expect(refused).toBe(true);
    expect(checked.errors).toEqual({ lines: "100 ingrédients au maximum." });
    expect(removeRow(checked, keyOf(checked)).errors).toEqual({});
    const emptied = changeRow(checked, keyOf(checked), { text: "" });
    expect(emptied.errors).toEqual({});
  });
});

describe("problemText", () => {
  it("has no text for what no field can show", () => {
    for (const field of ["lines", "steps"] as const) {
      expect(problemText({ field, index: null, reason: "missing" })).toBeNull();
    }
    expect(problemText({ field: "unit", index: 0, reason: "bad" })).toBeNull();
    expect(
      problemText({ field: "variant", index: 0, reason: "bad" }),
    ).toBeNull();
  });
});

describe("fingerprint", () => {
  const state = withLines(
    { ...linkedLine, quantity: 5.004 },
    line({ label: "Ail" }),
  );
  const key = keyOf(state);
  const mark = fingerprint(state);

  it("ignores the errors, the keys, the focus and what is empty", () => {
    const withEmpty = addStep(addRow(state));
    expect(fingerprint(withEmpty)).toBe(mark);
    expect(fingerprint(markGone(state, "product", "p-olives"))).toBe(mark);
    const other = removeRow(addRow(state, key), keyOf(addRow(state, key), 1));
    expect(fingerprint(other)).toBe(mark);
  });

  it.each<[string, Form]>([
    ["the name", changeName(state, "Velouté", false)],
    ["the slug", changeSlug(state, "autre")],
    [
      "a quantity, with the same text",
      changeRow(state, key, { quantity: "5" }),
    ],
    ["a unit", changeRow(state, key, { unit: "kg" })],
    ["a note", changeRow(state, key, { note: "x" })],
    ["an ingredient", changeRow(state, key, { text: "O" })],
    ["the variant", chooseVariant(state, key, null)],
    ["the label", removeLabel(state, key)],
    ["the link", removeLink(state, key)],
    ["the order of the rows", moveRow(state, 0, 1)],
    ["a step", changeStep(state, state.steps[0].key, "Frire.")],
  ])("changes with %s", (_, changed) => {
    expect(fingerprint(changed)).not.toBe(mark);
  });

  it("is the same again when a change is undone", () => {
    const there = changeRow(state, key, { note: "x" });
    expect(fingerprint(changeRow(there, key, { note: "" }))).toBe(mark);
  });
});

describe("pageTitle", () => {
  it("has the saved name, not the one that the owner types", () => {
    expect(pageTitle(null)).toBe("Nouvelle recette");
    expect(pageTitle({ name: "Soupe" })).toBe("Modifier : Soupe");
  });
});

describe("breaksLinks", () => {
  const published = { slug: "soupe", draft: false };

  it("is true for another address of a published recipe", () => {
    expect(breaksLinks("veloute", published)).toBe(true);
    expect(breaksLinks("", published)).toBe(true);
  });

  it("is false for the same address, a draft and a new recipe", () => {
    expect(breaksLinks("soupe", published)).toBe(false);
    expect(breaksLinks("veloute", { slug: "soupe", draft: true })).toBe(false);
    expect(breaksLinks("veloute", null)).toBe(false);
  });
});

describe("creationErrorOf", () => {
  const PRODUCT = "Le produit n’a pas pu être créé. Réessayez.";
  const VARIANT = "La variante n’a pas pu être créée. Réessayez.";

  it("asks to sign in again when the session is over", () => {
    expect(creationErrorOf("product", { status: 401 })).toEqual({
      text: "Votre session est terminée.",
      signIn: true,
    });
  });

  it("gives the server's message for a refused name", () => {
    const body = { reason: "too-long", message: "Trop long." };
    expect(creationErrorOf("variant", { status: 422, body })).toEqual({
      text: "Trop long.",
      signIn: false,
    });
  });

  it("gives none for a variant whose product is gone", () => {
    expect(creationErrorOf("variant", { status: 404 })).toBeNull();
  });

  it.each<["product" | "variant", number, unknown, string]>([
    ["product", 0, undefined, PRODUCT],
    ["product", 404, undefined, PRODUCT],
    ["product", 422, { message: 1 }, PRODUCT],
    ["variant", 0, undefined, VARIANT],
    ["variant", 500, null, VARIANT],
  ])("says that the %s was not created (%i)", (kind, status, body, text) => {
    expect(creationErrorOf(kind, { status, body })).toEqual({
      text,
      signIn: false,
    });
  });
});

describe("isFreeLabel", () => {
  const start = withLines(line({ label: "Ail" }), line());
  const [label, empty] = start.rows;

  it("is true for a text with no product, when the owner left the field", () => {
    expect(isFreeLabel(label)).toBe(true);
    expect(isFreeLabel(empty)).toBe(false);
  });

  it("is false while the owner types, and for a linked row", () => {
    const typed = changeRow(start, label.key, { text: "Olives" });
    expect(isFreeLabel(typed.rows[0])).toBe(false);
    expect(isFreeLabel(settleRow(typed, label.key, catalog).rows[0])).toBe(
      false,
    );
  });
});

describe("variantMenu", () => {
  const start = withLines(line({ label: "x" }));
  const { key } = start.rows[0];
  const linkedTo = (product: CatalogProduct, variantId: string | null) =>
    choose(start, key, product, variantId);

  it("has the variants of the product", () => {
    const [row] = linkedTo(olives, "v-vertes").rows;
    expect(variantMenu(row, catalog)).toEqual({
      variants: olives.variants,
      missing: null,
    });
  });

  it("is not there with no product, or with nothing to choose", () => {
    expect(variantMenu(start.rows[0], catalog)).toBeNull();
    expect(variantMenu(linkedTo(creme, null).rows[0], catalog)).toBeNull();
  });

  it("keeps the only variant after its deletion, until the owner chooses", () => {
    const only = { ...olives, variants: [olives.variants[0]] };
    const left = [{ ...olives, variants: [] }];
    const gone = markGone(linkedTo(only, "v-vertes"), "variant", "v-vertes");
    expect(variantMenu(gone.rows[0], left)).toEqual({
      variants: [],
      missing: { id: "v-vertes", name: "vertes" },
    });
    const none = chooseVariant(gone, key, null);
    expect(variantMenu(none.rows[0], left)).toBeNull();
  });
});

describe("chooseInMenu", () => {
  const start = withLines(linkedLine);
  const key = keyOf(start);
  const gone = markGone(start, "variant", "v-vertes");
  const without = (...variants: CatalogProduct["variants"]) => [
    creme,
    { ...olives, variants },
  ];

  it("gives the focus to the ingredient when the menu goes away", () => {
    const left = chooseInMenu(gone, key, null, without());
    expect(left.focus).toEqual({ id: `${key}-item` });
    expect(left.rows).toEqual(chooseVariant(gone, key, null).rows);
  });

  it("leaves the focus in a menu that stays", () => {
    const [vertes, noires] = olives.variants;
    expect(chooseInMenu(gone, key, null, without(noires)).focus).toBeNull();
    expect(chooseInMenu(start, key, null, without(vertes)).focus).toBeNull();
    expect(chooseInMenu(start, key, noires, catalog).focus).toBeNull();
  });
});

describe("focusFirstError", () => {
  const focusOf = (state: Form) =>
    focusFirstError(toRequest(state, true).form).focus?.id;

  it("goes through the page from top to bottom", () => {
    const lines = [line({ label: "Ail" }), line({ note: "x" })];
    const steps = ["Cuire.", "x".repeat(2001)];
    const state = form({ name: "", slug: "", lines, steps });
    expect(focusOf(state)).toBe("recipe-name");
    expect(focusOf(changeName(state, "Soupe", false))).toBe("recipe-slug");
    const texts = form({ lines, steps });
    expect(focusOf(texts)).toBe(`${keyOf(texts, 1)}-item`);
    const rows = form({ steps });
    expect(focusOf(rows)).toBe(`${rows.steps[1].key}-step`);
  });

  it("takes the first field of a row", () => {
    const row = { quantity: "x", note: "y".repeat(201) };
    const state = form();
    const bad = changeRow(state, keyOf(state), row);
    expect(focusOf(bad)).toBe(`${keyOf(state)}-quantity`);
  });

  it("goes to the button below a message about the number of rows", () => {
    const lines = Array.from({ length: 101 }, () => line({ label: "Ail" }));
    const steps = Array.from({ length: 101 }, () => "Cuire.");
    expect(focusOf(form({ steps }))).toBe("add-step");
    expect(focusOf(form({ lines, steps }))).toBe("add-row");
  });

  it("goes to such a button in the order of the page", () => {
    const lines = Array.from({ length: 101 }, () => line({ label: "Ail" }));
    const badStep = ["x".repeat(2001)];
    // A field before the message.
    expect(focusOf(form({ name: "", lines }))).toBe("recipe-name");
    const badRow = form({ lines: [...lines, line({ note: "x" })] });
    expect(focusOf(badRow)).toBe(`${keyOf(badRow, 101)}-item`);
    // A field after it.
    expect(focusOf(form({ lines, steps: badStep }))).toBe("add-row");
  });

  it("changes nothing if no field has an error", () => {
    const state = form();
    expect(focusFirstError(state)).toBe(state);
  });
});

describe("rowName", () => {
  it("is the text of the row, or its number if it has none", () => {
    const { rows } = withLines(line({ label: "Ail" }), line({ note: "x" }));
    expect(rowName(rows[0], 1)).toBe("« Ail »");
    expect(rowName(rows[1], 4)).toBe("Ingrédient 4");
  });
});
