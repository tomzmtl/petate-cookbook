// Hydrates the recipe editor that Astro rendered on the server, as
// src/scripts/shopping-list.tsx does for the list: a file from /_astro/, with
// the props of the page's JSON data block, and no change to the CSP.
import { hydrateRoot } from "react-dom/client";
import RecipeEditor from "../islands/editor/RecipeEditor";
import { readDataBlock } from "../lib/list/data-block";
import type { EditorProps } from "../lib/recipes/types";

const root = document.getElementById("editeur-root");
const data = document.getElementById("editeur-data");
if (root && data) {
  const props = readDataBlock<EditorProps>(data.textContent ?? "");
  hydrateRoot(root, <RecipeEditor {...props} />);
}
