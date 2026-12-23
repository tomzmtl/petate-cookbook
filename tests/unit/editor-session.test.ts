import { describe, expect, it } from "vitest";
import type { ApiResult } from "../../src/islands/api";
import {
  addRow,
  changeName,
  changeRow,
  changeSlug,
  changeStep,
  chooseVariant,
  type Form,
  leaveSlug,
  moveRow,
  removeLink,
  removeRow,
} from "../../src/lib/recipes/editor-form";
import {
  type Action,
  applyAnswer,
  applyDeleteAnswer,
  editForm,
  initialSession,
  isDirty,
  isDraft,
  type Mode,
  prepareDelete,
  prepareSave,
  type Refusal,
  refusalText,
  type Sent,
  type Session,
} from "../../src/lib/recipes/editor-session";
import type { Problem } from "../../src/lib/recipes/rules";
import type {
  CatalogProduct,
  EditorProps,
  RecipeLine,
} from "../../src/lib/recipes/types";

type Answer = ApiResult<{ version: number }>;

const olives: CatalogProduct = {
  id: "p-olives",
  name: "Olives",
  variants: [{ id: "v-vertes", name: "vertes" }],
};
const creme: CatalogProduct = { id: "p-creme", name: "Crème", variants: [] };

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
const olivesLine = line({
  productId: "p-olives",
  productName: "Olives",
  variantId: "v-vertes",
  variantName: "vertes",
});

/** A stored draft, version 10, unless said otherwise. */
function open(changes: Partial<EditorProps["recipe"]> = {}): Session {
  return initialSession({
    recipe: {
      id: "r",
      version: 10,
      name: "Soupe",
      slug: "soupe",
      draft: true,
      steps: ["Cuire."],
      lines: [line({ label: "Ail" }), olivesLine],
      ...changes,
    },
    catalog: [creme, olives],
    unitWords: [],
  });
}
const openNew = () =>
  open({ version: null, name: "", slug: "", steps: [], lines: [] });
/** A new recipe with what a public one needs. */
function filledNew(): Session {
  return editForm(openNew(), (form) =>
    changeStep(
      changeRow(changeName(form, "Riz", true), form.rows[0].key, {
        text: "Riz",
      }),
      form.steps[0].key,
      "Cuire.",
    ),
  );
}

const ok = (version: number): Answer => ({ ok: true, data: { version } });
const refused = (status: number, body?: unknown): Answer => ({
  ok: false,
  status,
  body,
});
const conflict = (version: number, draft: boolean, slug = "soupe") =>
  refused(409, { reason: "conflict", version, draft, slug });
const invalid = (...problems: Problem[]) => refused(422, { problems });

/** Prepares a save that must be sent. */
function send(
  session: Session,
  action: Action = "save",
  mode: Mode = "normal",
): { session: Session; sent: Sent } {
  const prepared = prepareSave(session, action, mode);
  if (!prepared.sent) {
    throw new Error(`not sent: ${JSON.stringify(prepared.session.refusals)}`);
  }
  return { session: prepared.session, sent: prepared.sent };
}

/** A save and its answer, with what the owner does between the two. */
function save(
  session: Session,
  answer: Answer,
  {
    action = "save" as Action,
    mode = "normal" as Mode,
    during = (form: Form) => form,
  } = {},
): Session {
  const { session: busy, sent } = send(session, action, mode);
  return applyAnswer(editForm(busy, during), sent, answer);
}

const kinds = ({ refusals }: Session) => refusals.map(({ kind }) => kind);
const rename = (name: string) => (form: Form) => changeName(form, name, false);
const key = ({ form }: Session, index = 0) => form.rows[index].key;

describe("the session", () => {
  it("starts with nothing to save", () => {
    expect(open()).toMatchObject({
      id: "r",
      saved: { version: 10, name: "Soupe", slug: "soupe", draft: true },
      busy: null,
      notice: null,
      refusals: [],
    });
    expect(isDirty(open())).toBe(false);
    expect(openNew().saved).toBeNull();
    expect(isDirty(openNew())).toBe(false);
  });

  it("is a draft until it is published", () => {
    expect(isDraft(openNew())).toBe(true);
    expect(isDraft(open())).toBe(true);
    expect(isDraft(open({ draft: false }))).toBe(false);
  });

  it("knows a change, and its undoing", () => {
    const changed = editForm(open(), rename("Velouté"));
    expect(isDirty(changed)).toBe(true);
    expect(isDirty(editForm(changed, rename("Soupe")))).toBe(false);
  });

  it("removes the message of the last save at the next change", () => {
    const saved = save(open(), ok(11));
    expect(saved.notice).toBe("save");
    expect(editForm(saved, (form) => form).notice).toBe("save");
    expect(editForm(saved, rename("Velouté")).notice).toBeNull();
  });
});

