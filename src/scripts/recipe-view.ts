// ×2 and the read mode of a recipe (spec/SPEC-fiche-redesign.md, "Read mode").
// Both are states of the same page: the address never changes, so a shared link
// always opens the normal view at ×1. What they remember is in history.state
// (src/lib/recipes/reading.ts). Served as a file from /_astro/ (never inline:
// the CSP forbids that), read by Safari 15, and public.
import {
  arrive,
  readVisit,
  stateOf,
  tapLine,
  tapStep,
  type Visit,
} from "../lib/recipes/reading";

function all<T extends Element = HTMLElement>(selector: string): T[] {
  return [...document.querySelectorAll<T>(selector)];
}

// The page has each of these when it loads this script.
const [opener] = all<HTMLButtonElement>(".open-reading");
const [bar] = all(".reading-bar");
const [title] = all(".reading-bar h1");
const [quitButton] = all(".quit");
const [parts] = all(".parts");
// These are only there for a recipe that has them.
const doubles = all<HTMLButtonElement>(".double");
const factors = all(".factor");
const quantities = all(".quantity");
const lines = all(".line");
const steps = all(".step");

const size = { lines: lines.length, steps: steps.length };
let visit = readVisit(history.state, size);
/** The quantities in the page are the doubled ones. */
let shownDoubled = false;
/** "Quitter" went back, and the browser did not arrive yet. */
let leaving = false;

/** The newest place on the page in the normal view. The read mode keeps it. */
function keepPlace() {
  if (!visit.reading) visit = { ...visit, scroll: scrollY };
}

/** Writes the visit to the page. */
function render() {
  const { doubled, reading, used, step } = visit;
  document.documentElement.classList.toggle("reading", reading);
  bar.hidden = !reading;

  doubles.forEach((button) =>
    button.setAttribute("aria-pressed", String(doubled)),
  );
  factors.forEach((factor) => (factor.hidden = !doubled));
  // The server wrote both texts of each quantity, the other one in data-other,
  // so this only exchanges them and never calculates.
  if (doubled !== shownDoubled) {
    shownDoubled = doubled;
    quantities.forEach((element) => {
      const text = element.textContent ?? "";
      element.textContent = element.dataset.other ?? text;
      element.dataset.other = text;
    });
  }

  lines.forEach((line, index) => press(line, used.includes(index)));
  steps.forEach((one, index) => press(one, index === step));
  parts.classList.toggle("highlighted", step !== null);
}

/** An ingredient or a step is a button, but only in the read mode. */
function press(element: HTMLElement, pressed: boolean) {
  Object.entries({
    role: "button",
    tabindex: "0",
    "aria-pressed": String(pressed),
  }).forEach(([name, value]) =>
    visit.reading
      ? element.setAttribute(name, value)
      : element.removeAttribute(name),
  );
}

/** A tap: the entry of now keeps it. */
function change(next: Visit) {
  visit = next;
  history.replaceState(stateOf(visit, size), "");
  render();
}

function tap({ target }: Event): boolean {
  const element = (target as Element).closest<HTMLElement>(".line, .step");
  if (!visit.reading || !element) return false;
  const line = lines.indexOf(element);
  change(
    line < 0 ? tapStep(visit, steps.indexOf(element)) : tapLine(visit, line),
  );
  return true;
}

function open() {
  keepPlace();
  history.replaceState(stateOf(visit, size), "");
  visit = { ...visit, reading: true };
  history.pushState(stateOf(visit, size), "");
  render();
  start();
}

/** The top of the recipe, and the focus in the bar. */
function start() {
  scrollTo(0, 0);
  title.focus({ preventScroll: true });
}

function quit() {
  if (!visit.reading || leaving) return;
  leaving = true; // a second call would leave the recipe
  history.back();
}

addEventListener("popstate", ({ state }) => {
  leaving = false;
  const before = visit.reading;
  visit = arrive(visit, state);
  // The entry that the browser arrives at gets the newest of all the rest.
  history.replaceState(stateOf(visit, size), "");
  render();
  if (before && !visit.reading) {
    scrollTo(0, visit.scroll);
    opener.focus({ preventScroll: true });
  } else if (!before && visit.reading) {
    start();
  }
});

parts.addEventListener("click", tap);
parts.addEventListener("keydown", (event) => {
  if (event.key !== "Enter" && event.key !== " ") return;
  // A key that is held down is one tap, and Space does not scroll the page.
  if (event.repeat ? visit.reading : tap(event)) event.preventDefault();
});
addEventListener("keydown", ({ key }) => {
  if (key === "Escape") quit();
});
opener.addEventListener("click", open);
// "Quitter" gives the focus to this button: Enter that is still down must not
// open the read mode again.
opener.addEventListener("keydown", (event) => {
  if (event.repeat && event.key === "Enter") event.preventDefault();
});
quitButton.addEventListener("click", quit);
doubles.forEach((button) =>
  button.addEventListener("click", () =>
    change({ ...visit, doubled: !visit.doubled }),
  ),
);

// Not at Back or Forward: the browser can have moved the page already then.
addEventListener("scroll", keepPlace);
keepPlace();
render();
// The server wrote them disabled: they need this script.
[opener, ...doubles].forEach((button) => (button.disabled = false));
