// The recipe editor (spec/SPEC-recipe-editor.md). Astro renders it to HTML on
// the server with no `client:` directive, then src/scripts/recipe-editor.tsx
// hydrates it with the same props. Ships to the browser: no imports from
// src/lib/server/. There is no <form>, so Enter in a field never saves.
import { useEffect, useMemo, useState } from "react";
import {
  addRow,
  addStep,
  breaksLinks,
  changeName,
  changeSlug,
  checkOnLeave,
  leaveSlug,
  moveRow,
  moveStep,
  pageTitle,
  rowName,
} from "../../lib/recipes/editor-form";
import { isDraft } from "../../lib/recipes/editor-session";
import { searchable } from "../../lib/recipes/item-choices";
import type { EditorProps } from "../../lib/recipes/types";
import { MEASURES } from "../../lib/recipes/units";
import { plus } from "../../lib/icons";
import Icon from "../Icon";
import DragList from "./DragList";
import EditorActions from "./EditorActions";
import IngredientRow, { UNITS_ID } from "./IngredientRow";
import StepRow from "./StepRow";
import { useRecipeEditor } from "./useRecipeEditor";

export default function RecipeEditor(props: EditorProps) {
  const editor = useRecipeEditor(props);
  const { session, edit, createProduct, createVariant } = editor;
  const { form, saved, catalog } = session;
  // Once for each catalog, not on every keystroke.
  const items = useMemo(() => searchable(catalog), [catalog]);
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
      <fieldset disabled={!ready}>
        <div className="card">
          <header>
            <h1>{pageTitle(saved)}</h1>
            <span className="mark state">
              {draft ? "Brouillon" : "Publiée"}
            </span>
          </header>
          <div className="names">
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
                  Les liens déjà partagés vers cette recette ne fonctionneront
                  plus.
                </p>
              )}
            </div>
          </div>
          <section aria-labelledby="ingredients-title">
            <h2 id="ingredients-title">Ingrédients</h2>
            <datalist id={UNITS_ID}>
              {MEASURES.map(({ code, singular }) => (
                <option key={code} value={singular} />
              ))}
              {props.unitWords.map((word) => (
                <option key={word} value={word} />
              ))}
            </datalist>
            {form.rows.length > 0 && (
              // For the eyes: each field has its own label.
              <div className="columns" aria-hidden="true">
                <span>Quantité</span>
                <span>Unité</span>
                <span>Ingrédient</span>
                <span>Variante</span>
                <span>Note</span>
              </div>
            )}
            <DragList
              id="ingredients"
              what="un ingrédient"
              rows={form.rows.map((row, index) => ({
                key: row.key,
                name: rowName(row, index + 1),
              }))}
              onMove={(from, to) => edit((form) => moveRow(form, from, to))}
            >
              <ul className="ingredients">
                {form.rows.map((row, index) => (
                  <IngredientRow
                    key={row.key}
                    row={row}
                    number={index + 1}
                    catalog={catalog}
                    items={items}
                    edit={edit}
                    onCreateProduct={createProduct}
                    onCreateVariant={createVariant}
                  />
                ))}
              </ul>
            </DragList>
            {form.errors.lines && (
              <p className="error" role="alert" id="lines-error">
                {form.errors.lines}
              </p>
            )}
            <button
              type="button"
              id="add-row"
              className="button"
              // It gets the focus at a refused save, as a field with an error.
              aria-describedby={form.errors.lines ? "lines-error" : undefined}
              onClick={() => edit((f) => addRow(f))}
            >
              <Icon shape={plus} />
              Ajouter un ingrédient
            </button>
          </section>

          <section aria-labelledby="steps-title">
            <h2 id="steps-title">Préparation</h2>
            <DragList
              id="etapes"
              what="une étape"
              rows={form.steps.map(({ key }, index) => ({
                key,
                name: `Étape ${index + 1}`,
              }))}
              onMove={(from, to) => edit((form) => moveStep(form, from, to))}
            >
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
            </DragList>
            {form.errors.steps && (
              <p className="error" role="alert" id="steps-error">
                {form.errors.steps}
              </p>
            )}
            <button
              type="button"
              id="add-step"
              className="button"
              aria-describedby={form.errors.steps ? "steps-error" : undefined}
              onClick={() => edit(addStep)}
            >
              <Icon shape={plus} />
              Ajouter une étape
            </button>
          </section>
        </div>
        <EditorActions
          session={session}
          dirty={editor.dirty}
          onRun={(action, mode) => void editor.run(action, mode)}
          onDelete={() => void editor.remove()}
          onReload={editor.reload}
        />
      </fieldset>
    </div>
  );
}