describe("prepareSave", () => {
  it("sends the full recipe with the version that the page read", () => {
    const { session, sent } = send(open());

    expect(sent.body).toEqual({
      version: 10,
      name: "Soupe",
      slug: "soupe",
      draft: true,
      steps: ["Cuire."],
      lines: [
        {
          quantity: null,
          unit: null,
          unitWord: null,
          productId: null,
          variantId: null,
          label: "Ail",
          note: null,
        },
        {
          quantity: null,
          unit: null,
          unitWord: null,
          productId: "p-olives",
          variantId: "v-vertes",
          label: null,
          note: null,
        },
      ],
    });
    expect(sent.action).toBe("save");
    expect(session.busy).toBe("save");
    expect(session.form).toEqual(sent.form);
  });

  it.each<[Action, boolean, boolean]>([
    ["save", true, true],
    ["save", false, false],
    ["publish", true, false],
    ["unpublish", false, true],
  ])("%s, with the draft state %s, sends draft: %s", (action, draft, sends) => {
    expect(send(open({ draft }), action).sent.body.draft).toBe(sends);
  });

  it("creates a new recipe with no version", () => {
    expect(send(filledNew()).sent.body).toMatchObject({
      version: null,
      draft: true,
      name: "Riz",
      slug: "riz",
    });
  });

  it("settles each row first, as if the owner left the field", () => {
    const session = open();
    const typed = editForm(session, (form) =>
      changeRow(form, key(session), { text: "creme" }),
    );

    const { session: busy, sent } = send(typed);

    expect(sent.body.lines[0]).toMatchObject({
      productId: "p-creme",
      label: null,
    });
    expect(busy.form.rows[0].text).toBe("Crème");
  });

  it("fills an empty address of a draft, also to publish it", () => {
    const emptied = editForm(open({ slug: "autre" }), (form) =>
      changeSlug(form, ""),
    );
    for (const action of ["save", "publish"] as const) {
      const { session, sent } = send(emptied, action);
      expect(sent.body.slug).toBe("soupe");
      expect(session.form.slug).toBe("soupe");
    }
  });

  it("refuses an empty address of a published recipe", () => {
    const emptied = editForm(open({ draft: false }), (form) =>
      changeSlug(form, ""),
    );
    for (const action of ["save", "unpublish"] as const) {
      const { session, sent } = prepareSave(emptied, action, "normal");
      expect(sent).toBeNull();
      expect(session.form.errors).toEqual({ slug: "Écrivez une adresse." });
    }
  });

  it("sends nothing with an error in a field", () => {
    // As the page does: busy from the moment of the click.
    const session: Session = { ...openNew(), busy: "save" };

    const prepared = prepareSave(session, "save", "normal");

    expect(prepared.sent).toBeNull();
    expect(prepared.session).toMatchObject({
      busy: null,
      refusals: [{ kind: "fields" }],
      form: { errors: { name: "Donnez un nom à la recette." } },
    });
  });

  it("needs an ingredient and a step in a public recipe", () => {
    const bare = { lines: [], steps: [] };
    const publish = prepareSave(open(bare), "publish", "normal");
    expect(publish.sent).toBeNull();
    expect(kinds(publish.session)).toEqual(["needs"]);

    const published = prepareSave(
      open({ ...bare, draft: false }),
      "save",
      "normal",
    );
    expect(kinds(published.session)).toEqual(["needs"]);

    const both = prepareSave(openNew(), "publish", "normal");
    expect(kinds(both.session)).toEqual(["fields", "needs"]);

    expect(send(open(bare)).sent.body.lines).toEqual([]);
    expect(
      send(open({ ...bare, draft: false }), "unpublish").sent,
    ).toBeTruthy();
  });

  it("removes the old refusals and errors when it sends", () => {
    const failed = save(open(), refused(500));
    expect(kinds(failed)).toEqual(["failed"]);
    expect(send(failed).session).toMatchObject({ refusals: [], notice: null });
  });
});

