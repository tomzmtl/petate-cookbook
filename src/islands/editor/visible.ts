// What stays visible between the navigation, which covers the top of the window,
// and the bar with the actions, which covers the bottom and grows with a message
// or a question.
import { type RefObject, useLayoutEffect } from "react";

/** From the top of the window, in pixels. */
interface Box {
  top: number;
  bottom: number;
}

/** Between the field and its list, and between the list and what limits it. */
const GAP = 4;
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
 * Where the results of the search open, and their largest height: below the
 * field if the full list has the place there, or on the side with more place.
 * The area is what no bar covers.
 */
export function listPlace(
  field: Box,
  area: Box,
  fullHeight: number,
): { up: boolean; height: number } {
  const below = area.bottom - field.bottom - 2 * GAP;
  const above = field.top - area.top - 2 * GAP;
  const up = below < fullHeight && above > below;
  return { up, height: Math.min(fullHeight, up ? above : below) };
}

/**
 * Keeps the field with the focus above the bar: when the browser scrolls to a
 * field, when Tab goes to it, and when the bar grows. The CSS keeps it below the
 * navigation, whose height does not change: `scroll-padding-top` in global.css.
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

/** Puts the list where it is visible. It has the full height of the CSS. */
export function placeList(field: HTMLElement, list: HTMLElement) {
  // If the owner scrolled the field away and types again.
  field.scrollIntoView({ block: "nearest" });
  const navigation = document.querySelector(".page-top")!;
  const bar = document.querySelector(".recipe-editor .actions")!;
  const { up, height } = listPlace(
    field.getBoundingClientRect(),
    {
      top: navigation.getBoundingClientRect().bottom,
      bottom: bar.getBoundingClientRect().top,
    },
    parseFloat(getComputedStyle(list).maxHeight),
  );
  list.classList.toggle("up", up);
  list.style.maxHeight = `${height}px`;
}
