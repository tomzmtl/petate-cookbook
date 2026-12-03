// The inventaire's live filter. The server has already rendered every row
// and applied the same rules for ?q=; this re-applies them on each keystroke.
// Served as a file from /_astro/ (never inline: the CSP forbids that).
import { canCreate, matchesQuery } from "../lib/search";

const field = document.querySelector<HTMLInputElement>("#q");
const create = document.querySelector<HTMLButtonElement>("button.create");
const noMatch = document.querySelector<HTMLElement>(".no-match");
const rows = [
  ...document.querySelectorAll<HTMLElement>(".products li[data-name]"),
].map((row) => ({
  row,
  product: {
    name: row.dataset.name ?? "",
    variants: JSON.parse(row.dataset.variants ?? "[]") as string[],
  },
}));
const names = rows.map(({ product }) => product.name);

function apply(query: string) {
  let anyShown = false;
  for (const { row, product } of rows) {
    row.hidden = !matchesQuery(query, product);
    anyShown ||= !row.hidden;
  }
  const typed = query.trim();
  if (noMatch) {
    noMatch.hidden = rows.length === 0 || anyShown;
    noMatch.textContent = `Aucun produit ne correspond à « ${typed} ».`;
  }
  if (create) {
    create.hidden = !canCreate(query, names);
    create.textContent = `Créer « ${typed} »`;
  }
  const url = new URL(location.href);
  if (query === "") url.searchParams.delete("q");
  else url.searchParams.set("q", query);
  history.replaceState(history.state, "", url);
}

field?.addEventListener("input", () => apply(field.value));