describe("applyAnswer: saved", () => {
  it("knows the new version, with the clean texts", () => {
    const typed = editForm(open(), rename(" Velouté  vert "));

    const saved = save(typed, ok(11));

    expect(saved).toMatchObject({
      saved: { version: 11, name: "Velouté vert", slug: "soupe", draft: true },
      busy: null,
      notice: "save",
      refusals: [],
    });
    expect(isDirty(saved)).toBe(false);
    expect(send(saved).sent.body.version).toBe(11);
  });

  it("changes the state with Publier and Remettre en brouillon", () => {
    const published = save(open(), ok(11), { action: "publish" });
    expect(published.notice).toBe("publish");
    expect(isDraft(published)).toBe(false);

    const draft = save(published, ok(12), { action: "unpublish" });
    expect(draft.notice).toBe("unpublish");
    expect(isDraft(draft)).toBe(true);
  });

  it("keeps a text typed during the save as a change that is not saved", () => {
    const saved = save(open(), ok(11), { during: rename("Velouté") });

    expect(saved.form.name).toBe("Velouté");
    expect(saved.saved?.name).toBe("Soupe");
    expect(isDirty(saved)).toBe(true);
    expect(isDirty(editForm(saved, rename("Soupe")))).toBe(false);
  });

  it("keeps the published address if the name changed during Publier", () => {
    const typing = (form: Form) => changeName(form, "Soupe verte", true);

    const published = save(open(), ok(11), {
      action: "publish",
      during: typing,
    });
    expect(published.form).toMatchObject({
      name: "Soupe verte",
      slug: "soupe",
    });
    expect(isDirty(published)).toBe(true);
    expect(send(published).sent.body.slug).toBe("soupe");

    // A draft has no link to break.
    expect(save(open(), ok(11), { during: typing }).form.slug).toBe(
      "soupe-verte",
    );
  });

  it("keeps an address that the owner changed during Publier", () => {
    const typed = save(open(), ok(11), {
      action: "publish",
      during: (form) =>
        changeSlug(changeName(form, "Soupe verte", true), "ma-soupe"),
    });
    expect(typed.form.slug).toBe("ma-soupe");

    // Emptied and left: it follows the name, by the owner's choice.
    const emptied = save(open({ slug: "autre" }), ok(11), {
      action: "publish",
      during: (form) => leaveSlug(changeSlug(form, ""), true),
    });
    expect(emptied.form.slug).toBe("soupe");
  });

  it("lets the slug follow the name again after Remettre en brouillon", () => {
    const same = save(open({ draft: false }), ok(11), { action: "unpublish" });
    const next = editForm(same, (form) => changeName(form, "Velouté", true));
    expect(next.form.slug).toBe("veloute");

    const other = save(open({ draft: false, slug: "autre" }), ok(11), {
      action: "unpublish",
    });
    const kept = editForm(other, (form) => changeName(form, "Velouté", true));
    expect(kept.form.slug).toBe("autre");
  });

  // While the save runs, the page still knows a public recipe: the slug does
  // not change with the name until the answer.
  describe.each<[string, () => Session, Answer, Action, Mode]>([
    [
      "Remettre en brouillon",
      () => open({ draft: false }),
      ok(11),
      "unpublish",
      "normal",
    ],
    [
      "Enregistrer comme nouvelle recette",
      () => save(open({ draft: false }), refused(404)),
      ok(11),
      "save",
      "as-new",
    ],
    [
      "a conflict with a draft",
      () => open({ draft: false }),
      conflict(20, true),
      "save",
      "normal",
    ],
  ])("a draft again after %s", (_, start, answer, action, mode) => {
    const during = (change: (form: Form) => Form, from = start()) =>
      save(from, answer, { action, mode, during: change });
    const nameNow = (session: Session, name: string) =>
      editForm(session, (form) => changeName(form, name, isDraft(session)));

    it("follows a name typed during the save, and each later one", () => {
      const session = during(rename("Soupe verte"));

      expect(session.form.slug).toBe("soupe-verte");
      // As if the owner typed the name after the answer.
      const after = nameNow(
        during((form) => form),
        "Soupe verte",
      );
      expect(session.form).toEqual(after.form);
      expect(nameNow(session, "Soupe rouge").form.slug).toBe("soupe-rouge");
    });

    it("keeps an address typed during the save", () => {
      const session = during((form) =>
        rename("Soupe verte")(changeSlug(form, "ma-soupe")),
      );
      expect(session.form.slug).toBe("ma-soupe");
      expect(nameNow(session, "Soupe rouge").form.slug).toBe("ma-soupe");
    });

    it("keeps an address that the sent name does not give", () => {
      const other = editForm(start(), (form) => changeSlug(form, "velours"));
      // The new name gives this address, but the owner chose it before.
      const session = during(rename("Velours"), other);
      expect(session.form.slug).toBe("velours");
      expect(nameNow(session, "Soupe rouge").form.slug).toBe("velours");
    });
  });

  it("does not let an edited slug follow after a plain save", () => {
    const edited = editForm(open(), (form) => changeSlug(form, "soupe"));
    expect(save(edited, ok(11)).form.slugFollows).toBe(false);
  });

  it("does not believe a success with no version", () => {
    const answer = { ok: true, data: {} } as unknown as Answer;
    expect(kinds(save(open(), answer))).toEqual(["failed"]);
  });
});

