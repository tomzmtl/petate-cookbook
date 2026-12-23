// The state of the recipe editor in the page. The rules are in
// src/lib/recipes/editor-form.ts and editor-session.ts: this hook only keeps
// the session, and does what needs the browser.
import {
  type KeyboardEvent,
  useEffect,
  useLayoutEffect,
  useReducer,
  useRef,
} from "react";
import {
  choose,
  chooseVariant,
  creationErrorOf,
  focusFirstError,
  type Form,
  markGone,
  pageTitle,
  setCreation,
  settleRow,
} from "../../lib/recipes/editor-form";
import {
  type Action,
  applyAnswer,
  applyDeleteAnswer,
  editForm,
  initialSession,
  isDirty,
  type Mode,
  prepareDelete,
  prepareSave,
  type Session,
} from "../../lib/recipes/editor-session";
import {
  withoutProduct,
  withProduct,
  withVariant,
} from "../../lib/recipes/item-choices";
import type { CatalogProduct, EditorProps } from "../../lib/recipes/types";
import { type ApiResult, postJson } from "../api";

/** Applies a change of the owner. False if it changed nothing. */
export type Edit = (change: (form: Form) => Form) => boolean;

/** A creation that runs. `done` gives true if it succeeded. */
interface Creation {
  /** The row that asked for it. */
  key: string;
  done: Promise<boolean>;
}

/** The browser asks before it leaves the page. */
function warnBeforeLeaving(event: BeforeUnloadEvent) {
  event.preventDefault();
  // For the browsers that don't know preventDefault here.
  event.returnValue = true;
}

