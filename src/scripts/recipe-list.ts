// "Add to list" on a recipe page: connects the controls to the queue. Only the
// signed-in owner's page loads it. The server wrote the state of each control,
// and the buttons are disabled until this runs. Served as a file from /_astro/
// (never inline: the CSP forbids that), and read by Safari 15.
import { getJson, postJson } from "../islands/api";
import type { ListEntry } from "../lib/list/types";
import { createAddQueue, type Pair } from "../lib/recipes/add-queue";
import {
  controlName,
  controlState,
  type ControlState,
} from "../lib/recipes/control";

const ENTRIES = "/api/liste/entrees";
const FAILED = "La modification n’a pas pu être enregistrée.";

const section = document.querySelector<HTMLElement>("[data-recipe]");
if (section) connect(section, section.dataset.recipe ?? "");

function connect(section: HTMLElement, recipeId: string) {
  const status = section.querySelector<HTMLElement>("[role=status]");
  const alert = section.querySelector<HTMLElement>("[role=alert]");
  const controls = [
    ...section.querySelectorAll<HTMLElement>("[data-product]"),
  ].map((element) => ({
    pair: {
      productId: element.dataset.product ?? "",
      variantId: element.dataset.variant ?? null,
    },
    /** As /liste names the item. */
    name: element.dataset.name ?? "",
    state: element.dataset.state as ControlState,
    button: element.querySelector("button")!,
    icon: element.querySelector("button use")!,
    added: element.querySelector("span")!,
  }));

  const queue = createAddQueue({
    recipeId,
    initial: controls,
    async add(pair) {
      const result = await postJson<{ entries: ListEntry[] }>(ENTRIES, {
        ...pair,
        recipeId,
      });
      if (result.ok) announce(pair, result.data.entries);
      return result;
    },
    read: () => getJson<{ entries: ListEntry[] }>(ENTRIES),
    show(stateOf, failed) {
      controls.forEach((control) => {
        const state = stateOf(control.pair);
        if (state === control.state) return;
        control.state = state;
        showState(control);
      });
      // Only on a change, so a screen reader says it once.
      const message = failed ? FAILED : "";
      if (alert && alert.textContent !== message) alert.textContent = message;
    },
    signIn() {
      const path = location.pathname.replace(/\/$/, "");
      location.assign(`/connexion?next=${path}`);
    },
  });

  /** Tells a screen reader what the tap did, with the name of the control. */
  function announce({ productId, variantId }: Pair, entries: ListEntry[]) {
    const control = controls.find(
      ({ pair }) =>
        pair.productId === productId && pair.variantId === variantId,
    );
    if (!status || !control) return;
    const state = controlState(entries, productId, variantId, recipeId);
    status.textContent = controlName(state, control.name);
  }

  controls.forEach(({ pair, button }) => {
    button.disabled = false;
    button.addEventListener("click", () => {
      // Emptied first, so the same result a second time is said again.
      if (status) status.textContent = "";
      queue.tap(pair);
    });
  });

  // The list can change on the phone while the recipe is open here.
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") void queue.refresh();
  });
  addEventListener("pageshow", (event) => {
    if (event.persisted) void queue.refresh();
  });
}

/** The button, or for "added" a plain check mark: one of them is hidden. */
function showState(control: {
  name: string;
  state: ControlState;
  button: HTMLButtonElement;
  icon: Element;
  added: HTMLElement;
}) {
  const { name, state, button, icon, added } = control;
  const [shown, gone] = state === "added" ? [added, button] : [button, added];
  // The page has a symbol for each state. The one of "added" never changes.
  if (state !== "added") icon.setAttribute("href", `#add-${state}`);
  button.setAttribute("aria-label", controlName(state, name));
  const hadFocus = document.activeElement === gone;
  shown.hidden = false;
  gone.hidden = true;
  // Or a keyboard would start again from the top of the page.
  if (hadFocus) shown.focus();
}