describe("applyAnswer: a conflict", () => {
  it("takes the stored state and slug, and keeps its own version", () => {
    const session = save(open(), conflict(20, true, "potage"));

    expect(session).toMatchObject({
      saved: { version: 10, name: "Soupe", slug: "potage", draft: true },
      busy: null,
      refusals: [
        { kind: "conflict", action: "save", version: 20, newState: null },
      ],
    });
    expect(session.form.name).toBe("Soupe");
  });

  it.each<Action>(["save", "publish", "unpublish"])(
    "asks again at each other save: %s sends the old version (R33)",
    (action) => {
      const session = save(open(), conflict(20, true));

      const { session: busy, sent } = send(session, action);
      expect(sent.body.version).toBe(10);

      const again = applyAnswer(busy, sent, conflict(21, true));
      expect(again.refusals).toEqual([
        { kind: "conflict", action, version: 21, newState: null },
      ]);
      expect(again.saved?.version).toBe(10);
      expect(send(again, "save").sent.body.version).toBe(10);
      expect(send(again, "save", "overwrite").sent.body.version).toBe(21);
    },
  );

  it("replaces the stored version only with Enregistrer quand même", () => {
    const session = save(open(), conflict(20, true));

    const { session: busy, sent } = send(session, "save", "overwrite");

    expect(sent.body.version).toBe(20);
    const saved = applyAnswer(busy, sent, ok(21));
    expect(saved).toMatchObject({ saved: { version: 21 }, refusals: [] });
    expect(send(saved).sent.body.version).toBe(21);
  });

  it("asks again after an Enregistrer quand même that failed", () => {
    const session = save(open(), conflict(20, true));
    const failed = save(session, refused(0), { mode: "overwrite" });
    expect(kinds(failed)).toEqual(["failed"]);
    expect(send(failed).sent.body.version).toBe(10);
  });

  // (R30): the state in the database, unless the owner asked for one.
  it.each<[string, Action, boolean, boolean, boolean, Action]>([
    ["a save of a draft, now published", "save", true, false, false, "save"],
    ["a save of a public one, now a draft", "save", false, true, true, "save"],
    ["a save, with the same state", "save", true, true, true, "save"],
    ["Publier, still a draft", "publish", true, true, false, "publish"],
    ["Publier, published since", "publish", true, false, false, "publish"],
    ["Remettre en brouillon", "unpublish", false, false, true, "unpublish"],
    ["Remettre, a draft since", "unpublish", false, true, true, "unpublish"],
  ])(
    "gives the state to an overwrite after %s",
    (_, action, page, stored, sends, notice) => {
      const session = save(open({ draft: page }), conflict(20, stored), {
        action,
      });

      // The page's button passes "save": the refused action counts.
      const { session: busy, sent } = send(session, "save", "overwrite");

      expect(sent.body.draft).toBe(sends);
      expect(applyAnswer(busy, sent, ok(21))).toMatchObject({
        notice,
        saved: { draft: sends },
      });
    },
  );

  it("says the new state, if it is not the one that the page knew", () => {
    const stateAfter = (page: boolean, stored: boolean) => {
      const { refusals } = save(open({ draft: page }), conflict(20, stored));
      return refusals[0].kind === "conflict" ? refusals[0].newState : undefined;
    };
    expect(stateAfter(true, false)).toBe("published");
    expect(stateAfter(false, true)).toBe("draft");
    expect(stateAfter(true, true)).toBeNull();
    expect(stateAfter(false, false)).toBeNull();
  });

  it("says the new state again at each question, until a save succeeds", () => {
    const newState = ({ refusals }: Session) =>
      refusals[0].kind === "conflict" ? refusals[0].newState : undefined;
    const first = save(open(), conflict(20, false));

    const second = save(first, conflict(20, false));
    expect(newState(second)).toBe("published");

    // Also after an "Enregistrer quand même" that failed.
    const failed = save(second, refused(0), { mode: "overwrite" });
    const third = save(failed, conflict(21, false));
    expect(newState(third)).toBe("published");

    // A draft again, as the page had it.
    expect(newState(save(third, conflict(22, true)))).toBeNull();

    // The owner answered: from here, the page knows that it is public.
    const saved = save(third, ok(23), { mode: "overwrite" });
    expect(newState(save(saved, conflict(30, false)))).toBeNull();
    expect(newState(save(saved, conflict(30, true)))).toBe("draft");
  });

  it("applies the needs of a public recipe if it is published now", () => {
    const session = save(open({ steps: [] }), conflict(20, false));

    const prepared = prepareSave(session, "save", "overwrite");

    expect(prepared.sent).toBeNull();
    // The question stays open.
    expect(kinds(prepared.session)).toEqual(["conflict", "needs"]);
    const filled = editForm(prepared.session, (form) =>
      changeStep(form, form.steps[0].key, "Cuire."),
    );
    expect(send(filled, "save", "overwrite").sent.body.version).toBe(20);
  });

  it("lets the slug follow if the recipe is a draft now and was not", () => {
    const session = save(open({ draft: false }), conflict(20, true));
    expect(session.form.slugFollows).toBe(true);
    const other = open({ draft: false, slug: "autre" });
    expect(save(other, conflict(20, true)).form.slugFollows).toBe(false);
    // An edited slug of a draft that stays a draft does not follow.
    const edited = editForm(open(), (form) => changeSlug(form, "soupe"));
    expect(save(edited, conflict(20, true)).form.slugFollows).toBe(false);
  });

  it("asks before a second try of a first save whose answer was lost", () => {
    const lost = save(filledNew(), refused(0));
    expect(lost.saved).toBeNull();
    expect(kinds(lost)).toEqual(["failed"]);

    const { session: busy, sent } = send(lost);
    expect(sent.body.version).toBeNull();
    const session = applyAnswer(busy, sent, conflict(20, true, "riz"));

    expect(session.saved).toEqual({
      version: null,
      name: "Riz",
      slug: "riz",
      draft: true,
    });
    expect(isDirty(session)).toBe(true);
    expect(send(session).sent.body.version).toBeNull();
    expect(send(session, "save", "overwrite").sent.body.version).toBe(20);
  });

  it("says that a first Publier with a lost answer did publish", () => {
    const lost = save(filledNew(), refused(0), { action: "publish" });
    const session = save(lost, conflict(20, false, "riz"));
    expect(session.refusals).toMatchObject([{ newState: "published" }]);
  });
});