export function useRecipeEditor(props: EditorProps) {
  // In a ref, so an answer that comes late sees the newest text.
  const state = useRef<Session>(null);
  state.current ??= initialSession(props);
  const [, render] = useReducer((count: number) => count + 1, 0);
  const session = state.current;

  const edit: Edit = (change) => {
    const before = state.current!;
    const after = editForm(before, change);
    if (after === before) return false;
    state.current = after;
    render();
    return true;
  };

  // The object stays the same until something asks for the focus again.
  const { focus } = session.form;
  useLayoutEffect(() => {
    const element = focus && document.getElementById(focus.id);
    if (!element) return;
    element.focus();
    if (
      focus.caret !== undefined &&
      (element instanceof HTMLTextAreaElement ||
        element instanceof HTMLInputElement)
    ) {
      element.setSelectionRange(focus.caret, focus.caret);
    }
  }, [focus]);

  // A save waits for these.
  const creations = useRef<Creation[]>([]);

  /** `apply` gets the newest session, where the creation has ended. */
  function create<T>(
    key: string,
    kind: "product" | "variant",
    path: string,
    name: string,
    apply: (session: Session, result: ApiResult<T>) => Session,
  ): Promise<boolean> {
    async function run() {
      edit((form) => setCreation(form, key, kind));
      const result = await postJson<T>(path, { name });
      // A row has one creation at a time.
      creations.current = creations.current.filter((one) => one.key !== key);
      const error = result.ok ? null : creationErrorOf(kind, result);
      const ended = editForm(state.current!, (form) =>
        setCreation(form, key, null, error),
      );
      state.current = apply(ended, result);
      render();
      return result.ok;
    }
    const done = run();
    creations.current.push({ key, done });
    return done;
  }

  const rowOf = (key: string) =>
    state.current!.form.rows.find((row) => row.key === key);

  /** Creates the product that the row names, and links the row to it. */
  function createProduct(key: string): void {
    const row = rowOf(key);
    if (!row || row.creating) return;
    void create<{ product: CatalogProduct }>(
      key,
      "product",
      "/api/produits",
      row.text,
      (session, result) => {
        if (!result.ok) return session;
        const { product } = result.data;
        const catalog = withProduct(session.catalog, product);
        // Nothing changes if the row is gone.
        return editForm({ ...session, catalog }, (form) =>
          choose(form, key, product, null),
        );
      },
    );
  }

  /** Creates a variant of the product of the row, and chooses it. */
  async function createVariant(key: string, name: string): Promise<boolean> {
    const row = rowOf(key);
    if (!row?.link || row.creating) return false;
    const { productId } = row.link;
    return create<{ variant: { id: string; name: string } }>(
      key,
      "variant",
      `/api/produits/${productId}/variantes`,
      name,
      (session, result) => {
        if (result.ok) {
          const { variant } = result.data;
          const catalog = withVariant(session.catalog, productId, variant);
          return editForm({ ...session, catalog }, (form) => {
            const now = form.rows.find((one) => one.key === key);
            // The owner can have chosen another product since.
            return now?.link?.productId === productId
              ? chooseVariant(form, key, variant)
              : form;
          });
        }
        if (result.status !== 404) return session;
        // The product was deleted.
        const catalog = withoutProduct(session.catalog, productId);
        return editForm({ ...session, catalog }, (form) =>
          markGone(form, "product", productId),
        );
      },
    );
  }

  function show(next: Session) {
    state.current = next;
    render();
  }

  /** The focus goes to the first error, if the page refused a field. */
  function withFocus(next: Session): Session {
    return next.refusals.some(({ kind }) => kind === "fields")
      ? { ...next, form: focusFirstError(next.form) }
      : next;
  }

  /** False if a creation failed: its row says it. */
  async function creationsDone(): Promise<boolean> {
    while (creations.current.length > 0) {
      const running = creations.current;
      const results = await Promise.all(running.map(({ done }) => done));
      if (running.some(({ key }, index) => !results[index] && rowOf(key))) {
        return false;
      }
    }
    return true;
  }

  async function run(action: Action, mode: Mode): Promise<void> {
    if (state.current!.busy) return;
    // Now, so a second Cmd+S does nothing while this one waits.
    show({ ...state.current!, busy: "save" });
    const { catalog } = state.current!;
    edit((form) =>
      form.rows.reduce((next, { key }) => settleRow(next, key, catalog), form),
    );
    if (!(await creationsDone())) {
      return show({ ...state.current!, busy: null });
    }

    const { session, sent } = prepareSave(state.current!, action, mode);
    show(withFocus(session));
    if (!sent) return;
    const result = await postJson<{ version: number }>(
      `/api/recettes/${session.id}`,
      sent.body,
    );
    show(withFocus(applyAnswer(state.current!, sent, result)));
    const path = `/editeur/${session.id}`;
    // A reload then opens the recipe.
    if (result.ok && location.pathname !== path) {
      history.replaceState(null, "", path);
    }
  }

  /** Deletes the recipe, then leaves the page. The question comes before. */
  async function remove(): Promise<void> {
    if (state.current!.busy) return;
    show(prepareDelete(state.current!));
    const result = await postJson<unknown>(
      `/api/recettes/${state.current!.id}/supprimer`,
      undefined,
    );
    const { session, deleted } = applyDeleteAnswer(state.current!, result);
    show(session);
    if (!deleted) return;
    // Now: React removes it only after its next render.
    window.removeEventListener("beforeunload", warnBeforeLeaving);
    location.assign("/");
  }

  // Cmd+S and Ctrl+S, which never open the browser's own window.
  const save = useRef(run);
  save.current = run;
  useEffect(() => {
    function onKeyDown(event: globalThis.KeyboardEvent) {
      if (!(event.metaKey || event.ctrlKey)) return;
      if (event.shiftKey || event.altKey) return;
      if (event.key.toLowerCase() !== "s") return;
      event.preventDefault();
      if (!event.repeat) void save.current("save", "normal");
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  const title = pageTitle(session.saved);
  useEffect(() => {
    document.title = title;
  }, [title]);

  const dirty = isDirty(session);
  useEffect(() => {
    if (!dirty) return;
    window.addEventListener("beforeunload", warnBeforeLeaving);
    return () => window.removeEventListener("beforeunload", warnBeforeLeaving);
  }, [dirty]);

  /** "Recharger": the stored recipe, with no warning. */
  function reload() {
    window.removeEventListener("beforeunload", warnBeforeLeaving);
    // Not location.reload(): Firefox can put the old texts back in the fields.
    location.replace(`/editeur/${session.id}`);
  }

  return {
    session,
    dirty,
    edit,
    createProduct,
    createVariant,
    run,
    remove,
    reload,
  };
}

/**
 * Whether the key belongs to an input method (an accent, a character that is
 * being composed). Safari ends the composition before it sends the key, so
 * only the old key code tells it there.
 */
export function isComposing(event: KeyboardEvent): boolean {
  return event.nativeEvent.isComposing || event.keyCode === 229;
}
