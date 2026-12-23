// The recipe editor (spec/SPEC-recipe-editor.md). Astro renders it to HTML on
// the server with no `client:` directive, then src/scripts/recipe-editor.tsx
// hydrates it with the same props. Ships to the browser: no imports from
// src/lib/server/. There is no <form>, so Enter in a field never saves.
import { useEffect, useState } from "react";
import {
  addStep,
  breaksLinks,
  changeName,
  changeSlug,
  checkOnLeave,
  leaveSlug,
  pageTitle,
} from "../../lib/recipes/editor-form";
import { isDraft } from "../../lib/recipes/editor-session";
import type { EditorProps } from "../../lib/recipes/types";
import StepRow from "./StepRow";
import { useRecipeEditor } from "./useRecipeEditor";

export default function RecipeEditor(props: EditorProps) {
  const { session, edit } = useRecipeEditor(props);
  const { form, saved } = session;
  const draft = isDraft(session);
  // False on the server and in the first browser render. Until then all the
  // controls are disabled, so no text is typed and lost (the end-to-end tests
  // wait for it too).
  const [ready, setReady] = useState(false);
  useEffect(() => setReady(true), []);

  const warns = breaksLinks(form.slug, saved);
  const slugNotes = [
    form.errors.slug && "recipe-slug-error",
    warns && "recipe-slug-warning",
  ].filter(Boolean);

  return (
    <div className="recipe-editor" data-ready={ready ? "" : undefined}>
      <p>
        <a href="/">← Recettes</a>
      </p>
      <header>
        <h1>{pageTitle(saved)}</h1>
        <span className="state">{draft ? "Brouillon" : "Publiée"}</span>
      </header>
      <fieldset disabled={!ready}>
        <div className="field">
          <label htmlFor="recipe-name">Nom</label>
          <input
            id="recipe-name"
            type="text"
            autoComplete="off"
            aria-required="true"
            aria-invalid={form.errors.name ? true : undefined}
            aria-describedby={
              form.errors.name ? "recipe-name-error" : undefined
            }
            value={form.name}
            onChange={(event) => {
              const { value } = event.target;
              edit((form) => changeName(form, value, draft));
            }}
            onBlur={() => edit((form) => checkOnLeave(form, "name"))}
          />
          {form.errors.name && (
            <p className="error" id="recipe-name-error">
              {form.errors.name}
            </p>
          )}
        </div>

        <div className="field">
          <label htmlFor="recipe-slug">Adresse</label>
          <div className="address">
            <span>/recettes/</span>
            <input
              id="recipe-slug"
              type="text"
              autoComplete="off"
              autoCapitalize="none"
              spellCheck={false}
              aria-invalid={form.errors.slug ? true : undefined}
              aria-describedby={slugNotes.join(" ") || undefined}
              value={form.slug}
              onChange={(event) => {
                const { value } = event.target;
                edit((form) => changeSlug(form, value));
              }}
              onBlur={() =>
                edit((form) => checkOnLeave(leaveSlug(form, draft), "slug"))
              }
            />
          </div>
          {form.errors.slug && (
            <p className="error" id="recipe-slug-error">
              {form.errors.slug}
            </p>
          )}
          {warns && (
            <p id="recipe-slug-warning">
              Les liens déjà partagés vers cette recette ne fonctionneront plus.
            </p>
          )}
        </div>

        <section aria-labelledby="steps-title">
          <h2 id="steps-title">Préparation</h2>
          <ol className="steps">
            {form.steps.map((step, index) => (
              <StepRow
                key={step.key}
                step={step}
                number={index + 1}
                edit={edit}
              />
            ))}
          </ol>
          <button type="button" id="add-step" onClick={() => edit(addStep)}>
            Ajouter une étape
          </button>
        </section>
      </fieldset>
    </div>
  );
}
