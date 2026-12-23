// The inventaire's live filter. The server has already rendered every row
// and applied the same rules for ?q=; this re-applies them on each keystroke.
// Served as a file from /_astro/ (never inline: the CSP forbids that).
import { cleanName } from "../lib/normalize";
import { canCreate, matchesWords, queryWords, searchKeys } from "../lib/search";

// Safari refuses history.replaceState after about a hundred calls in a short
// time, so the URL follows the typing only once it pauses.
const URL_DELAY_MS = 300;

const field = document.querySelector<HTMLInputElement>("#q");
const list = document.querySelector<HTMLElement>(".products");
const search = document.querySelector<HTMLButtonElement>("button.search");
const create = document.querySelector<HTMLButtonElement>("button.create");
const noMatch = document.querySelector<HTMLElement>(".no-match");
const rows = [
  ...document.querySelectorAll<HTMLElement>(".products li[data-name]"),
].map((row) => {
  const name = row.dataset.name ?? "";
  const variants = JSON.parse(row.dataset.variants ?? "[]") as string[];
  // Normalised once here, not on every keystroke.
  return { row, name, keys: searchKeys({ name, variants }) };
});
const names = rows.map(({ name }) => name);
let urlTimer: ReturnType<typeof setTimeout> | undefined;

function apply(query: string) {
  const words = queryWords(query);
  let anyShown = false;
  for (const { row, keys } of rows) {
    row.hidden = !matchesWords(words, keys);
    anyShown ||= !row.hidden;
  }
  const typed = cleanName(query);
  if (noMatch) {
    noMatch.hidden = rows.length === 0 || anyShown;
    noMatch.textContent = `Aucun produit ne correspond à « ${typed} ».`;
  }
  if (create) {
    create.hidden = !canCreate(query, names);
    create.textContent = `Créer « ${typed} »`;
  }
  clearTimeout(urlTimer);
  urlTimer = setTimeout(updateUrl, URL_DELAY_MS);
}

/** Puts the search in the page's URL, so the browser's Back keeps it. */
function updateUrl() {
  clearTimeout(urlTimer);
  if (!field) return;
  try {
    history.replaceState(
      history.state,
      "",
      withQuery(location.href, field.value),
    );
  } catch {
    // Refused (too many calls): the next pause or click tries again.
  }
}

function withQuery(href: string, query: string): string {
  const url = new URL(href);
  if (query === "") url.searchParams.delete("q");
  else url.searchParams.set("q", query);
  return url.href;
}

if (field) {
  // The list filters by itself now. Hidden for the eyes, the keyboard and a
  // screen reader, but not with `hidden`: an old WebKit can skip a submit button
  // that is not rendered, and Enter would then create a product.
  if (search) {
    search.classList.add("visually-hidden");
    search.tabIndex = -1;
    search.setAttribute("aria-hidden", "true");
  }
  field.addEventListener("input", () => apply(field.value));
  // Text typed before this script arrived (slow connection).
  if (field.value !== (new URL(location.href).searchParams.get("q") ?? "")) {
    apply(field.value);
  }
  // A product link carries the search, so its way back keeps it. Set
  // when followed, rather than rewriting every link on each keystroke.
  list?.addEventListener("click", (event) => {
    const link = (event.target as Element).closest("a");
    if (link) link.href = withQuery(link.href, field.value);
    updateUrl();
  });
  addEventListener("pagehide", updateUrl);
}
