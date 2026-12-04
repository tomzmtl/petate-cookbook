// Hydrates the shopping list that Astro rendered on the server. Served as a
// file from /_astro/ (never inline: the CSP forbids that), so no Astro island
// and no change to the CSP. The props come from the JSON data block the page
// wrote with writeDataBlock, the same ones the server rendered with.
import { hydrateRoot } from "react-dom/client";
import ShoppingList, { type ShoppingListProps } from "../islands/ShoppingList";
import { readDataBlock } from "../lib/list/data-block";

const root = document.getElementById("liste-root");
const data = document.getElementById("liste-data");
if (root && data) {
  const props = readDataBlock<ShoppingListProps>(data.textContent ?? "");
  hydrateRoot(root, <ShoppingList {...props} />);
}
