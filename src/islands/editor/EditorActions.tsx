// What the owner can do with the recipe, and what came of it
// (spec/SPEC-recipe-editor.md, "Save, publish, delete"). It stays in view at
// the bottom of the window.
import { useLayoutEffect, useRef } from "react";
import {
  type Action,
  isDraft,
  type Mode,
  refusalText,
  type Session,
} from "../../lib/recipes/editor-session";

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
  onReload: () => void;
}

export default function EditorActions(props: Props) {
  const { session, dirty, onRun, onReload } = props;
  const { saved, notice, refusals } = session;
  const busy = session.busy !== null;
  const save = useRef<HTMLButtonElement>(null);
  const pressed = useRef<HTMLButtonElement | null>(null);

  // The browser takes the focus away from a disabled button, so the one that
  // was pressed gets it back. "Publier" is gone after it published.
  useLayoutEffect(() => {
    if (busy || !pressed.current) return;
    const button = pressed.current.isConnected ? pressed.current : save.current;
    const active = document.activeElement;
    if (!active || active === document.body) button?.focus();
    pressed.current = null;
  }, [busy]);

  const button = (text: string, action: Action, mode: Mode = "normal") => (
    <button
      type="button"
      key={text}
      ref={text === "Enregistrer" ? save : undefined}
      className={text === "Enregistrer" ? "save" : undefined}
      disabled={busy}
      onClick={(event) => {
        pressed.current = event.currentTarget;
        onRun(action, mode);
      }}
    >
      {text}
    </button>
  );

  return (
    <div className="actions">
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
      <div>
        {button("Enregistrer", "save")}
        {isDraft(session)
          ? button("Publier", "publish")
          : button("Remettre en brouillon", "unpublish")}
        {saved && <a href={`/recettes/${saved.slug}`}>Voir la recette</a>}
        {/* Always there, so a screen reader hears each new text. */}
        <span role="status">{notice && !dirty ? DONE[notice] : ""}</span>
        {dirty && (
          <span className="unsaved">Modifications non enregistrées</span>
        )}
      </div>
    </div>
  );
}