describe("applyAnswer: another recipe has the address", () => {
  const taken = refused(409, { reason: "slug-taken", name: "Soupe à l’ail" });

  it("shows the error at the address", () => {
    const session = save(open(), taken);
    expect(session.form.errors).toEqual({
      slug: "Cette adresse est déjà utilisée par « Soupe à l’ail ».",
    });
    expect(kinds(session)).toEqual(["fields"]);
    expect(session.saved?.version).toBe(10);
  });

  it("asks for a check if the address changed during the save", () => {
    const session = save(open(), taken, {
      during: (form) => changeSlug(form, "autre"),
    });
    expect(session.form.errors).toEqual({});
    expect(kinds(session)).toEqual(["recheck"]);
  });
});

describe("applyAnswer: the recipe was deleted", () => {
  const deleted = refused(404, { error: "not-found" });

  it("warns before leaving, also with no change", () => {
    const session = save(open(), deleted);
    expect(session.refusals).toEqual([{ kind: "deleted", action: "save" }]);
    expect(isDirty(session)).toBe(true);
    expect(session.busy).toBeNull();
  });

  it.each<[Action, boolean, boolean]>([
    ["save", true, true],
    ["save", false, true], // it was public: a draft all the same (R30)
    ["unpublish", false, true],
    ["publish", true, false],
  ])(
    "saves a new recipe after %s (draft: %s) as draft: %s",
    (action, page, sends) => {
      const session = save(open({ draft: page }), deleted, { action });

      const { session: busy, sent } = send(session, "save", "as-new");

      expect(sent.body).toMatchObject({ version: null, draft: sends });
      const saved = applyAnswer(busy, sent, ok(30));
      expect(saved).toMatchObject({ saved: { version: 30, draft: sends } });
      expect(isDirty(saved)).toBe(false);
    },
  );

  it("fills an empty address of the new draft, also if it was public", () => {
    const emptied = editForm(save(open({ draft: false }), deleted), (form) =>
      changeSlug(form, ""),
    );
    // The page still knows a public recipe, so a plain save refuses.
    const { session } = prepareSave(emptied, "save", "normal");
    expect(session.form.errors.slug).toBe("Écrivez une adresse.");

    const { session: busy, sent } = send(session, "save", "as-new");

    expect(sent.body).toMatchObject({ slug: "soupe", draft: true });
    expect(busy.form).toMatchObject({ slug: "soupe", errors: {} });
  });

  it("refuses an empty address if the new recipe is public", () => {
    // "Publier" was refused twice: the recipe was public, then deleted.
    const conflicted = save(open(), conflict(20, false), { action: "publish" });
    const session = editForm(
      save(conflicted, deleted, { mode: "overwrite" }),
      (form) => changeSlug(form, ""),
    );

    const prepared = prepareSave(session, "save", "as-new");

    expect(prepared.sent).toBeNull();
    expect(prepared.session.form.errors.slug).toBe("Écrivez une adresse.");
  });

  it("keeps the question open while a field has an error", () => {
    const session = editForm(save(open(), deleted), rename(""));
    const prepared = prepareSave(session, "save", "as-new");
    expect(prepared.sent).toBeNull();
    expect(kinds(prepared.session)).toEqual(["deleted", "fields"]);
  });

  it("sends the old version at each other save", () => {
    expect(send(save(open(), deleted)).sent.body.version).toBe(10);
  });
});

