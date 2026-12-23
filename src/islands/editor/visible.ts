// What stays visible above the bar with the actions, which covers the bottom of
// the window and grows with a message or a question.
import { type RefObject, useLayoutEffect } from "react";

/** From the top of the window, in pixels. */
interface Box {
  top: number;
  bottom: number;
}

/** Between the field with the focus and the bar. */
const ROOM = 16;

/**
 * Whether the bar, which grew by `grown`, now covers a field that was visible
 * before. The page must not go back to a field that the owner scrolled away.
 */
export function coveredByGrowth(
  field: Box,
  barTop: number,
  grown: number,
): boolean {
  return grown > 0 && field.bottom > barTop && field.top < barTop + grown;
}

/**
 * Keeps the field with the focus above the bar: when the browser scrolls to a
 * field, when Tab goes to it, and when the bar grows.
 */
export function useFieldsAboveBar(ref: RefObject<HTMLElement | null>) {
  useLayoutEffect(() => {
    const bar = ref.current!;
    const { style } = document.documentElement;
    let height = bar.offsetHeight;
    const observer = new ResizeObserver(() => {
      const grown = bar.offsetHeight - height;
      height = bar.offsetHeight;
      style.scrollPaddingBottom = `${height + ROOM}px`;
      const field = document.activeElement;
      if (!field?.closest(".recipe-editor") || bar.contains(field)) return;
      const { top } = bar.getBoundingClientRect();
      if (coveredByGrowth(field.getBoundingClientRect(), top, grown)) {
        field.scrollIntoView({ block: "nearest" });
      }
    });
    observer.observe(bar);

    // Safari can leave a field above the window after Shift+Tab. Only for the
    // keyboard: a click must not move the page.
    let tab = false;
    const onKeyDown = ({ key }: KeyboardEvent) => (tab = key === "Tab");
    const onPointerDown = () => (tab = false);
    const onFocus = ({ target }: FocusEvent) => {
      if (tab && target instanceof Element && !bar.contains(target)) {
        target.scrollIntoView({ block: "nearest" });
      }
    };
    document.addEventListener("keydown", onKeyDown, true);
    document.addEventListener("pointerdown", onPointerDown, true);
    document.addEventListener("focusin", onFocus);
    return () => {
      document.removeEventListener("keydown", onKeyDown, true);
      document.removeEventListener("pointerdown", onPointerDown, true);
      document.removeEventListener("focusin", onFocus);
      observer.disconnect();
      style.scrollPaddingBottom = "";
    };
  }, [ref]);
}
