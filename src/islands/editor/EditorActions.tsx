// What the owner can do with the recipe, and what came of it
// (spec/SPEC-recipe-editor.md, "Save, publish, delete"). It stays in view at
// the bottom of the window.
import { useLayoutEffect, useRef, useState } from "react";
import {
  type Action,
  isDraft,
  type Mode,
  refusalText,
  type Session,
} from "../../lib/recipes/editor-session";
import { useFieldsAboveBar } from "./visible";

const DONE: Record<Action, string> = {
  save: "Enregistré",
  publish: "Publiée",
  unpublish: "Remise en brouillon",
};

interface Props {
  session: Session;
  /** Something is not saved. */
  dirty: boolean;
  onRun: (action: Action, mode: Mode) => void;
  onDelete: () => void;
  onReload: () => void;
}

export default function EditorActions(props: Props) {
  const { session, dirty, onRun, onDelete, onReload } = props;
  const { saved, notice, refusals } = session;
  const busy = session.busy !== null;
  const bar = useRef<HTMLDivElement>(null);
  useFieldsAboveBar(bar);
  const save = useRef<HTMLButtonElement>(null);
  // "Supprimer" asks first, in the page (no window.confirm).
  const [asking, setAsking] = useState(false);
  const remove = useRef<HTMLButtonElement>(null);
  const cancel = useRef<HTMLButtonElement>(null);
  // Gives the button that gets the focus after the button that was pressed.
  const next = useRef<(() => HTMLButtonElement | null) | null>(null);

  // The browser takes the focus away from a button that is disabled or gone.
  useLayoutEffect(() => {
    if (busy || !next.current) return;
    const button = next.current();
    const active = document.activeElement;
    if (!active || active === document.body) button?.focus();
    next.current = null;
  }, [busy, asking]);

  const button = (text: string, action: Action, mode: Mode = "normal") => (
    <button
      type="button"
      key={text}
      ref={text === "Enregistrer" ? save : undefined}
      className={text === "Enregistrer" ? "primary" : undefined}
      disabled={busy}
      onClick={(event) => {
        const pressed = event.currentTarget;
        // "Publier" is gone after it published.
        next.current = () => (pressed.isConnected ? pressed : save.current);
        onRun(action, mode);
      }}
    >
      {text}
    </button>
  );

  return (
    <div className="actions" ref={bar}>
      {refusals.map((refusal) => {
        const text = refusalText(refusal);
        if (text === null) return null;
        return (
          <div key={refusal.kind}>
            <p className="error" role="alert">
              {text}
            </p>
            {refusal.kind === "signed-out" && (
              <a href="/connexion?next=/" target="_blank">
                Se connecter
              </a>
            )}
            {refusal.kind === "conflict" && (
              <>
                <button type="button" disabled={busy} onClick={onReload}>
                  Recharger
                </button>
                {button("Enregistrer quand même", refusal.action, "overwrite")}
              </>
            )}
            {refusal.kind === "deleted" &&
              button(
                "Enregistrer comme nouvelle recette",
                refusal.action,
                "as-new",
              )}
          </div>
        );
      })}
      {saved && asking && (
        <div
          role="group"
          aria-labelledby="delete-question"
          aria-describedby="delete-effects"
        >
          <p id="delete-question">Supprimer « {saved.name} » ?</p>
          <p id="delete-effects">
            {!isDraft(session) && "Son lien public ne fonctionnera plus. "}
            Son nom disparaîtra aussi de la liste de courses. Les articles y
            resteront.
          </p>
          <button
            type="button"
            ref={cancel}
            disabled={busy}
            onClick={() => {
              next.current = () => remove.current;
              setAsking(false);
            }}
          >
            Annuler
          </button>
          <button
            type="button"
            className="danger"
            disabled={busy}
            onClick={() => {
              // If the deletion fails: the page stays.
              next.current = () => remove.current;
              setAsking(false);
              onDelete();
            }}
          >
            Supprimer
          </button>
        </div>
      )}
      <div>
        {button("Enregistrer", "save")}
        {isDraft(session)
          ? button("Publier", "publish")
          : button("Remettre en brouillon", "unpublish")}
        {saved && (
          <a className="button" href={`/recettes/${saved.slug}`}>
            Voir la recette
          </a>
        )}
        {/* Always there, so a screen reader hears each new text. */}
        <span role="status">{notice && !dirty ? DONE[notice] : ""}</span>
        {dirty && (
          <span className="unsaved">Modifications non enregistrées</span>
        )}
        {saved && !asking && (
          <button
            type="button"
            className="danger outline remove-recipe"
            ref={remove}
            disabled={busy}
            onClick={() => {
              next.current = () => cancel.current;
              setAsking(true);
            }}
          >
            Supprimer
          </button>
        )}
      </div>
    </div>
  );
}