describe("applyAnswer: the server found problems", () => {
  const badQuantity: Problem = { field: "quantity", index: 1, reason: "bad" };
  const BAD_QUANTITY = "Écrivez un nombre, par exemple 2, 1,5 ou 1/2.";
  const errorsOf = ({ form }: Session) => form.rows.map(({ errors }) => errors);

  it("shows each one at its row, whose index is that of the body", () => {
    // Empty rows before and between: the body does not have them.
    const session = editForm(open(), (form) =>
      moveRow(addRow(addRow(form, key(open()))), 3, 0),
    );
    expect(session.form.rows.map(({ text }) => text)).toEqual([
      "",
      "Ail",
      "",
      "Olives",
    ]);

    const answered = save(session, invalid(badQuantity));

    expect(errorsOf(answered)).toEqual([
      {},
      {},
      {},
      { quantity: BAD_QUANTITY },
    ]);
    expect(kinds(answered)).toEqual(["fields"]);
    expect(answered.busy).toBeNull();
  });

  it("follows a row that moved during the save", () => {
    const answered = save(open(), invalid(badQuantity), {
      during: (form) => moveRow(form, 1, 0),
    });
    expect(errorsOf(answered)).toEqual([{ quantity: BAD_QUANTITY }, {}]);
    expect(kinds(answered)).toEqual(["fields"]);
  });

  it.each<[string, (form: Form) => Form]>([
    ["was removed", (form) => removeRow(form, form.rows[1].key)],
    [
      "has another quantity",
      (form) => changeRow(form, form.rows[1].key, { quantity: "2" }),
    ],
  ])("asks for a check if the row %s during the save", (_, during) => {
    const answered = save(open(), invalid(badQuantity), { during });
    expect(errorsOf(answered).every((one) => !one.quantity)).toBe(true);
    expect(kinds(answered)).toEqual(["recheck"]);
  });

  it("still shows the error if another field of the row changed", () => {
    const answered = save(open(), invalid(badQuantity), {
      during: (form) => changeRow(form, form.rows[1].key, { note: "x" }),
    });
    expect(errorsOf(answered)[1]).toEqual({ quantity: BAD_QUANTITY });
  });

  it("shows an error at the name, or asks for a check if it changed", () => {
    const problem: Problem = { field: "name", index: null, reason: "too-long" };
    const text = "Ce texte est trop long : 80 caractères au maximum.";
    expect(save(open(), invalid(problem)).form.errors).toEqual({ name: text });

    const changed = save(open(), invalid(problem), {
      during: rename("Velouté"),
    });
    expect(changed.form.errors).toEqual({});
    expect(kinds(changed)).toEqual(["recheck"]);
  });

  it("shows an error at a step, or asks for a check if it changed", () => {
    const problem: Problem = { field: "step", index: 0, reason: "too-long" };
    const session = open({ steps: ["", "Cuire."] });
    const shown = save(session, invalid(problem));
    expect(shown.form.steps.map(({ error }) => error)).toEqual([
      null,
      "Ce texte est trop long : 2000 caractères au maximum.",
    ]);

    const changed = save(session, invalid(problem), {
      during: (form) => changeStep(form, form.steps[1].key, "Frire."),
    });
    expect(kinds(changed)).toEqual(["recheck"]);
  });

  it("shows some errors, and asks for a check for the others", () => {
    const answered = save(
      open(),
      invalid(badQuantity, { field: "name", index: null, reason: "too-long" }),
      { during: rename("Velouté") },
    );
    expect(kinds(answered)).toEqual(["fields", "recheck"]);
  });

  it("removes a deleted product from the catalog, and marks its rows", () => {
    const gone: Problem = { field: "item", index: 1, reason: "gone" };
    const session = open({
      lines: [line({ label: "Ail" }), olivesLine, olivesLine],
    });

    const answered = save(session, invalid(gone));

    expect(answered.catalog).toEqual([creme]);
    expect(answered.form.rows.map((row) => row.gone)).toEqual([
      null,
      "product",
      "product",
    ]);
    expect(kinds(answered)).toEqual(["fields"]);
    expect(prepareSave(answered, "save", "normal").sent).toBeNull();

    const free = editForm(answered, (form) =>
      removeLink(removeLink(form, form.rows[1].key), form.rows[2].key),
    );
    expect(send(free).sent.body.lines[1]).toMatchObject({
      productId: null,
      label: "Olives",
    });
  });

  it("removes a deleted variant from the catalog, and marks its row", () => {
    const gone: Problem = { field: "variant", index: 1, reason: "gone" };

    const answered = save(open(), invalid(gone));

    expect(answered.catalog).toEqual([creme, { ...olives, variants: [] }]);
    expect(answered.form.rows[1]).toMatchObject({
      gone: "variant",
      errors: { variant: "Cette variante n’existe plus." },
    });
    const none = editForm(answered, (form) =>
      chooseVariant(form, form.rows[1].key, null),
    );
    expect(send(none).sent.body.lines[1]).toMatchObject({
      productId: "p-olives",
      variantId: null,
    });
  });

  it("asks for a check if the row has another product since", () => {
    const gone: Problem = { field: "item", index: 1, reason: "gone" };
    const answered = save(open(), invalid(gone), {
      during: (form) => removeLink(form, form.rows[1].key),
    });
    expect(answered.catalog).toEqual([creme]);
    expect(answered.form.rows[1].gone).toBeNull();
    expect(kinds(answered)).toEqual(["recheck"]);
  });

  it("says what a public recipe needs", () => {
    const missing = (field: "lines" | "steps"): Problem => ({
      field,
      index: null,
      reason: "missing",
    });
    const answered = save(open(), invalid(missing("lines"), missing("steps")));
    expect(kinds(answered)).toEqual(["needs"]);
  });

  it.each<Problem>([
    { field: "unit", index: 0, reason: "bad" },
    { field: "quantity", index: 7, reason: "bad" },
    { field: "autre" as never, index: 0, reason: "too-long" },
  ])("asks for a check for a problem that no field can show: %j", (problem) => {
    expect(kinds(save(open(), invalid(problem)))).toEqual(["recheck"]);
  });
});

