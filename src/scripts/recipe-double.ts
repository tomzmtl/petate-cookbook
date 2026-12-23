// The ×2 button of a recipe. The server wrote both texts of each quantity,
// the other one in data-other, so this only exchanges them and never
// calculates. Served as a file from /_astro/ (never inline: the CSP forbids
// that), and read by Safari 15.

const button = document.querySelector<HTMLButtonElement>("button.double");
const factor = document.querySelector<HTMLElement>(".ingredients .factor");
const quantities = document.querySelectorAll<HTMLElement>(".quantity");

function isDoubled(): boolean {
  return button?.getAttribute("aria-pressed") === "true";
}

function toggle() {
  const doubled = !isDoubled();
  button?.setAttribute("aria-pressed", String(doubled));
  if (factor) factor.hidden = !doubled;
  quantities.forEach((element) => {
    const shown = element.textContent ?? "";
    element.textContent = element.dataset.other ?? shown;
    element.dataset.other = shown;
  });
}

if (button) {
  // The browser keeps history.state for this visit only: through a reload and
  // Back, but not when the recipe is opened again. The address never changes,
  // so a shared link always opens at ×1.
  if (history.state?.doubled === true) toggle();
  button.disabled = false;
  button.addEventListener("click", () => {
    toggle();
    history.replaceState({ ...history.state, doubled: isDoubled() }, "");
  });
}
