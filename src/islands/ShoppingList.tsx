// The shopping list (spec/SPEC-shopping-list.md). Astro renders it to HTML on
// the server with no `client:` directive, so no inline script; then
// src/scripts/shopping-list.tsx hydrates it in the browser with the same
// props, read from the page's JSON data block. Ships to the browser: no
// imports from src/lib/server/.
import { useEffect, useState } from "react";

export type ShoppingListProps = Record<string, never>;

export default function ShoppingList(_props: ShoppingListProps) {
  // False on the server and in the first browser render, so both render the
  // same markup; true once React runs the page (the e2e tests wait for it).
  const [ready, setReady] = useState(false);
  useEffect(() => setReady(true), []);

  return (
    <div className="shopping-list" data-ready={ready ? "" : undefined}>
      <form className="add" onSubmit={(event) => event.preventDefault()}>
        <label htmlFor="add-field">Ajouter un article</label>
        <input
          id="add-field"
          type="search"
          autoComplete="off"
          autoCapitalize="sentences"
        />
      </form>
      <p className="empty">La liste est vide.</p>
    </div>
  );
}