describe("applyAnswer: no save", () => {
  it.each<[number, Refusal["kind"]]>([
    [401, "signed-out"],
    [413, "too-large"],
    [0, "failed"],
    [400, "failed"],
    [403, "failed"],
    [500, "failed"],
  ])("answers the status %s with %s, and keeps the texts", (status, kind) => {
    const typed = editForm(open(), rename("Velouté"));

    const session = save(typed, refused(status));

    expect(kinds(session)).toEqual([kind]);
    expect(session.busy).toBeNull();
    expect(session.form.name).toBe("Velouté");
    expect(session.saved).toEqual(typed.saved);
    expect(isDirty(session)).toBe(true);
  });

  it.each([
    [409, undefined],
    [409, "conflict"],
    [409, { reason: "autre" }],
    [409, { reason: "conflict", version: "20", draft: true, slug: "a" }],
    [409, { reason: "conflict", version: 20, draft: 1, slug: "a" }],
    [409, { reason: "conflict", version: 20, draft: true }],
    [409, { reason: "slug-taken" }],
    [422, null],
    [422, { problems: "x" }],
    [422, { problems: [] }],
    [422, { problems: [null] }],
    [422, { problems: [{ field: "item", index: "1", reason: "gone" }] }],
    [422, { problems: [{ field: 1, index: 1, reason: "gone" }] }],
  ])("does not believe the status %s with the body %j", (status, body) => {
    const session = save(open(), refused(status, body));
    expect(kinds(session)).toEqual(["failed"]);
    expect(session.saved).toEqual(open().saved);
  });
});

