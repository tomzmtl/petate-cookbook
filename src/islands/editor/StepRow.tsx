// One step of the recipe (spec/SPEC-recipe-editor.md, "Steps"). A step is one
// paragraph, so Enter starts the next one.
import type { ClipboardEvent, KeyboardEvent } from "react";
import {
  backspaceStep,
  changeStep,
  checkOnLeave,
  fieldId,
  pasteIntoStep,
  removeStep,
  splitStep,
  type StepRow as Step,
} from "../../lib/recipes/editor-form";
import { cross } from "../../lib/icons";
import Icon from "../Icon";
import { DragRow } from "./DragList";
import { type Edit, isComposing } from "./useRecipeEditor";

const LINE_BREAK = /[\r\n\u2028\u2029]/;

interface Props {
  step: Step;
  /** From 1. */
  number: number;
  edit: Edit;
}

export default function StepRow({ step, number, edit }: Props) {
  const { key, text, error } = step;
  const id = fieldId(key, "step");

  function onKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (isComposing(event)) return;
    const { selectionStart, selectionEnd } = event.currentTarget;
    if (event.key === "Enter") {
      event.preventDefault();
      edit((form) => splitStep(form, key, selectionStart, selectionEnd));
    } else if (event.key === "Backspace") {
      // The focus moves to the step before: the key must not delete there.
      if (edit((form) => backspaceStep(form, key))) event.preventDefault();
    }
  }

  function onPaste(event: ClipboardEvent<HTMLTextAreaElement>) {
    const pasted = event.clipboardData.getData("text/plain");
    if (!LINE_BREAK.test(pasted)) return;
    const { selectionStart, selectionEnd } = event.currentTarget;
    const done = edit((form) =>
      pasteIntoStep(form, key, selectionStart, selectionEnd, pasted),
    );
    if (done) event.preventDefault();
  }

  return (
    <DragRow id={key} className="step" label={`Déplacer l’étape ${number}`}>
      <span className="number" aria-hidden="true">
        {number}
      </span>
      {/* The CSS shows the same text behind the field, which gives the height. */}
      <div className="grow" data-value={text}>
        <textarea
          id={id}
          rows={1}
          aria-label={`Étape ${number}`}
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? `${id}-error` : undefined}
          value={text}
          onChange={(event) => {
            const { value } = event.target;
            edit((form) => changeStep(form, key, value));
          }}
          onKeyDown={onKeyDown}
          onPaste={onPaste}
          onBlur={() => edit((form) => checkOnLeave(form, key, "step"))}
        />
      </div>
      <button
        type="button"
        className="icon-button remove"
        aria-label={`Retirer l’étape ${number}`}
        onClick={() => edit((form) => removeStep(form, key))}
      >
        <Icon shape={cross} />
      </button>
      {error && (
        <p className="error" id={`${id}-error`}>
          {error}
        </p>
      )}
    </DragRow>
  );
}
