// The state of the recipe editor in the page. The rules are in
// src/lib/recipes/editor-form.ts and editor-session.ts: this hook only keeps
// the session, and does what needs the browser.
import { type KeyboardEvent, useLayoutEffect, useReducer, useRef } from "react";
import type { Form } from "../../lib/recipes/editor-form";
import {
  editForm,
  initialSession,
  type Session,
} from "../../lib/recipes/editor-session";
import type { EditorProps } from "../../lib/recipes/types";

/** Applies a change of the owner. False if it changed nothing. */
export type Edit = (change: (form: Form) => Form) => boolean;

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

  return { session, edit };
}

/**
 * Whether the key belongs to an input method (an accent, a character that is
 * being composed). Safari ends the composition before it sends the key, so
 * only the old key code tells it there.
 */
export function isComposing(event: KeyboardEvent): boolean {
  return event.nativeEvent.isComposing || event.keyCode === 229;
}