describe("the deletion", () => {
  it.each([
    { ok: true, data: {} } as const,
    { ok: false, status: 404 } as const,
  ])("is done with the answer %j, with nothing left to save", (answer) => {
    const session = prepareDelete(editForm(open(), rename("Velouté")));
    expect(session.busy).toBe("delete");

    const { session: after, deleted } = applyDeleteAnswer(session, answer);

    expect(deleted).toBe(true);
    expect(isDirty(after)).toBe(false);
  });

  it.each([
    [401, "signed-out"],
    [0, "delete-failed"],
    [400, "delete-failed"],
    [500, "delete-failed"],
  ])("fails with the status %s: %s", (status, kind) => {
    const typed = editForm(open(), rename("Velouté"));
    const { session, deleted } = applyDeleteAnswer(prepareDelete(typed), {
      ok: false,
      status,
    });
    expect(deleted).toBe(false);
    expect(kinds(session)).toEqual([kind]);
    expect(session).toMatchObject({ busy: null, form: { name: "Velouté" } });
    expect(isDirty(session)).toBe(true);
  });

  it("keeps the question of a conflict open", () => {
    const session = prepareDelete(save(open(), conflict(20, true)));
    const failed = applyDeleteAnswer(session, { ok: false, status: 0 });
    expect(kinds(failed.session)).toEqual(["conflict", "delete-failed"]);
  });
});

describe("refusalText", () => {
  const conflictWith = (newState: "published" | "draft" | null): Refusal => ({
    kind: "conflict",
    action: "save",
    version: 1,
    newState,
  });

  it.each<[Refusal, string | null]>([
    [{ kind: "fields" }, null],
    [
      { kind: "needs" },
      "Pour être publiée, la recette a besoin d’au moins un ingrédient et une étape.",
    ],
    [
      { kind: "recheck" },
      "La recette n’a pas été enregistrée. Vérifiez-la et réessayez.",
    ],
    [{ kind: "failed" }, "La recette n’a pas pu être enregistrée. Réessayez."],
    [{ kind: "signed-out" }, "Votre session est terminée."],
    [{ kind: "too-large" }, "La recette est trop longue."],
    [
      { kind: "delete-failed" },
      "La recette n’a pas pu être supprimée. Réessayez.",
    ],
    [conflictWith(null), "Cette recette a été modifiée ailleurs."],
    [
      conflictWith("published"),
      "Cette recette a été modifiée ailleurs. Elle est maintenant publiée.",
    ],
    [
      conflictWith("draft"),
      "Cette recette a été modifiée ailleurs. Elle est maintenant un brouillon.",
    ],
    [{ kind: "deleted", action: "save" }, "Cette recette a été supprimée."],
  ])("%j", (refusal, text) => {
    expect(refusalText(refusal)).toBe(text);
  });
});
